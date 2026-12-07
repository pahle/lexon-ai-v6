// F7.1 task 14 — deletion lifecycle for enrichment objects. Active-object
// keys are deliberately structural: original/converted PDF/preview rendition/
// OCR artifact generations all live under the document prefix, while OCR
// checkpoint generations older than the active pointer exist only in storage.
// These tests prove the deletion ledger captures the pointed derivations and
// the asynchronous purge enumerates the whole document prefix so superseded
// checkpoints cannot survive deletion.
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  TenantDatabase,
  type JobEnvelope,
} from '../../src/infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  S3Storage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import {
  DocumentCleanupWorker,
  DocumentReconcileService,
  OcrProcessor,
} from '../../src/modules/documents/index.js';
import type { OcrProcessorRunner } from '../../src/modules/documents/ocr-processor.js';
import type { FileServices } from '../setup/provided-context.js';

// Migration rewind/replay stays first in file order: CREATE DATABASE TEMPLATE
// cannot run once the pool-heavy lifecycle tests below hold connections.
test(
  'migration 0073 rewinds and replays the lifecycle/audit lane newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lc73_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, cloneName);
    try {
      const migratorUrl = roleUrl(
        adminConnection,
        'lexon_migrator',
        password,
        cloneName,
      );
      await migrateDatabase(migratorUrl);
      const journal = JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ tag: string; when: number }> };
      const entry = journal.entries.find(
        (item) => item.tag === '0073_document_lifecycle',
      );
      expect(entry, '0073 journal entry must exist').toBeTruthy();
      const auditProbe = {
        version: 1,
        eventId: randomUUID(),
        type: 'document.ocr_completed.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'success',
        orgId: randomUUID(),
        metadata: {
          projectId: randomUUID(),
          documentId: randomUUID(),
          documentVersionId: randomUUID(),
          pagesDone: 2,
          pagesTotal: 2,
          lowConfidencePages: 1,
        },
      };
      const probe = await openBackendClient(migratorUrl);
      try {
        const count = (
          await probe.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='ops' AND p.proname='document_derived_object_state'`,
          )
        ).rows[0]?.n;
        expect(count).toBe(1);
        await expect(
          probe.query('SELECT auth.lexon_validate_audit($1)', [
            JSON.stringify(auditProbe),
          ]),
        ).resolves.toBeTruthy();
      } finally {
        await probe.end();
      }

      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertDocumentLifecycle0073ForUpgradeTest?: (
            url: string,
          ) => Promise<void>;
        };
      expect(typeof provision.revertDocumentLifecycle0073ForUpgradeTest).toBe(
        'function',
      );
      await provision.revertDocumentLifecycle0073ForUpgradeTest!(migratorUrl);
      const reverted = await openBackendClient(migratorUrl);
      try {
        const count = (
          await reverted.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='ops' AND p.proname='document_derived_object_state'`,
          )
        ).rows[0]?.n;
        expect(count).toBe(0);
        const defs = (
          await reverted.query<{
            cleanup_def: string;
            tombstone_def: string;
          }>(
            `SELECT
               pg_get_functiondef('ops.document_cleanup_finish(uuid,uuid)'::regprocedure) AS cleanup_def,
               pg_get_functiondef('ops.document_reconcile_delete_tombstone(uuid,uuid)'::regprocedure) AS tombstone_def`,
          )
        ).rows[0];
        expect(defs?.cleanup_def).not.toContain('current_version_id=NULL');
        expect(defs?.tombstone_def).not.toContain('current_version_id=NULL');
        await expect(
          reverted.query('SELECT auth.lexon_validate_audit($1)', [
            JSON.stringify(auditProbe),
          ]),
        ).rejects.toThrow('Invalid audit event');
      } finally {
        await reverted.end();
      }
      await migrateDatabase(migratorUrl);
      const replayed = await openBackendClient(migratorUrl);
      try {
        const count = (
          await replayed.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='ops' AND p.proname='document_derived_object_state'`,
          )
        ).rows[0]?.n;
        expect(count).toBe(1);
        const defs = (
          await replayed.query<{
            cleanup_def: string;
            tombstone_def: string;
          }>(
            `SELECT
               pg_get_functiondef('ops.document_cleanup_finish(uuid,uuid)'::regprocedure) AS cleanup_def,
               pg_get_functiondef('ops.document_reconcile_delete_tombstone(uuid,uuid)'::regprocedure) AS tombstone_def`,
          )
        ).rows[0];
        expect(defs?.cleanup_def).toContain('current_version_id=NULL');
        expect(defs?.tombstone_def).toContain('current_version_id=NULL');
      } finally {
        await replayed.end();
      }
    } finally {
      await dropDatabase(adminConnection, cloneName).catch(() => undefined);
    }
  },
);

interface Scenario {
  orgId: string;
  userId: string;
  projectId: string;
}

function storageOf(services: FileServices) {
  return new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
}

async function seedScenario(
  pools: ReturnType<typeof createPlatformPools>,
): Promise<Scenario> {
  const ids = {
    orgId: randomUUID(),
    userId: randomUUID(),
    projectId: randomUUID(),
  };
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'Lifecycle',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
      [ids.userId, `lifecycle-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Lifecycle team',$2,clock_timestamp(),'team','active')`,
      [ids.orgId, `lifecycle-${randomUUID()}`],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp())`,
      [ids.orgId, ids.userId],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Lifecycle matter',clock_timestamp(),clock_timestamp())`,
      [ids.orgId, ids.projectId, ids.userId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return ids;
}

function derivedKey(
  scenario: Scenario,
  documentId: string,
  versionId: string,
  kind: 'ocr-artifact' | 'preview-rendition' | 'converted-pdf',
  objectId: string,
) {
  return `active/${scenario.orgId}/${documentId}/${versionId}/${kind}/${objectId}`;
}

async function seedEnrichedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Scenario,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const ocrObjectId = randomUUID();
  const convertedObjectId = randomUUID();
  const renditionObjectId = randomUUID();
  const originalKey = `active/${scenario.orgId}/${documentId}/${versionId}/original/${versionId}`;
  await pools.migrator.query(
    `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'lifecycle.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.userId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions(
       org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
       object_key,status,created_by_user_id,ocr_state,ocr_artifact_object_id,
       converted_pdf_object_id,preview_state,preview_rendition_object_id)
     VALUES ($1,$2,$3,1,'lifecycle.pdf','application/pdf',3,decode($4,'hex'),
       $5,'ready',$6,'done',$7,$8,'ready',$9)`,
    [
      scenario.orgId,
      versionId,
      documentId,
      'ab'.repeat(32),
      originalKey,
      scenario.userId,
      ocrObjectId,
      convertedObjectId,
      renditionObjectId,
    ],
  );
  await pools.migrator.query(
    'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
    [scenario.orgId, documentId, versionId],
  );
  return {
    documentId,
    versionId,
    originalKey,
    ocrObjectId,
    convertedObjectId,
    renditionObjectId,
  };
}

