import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { withAppTenant } from '../../src/infrastructure/db/testing/project-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import type { FileServices } from '../setup/provided-context.js';
import type { JobEnvelope } from '../../src/infrastructure/db/index.js';
import {
  DocumentCleanupWorker,
  DocumentReconcileService,
  DocumentRepository,
  DocumentsService,
} from '../../src/modules/documents/index.js';
import {
  createOrganizationKeyProvider,
  S3Storage,
} from '../../src/infrastructure/storage/index.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';
import { AccountDeletionService } from '../../src/modules/lifecycle/account-deletion.service.js';

const editorAnchor = {
  v: 1,
  partName: '/word/document.xml',
  revisions: [
    {
      kind: 'insert',
      id: '17',
      author: 'Lexon AI (on behalf of Lifecycle)',
      date: '2026-12-15T00:00:00Z',
      startParagraphId: '00000001',
      startOffset: 0,
      endParagraphId: '00000001',
      endOffset: 1,
    },
  ],
};

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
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

async function seedEditorLifecycleDocument(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    userId: string;
    projectId?: string;
    runId?: string;
    libraryOwnerUserId?: string;
  },
) {
  const documentId = randomUUID();
  const sourceVersionId = randomUUID();
  const resultVersionId = randomUUID();
  const processingVersionId = randomUUID();
  const editId = randomUUID();
  const draftObjectId = randomUUID();
  const processingObjectId = randomUUID();
  const ocrObjectId = randomUUID();
  const convertedObjectId = randomUUID();
  const renditionObjectId = randomUUID();
  const originalKey = `active/${input.orgId}/${documentId}/${sourceVersionId}/original/${sourceVersionId}`;
  const resultKey = `quarantine/${input.orgId}/editor/${documentId}/${randomUUID()}`;
  const processingKey = `quarantine/${input.orgId}/editor/${documentId}/${processingObjectId}`;
  const draftKey = `active/${input.orgId}/${documentId}/drafts/${input.userId}/${draftObjectId}`;
  const keys = {
    original: originalKey,
    result: resultKey,
    processing: processingKey,
    draft: draftKey,
    ocr: `active/${input.orgId}/${documentId}/${sourceVersionId}/ocr-artifact/${ocrObjectId}`,
    converted: `active/${input.orgId}/${documentId}/${sourceVersionId}/converted-pdf/${convertedObjectId}`,
    rendition: `active/${input.orgId}/${documentId}/${sourceVersionId}/preview-rendition/${renditionObjectId}`,
  };
  if (input.projectId) {
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES($1,$2,$3,$4,'lifecycle-editor.docx',3)`,
      [input.orgId, documentId, input.projectId, input.userId],
    );
  } else {
    await pools.migrator.query(
      `INSERT INTO app.documents(
         org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
         uploaded_by_user_id,display_name,version_count)
       VALUES($1,$2,NULL,'personal','files',$3,$3,'lifecycle-editor.docx',3)`,
      [input.orgId, documentId, input.libraryOwnerUserId ?? input.userId],
    );
  }
  const versionBase = [
    ['1', sourceVersionId, 'upload', null, originalKey, null, 'ready'],
    [
      '2',
      resultVersionId,
      'ai_edit',
      sourceVersionId,
      resultKey,
      null,
      'ready',
    ],
    [
      '3',
      processingVersionId,
      'user_edit',
      resultVersionId,
      null,
      processingKey,
      'scanning',
    ],
  ] as const;
  for (const [
    versionNumber,
    versionId,
    origin,
    parentVersionId,
    objectKey,
    quarantineKey,
    status,
  ] of versionBase) {
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         object_key,status,created_by_user_id,origin,parent_version_id,editor_quarantine_object_key,
         ocr_state,ocr_artifact_object_id,converted_pdf_object_id,preview_state,preview_rendition_object_id)
       VALUES($1,$2::uuid,$3,$4::int,'lifecycle-editor.docx',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         128,decode($5,'hex'),$6,$7,$8,$9,$10,$11,
         CASE WHEN $2::uuid=$12::uuid THEN 'done' ELSE 'not_needed' END,
         CASE WHEN $2::uuid=$12::uuid THEN $13::uuid ELSE NULL END,
         CASE WHEN $2::uuid=$12::uuid THEN $14::uuid ELSE NULL END,
         CASE WHEN $2::uuid=$12::uuid THEN 'ready' ELSE 'not_needed' END,
         CASE WHEN $2::uuid=$12::uuid THEN $15::uuid ELSE NULL END)`,
      [
        input.orgId,
        versionId,
        documentId,
        versionNumber,
        sha256(`${documentId}:${versionNumber}`),
        objectKey,
        status,
        input.userId,
        origin,
        parentVersionId,
        quarantineKey,
        sourceVersionId,
        ocrObjectId,
        convertedObjectId,
        renditionObjectId,
      ],
    );
  }
  await pools.migrator.query(
    'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
    [input.orgId, documentId, resultVersionId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_working_drafts
       (org_id,document_id,user_id,base_version_id,object_key,size_bytes,sha256)
     VALUES($1,$2,$3,$4,$5,128,decode($6,'hex'))`,
    [
      input.orgId,
      documentId,
      input.userId,
      sourceVersionId,
      draftKey,
      sha256(`${documentId}:draft`),
    ],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_editor_locks
       (org_id,document_id,holder_user_id,lease_token,expires_at)
     VALUES($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')`,
    [input.orgId, documentId, input.userId, randomUUID()],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_vector,anchor)
     VALUES($1,$2,0,'synthetic lifecycle chunk',to_tsvector('english','synthetic lifecycle chunk'),'{"v":1}'::jsonb)`,
    [input.orgId, sourceVersionId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_version_ocr_pages(org_id,version_id,page_no,outcome,confidence)
     VALUES($1,$2,1,'text',99)`,
    [input.orgId, sourceVersionId],
  );
  if (input.runId) {
    await pools.migrator.query(
      `INSERT INTO app.document_edits(
         org_id,id,document_id,source_version_id,result_version_id,run_id,revision_anchor,status)
       VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'pending')`,
      [
        input.orgId,
        editId,
        documentId,
        sourceVersionId,
        resultVersionId,
        input.runId,
        JSON.stringify(editorAnchor),
      ],
    );
  }
  return {
    documentId,
    editId,
    sourceVersionId,
    resultVersionId,
    processingVersionId,
    keys,
    allKeys: Object.values(keys),
  };
}

