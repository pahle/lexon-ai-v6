// F7 task 10 — deletion convergence. The outbox `document.cleanup.v1` job is
// the fast path: the worker purges the captured object keys past grace and
// converges rows through the 0060 definers. The reconcile sweep drains the
// same lane as backstop — both paths are idempotent and mutually safe.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { S3Storage } from '../../src/infrastructure/storage/index.js';
import {
  DocumentCleanupWorker,
  DocumentReconcileService,
} from '../../src/modules/documents/index.js';
import type { JobEnvelope } from '../../src/infrastructure/db/index.js';
import type { FileServices } from '../setup/provided-context.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function seedBase(services: FileServices) {
  const pools = createPlatformPools(services);
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'Cleanup','${randomUUID()}@example.test',true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Cleanup team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'cleanup-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Cleanup matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return pools;
}

function harness(services: FileServices) {
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  return { storage, db };
}

test('cleanup worker honors grace then purges objects and converges rows', async ({
  services,
}) => {
  const pools = await seedBase(services);
  const { storage, db } = harness(services);
  try {
    // A deleted document whose object bytes still live under the active
    // prefix — the work row captures the key at deletion time.
    const documentId = randomUUID();
    const versionId = randomUUID();
    const objectKey = `active/${ORG}/${documentId}/${versionId}`;
    await storage.put(objectKey, new Uint8Array([1, 2, 3]));
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count,deleted_at)
       VALUES ($1,$2,$3,$4,'gone.pdf',1,clock_timestamp())`,
      [ORG, documentId, PROJECT, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,object_key,created_by_user_id)
       VALUES ($1,$2,$3,1,'gone.pdf','application/pdf',3,decode($4,'hex'),
         'ready',$5,$6)`,
      [ORG, versionId, documentId, 'ab'.repeat(32), objectKey, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_deletion_work(org_id,document_id,object_keys)
       VALUES ($1,$2,$3::jsonb)`,
      [ORG, documentId, JSON.stringify([objectKey])],
    );

    const worker = new DocumentCleanupWorker(services.appUrl, storage, {
      graceMs: 60_000,
    });
    const job = {
      type: 'document.cleanup.v1',
      payload: { documentId },
      ctx: { orgId: ORG, userId: USER },
    } as unknown as JobEnvelope;

    // Within grace: pending, bytes and rows survive.
    expect(await worker.advance(job)).toBe('pending');
    expect(await storage.head(objectKey)).not.toBeNull();

    // Past grace: purge plus convergence — object gone, rows hard-deleted,
    // work row removed.
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '2 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [ORG, documentId],
    );
    expect(await worker.advance(job)).toBe('complete');
    expect(await storage.head(objectKey)).toBeNull();
    const remaining = await pools.migrator.query(
      `SELECT (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS documents,
              (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2) AS versions,
              (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS work`,
      [ORG, documentId],
    );
    expect(remaining.rows[0]).toEqual({ documents: 0, versions: 0, work: 0 });

    // Re-entry after convergence is a stable complete — no error, no-op.
    expect(await worker.advance(job)).toBe('complete');
    await worker.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('reconcile sweep drains the deletion-work lane as backstop', async ({
  services,
}) => {
  const pools = await seedBase(services);
  const { storage, db } = harness(services);
  try {
    const documentId = randomUUID();
    const objectKey = `active/${ORG}/${documentId}/${randomUUID()}`;
    await storage.put(objectKey, new Uint8Array([4, 5, 6]));
    await pools.migrator.query(
      `INSERT INTO app.document_deletion_work(org_id,document_id,object_keys,created_at)
       VALUES ($1,$2,$3::jsonb,clock_timestamp()-interval '25 hours')`,
      [ORG, documentId, JSON.stringify([objectKey])],
    );

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    const result = await reconcile.reconcile(new Date());
    expect(result.deletionWork).toBe(1);
    expect(await storage.head(objectKey)).toBeNull();
    const work = await pools.migrator.query(
      `SELECT count(*)::int AS n FROM app.document_deletion_work
       WHERE org_id=$1 AND document_id=$2`,
      [ORG, documentId],
    );
    expect(work.rows[0].n).toBe(0);
    await reconcile.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('object deletion failure leaves retryable work and never writes a second ledger row', async ({
  services,
}) => {
  const pools = await seedBase(services);
  const { storage, db } = harness(services);
  try {
    const documentId = randomUUID();
    const objectKey = `active/${ORG}/${documentId}/${randomUUID()}`;
    await storage.put(objectKey, new Uint8Array([7, 7, 7]));
    await pools.migrator.query(
      `INSERT INTO app.document_deletion_work(org_id,document_id,object_keys,created_at)
       VALUES ($1,$2,$3::jsonb,clock_timestamp()-interval '25 hours')`,
      [ORG, documentId, JSON.stringify([objectKey])],
    );
    await pools.migrator.query(
      `INSERT INTO ops.deletion_ledger
        (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
       VALUES ($1,$2,1,'document',$3,$3,'[]'::jsonb,$4::jsonb,'[]'::jsonb,'[]'::jsonb,$5,'document_delete')`,
      [ORG, randomUUID(), documentId, JSON.stringify([objectKey]), USER],
    );
    const originalDelete = storage.delete.bind(storage);
    storage.delete = async () => {
      throw new Error('injected object deletion failure');
    };
    const failingSweep = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    const failed = await failingSweep.reconcile(new Date());
    expect(failed.deletionWork).toBe(0);
    expect(await storage.head(objectKey)).not.toBeNull();
    const during = await pools.migrator.query(
      `SELECT
         (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS work,
         (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2) AS ledger`,
      [ORG, documentId],
    );
    expect(during.rows[0]).toEqual({ work: 1, ledger: 1 });
    await failingSweep.close();
    storage.delete = originalDelete;

    const recovery = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    expect((await recovery.reconcile(new Date())).deletionWork).toBe(1);
    const after = await pools.migrator.query(
      `SELECT
         (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS work,
         (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2) AS ledger`,
      [ORG, documentId],
    );
    expect(after.rows[0]).toEqual({ work: 0, ledger: 1 });
    await recovery.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});