async function markDeleted(
  services: FileServices,
  scenario: Scenario,
  documentId: string,
) {
  const lane = await openBackendClient(services.appUrl);
  try {
    await lane.query('BEGIN');
    await lane.query(`SELECT set_config('app.org_id',$1,true)`, [
      scenario.orgId,
    ]);
    await lane.query(`SELECT set_config('app.user_id',$1,true)`, [
      scenario.userId,
    ]);
    const result = await lane.query(
      'SELECT ops.document_mark_deleted($1,$2,$3) AS r',
      [scenario.orgId, scenario.userId, documentId],
    );
    await lane.query('COMMIT');
    return result.rows[0]?.r as string;
  } catch (error) {
    await lane.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await lane.end().catch(() => undefined);
  }
}

test('the tombstone hard-delete definer refuses a live document without touching rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await seedScenario(pools);
    const seeded = await seedEnrichedDocument(pools, scenario);
    // The definer is a service-lane function: even its destructive refusal
    // behavior is exercised as lexon_app, not through the migrator role.
    const lane = await openBackendClient(services.appUrl);
    let refused: boolean | undefined;
    try {
      const result = await lane.query<{ r: boolean }>(
        'SELECT ops.document_reconcile_delete_tombstone($1,$2) AS r',
        [scenario.orgId, seeded.documentId],
      );
      refused = result.rows[0]?.r;
    } finally {
      await lane.end();
    }
    expect(refused).toBe(false);
    const rows = await pools.migrator.query<{
      documents: number;
      versions: number;
      current_version_id: string | null;
    }>(
      `SELECT
         (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS documents,
         (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2) AS versions,
         (SELECT current_version_id FROM app.documents WHERE org_id=$1 AND id=$2) AS current_version_id`,
      [scenario.orgId, seeded.documentId],
    );
    expect(rows.rows[0]).toMatchObject({
      documents: 1,
      versions: 1,
      current_version_id: seeded.versionId,
    });
  } finally {
    await pools.close();
  }
});