async function putSeededObjects(
  storage: ReturnType<typeof storageOf>,
  keys: readonly string[],
) {
  for (const key of keys) await storage.put(key, new Uint8Array([7, 7, 7]));
}

async function cleanupDocument(
  services: FileServices,
  storage: ReturnType<typeof storageOf>,
  input: { orgId: string; userId: string; documentId: string },
) {
  const worker = new DocumentCleanupWorker(services.appUrl, storage, {
    graceMs: 24 * 60 * 60 * 1000,
  });
  try {
    const job = {
      type: 'document.cleanup.v1',
      payload: { documentId: input.documentId },
      ctx: { orgId: input.orgId, userId: input.userId },
    } as unknown as JobEnvelope;
    return await worker.advance(job);
  } finally {
    await worker.close();
  }
}

function expectExactKeys(
  actual: readonly string[],
  expected: readonly string[],
) {
  expect([...actual].sort()).toEqual([...expected].sort());
}

async function rowCounts(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    documentId: string;
    versionIds: readonly string[];
  },
) {
  const rows = await pools.migrator.query<Record<string, number>>(
    `SELECT
      (SELECT count(*)::int FROM app.document_working_drafts WHERE org_id=$1 AND document_id=$2) AS drafts,
      (SELECT count(*)::int FROM app.document_editor_locks WHERE org_id=$1 AND document_id=$2) AS locks,
      (SELECT count(*)::int FROM app.document_edits WHERE org_id=$1 AND document_id=$2) AS edits,
      (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2) AS versions,
      (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS documents,
      (SELECT count(*)::int FROM app.document_chunks WHERE org_id=$1 AND document_version_id=ANY($3::uuid[])) AS chunks,
      (SELECT count(*)::int FROM app.document_version_ocr_pages WHERE org_id=$1 AND version_id=ANY($3::uuid[])) AS ocr_pages,
      (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS deletion_work`,
    [input.orgId, input.documentId, input.versionIds],
  );
  return rows.rows[0]!;
}

