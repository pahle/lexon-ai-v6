// F20 task 4 (spec S5): deletion-ledger export and idempotent replay. The
// replay is the mandatory final step of every restore: restoring to a point
// before a deletion resurrects rows and objects, and only re-applying the
// ledger returns the system to the correct state. Every line of the export
// is validated before any mutation (Review Focus #4), and a fail-closed
// verification pass proves convergence afterwards.
import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Pool } from 'pg';
import { withPoolClientErrorSink } from './pool-client-error-sink.js';
import {
  DeletionLedgerExportEntrySchema,
  parseDeletionLedgerJsonl,
  serializeDeletionLedgerJsonl,
  type DeletionLedgerExportEntry,
} from '@lexon/contracts';

interface Querier {
  query(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

type ClientFactory = () => Promise<{
  client: Querier;
  end: () => Promise<void>;
}>;

async function defaultClientFactory(
  migratorUrl: string,
): ReturnType<ClientFactory> {
  const pool = new Pool(
    withPoolClientErrorSink({ connectionString: migratorUrl, max: 2 }),
  );
  const client = await pool.connect();
  return {
    client,
    end: async () => {
      client.release();
      await pool.end();
    },
  };
}

interface LedgerRow {
  org_id: string;
  id: string;
  schema_version: number;
  resource_type: string;
  resource_id: string;
  document_id: string | null;
  stream_keys: unknown;
  cache_keys: unknown;
  document_version_ids: unknown;
  object_keys: unknown;
  actor_user_id: string | null;
  cause: string;
  created_at: Date;
}

function toEntry(row: LedgerRow): DeletionLedgerExportEntry {
  const common = {
    id: row.id,
    orgId: row.org_id,
    resourceId: row.resource_id,
    objectKeys: row.object_keys ?? [],
    ...(row.actor_user_id ? { actorUserId: row.actor_user_id } : {}),
    deletedAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at as unknown as string).toISOString(),
    basis: row.cause,
  };
  if (row.schema_version === 1)
    return DeletionLedgerExportEntrySchema.parse({
      ...common,
      schemaVersion: 1,
      resourceType: 'document',
      documentVersionIds: row.document_version_ids ?? [],
    });
  return DeletionLedgerExportEntrySchema.parse({
    ...common,
    schemaVersion: 2,
    resourceType: row.resource_type,
    streamKeys: row.stream_keys ?? [],
    cacheKeys: row.cache_keys ?? [],
  });
}

export async function exportDeletionLedger(options: {
  migratorUrl: string;
  outputPath: string;
  clientFactory?: ClientFactory;
}): Promise<{ count: number }> {
  const factory =
    options.clientFactory ?? (() => defaultClientFactory(options.migratorUrl));
  const { client, end } = await factory();
  try {
    const result = await client.query(
      `SELECT org_id, id, schema_version, resource_type, resource_id, document_id,
              document_version_ids, object_keys, stream_keys, cache_keys,
              actor_user_id, cause, created_at
       FROM ops.deletion_ledger
       ORDER BY created_at ASC, id ASC`,
    );
    const entries = (result.rows as unknown as LedgerRow[]).map(toEntry);
    const serialized = serializeDeletionLedgerJsonl(entries);
    // Atomic 0600 write: a crash mid-export never leaves a truncated file
    // that a restore operator could mistake for a complete ledger.
    const temporary = join(
      dirname(options.outputPath),
      `.deletion-ledger-${randomUUID()}.tmp`,
    );
    try {
      const handle = await open(temporary, 'w', 0o600);
      try {
        await handle.writeFile(serialized, 'utf8');
      } finally {
        await handle.close();
      }
      await rename(temporary, options.outputPath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    return { count: entries.length };
  } finally {
    await end();
  }
}

const NIL_USER = '00000000-0000-0000-0000-000000000000';

async function transactionally(
  client: Querier,
  run: () => Promise<void>,
): Promise<void> {
  await client.query('BEGIN');
  try {
    await run();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export async function replayDeletionLedger(options: {
  migratorUrl: string;
  storage: {
    deleteObject(key: string): Promise<void>;
    objectExists(key: string): Promise<boolean>;
  };
  keyspace?: {
    deleteKey(key: string): Promise<void>;
    keyExists(key: string): Promise<boolean>;
  };
  jsonl: string;
  clientFactory?: ClientFactory;
}): Promise<{
  entriesProcessed: number;
  documentsDeleted: number;
  objectsDeleted: number;
  ledgerRowsRestored: number;
}> {
  // Review Focus #4: validate EVERY line before opening any connection or
  // mutating anything. A malformed export is a hard stop, not a partial
  // replay.
  const entries = parseDeletionLedgerJsonl(options.jsonl);

  const factory =
    options.clientFactory ?? (() => defaultClientFactory(options.migratorUrl));
  const { client, end } = await factory();
  try {
    let documentsDeleted = 0;
    let objectsDeleted = 0;
    let ledgerRowsRestored = 0;
    const verifiedKeys = new Map<DeletionLedgerExportEntry, string[]>();
    for (const entry of entries) {
      if (entry.schemaVersion === 2 && entry.resourceType !== 'document') {
        const table =
          entry.resourceType === 'chat'
            ? 'app.chats'
            : entry.resourceType === 'workflow'
              ? 'app.workflows'
              : null;
        if (!table)
          throw new Error(
            'Deletion ledger replay handler unavailable for resource type',
          );
        const keys = [...entry.streamKeys, ...entry.cacheKeys];
        if (keys.length > 0 && !options.keyspace)
          throw new Error('Deletion ledger replay requires a keyspace lane');
        for (const key of entry.objectKeys)
          if (await options.storage.objectExists(key)) {
            await options.storage.deleteObject(key);
            objectsDeleted += 1;
          }
        for (const key of keys)
          if (await options.keyspace!.keyExists(key))
            await options.keyspace!.deleteKey(key);
        await transactionally(client, async () => {
          await client.query(
            `DELETE FROM ${table} WHERE org_id = $1 AND id = $2`,
            [entry.orgId, entry.resourceId],
          );
          const restored = await client.query(
            `INSERT INTO ops.deletion_ledger
               (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
             VALUES ($1,$2,2,$3,$4,NULL,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11::timestamptz)
             ON CONFLICT (org_id,id) DO NOTHING`,
            [
              entry.orgId,
              entry.id,
              entry.resourceType,
              entry.resourceId,
              '[]',
              JSON.stringify(entry.objectKeys),
              JSON.stringify(entry.streamKeys),
              JSON.stringify(entry.cacheKeys),
              entry.actorUserId ?? NIL_USER,
              entry.basis,
              entry.deletedAt,
            ],
          );
          ledgerRowsRestored += restored.rowCount ?? 0;
        });
        continue;
      }
      if (entry.schemaVersion === 2) {
        const keys = [...entry.streamKeys, ...entry.cacheKeys];
        if (keys.length > 0 && !options.keyspace)
          throw new Error('Deletion ledger replay requires a keyspace lane');
        for (const key of keys)
          if (await options.keyspace!.keyExists(key))
            await options.keyspace!.deleteKey(key);
      }
      const derived = await client.query(
        'SELECT ops.document_deletion_object_keys($1::uuid, $2::uuid) AS keys',
        [entry.orgId, entry.resourceId],
      );
      const derivedKeys = Array.isArray(derived.rows[0]?.keys)
        ? (derived.rows[0].keys as string[])
        : [];
      const keys = [...new Set([...entry.objectKeys, ...derivedKeys])];
      verifiedKeys.set(entry, keys);
      for (const key of keys) {
        // A missing object is the converged state, not an error: replay
        // must be idempotent against partially completed earlier runs, and
        // a second run must report zero mutations.
        if (!(await options.storage.objectExists(key))) continue;
        await options.storage.deleteObject(key);
        objectsDeleted += 1;
      }
      await transactionally(client, async () => {
        const deleted = await client.query(
          'DELETE FROM app.documents WHERE org_id = $1 AND id = $2',
          [entry.orgId, entry.resourceId],
        );
        documentsDeleted += deleted.rowCount ?? 0;
        await client.query(
          'DELETE FROM app.document_deletion_work WHERE org_id = $1 AND document_id = $2',
          [entry.orgId, entry.resourceId],
        );
        const restored = await client.query(
          `INSERT INTO ops.deletion_ledger
             (org_id, id, schema_version, resource_type, resource_id, document_id,
              document_version_ids, object_keys, stream_keys, cache_keys,
              actor_user_id, cause, created_at)
           VALUES ($1, $2, $9, 'document', $3, $3, $4::jsonb, $5::jsonb,
             $10::jsonb, $11::jsonb, $6, $7, $8::timestamptz)
           ON CONFLICT (org_id, id) DO NOTHING`,
          [
            entry.orgId,
            entry.id,
            entry.resourceId,
            JSON.stringify(
              entry.schemaVersion === 1 ? entry.documentVersionIds : [],
            ),
            JSON.stringify(entry.objectKeys),
            entry.actorUserId ?? NIL_USER,
            entry.basis,
            entry.deletedAt,
            entry.schemaVersion,
            entry.schemaVersion === 2 ? JSON.stringify(entry.streamKeys) : '[]',
            entry.schemaVersion === 2 ? JSON.stringify(entry.cacheKeys) : '[]',
          ],
        );
        ledgerRowsRestored += restored.rowCount ?? 0;
      });
    }

    // Fail-closed verification: convergence is proved, never assumed. Any
    // surviving row or object aborts the replay with a non-zero exit.
    for (const entry of entries) {
      if (entry.schemaVersion === 2 && entry.resourceType !== 'document') {
        const table =
          entry.resourceType === 'chat'
            ? 'app.chats'
            : entry.resourceType === 'workflow'
              ? 'app.workflows'
              : null;
        if (!table)
          throw new Error('Deletion ledger replay verification failed');
        const rows = await client.query(
          `SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1 AND id = $2`,
          [entry.orgId, entry.resourceId],
        );
        if ((rows.rows[0]?.n as number) !== 0)
          throw new Error('Deletion ledger replay verification failed');
        for (const key of entry.objectKeys)
          if (await options.storage.objectExists(key))
            throw new Error('Deletion ledger replay verification failed');
        for (const key of [...entry.streamKeys, ...entry.cacheKeys])
          if (!options.keyspace || (await options.keyspace.keyExists(key)))
            throw new Error('Deletion ledger replay verification failed');
        continue;
      }
      const documents = await client.query(
        'SELECT count(*)::int AS n FROM app.documents WHERE org_id = $1 AND id = $2',
        [entry.orgId, entry.resourceId],
      );
      if ((documents.rows[0]?.n as number) !== 0)
        throw new Error('Deletion ledger replay verification failed');
      const versions = await client.query(
        'SELECT count(*)::int AS n FROM app.document_versions WHERE org_id = $1 AND document_id = $2',
        [entry.orgId, entry.resourceId],
      );
      if ((versions.rows[0]?.n as number) !== 0)
        throw new Error('Deletion ledger replay verification failed');
      const documentVersionIds =
        entry.schemaVersion === 1 ? entry.documentVersionIds : [];
      if (documentVersionIds.length > 0) {
        const chunks = await client.query(
          `SELECT count(*)::int AS n FROM app.document_chunks c
           WHERE c.org_id = $1 AND c.document_version_id = ANY($2::uuid[])`,
          [entry.orgId, documentVersionIds],
        );
        if ((chunks.rows[0]?.n as number) !== 0)
          throw new Error('Deletion ledger replay verification failed');
      }
      for (const key of verifiedKeys.get(entry) ?? [])
        if (await options.storage.objectExists(key))
          throw new Error('Deletion ledger replay verification failed');
      if (entry.schemaVersion === 2)
        for (const key of [...entry.streamKeys, ...entry.cacheKeys])
          if (!options.keyspace || (await options.keyspace.keyExists(key)))
            throw new Error('Deletion ledger replay verification failed');
    }

    return {
      entriesProcessed: entries.length,
      documentsDeleted,
      objectsDeleted,
      ledgerRowsRestored,
    };
  } finally {
    await end();
  }
}
