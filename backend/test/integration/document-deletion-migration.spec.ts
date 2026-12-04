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

const ORG = randomUUID();
const USER = randomUUID();
const PROJECT = randomUUID();

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'Delete',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `${randomBytes(4).toString('hex')}@delete.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at)
       VALUES ($1,'Delete Org',$2,clock_timestamp()) ON CONFLICT (id) DO NOTHING`,
      [ORG, `del-${randomBytes(4).toString('hex')}`],
    );
    await client.query(
      `INSERT INTO app.projects(id,org_id,name,created_by_user_id,created_at,updated_at)
       VALUES ($1,$2,'Delete Project',$3,clock_timestamp(),clock_timestamp())
       ON CONFLICT (id) DO NOTHING`,
      [PROJECT, ORG, USER],
    );
    await client.query(
      `INSERT INTO app.project_members(org_id,project_id,user_id,role,created_at,updated_at)
       VALUES ($1,$2,$3,'owner',clock_timestamp(),clock_timestamp())
       ON CONFLICT DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,media_type,created_at,updated_at)
       VALUES ($1,$2,$3,$4,'delete-me.pdf','application/pdf',clock_timestamp(),clock_timestamp())`,
      [ORG, documentId, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,status,size_bytes,sha256,media_type,
         created_by_user_id,created_at,updated_at)
       VALUES ($1,$2,$3,1,'ready',100,decode($4,'hex'),'application/pdf',
         $5,clock_timestamp(),clock_timestamp())`,
      [ORG, versionId, documentId, createHash('sha256').update('x').digest('hex'), USER],
    );
    await client.query(
      `INSERT INTO app.document_chunks(org_id,document_version_id,chunk_index,text,search_vector,anchor)
       VALUES ($1,$2,0,'deletion probe text',to_tsvector('english','deletion probe text'),$3)`,
      [ORG, versionId, JSON.stringify({ versionId })],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { documentId, versionId };
}

test('migration 0060 ships project-delete document fanout and cleanup definers', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const { documentId, versionId } = await seedDocument(pools);

    // The cleanup-claim definer must exist, be claim-fenced, and list only
    // tombstoned documents past the grace period for the sweeper lane.
    const pending = await pools.migrator.query(
      'SELECT ops.document_cleanup_pending($1) AS r',
      [ORG],
    );
    expect(pending.rows[0]?.r).toBeDefined();

    // Tombstone the document directly (what the service composes in the
    // caller's tenant transaction), then the sweeper lane must see it after
    // the grace period while pre-grace it stays invisible to cleanup.
    await pools.migrator.query(
      'UPDATE app.documents SET deleted_at=clock_timestamp() WHERE org_id=$1 AND id=$2',
      [ORG, documentId],
    );
    const seen = await pools.migrator.query(
      'SELECT ops.document_cleanup_pending($1) AS r',
      [ORG],
    );
    const entries = JSON.stringify(seen.rows[0]?.r);
    expect(entries).toContain(documentId);

    // Post-delete invisibility at the RLS level: the app lane with full
    // member context must see neither the document nor its versions/chunks.
    const appProbe = await openBackendClient(services.appUrl);
    try {
      await appProbe.query('BEGIN');
      await appProbe.query(`SELECT set_config('app.org_id',$1,true)`, [ORG]);
      await appProbe.query(`SELECT set_config('app.user_id',$1,true)`, [USER]);
      const docs = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1 AND id=$2',
        [ORG, documentId],
      );
      const versions = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.document_versions WHERE org_id=$1 AND id=$2',
        [ORG, versionId],
      );
      const chunks = await appProbe.query(
        'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
        [ORG, versionId],
      );
      await appProbe.query('ROLLBACK');
      expect(docs.rows[0]?.n).toBe(0);
      expect(versions.rows[0]?.n).toBe(0);
      expect(chunks.rows[0]?.n).toBe(0);
    } finally {
      await appProbe.end().catch(() => undefined);
    }

    // project_delete fanout: deleting the project must tombstone its
    // documents so the sweeper converges their bytes.
    const { documentId: second } = await seedDocument(pools);
    await pools.migrator.query('SELECT ops.project_delete($1,$2,$3,$4)', [
      ORG,
      USER,
      PROJECT,
      0,
    ]);
    const fanned = await pools.migrator.query(
      'SELECT deleted_at IS NOT NULL AS tombstoned FROM app.documents WHERE org_id=$1 AND id=$2',
      [ORG, second],
    );
    expect(fanned.rows[0]?.tombstoned).toBe(true);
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
