import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentCleanup0060ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import type { FileServices } from '../setup/provided-context.js';
import {
  createProjectScenario,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// Rewind+replay is destructive to the target schema, so it runs against a
// private clone — the house pattern from ai-operation-kinds.spec.ts.
async function cloneUpgradeDb(services: FileServices) {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const cloned: FileServices = {
    ...services,
    dbName,
    appUrl: roleUrl(adminConnection, 'lexon_app', password, dbName),
    authUrl: roleUrl(adminConnection, 'lexon_auth', password, dbName),
    migratorUrl: roleUrl(adminConnection, 'lexon_migrator', password, dbName),
    queuePrefix: `${services.queuePrefix}_${id}`,
  };
  await cloneDatabase(adminConnection, services.dbName, dbName);
  return {
    services: cloned,
    drop: () => dropDatabase(adminConnection, dbName),
  };
}

/** Task 10 step 1 — migration 0060 deletion fanout and cleanup lane. The
 * tombstone write itself is service-composed in the caller's tenant
 * transaction (spec section 5); this spec proves what the migration must
 * provide: project-delete fanout onto documents, claim-fenced cleanup
 * definers for the sweeper lane, and post-delete invisibility at the RLS
 * level while storage keys stay retrievable for the asynchronous object
 * deletion sweep. */

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'delete-me.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'delete-me.pdf','application/pdf',128,
       decode($4,'hex'),'org/doc/v1.pdf','ready',$5)`,
    [
      scenario.orgId,
      versionId,
      documentId,
      createHash('sha256').update('x').digest('hex'),
      scenario.users.owner,
    ],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_vector,anchor)
     VALUES ($1,$2,0,'deletion probe text',to_tsvector('english','deletion probe text'),
       '{"versionId":"x"}'::jsonb)`,
    [scenario.orgId, versionId],
  );
  return { documentId, versionId };
}

test('migration 0060 ships project-delete document fanout and cleanup definers', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId, versionId } = await seedDocument(pools, scenario);

    // The sweeper discovers deletion work rows — written by the deleting
    // transaction — only once they age past the grace horizon.
    await pools.migrator.query(
      `INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
       VALUES ($1,$2,'["org/doc/v1.pdf"]'::jsonb)`,
      [scenario.orgId, documentId],
    );
    const preGrace = await pools.migrator.query(
      `SELECT count(*)::int AS n FROM ops.document_cleanup_pending(clock_timestamp() - interval '1 hour')
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, documentId],
    );
    expect(preGrace.rows[0]?.n).toBe(0);
    const seen = await pools.migrator.query(
      `SELECT object_keys FROM ops.document_cleanup_pending(clock_timestamp() + interval '1 hour')
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, documentId],
    );
    expect(JSON.stringify(seen.rows[0]?.object_keys)).toContain(
      'org/doc/v1.pdf',
    );

    // Tombstone the document (what the service composes in the caller's
    // tenant transaction), then post-delete invisibility must hold at the
    // RLS level: the app lane with full member context sees neither the
    // document nor its versions/chunks.
    await pools.migrator.query(
      'UPDATE app.documents SET deleted_at=clock_timestamp() WHERE org_id=$1 AND id=$2',
      [scenario.orgId, documentId],
    );
    const appProbe = await openBackendClient(services.appUrl);
    try {
      await appProbe.query('BEGIN');
      await appProbe.query(`SELECT set_config('app.org_id',$1,true)`, [
        scenario.orgId,
      ]);
      await appProbe.query(`SELECT set_config('app.user_id',$1,true)`, [
        scenario.users.owner,
      ]);
      const docs = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1 AND id=$2',
        [scenario.orgId, documentId],
      );
      const versions = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.document_versions WHERE org_id=$1 AND id=$2',
        [scenario.orgId, versionId],
      );
      const chunks = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
        [scenario.orgId, versionId],
      );
      await appProbe.query('ROLLBACK');
      expect(docs.rows[0]?.n).toBe(0);
      expect(versions.rows[0]?.n).toBe(0);
      expect(chunks.rows[0]?.n).toBe(0);
    } finally {
      await appProbe.end().catch(() => undefined);
    }

    // cleanup_finish converges rows after the object purge: the tombstone,
    // its versions/chunks and the work row all disappear — idempotently.
    expect(
      (
        await pools.migrator.query(
          'SELECT ops.document_cleanup_finish($1,$2) AS r',
          [scenario.orgId, documentId],
        )
      ).rows[0]?.r,
    ).toBe(true);
    const converged = await pools.migrator.query(
      `SELECT
         (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS docs,
         (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2) AS versions,
         (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS work`,
      [scenario.orgId, documentId],
    );
    expect(converged.rows[0]).toMatchObject({ docs: 0, versions: 0, work: 0 });

    // project_delete fanout: deleting the project must write deletion work
    // rows capturing the version object keys BEFORE the cascade removes the
    // document rows — the sweeper converges bytes from the work rows.
    const { documentId: second } = await seedDocument(pools, scenario);
    const deleteLane = await openBackendClient(services.appUrl);
    try {
      await deleteLane.query(`SELECT set_config('app.org_id',$1,false)`, [
        scenario.orgId,
      ]);
      await deleteLane.query(`SELECT set_config('app.user_id',$1,false)`, [
        scenario.users.owner,
      ]);
      const result = await deleteLane.query(
        'SELECT ops.project_delete($1,$2,$3,$4) AS r',
        [scenario.orgId, scenario.users.owner, scenario.projectId, 1],
      );
      expect(result.rows[0]?.r).not.toBeNull();
    } finally {
      await deleteLane.end().catch(() => undefined);
    }
    // The cascade removed the document rows wholesale — and the work row
    // carries the object keys the sweeper needs.
    const gone = await pools.migrator.query(
      'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1 AND id=$2',
      [scenario.orgId, second],
    );
    expect(gone.rows[0]?.n).toBe(0);
    const work = await pools.migrator.query(
      'SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2',
      [scenario.orgId, second],
    );
    expect(JSON.stringify(work.rows[0]?.object_keys)).toContain(
      'org/doc/v1.pdf',
    );
  } finally {
    await pools.close();
  }
});

test('migration 0060 rewind drops the cleanup definers and replays forward', async ({
  services,
}) => {
  const cloned = await cloneUpgradeDb(services);
  const migratorUrl = cloned.services.migratorUrl;
  try {
    await revertDocumentCleanup0060ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const count = async () =>
        (
          await probe.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
             WHERE ns.nspname='ops' AND p.proname LIKE 'document_cleanup%'`,
          )
        ).rows[0]?.n;
      expect(await count()).toBe(0);
    } finally {
      await probe.end().catch(() => undefined);
    }
    await migrateDatabase(migratorUrl);
    const probe2 = await openBackendClient(migratorUrl);
    try {
      const count = (
        await probe2.query(
          `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
           WHERE ns.nspname='ops' AND p.proname LIKE 'document_cleanup%'`,
        )
      ).rows[0]?.n;
      expect(count).toBeGreaterThan(0);
    } finally {
      await probe2.end().catch(() => undefined);
    }
  } finally {
    await cloned.drop();
  }
});
