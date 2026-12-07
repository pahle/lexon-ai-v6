import { Client } from 'pg';

/** Service-lane access for the F7.1 one-time OCR backfill sweep (spec §4.3
 * decision 15). The sweep is cross-tenant by nature, so discovery and the
 * durable progress record go through the 0069 SECURITY DEFINER functions —
 * the same lane pattern as the reconciliation sweep. Owns its own client on
 * the app URL, following the DispatcherSession precedent. */
export class DocumentOcrBackfillLane {
  #client: Client | undefined;

  constructor(private readonly appUrl: string) {}

  async #connection(): Promise<Client> {
    if (!this.#client) {
      const client = new Client({
        connectionString: this.appUrl,
        application_name: 'lexon-ocr-backfill',
        connectionTimeoutMillis: 2000,
        statement_timeout: 10000,
      });
      await client.connect();
      client.on('error', () => undefined);
      this.#client = client;
    }
    return this.#client;
  }

  async scan(limit: number): Promise<
    readonly {
      org_id: string;
      id: string;
      created_at: Date;
      low_text_count: number;
    }[]
  > {
    const client = await this.#connection();
    const rows = await client.query<{
      org_id: string;
      id: string;
      created_at: Date;
      low_text_count: number;
    }>('SELECT * FROM ops.document_ocr_backfill_scan($1)', [limit]);
    return rows.rows;
  }

  async record(scanned: number, enqueued: number): Promise<void> {
    const client = await this.#connection();
    await client.query('SELECT ops.document_ocr_backfill_record($1,$2)', [
      scanned,
      enqueued,
    ]);
  }

  async complete(): Promise<void> {
    const client = await this.#connection();
    await client.query('SELECT ops.document_ocr_backfill_complete()');
  }

  async status(): Promise<{
    scanned: number;
    enqueued: number;
    completed: boolean;
  }> {
    const client = await this.#connection();
    const result = await client.query<{
      document_ocr_backfill_status: {
        scanned: number;
        enqueued: number;
        completed: boolean;
      } | null;
    }>('SELECT ops.document_ocr_backfill_status()');
    return (
      result.rows[0]?.document_ocr_backfill_status ?? {
        scanned: 0,
        enqueued: 0,
        completed: false,
      }
    );
  }

  async close(): Promise<void> {
    const client = this.#client;
    this.#client = undefined;
    await client?.end().catch(() => undefined);
  }
}