test('standalone document deletion captures editor objects, converges all rows, and replays idempotently', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      runId: scenario.runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    const documents = new DocumentsService(
      database,
      new DocumentRepository(),
      undefined as never,
      undefined as never,
    );
    await documents.delete(
      { orgId: scenario.orgId, userId: scenario.users.owner, role: 'owner' },
      scenario.projectId,
      seeded.documentId,
    );
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expectExactKeys(work.rows[0]?.object_keys ?? [], seeded.allKeys);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    await expect(
      cleanupDocument(services, storage, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toEqual({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const ledger = await pools.migrator.query<{
      object_keys: string[];
      document_version_ids: string[];
      ledger_count: number;
    }>(
      `SELECT object_keys,document_version_ids,
        count(*) OVER()::int AS ledger_count
       FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]?.ledger_count).toBe(1);
    expectExactKeys(ledger.rows[0]?.object_keys ?? [], seeded.allKeys);
    expect(ledger.rows[0]?.document_version_ids ?? []).toEqual(
      expect.arrayContaining([
        seeded.sourceVersionId,
        seeded.resultVersionId,
        seeded.processingVersionId,
      ]),
    );
    const standaloneLifecycle = await pools.migrator.query<{
      running: number;
      completed: number;
    }>(
      `SELECT
        count(*) FILTER (WHERE status='running')::int AS running,
        count(*) FILTER (WHERE status='completed')::int AS completed
       FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(standaloneLifecycle.rows[0]).toEqual({ running: 0, completed: 1 });
    await expect(
      cleanupDocument(services, storage, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    const replayLedger = await pools.migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(replayLedger.rows[0]?.n).toBe(1);
  } finally {
    await database.close().catch(() => undefined);
    await storage.close();
    await pools.close();
  }
});

test('matter deletion captures editor objects before cascade and reconciliation leaves zero rows or objects', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      runId: scenario.runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) => {
        const result = await client.query<{ r: unknown }>(
          'SELECT ops.project_delete($1,$2,$3,$4) AS r',
          [scenario.orgId, scenario.users.owner, scenario.projectId, 1],
        );
        expect(result.rows[0]?.r).not.toBeNull();
      },
    );
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expectExactKeys(work.rows[0]?.object_keys ?? [], seeded.allKeys);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    const reconcile = new DocumentReconcileService(
      database,
      storage,
      { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
      services.appUrl,
    );
    await expect(reconcile.reconcile(new Date())).resolves.toMatchObject({
      deletionWork: 1,
    });
    await reconcile.close();
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toMatchObject({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const ledger = await pools.migrator.query<{ n: number; cause: string }>(
      `SELECT count(*)::int AS n,min(cause) AS cause FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(ledger.rows[0]).toEqual({ n: 1, cause: 'project_cascade' });
    const projectLifecycle = await pools.migrator.query<{
      running: number;
      completed: number;
    }>(
      `SELECT
        count(*) FILTER (WHERE status='running')::int AS running,
        count(*) FILTER (WHERE status='completed')::int AS completed
       FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(projectLifecycle.rows[0]).toEqual({ running: 0, completed: 1 });
  } finally {
    await database.close().catch(() => undefined);
    await storage.close();
    await pools.close();
  }
});

test('legal hold blocks destructive document deletion before editor rows, objects, work, or ledger change', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      runId: scenario.runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    await pools.migrator.query(
      `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES($1,$2,'document',$3,$4)`,
      [scenario.orgId, randomUUID(), seeded.documentId, scenario.users.owner],
    );
    await expect(
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId: scenario.users.owner },
        async (client) => {
          await client.query('SELECT ops.document_mark_deleted($1,$2,$3)', [
            scenario.orgId,
            scenario.users.owner,
            seeded.documentId,
          ]);
        },
      ),
    ).rejects.toMatchObject({ code: 'LGLH1' });
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toMatchObject({
      drafts: 1,
      locks: 1,
      edits: 1,
      versions: 3,
      documents: 1,
      chunks: 1,
      ocr_pages: 1,
      deletion_work: 0,
    });
    const ledger = await pools.migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expect(ledger.rows[0]?.n).toBe(0);
    for (const key of seeded.allKeys)
      expect(await storage.head(key)).not.toBeNull();

    // Lifting the hold re-admits the same ordinary document deletion lane;
    // convergence after lift is identical to an unheld standalone delete.
    await pools.migrator.query(
      `UPDATE app.legal_holds
       SET lifted_by_user_id=$3,lifted_at=clock_timestamp()
       WHERE org_id=$1 AND resource_type='document' AND resource_id=$2 AND lifted_at IS NULL`,
      [scenario.orgId, seeded.documentId, scenario.users.owner],
    );
    const documents = new DocumentsService(
      database,
      new DocumentRepository(),
      undefined as never,
      undefined as never,
    );
    await documents.delete(
      { orgId: scenario.orgId, userId: scenario.users.owner, role: 'owner' },
      scenario.projectId,
      seeded.documentId,
    );
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    await expect(
      cleanupDocument(services, storage, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toMatchObject({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const postLift = await pools.migrator.query<{
      ledger_rows: number;
      running: number;
      completed: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM ops.deletion_ledger
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2) AS ledger_rows,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2 AND status='running') AS running,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2 AND status='completed') AS completed`,
      [scenario.orgId, seeded.documentId],
    );
    expect(postLift.rows[0]).toEqual({
      ledger_rows: 1,
      running: 0,
      completed: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await storage.close();
    await pools.close();
  }
});

async function seedBareAiRun(
  pools: ReturnType<typeof createPlatformPools>,
  input: { orgId: string; userId: string },
) {
  const runId = randomUUID();
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.user_id',$1,true)`, [
      input.userId,
    ]);
    await client.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at)
       VALUES ($1,$2,$3,'test-profile',1,$4::jsonb,'synthetic/test','seed input',
         'completed',1000,1000,'done',clock_timestamp())`,
      [
        runId,
        input.orgId,
        input.userId,
        JSON.stringify({ resourceIds: [randomUUID()] }),
      ],
    );
    await client.query('COMMIT');
    return runId;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

test('organization deletion converges editor rows, objects, and ledger evidence before completion', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      runId: scenario.runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test',
      resolveKek: () => new Uint8Array(32).fill(7),
    });
    await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        await keys.getOrCreateDek(tx, scenario.orgId);
      },
    );
    const service = new OrganizationDeletionService(
      database,
      keys,
      services.queuePrefix,
      storage,
    );
    const requested = await service.request(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      { organizationName: 'F6 access team', confirmIrreversible: true },
    );
    const at = new Date('2026-12-20T12:00:00.000Z');
    await expect(service.processNext(at)).resolves.toBe(true);
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expectExactKeys(work.rows[0]?.object_keys ?? [], seeded.allKeys);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    await expect(
      cleanupDocument(services, storage, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    await pools.migrator.query(
      `UPDATE app.chat_deletion_work SET phase='complete',completed_at=clock_timestamp()
       WHERE org_id=$1`,
      [scenario.orgId],
    );
    await expect(service.processNext(at)).resolves.toBe(true);
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toEqual({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const state = await pools.migrator.query<{
      status: string;
      org_state: string;
      destroyed: boolean;
      ledger_rows: number;
    }>(
      `SELECT
        (SELECT status FROM app.organization_deletion_jobs WHERE id=$1) AS status,
        (SELECT state FROM auth.organization WHERE id=$2) AS org_state,
        (SELECT destroyed_at IS NOT NULL FROM app.organization_keys WHERE org_id=$2) AS destroyed,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$2 AND resource_type='document' AND resource_id=$3) AS ledger_rows`,
      [requested.id, scenario.orgId, seeded.documentId],
    );
    expect(state.rows[0]).toEqual({
      status: 'completed',
      org_state: 'deleted',
      destroyed: true,
      ledger_rows: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await storage.close();
    await pools.close();
  }
});

test('account deletion converges personal-library editor rows and objects through the personal organization lane', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const userId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES($1,'Delete Editor',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
      [userId, `editor-delete-${userId}@example.test`],
    );
    const org = await pools.migrator.query<{ id: string }>(
      `SELECT id FROM auth.organization WHERE personal_owner_id=$1 AND kind='personal'`,
      [userId],
    );
    const personalOrg = org.rows[0]?.id;
    expect(personalOrg).toMatch(/^[0-9a-f-]{36}$/i);
    const runId = await seedBareAiRun(pools, {
      orgId: personalOrg!,
      userId,
    });
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: personalOrg!,
      userId,
      libraryOwnerUserId: userId,
      runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    const service = new AccountDeletionService(
      database,
      services.queuePrefix,
      storage,
    );
    const requested = await service.delete(
      { orgId: personalOrg!, userId, role: 'member' },
      { confirmIrreversible: true },
    );
    const at = new Date('2026-12-20T12:00:00.000Z');
    await expect(service.processNext(at)).resolves.toBe(true);
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2`,
      [personalOrg, seeded.documentId],
    );
    expectExactKeys(work.rows[0]?.object_keys ?? [], seeded.allKeys);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [personalOrg, seeded.documentId],
    );
    await expect(
      cleanupDocument(services, storage, {
        orgId: personalOrg!,
        userId,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    await expect(
      service.processNext(new Date('2026-12-20T12:01:00.000Z')),
    ).resolves.toBe(true);
    expect(
      await rowCounts(pools, {
        orgId: personalOrg!,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toEqual({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${personalOrg}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const final = await pools.migrator.query<{
      users: number;
      personal_orgs: number;
      status: string;
      ledger_rows: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM auth.organization WHERE personal_owner_id=$1) AS personal_orgs,
        (SELECT status FROM app.account_deletion_jobs WHERE id=$2) AS status,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$3 AND resource_type='document' AND resource_id=$4) AS ledger_rows`,
      [userId, requested.id, personalOrg, seeded.documentId],
    );
    expect(final.rows[0]).toEqual({
      users: 0,
      personal_orgs: 0,
      status: 'completed',
      ledger_rows: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await storage.close();
    await pools.close();
  }
});

test('retention sweep deletion captures and converges editor rows and objects through the same document lane', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const storage = storageOf(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedEditorLifecycleDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      runId: scenario.runId,
    });
    await putSeededObjects(storage, seeded.allKeys);
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,documents_retention_days)
       VALUES($1,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET created_at=$3 WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seeded.documentId, new Date('2026-11-01T00:00:00Z')],
    );
    const sweep = async (at: Date) => {
      const client = await openBackendClient(services.appUrl);
      try {
        await client.query('SELECT set_config($1,$2,false)', [
          'app.org_id',
          scenario.orgId,
        ]);
        const result = await client.query<{ result: Record<string, unknown> }>(
          'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
          [scenario.orgId, at, 'test-prefix', 100],
        );
        return result.rows[0]?.result ?? {};
      } finally {
        await client.end().catch(() => undefined);
      }
    };
    await expect(
      sweep(new Date('2026-12-19T12:00:00.000Z')),
    ).resolves.toMatchObject({
      warningItemsCreated: 1,
      executed: 0,
    });
    await expect(
      sweep(new Date('2026-12-26T12:00:00.000Z')),
    ).resolves.toMatchObject({
      executed: 1,
      held: 0,
    });
    const work = await pools.migrator.query<{ object_keys: string[] }>(
      `SELECT object_keys FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    expectExactKeys(work.rows[0]?.object_keys ?? [], seeded.allKeys);
    await pools.migrator.query(
      `UPDATE app.document_deletion_work SET created_at=clock_timestamp()-interval '25 hours'
       WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, seeded.documentId],
    );
    await expect(
      cleanupDocument(services, storage, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        documentId: seeded.documentId,
      }),
    ).resolves.toBe('complete');
    expect(
      await rowCounts(pools, {
        orgId: scenario.orgId,
        documentId: seeded.documentId,
        versionIds: [
          seeded.sourceVersionId,
          seeded.resultVersionId,
          seeded.processingVersionId,
        ],
      }),
    ).toEqual({
      drafts: 0,
      locks: 0,
      edits: 0,
      versions: 0,
      documents: 0,
      chunks: 0,
      ocr_pages: 0,
      deletion_work: 0,
    });
    expect(
      await storage.list(`active/${scenario.orgId}/${seeded.documentId}/`),
    ).toEqual([]);
    for (const key of [seeded.keys.result, seeded.keys.processing])
      expect(await storage.head(key)).toBeNull();
    const final = await pools.migrator.query<{
      ledger_rows: number;
      running: number;
      completed: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM ops.deletion_ledger
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2) AS ledger_rows,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2 AND status='running') AS running,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2 AND status='completed') AS completed`,
      [scenario.orgId, seeded.documentId],
    );
    expect(final.rows[0]).toEqual({
      ledger_rows: 1,
      running: 0,
      completed: 1,
    });
  } finally {
    await storage.close();
    await pools.close();
  }
});