test('standalone deletion ledger covers pointed enrichment objects and cleanup purges every checkpoint generation', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  try {
    const scenario = await seedScenario(pools);
    const seeded = await seedEnrichedDocument(pools, scenario);
    const supersededOcrObjectId = randomUUID();
    const keys = {
      original: seeded.originalKey,
      ocr: derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'ocr-artifact',
        seeded.ocrObjectId,
      ),
      supersededOcr: derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'ocr-artifact',
        supersededOcrObjectId,
      ),
      converted: derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'converted-pdf',
        seeded.convertedObjectId,
      ),
      rendition: derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'preview-rendition',
        seeded.renditionObjectId,
      ),
    };
    for (const key of Object.values(keys))
      await storage.put(key, new Uint8Array([1, 2, 3]));

    expect(await markDeleted(services, scenario, seeded.documentId)).toBe(
      'deleted',
    );
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    const ledger = work.rows[0]?.object_keys ?? [];
    for (const key of [keys.original, keys.ocr, keys.converted, keys.rendition])
      expect(ledger, 'deletion ledger must capture pointed objects').toContain(
        key,
      );

    await pools.migrator.query(
      `UPDATE app.document_deletion_work
       SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    const worker = new DocumentCleanupWorker(services.appUrl, storage, {
      graceMs: 24 * 60 * 60 * 1000,
    });
    const job = {
      type: 'document.cleanup.v1',
      payload: { documentId: seeded.documentId },
      ctx: { orgId: scenario.orgId, userId: scenario.userId },
    } as unknown as JobEnvelope;
    expect(await worker.advance(job)).toBe('complete');
    await worker.close();

    // Object-enumeration proof: the pointed derivations, the original, and
    // the unpointed superseded OCR checkpoint generation are all gone.
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of Object.values(keys))
      expect(await storage.head(key)).toBeNull();
  } finally {
    await storage.close();
    await pools.close();
  }
});

test('matter deletion captures enrichment objects before cascade and reconciliation leaves no document objects', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  try {
    const scenario = await seedScenario(pools);
    const seeded = await seedEnrichedDocument(pools, scenario);
    const keys = [
      seeded.originalKey,
      derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'ocr-artifact',
        seeded.ocrObjectId,
      ),
      derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'converted-pdf',
        seeded.convertedObjectId,
      ),
      derivedKey(
        scenario,
        seeded.documentId,
        seeded.versionId,
        'preview-rendition',
        seeded.renditionObjectId,
      ),
    ];
    for (const key of keys) await storage.put(key, new Uint8Array([4, 5, 6]));

    const lane = await openBackendClient(services.appUrl);
    try {
      await lane.query('BEGIN');
      await lane.query(`SELECT set_config('app.org_id',$1,true)`, [
        scenario.orgId,
      ]);
      await lane.query(`SELECT set_config('app.user_id',$1,true)`, [
        scenario.userId,
      ]);
      const result = await lane.query(
        'SELECT ops.project_delete($1,$2,$3,$4) AS r',
        [scenario.orgId, scenario.userId, scenario.projectId, 1],
      );
      await lane.query('COMMIT');
      expect(result.rows[0]?.r).not.toBeNull();
    } catch (error) {
      await lane.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await lane.end().catch(() => undefined);
    }
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    for (const key of keys)
      expect(work.rows[0]?.object_keys ?? []).toContain(key);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work
       SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );

    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    const result = await reconcile.reconcile(new Date());
    expect(result.deletionWork).toBe(1);
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    await reconcile.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('mid-OCR deletion stops before the next batch integration and reconciliation removes the unattached checkpoint', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await seedScenario(pools);
    const documentId = randomUUID();
    const versionId = randomUUID();
    const plaintext = new Uint8Array(
      Buffer.from('%PDF-1.7 tiny deletion probe'),
    );
    const originalKey = `active/${scenario.orgId}/${documentId}/${versionId}/original/${versionId}`;
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'mid-ocr.pdf',1)`,
      [scenario.orgId, documentId, scenario.projectId, scenario.userId],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         object_key,status,created_by_user_id,page_count,low_text_pages,ocr_state,
         ocr_pages_total,ocr_pages_done,ocr_page_limit_total)
       VALUES ($1,$2,$3,1,'mid-ocr.pdf','application/pdf',$4,decode($5,'hex'),
         $6,'ready',$7,2,'[1,2]'::jsonb,'queued',2,0,0)`,
      [
        scenario.orgId,
        versionId,
        documentId,
        plaintext.length,
        createHash('sha256').update(plaintext).digest('hex'),
        originalKey,
        scenario.userId,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [scenario.orgId, documentId, versionId],
    );
    const keysProvider = createOrganizationKeyProvider({
      activeKekKid: 'test-kek',
      resolveKek: () => new Uint8Array(32).fill(7),
    });
    const encrypted = new EncryptedObjectStorage(storage);
    await db.withTenant({ orgId: scenario.orgId }, async (tx) => {
      const dek = await keysProvider.getOrCreateDek(tx, scenario.orgId);
      await encrypted.writeActive({
        key: originalKey,
        orgId: scenario.orgId,
        objectId: versionId,
        plaintextLength: plaintext.length,
        plaintext,
        dekId: dek.dekId,
        dek: dek.dek,
      });
    });

    const artifactBytes = new Uint8Array(Buffer.from('%PDF-1.7 checkpoint'));
    let storedCheckpoint: string | null = null;
    const runner: OcrProcessorRunner = {
      run: async (input) => {
        await input.sink.storeArtifact(artifactBytes);
        // Deletion happens after the checkpoint bytes reached storage but
        // before the processor reaches the per-batch integration boundary.
        expect(await markDeleted(services, scenario, documentId)).toBe(
          'deleted',
        );
        storedCheckpoint = 'stored';
        return {
          outcome: 'success',
          argv: [],
          pages: [
            {
              page: 1,
              hocr: '',
              wordCount: 1,
              weightedConfidenceSum: 90,
              weightedLengthSum: 1,
              outcome: 'text',
              confidence: 90,
            },
          ],
        };
      },
    };
    const allowance = {
      consumePages: async () => ({ consumed: true, retryAfterMs: 0 }),
      close: async () => undefined,
    };
    const processor = new OcrProcessor({
      database: db,
      storage,
      encrypted,
      keys: keysProvider,
      allowance: allowance as never,
      runner,
      pageCap: 500,
      batchPages: 1,
    });
    expect(
      await processor.execute({
        outboxId: randomUUID(),
        type: 'document.ocr.v1',
        ctx: { orgId: scenario.orgId },
        payload: { documentVersionId: versionId },
      }),
    ).toBe('complete');
    expect(storedCheckpoint).toBe('stored');

    // The batch checkpoint never integrated: no outcome rows and no active
    // artifact pointer. Storage still has the unattached checkpoint at this
    // point; reconciliation owns the residue.
    const state = await pools.migrator.query(
      `SELECT ocr_state, ocr_artifact_object_id,
              (SELECT count(*)::int FROM app.document_version_ocr_pages p
                WHERE p.org_id=$1 AND p.version_id=$2) AS page_rows
       FROM app.document_versions v WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, versionId],
    );
    expect(state.rows[0]).toMatchObject({
      // document_ocr_begin moved the machine to running before the
      // checkpoint; deletion freezes it there because no integration/final
      // transition may occur after the tombstone boundary.
      ocr_state: 'running',
      ocr_artifact_object_id: null,
      page_rows: 0,
    });
    const beforeSweep = await storage.list(
      `active/${scenario.orgId}/${documentId}/`,
    );
    expect(beforeSweep.length).toBeGreaterThanOrEqual(2);

    await pools.migrator.query(
      `UPDATE app.document_deletion_work
       SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, documentId],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET deleted_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, documentId],
    );
    const reconcile = new DocumentReconcileService(
      db,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    await reconcile.reconcile(new Date());
    expect(
      await storage.list(`active/${scenario.orgId}/${documentId}/`),
    ).toEqual([]);
    await reconcile.close();
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});
