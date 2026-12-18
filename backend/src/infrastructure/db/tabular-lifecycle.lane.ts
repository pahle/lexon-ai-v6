import { Client } from 'pg';

export interface TabularLifecycleCleanupRow {
  readonly org_id: string;
  readonly id: string;
  readonly resource_id: string;
  readonly object_keys: string[];
  readonly stream_keys: string[];
}

/** Service-lane access for tabular deletion convergence. Work discovery and
 * completion are cross-tenant and must ignore RLS/tombstone visibility, so
 * every operation goes through the 0182 SECURITY DEFINER functions. Only ids
 * and already-captured object/key strings cross this boundary. */
export class TabularLifecycleLane {
  #client: Client | undefined;

  constructor(private readonly appUrl: string) {}

  async #connection(): Promise<Client> {
    if (!this.#client) {
      const client = new Client({
        connectionString: this.appUrl,
        application_name: 'lexon-tabular-lifecycle-cleanup',
        connectionTimeoutMillis: 2000,
        statement_timeout: 10000,
      });
      await client.connect();
      client.on('error', () => undefined);
      this.#client = client;
    }
    return this.#client;
  }

  async cleanupPending(
    limit: number,
  ): Promise<readonly TabularLifecycleCleanupRow[]> {
    const client = await this.#connection();
    const rows = await client.query<TabularLifecycleCleanupRow>(
      'SELECT * FROM ops.tabular_cleanup_pending() LIMIT $1',
      [limit],
    );
    return rows.rows;
  }

  async cleanupFinish(org: string, work: string): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{ tabular_cleanup_finish: boolean }>(
      'SELECT ops.tabular_cleanup_finish($1,$2)',
      [org, work],
    );
    return result.rows[0]?.tabular_cleanup_finish ?? false;
  }

  async close(): Promise<void> {
    await this.#client?.end().catch(() => undefined);
    this.#client = undefined;
  }
}
