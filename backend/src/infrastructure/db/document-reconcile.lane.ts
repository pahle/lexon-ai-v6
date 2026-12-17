import { Client } from 'pg';

/** Service-lane access for the §7.7 reconciliation sweep. The sweep is
 * cross-tenant by nature and tombstoned rows are invisible even to their
 * own org through RLS, so all discovery and convergence goes through the
 * 0057 SECURITY DEFINER functions — the same lane pattern as the 0053
 * processing helpers. Owns its own client on the app URL, following the
 * DispatcherSession precedent. */
export class DocumentReconcileLane {
  #client: Client | undefined;

  constructor(private readonly appUrl: string) {}

  async #connection(): Promise<Client> {
    if (!this.#client) {
      const client = new Client({
        connectionString: this.appUrl,
        application_name: 'lexon-document-reconcile',
        connectionTimeoutMillis: 2000,
        statement_timeout: 10000,
      });
      await client.connect();
      client.on('error', () => undefined);
      this.#client = client;
    }
    return this.#client;
  }

  async deadFiles(graceBefore: Date): Promise<
    readonly {
      org_id: string;
      session_id: string;
      id: string;
      quarantine_object_key: string;
    }[]
  > {
    const client = await this.#connection();
    const rows = await client.query<{
      org_id: string;
      session_id: string;
      id: string;
      quarantine_object_key: string;
    }>('SELECT * FROM ops.document_reconcile_dead_files($1)', [graceBefore]);
    return rows.rows;
  }

  async objectLive(key: string): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{
      document_reconcile_object_live: boolean;
    }>('SELECT ops.document_reconcile_object_live($1)', [key]);
    return result.rows[0]?.document_reconcile_object_live ?? false;
  }

  async cancelFile(
    org: string,
    session: string,
    file: string,
  ): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{
      document_reconcile_cancel_file: boolean;
    }>('SELECT ops.document_reconcile_cancel_file($1,$2,$3)', [
      org,
      session,
      file,
    ]);
    return result.rows[0]?.document_reconcile_cancel_file ?? false;
  }

  async stuckVersions(
    leaseBefore: Date,
  ): Promise<
    readonly { org_id: string; id: string; created_by_user_id: string }[]
  > {
    const client = await this.#connection();
    const rows = await client.query<{
      org_id: string;
      id: string;
      created_by_user_id: string;
    }>('SELECT * FROM ops.document_reconcile_stuck_versions($1)', [
      leaseBefore,
    ]);
    return rows.rows;
  }

  async tombstones(
    graceBefore: Date,
  ): Promise<readonly { org_id: string; id: string }[]> {
    const client = await this.#connection();
    const rows = await client.query<{ org_id: string; id: string }>(
      'SELECT * FROM ops.document_reconcile_tombstones($1)',
      [graceBefore],
    );
    return rows.rows;
  }

  async tombstoneKeys(
    org: string,
    document: string,
  ): Promise<readonly string[]> {
    const client = await this.#connection();
    const rows = await client.query<{ object_key: string }>(
      'SELECT * FROM ops.document_reconcile_tombstone_keys($1,$2)',
      [org, document],
    );
    return rows.rows.map((row) => row.object_key);
  }

  /** 0060 deletion-work lane: rows past grace carry the object keys
   * captured at deletion time — the only surviving key source when the
   * project-delete cascade wiped the document rows wholesale. */
  async cleanupPending(
    graceBefore: Date,
  ): Promise<
    readonly { org_id: string; document_id: string; object_keys: string[] }[]
  > {
    const client = await this.#connection();
    const rows = await client.query<{
      org_id: string;
      document_id: string;
      object_keys: string[];
    }>('SELECT * FROM ops.document_cleanup_pending($1)', [graceBefore]);
    return rows.rows;
  }

  async cleanupFinish(org: string, document: string): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{ document_cleanup_finish: boolean }>(
      'SELECT ops.document_cleanup_finish($1,$2)',
      [org, document],
    );
    return result.rows[0]?.document_cleanup_finish ?? false;
  }

  /** F7.1 task 14: classifies a derived active object by its structural key
   * parts. The SQL definer is the authorization choke point for this
   * cross-tenant sweep; object bytes and keys never enter SQL. */
  /** F14 draft generations are structural active objects. The sweep passes
   * the complete key so SQL can prove row liveness exactly; malformed or
   * unreferenced generations are never treated as live. */
  async draftObjectLive(input: {
    orgId: string;
    documentId: string;
    userId: string;
    objectKey: string;
  }): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{
      document_editor_draft_object_live: boolean;
    }>('SELECT ops.document_editor_draft_object_live($1,$2,$3,$4)', [
      input.orgId,
      input.documentId,
      input.userId,
      input.objectKey,
    ]);
    return result.rows[0]?.document_editor_draft_object_live ?? false;
  }

  async derivedObjectState(input: {
    orgId: string;
    documentId: string;
    versionId: string;
    kind: string;
    objectId: string;
  }): Promise<'live' | 'retain' | 'orphan'> {
    const client = await this.#connection();
    const result = await client.query<{
      document_derived_object_state: string;
    }>('SELECT ops.document_derived_object_state($1,$2,$3,$4,$5)', [
      input.orgId,
      input.documentId,
      input.versionId,
      input.kind,
      input.objectId,
    ]);
    const state = result.rows[0]?.document_derived_object_state;
    if (state === 'live' || state === 'retain' || state === 'orphan')
      return state;
    return 'retain';
  }

  async deleteTombstone(org: string, document: string): Promise<boolean> {
    const client = await this.#connection();
    const result = await client.query<{
      document_reconcile_delete_tombstone: boolean;
    }>('SELECT ops.document_reconcile_delete_tombstone($1,$2)', [
      org,
      document,
    ]);
    return result.rows[0]?.document_reconcile_delete_tombstone ?? false;
  }

  async close(): Promise<void> {
    await this.#client?.end().catch(() => undefined);
    this.#client = undefined;
  }
}
