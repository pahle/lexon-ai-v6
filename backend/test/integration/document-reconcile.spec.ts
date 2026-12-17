// F7 task 7 — reconciliation skeleton (spec §7.7). Four seeded categories:
// orphan quarantine objects past grace are deleted; records whose object is
// absent are completed or failed; stuck nonterminal versions past lease are
// requeued; tombstoned documents past grace are physically cleaned. Counts
// are safe numbers — object keys, names, and org ids never reach the log.
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentReconcileConverting0146ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { S3Storage } from '../../src/infrastructure/storage/index.js';
import { DocumentReconcileService } from '../../src/modules/documents/index.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function seedBase(
  services: Parameters<typeof createPlatformPools>[0],
): Promise<ReturnType<typeof createPlatformPools>> {
  const pools = createPlatformPools(services);
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'Reconcile','${randomUUID()}@example.test',true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Reconcile team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'reconcile-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Reconcile matter',clock_timestamp(),clock_timestamp())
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

test('migration 0146 rewind restores the pre-converting reconcile filter and replays forward', async ({
  services,
}) => {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const migratorUrl = roleUrl(
    adminConnection,
    'lexon_migrator',
    password,
    dbName,
  );
  await cloneDatabase(adminConnection, services.dbName, dbName);
  try {
    await revertDocumentReconcileConverting0146ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const definition = async () =>
        (
          await probe.query(
            `SELECT pg_get_functiondef('ops.document_reconcile_stuck_versions(timestamptz)'::regprocedure) AS def`,
          )
        ).rows[0]?.def as string;
      expect(await definition()).not.toContain("'converting'");
      await migrateDatabase(migratorUrl);
      expect(await definition()).toContain("'converting'");
    } finally {
      await probe.end();
    }
  } finally {
    await dropDatabase(adminConnection, dbName);
  }
});

test('reconcile categorizes orphans, missing objects, stuck versions, and tombstones', async ({
  services,
}) => {
  const pools = await seedBase(services);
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
  try {
    // Category 1 — orphan quarantine object: bytes under the quarantine
    // prefix with no live session-file row, older than the 24h grace.
    const orphanKey = `quarantine/${ORG}/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    await storage.put(orphanKey, new Uint8Array([1, 2, 3]));

    // Category 2 — missing object: a session-file row stuck in 'uploaded'
    // whose quarantine object is absent (never landed or already expired).
    const sessionId = randomUUID();
    const fileId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.document_upload_sessions(org_id,id,project_id,owner_user_id,state,file_count,total_bytes,expires_at)
       VALUES ($1,$2,$3,$4,'open',1,3,clock_timestamp()+interval '1 hour')`,
      [ORG, sessionId, PROJECT, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_upload_session_files(
         org_id,session_id,id,declared_name,media_type,size_bytes,sha256,state,quarantine_object_key,created_at,updated_at)
       VALUES ($1,$2,$3,'gone.pdf','application/pdf',3,decode($4,'hex'),'uploaded',$5,clock_timestamp()-interval '25 hours',clock_timestamp()-interval '25 hours')`,
      [
        ORG,
        sessionId,
        fileId,
        'ab'.repeat(32),
        `quarantine/${ORG}/${sessionId}/${fileId}/missing`,
      ],
    );

    // Category 3 — stuck nonterminal version: claimed long past lease.
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'stuck.pdf',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,processing_claimed_at,processing_claim_token,created_by_user_id)
       VALUES ($1,$2,$3,1,'stuck.pdf','application/pdf',3,decode($4,'hex'),
         'scanning',clock_timestamp()-interval '2 hours',$5,$6)`,
      [ORG, versionId, documentId, 'ab'.repeat(32), randomUUID(), USER],
    );

    const convertingDocumentId = randomUUID();
    const convertingVersionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'stuck.doc',1)`,
      [ORG, convertingDocumentId, PROJECT, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,processing_claimed_at,processing_claim_token,created_by_user_id)
       VALUES ($1,$2,$3,1,'stuck.doc','application/msword',3,decode($4,'hex'),
         'converting',clock_timestamp()-interval '2 hours',$5,$6)`,
      [
        ORG,
        convertingVersionId,
        convertingDocumentId,
        'ab'.repeat(32),
        randomUUID(),
        USER,
      ],
    );

    // Category 4 — tombstoned document well past grace.
    const tombstoneDocumentId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count,deleted_at)
       VALUES ($1,$2,$3,$4,'dead.pdf',0,clock_timestamp()-interval '25 hours')`,
      [ORG, tombstoneDocumentId, PROJECT, USER],
    );

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      {
        graceMs: 24 * 60 * 60 * 1000,
        leaseMs: 30 * 1000,
      },
      services.appUrl,
    );
    const result = await reconcile.reconcile(new Date());

    expect(result.orphanObjects).toBe(1);
    expect(result.missingObjects).toBe(1);
    expect(result.requeued).toBe(2);
    expect(result.tombstones).toBe(1);

    // The orphan object is physically gone.
    expect(await storage.head(orphanKey)).toBeNull();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('reconcile expires quarantine objects older than 24h independent of bucket lifecycle', async ({
  services,
}) => {
  const pools = await seedBase(services);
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
  try {
    // The object is written now — object storage owns lastModified and it
    // cannot be aged — so the sweep is run as of 25 hours in the future,
    // which places the object past the 24h grace exactly as if it had
    // lingered. Even if the bucket lifecycle rule never fires, the bytes
    // must not survive the sweep.
    const agedKey = `quarantine/${ORG}/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    await storage.put(agedKey, new Uint8Array([4, 5, 6]));

    // The orphan without any record at all is expired regardless of age.
    const orphanKey = `quarantine/${ORG}/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    await storage.put(orphanKey, new Uint8Array([7]));

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    const futureNow = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const result = await reconcile.reconcile(futureNow);

    expect(result.orphanObjects).toBe(2);
    expect(await storage.head(agedKey)).toBeNull();
    expect(await storage.head(orphanKey)).toBeNull();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('reconcile sweeps orphaned enrichment objects but retains pointed objects and in-flight checkpoint generations', async ({
  services,
}) => {
  const pools = await seedBase(services);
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
  try {
    const documentId = randomUUID();
    const doneVersionId = randomUUID();
    const runningVersionId = randomUUID();
    const ids = {
      activeOcr: randomUUID(),
      orphanOcr: randomUUID(),
      runningCheckpoint: randomUUID(),
      liveConverted: randomUUID(),
      orphanConverted: randomUUID(),
      liveRendition: randomUUID(),
      orphanRendition: randomUUID(),
    };
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'enriched.pdf',2)`,
      [ORG, documentId, PROJECT, USER],
    );
    const insertVersion = `
      INSERT INTO app.document_versions(
        org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
        object_key,status,created_by_user_id,ocr_state,ocr_artifact_object_id,
        converted_pdf_object_id,preview_state,preview_rendition_object_id)
      VALUES ($1,$2,$3,$4,'enriched.pdf','application/pdf',3,decode($5,'hex'),
        $6,'ready',$7,$8,$9,$10,$11,$12)`;
    await pools.migrator.query(insertVersion, [
      ORG,
      doneVersionId,
      documentId,
      1,
      'ab'.repeat(32),
      `active/${ORG}/${documentId}/${doneVersionId}/original/${doneVersionId}`,
      USER,
      'done',
      ids.activeOcr,
      ids.liveConverted,
      'ready',
      ids.liveRendition,
    ]);
    await pools.migrator.query(insertVersion, [
      ORG,
      runningVersionId,
      documentId,
      2,
      'ab'.repeat(32),
      `active/${ORG}/${documentId}/${runningVersionId}/original/${runningVersionId}`,
      USER,
      'running',
      null,
      null,
      'not_needed',
      null,
    ]);
    const key = (
      versionId: string,
      kind: 'ocr-artifact' | 'converted-pdf' | 'preview-rendition',
      objectId: string,
    ) => `active/${ORG}/${documentId}/${versionId}/${kind}/${objectId}`;
    const keys = {
      activeOcr: key(doneVersionId, 'ocr-artifact', ids.activeOcr),
      orphanOcr: key(doneVersionId, 'ocr-artifact', ids.orphanOcr),
      runningCheckpoint: key(
        runningVersionId,
        'ocr-artifact',
        ids.runningCheckpoint,
      ),
      liveConverted: key(doneVersionId, 'converted-pdf', ids.liveConverted),
      orphanConverted: key(doneVersionId, 'converted-pdf', ids.orphanConverted),
      liveRendition: key(doneVersionId, 'preview-rendition', ids.liveRendition),
      orphanRendition: key(
        doneVersionId,
        'preview-rendition',
        ids.orphanRendition,
      ),
    };
    for (const objectKey of Object.values(keys))
      await storage.put(objectKey, new Uint8Array([9]));

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    // Like the F7 orphan lane, a structurally orphaned derived object is
    // garbage immediately once SQL proves no live/in-flight owner. Age is
    // not what protects the store-before-attach race; the nonterminal state
    // classifier does.
    const result = await reconcile.reconcile(new Date());

    expect(result.orphanObjects).toBe(3);
    for (const objectKey of [
      keys.orphanOcr,
      keys.orphanConverted,
      keys.orphanRendition,
    ])
      expect(await storage.head(objectKey)).toBeNull();
    // Zero false positives: pointed derivations stay live, and a non-pointed
    // OCR generation is retained while its version is still nonterminal —
    // it may be the in-flight batch boundary's next input.
    for (const objectKey of [
      keys.activeOcr,
      keys.liveConverted,
      keys.liveRendition,
      keys.runningCheckpoint,
    ])
      expect(await storage.head(objectKey)).not.toBeNull();

    await pools.migrator.query(
      `UPDATE app.document_versions SET ocr_state='done'
       WHERE org_id=$1 AND id=$2`,
      [ORG, runningVersionId],
    );
    await reconcile.reconcile(new Date(Date.now() + 49 * 60 * 60 * 1000));
    expect(await storage.head(keys.runningCheckpoint)).toBeNull();
    await reconcile.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('reconcile sweeps superseded editor draft objects but retains the live generation', async ({
  services,
}) => {
  const pools = await seedBase(services);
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
  try {
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'draft-host.docx',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         object_key,status,created_by_user_id)
       VALUES ($1,$2,$3,1,'draft-host.docx',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         3,decode($4,'hex'),$5,'ready',$6)`,
      [
        ORG,
        versionId,
        documentId,
        'ab'.repeat(32),
        `active/${ORG}/${documentId}/${versionId}/${randomUUID()}`,
        USER,
      ],
    );
    const liveKey = `active/${ORG}/${documentId}/drafts/${USER}/${randomUUID()}`;
    const supersededKey = `active/${ORG}/${documentId}/drafts/${USER}/${randomUUID()}`;
    await pools.migrator.query(
      `INSERT INTO app.document_working_drafts(
         org_id,document_id,user_id,base_version_id,object_key,size_bytes,sha256)
       VALUES ($1,$2,$3,$4,$5,3,decode($6,'hex'))`,
      [ORG, documentId, USER, versionId, liveKey, 'ab'.repeat(32)],
    );
    await storage.put(liveKey, new Uint8Array([1]));
    await storage.put(supersededKey, new Uint8Array([2]));

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    const futureNow = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const result = await reconcile.reconcile(futureNow);

    expect(result.orphanObjects).toBe(1);
    expect(await storage.head(supersededKey)).toBeNull();
    expect(await storage.head(liveKey)).not.toBeNull();
    await reconcile.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});
