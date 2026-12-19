import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { DocumentToolListItemSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { CHAT_TOOLS } from '../../src/modules/chat/chat-tools.js';
import type { ReadToolDefinition } from '../../src/modules/chat/run-contracts.js';
import {
  createProjectScenario,
  withAppTenant,
  withAppTenantSession,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

interface SeedDocumentInput {
  orgId: string;
  uploaderUserId: string;
  projectId?: string | null;
  libraryScope?: 'personal' | 'firm' | null;
  libraryOwnerUserId?: string | null;
  displayName?: string;
  status?: string;
  mediaType?: string;
  pageCount?: number | null;
  versionCount?: number;
  currentVersionNumber?: number | null;
  chunks?: readonly string[];
}

async function seedDocument(
  migrator: Queryable,
  input: SeedDocumentInput,
): Promise<{
  documentId: string;
  versionIds: string[];
  currentVersionId: string | null;
}> {
  const documentId = randomUUID();
  const versionCount = input.versionCount ?? 1;
  const versionIds = Array.from({ length: versionCount }, () => randomUUID());
  const projectId = input.projectId ?? null;
  const libraryScope = input.libraryScope ?? null;
  const libraryKind = libraryScope ? 'files' : null;
  const libraryOwnerUserId =
    libraryScope === 'personal'
      ? (input.libraryOwnerUserId ?? input.uploaderUserId)
      : null;
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      input.orgId,
      documentId,
      projectId,
      libraryScope,
      libraryKind,
      libraryOwnerUserId,
      input.uploaderUserId,
      input.displayName ?? 'read-tool.pdf',
      versionCount,
    ],
  );
  for (const [index, versionId] of versionIds.entries()) {
    const versionNumber = index + 1;
    const status =
      input.currentVersionNumber === null
        ? 'extracting'
        : versionNumber === versionCount
          ? (input.status ?? 'ready')
          : 'ready';
    await migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state,page_count)
       VALUES ($1,$2,$3,$4,$5,$9,1024,
         decode(repeat('ab',32),'hex'),$6,$7,$8,'ind','not_needed',$10)`,
      [
        input.orgId,
        versionId,
        documentId,
        versionNumber,
        input.displayName ?? 'read-tool.pdf',
        status === 'ready' ? `active/${versionId}` : null,
        status,
        input.uploaderUserId,
        input.mediaType ?? 'application/pdf',
        input.pageCount === undefined ? 3 : input.pageCount,
      ],
    );
    if (index === versionCount - 1) {
      for (const [chunkIndex, text] of (input.chunks ?? []).entries())
        await migrator.query(
          `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
           VALUES ($1,$2,$3,$4,'lexon_indonesian',
             to_tsvector('app.lexon_indonesian',$4),$5::jsonb,$6,false)`,
          [
            input.orgId,
            versionId,
            chunkIndex,
            text,
            JSON.stringify({
              pageStart: chunkIndex + 1,
              pageEnd: chunkIndex + 1,
            }),
            chunkIndex + 1,
          ],
        );
    }
  }
  const currentVersionNumber =
    input.currentVersionNumber === undefined
      ? versionCount
      : input.currentVersionNumber;
  const currentVersionId =
    currentVersionNumber === null ? null : versionIds[currentVersionNumber - 1]!;
  if (currentVersionId)
    await migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [input.orgId, documentId, currentVersionId],
    );
  return { documentId, versionIds, currentVersionId };
}

async function insertChunk(
  migrator: Queryable,
  input: {
    orgId: string;
    versionId: string;
    chunkIndex: number;
    text: string;
    pageStart?: number | null;
    paragraphStart?: number | null;
    charStart?: number | null;
  },
) {
  await migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
     VALUES ($1,$2,$3,$4,'lexon_indonesian',
       to_tsvector('app.lexon_indonesian',$4),$5::jsonb,$6,false)`,
    [
      input.orgId,
      input.versionId,
      input.chunkIndex,
      input.text,
      JSON.stringify({
        ...(input.pageStart ? { pageStart: input.pageStart, pageEnd: input.pageStart } : {}),
        ...(input.paragraphStart
          ? { paragraphStart: input.paragraphStart, paragraphEnd: input.paragraphStart }
          : {}),
        ...(input.charStart !== null && input.charStart !== undefined
          ? { charStart: input.charStart, charEnd: input.charStart + input.text.length }
          : {}),
      }),
      input.pageStart ?? null,
    ],
  );
}

async function listSql(
  pools: ReturnType<typeof createPlatformPools>,
  actor: { orgId: string; userId: string },
  matterId: string | null,
  attachedVersionIds: readonly string[] = [],
  documentIds: readonly string[] | null = null,
) {
  return withAppTenant(pools.app, actor, async (client) => {
    const result = await client.query<{ result: unknown }>(
      'SELECT ops.document_tool_list($1,$2,$3) AS result',
      [matterId, attachedVersionIds, documentIds],
    );
    return result.rows[0]!.result as Array<Record<string, unknown>>;
  });
}

test('document read list returns only current versions in the authoritative matter scope', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const current = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'current.pdf',
      versionCount: 2,
      chunks: ['isi versi dua'],
    });
    const otherMatter = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Other matter','F6-002','litigation')`,
      [otherMatter, scenario.orgId, scenario.users.owner],
    );
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: otherMatter,
      displayName: 'cross-matter.pdf',
    });

    const rows = await listSql(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      scenario.projectId,
    );
    const row = rows.find((candidate) => candidate.documentId === current.documentId);
    expect(row).toMatchObject({
      documentId: current.documentId,
      currentDocumentVersionId: current.versionIds[1],
      versionNumber: 2,
      displayName: 'current.pdf',
      mediaType: 'application/pdf',
      status: 'ready',
      reasonCode: null,
      ocrState: 'not_needed',
      containerKind: 'matter',
    });
    expect(DocumentToolListItemSchema.safeParse(row).success).toBe(true);
    expect(rows.map((candidate) => candidate.documentId)).not.toContainEqual(
      expect.stringMatching(/cross/),
    );
    expect(rows).toHaveLength(1);
  } finally {
    await pools.close();
  }
});

test('document read list hides personal-library and unauthorized rows without existence leakage', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const colleaguePersonal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      libraryScope: 'personal',
      displayName: 'colleague-personal.pdf',
    });
    const ownPersonal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.viewer,
      libraryScope: 'personal',
      displayName: 'own-personal.pdf',
    });
    const rows = await listSql(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      null,
      [colleaguePersonal.currentVersionId!, ownPersonal.currentVersionId!],
    );
    expect(rows.map((row) => row.documentId)).toEqual([ownPersonal.documentId]);
    expect(rows[0]).toMatchObject({ containerKind: 'personal_library' });
    expect(DocumentToolListItemSchema.safeParse(rows[0]).success).toBe(true);
  } finally {
    await pools.close();
  }
});

test('list_documents executor derives matter scope from run context and returns contract rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'executor-scope.pdf',
    });
    const tool = CHAT_TOOLS.find((candidate) => candidate.id === 'list_documents');
    expect(tool, 'list_documents must be registered').toBeDefined();
    const result = await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      (tenant) =>
        (tool as ReadToolDefinition).execute(
          {},
          {
            actor: { orgId: scenario.orgId, userId: scenario.users.owner },
            runId: scenario.runId,
            operationId: randomUUID(),
            signal: new AbortController().signal,
            tenant,
          } as never,
        ),
    );
    expect(result).toMatchObject({ status: 'ok' });
    expect((result as { documents: unknown[] }).documents).toEqual([
      expect.objectContaining({
        documentId: seeded.documentId,
        currentDocumentVersionId: seeded.currentVersionId,
        displayName: 'executor-scope.pdf',
        containerKind: 'matter',
      }),
    ]);
  } finally {
    await pools.close();
  }
});



test('list and read include composer uploads from the current and earlier turns of a standalone chat', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const priorDocument = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      libraryScope: 'personal',
      displayName: 'prior-upload.pdf',
      chunks: ['jawaban dari lampiran sebelumnya'],
    });
    const currentDocument = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      libraryScope: 'personal',
      displayName: 'current-upload.pdf',
      chunks: ['current upload content'],
    });
    const priorReference = await seedCompletedUploadReference(pools, {
      orgId: scenario.orgId,
      ownerUserId: scenario.users.owner,
      documentId: priorDocument.documentId,
      versionId: priorDocument.currentVersionId!,
      displayName: 'prior-upload.pdf',
    });
    const currentReference = await seedCompletedUploadReference(pools, {
      orgId: scenario.orgId,
      ownerUserId: scenario.users.owner,
      documentId: currentDocument.documentId,
      versionId: currentDocument.currentVersionId!,
      displayName: 'current-upload.pdf',
    });
    await seedChatRun(pools, scenario, {
      runId: randomUUID(),
      chatId: scenario.standaloneChatId,
      resolvedConfig: {
        resourceIds: [scenario.standaloneChatId],
        documentUploads: [priorReference],
      },
    });
    // This follow-up turn carries only the new upload reference. The earlier
    // turn's upload must still be in scope, and neither reference carries a
    // materialized version id in the JSON the client originally supplied. It
    // needs its own standalone-bound run: the write fence correctly forbids
    // rebinding the fixture's project-chat run to another chat.
    const currentRunId = randomUUID();
    await seedChatRun(pools, scenario, {
      runId: currentRunId,
      chatId: scenario.standaloneChatId,
      resolvedConfig: {
        resourceIds: [scenario.standaloneChatId],
        documentUploads: [currentReference],
      },
    });

    const listed = (await executeTool(
      pools,
      scenario,
      'list_documents',
      {},
      scenario.users.owner,
      { runId: currentRunId },
    )) as {
      documents: Array<{ documentId: string; displayName: string }>;
    };
    expect(listed.documents.map((document) => document.documentId).sort()).toEqual(
      [currentDocument.documentId, priorDocument.documentId].sort(),
    );

    const read = (await executeTool(
      pools,
      scenario,
      'read_documents',
      { documents: [{ documentVersionId: priorDocument.currentVersionId }] },
      scenario.users.owner,
      { runId: currentRunId },
    )) as DocumentToolPayload;
    expect(read.status).toBe('ok');
    expect(read.documents[0]?.segments[0]?.text).toContain(
      'jawaban dari lampiran sebelumnya',
    );
  } finally {
    await pools.close();
  }
});


type DocumentToolPayload = {
  status: string;
  documents: Array<{
    positionKind: string;
    segments: Array<{
      chunkRef: { documentVersionId: string; chunkIndex: number };
      pageStart: number | null;
      paragraphStart?: number | null;
      text: string;
    }>;
    rangeLabel: string;
    continuation: {
      token: string;
      positionKind: string;
      page: number | null;
      chunkIndex: number | null;
    } | null;
    [key: string]: unknown;
  }>;
  unavailable: Array<{ documentVersionId: string; reason: string }>;
  matches: Array<{
    chunkRef?: { documentVersionId: string; chunkIndex: number };
    chunkIndex: number;
    pageStart: number | null;
    pageEnd: number | null;
    excerpt: string;
    [key: string]: unknown;
  }>;
  error?: { kind: string };
  [key: string]: unknown;
};

async function updateRunConfig(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
  config: unknown,
) {
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id',$1,true)", [scenario.orgId]);
    await client.query("SELECT set_config('app.user_id',$1,true)", [scenario.users.owner]);
    await client.query('UPDATE app.ai_runs SET resolved_config=$3 WHERE org_id=$1 AND id=$2', [
      scenario.orgId,
      scenario.runId,
      JSON.stringify(config),
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function seedChatRun(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
  input: { runId: string; chatId: string; resolvedConfig: unknown },
) {
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id',$1,true)", [scenario.orgId]);
    await client.query("SELECT set_config('app.user_id',$1,true)", [scenario.users.owner]);
    await client.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at)
       VALUES ($1,$2,$3,'test-profile',1,$4::jsonb,'synthetic/test','prior turn',
         'completed',1000,1000,'done',clock_timestamp())`,
      [input.runId, scenario.orgId, scenario.users.owner, JSON.stringify(input.resolvedConfig)],
    );
    await client.query(
      'INSERT INTO app.chat_runs(org_id,chat_id,run_id,kind) VALUES ($1,$2,$3,$4)',
      [scenario.orgId, input.chatId, input.runId, 'answer'],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function seedCompletedUploadReference(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    ownerUserId: string;
    documentId: string;
    versionId: string;
    displayName: string;
  },
) {
  const uploadSessionId = randomUUID();
  const fileId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.document_upload_sessions
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,folder_id,
        owner_user_id,state,file_count,total_bytes,expires_at)
     VALUES ($1,$2,NULL,'personal','files',$3,NULL,$3,'completed',1,1024,clock_timestamp()+interval '1 hour')`,
    [input.orgId, uploadSessionId, input.ownerUserId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_upload_session_files
       (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,state,
        resulting_document_id,resulting_version_id)
     VALUES ($1,$2,$3,$4,'application/pdf',1024,decode(repeat('cd',32),'hex'),'completed',$5,$6)`,
    [
      input.orgId,
      uploadSessionId,
      fileId,
      input.displayName,
      input.documentId,
      input.versionId,
    ],
  );
  return {
    uploadSessionId,
    fileId,
    displayName: input.displayName,
    mediaType: 'application/pdf',
    state: 'processing',
  };
}

async function executeTool(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
  toolId: string,
  input: unknown,
  userId = scenario.users.owner,
  contextExtras: Record<string, unknown> = {},
) {
  const tool = CHAT_TOOLS.find((candidate) => candidate.id === toolId);
  expect(tool, `${toolId} must be registered`).toBeDefined();
  return withAppTenantSession(pools.app, { orgId: scenario.orgId, userId }, (tenant) =>
    (tool as ReadToolDefinition).execute(input, {
      actor: { orgId: scenario.orgId, userId },
      runId: scenario.runId,
      operationId: randomUUID(),
      signal: new AbortController().signal,
      tenant,
      ...contextExtras,
    } as never),
  );
}

test('read_documents returns ordered citable segments in logical order and sizes output from the remaining run budget', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [],
    });
    await insertChunk(pools.migrator, {
      orgId: scenario.orgId,
      versionId: seeded.currentVersionId!,
      chunkIndex: 7,
      pageStart: 1,
      charStart: 1,
      text: 'logical-first-' + 'x'.repeat(6_000),
    });
    await insertChunk(pools.migrator, {
      orgId: scenario.orgId,
      versionId: seeded.currentVersionId!,
      chunkIndex: 2,
      pageStart: 1,
      charStart: 7_000,
      text: 'logical-same-page-' + 'y'.repeat(6_000),
    });
    await insertChunk(pools.migrator, {
      orgId: scenario.orgId,
      versionId: seeded.currentVersionId!,
      chunkIndex: 5,
      pageStart: 2,
      text: 'logical-second-page-' + 'z'.repeat(6_000),
    });
    await updateRunConfig(pools, scenario, {
      resourceIds: [scenario.projectChatId],
      documentVersionIds: [seeded.currentVersionId],
    });
    const first = (await executeTool(
      pools,
      scenario,
      'read_documents',
      { documents: [{ documentVersionId: seeded.currentVersionId }] },
      scenario.users.owner,
      { remainingBudgetTokens: 2_500 },
    )) as DocumentToolPayload;
    expect(first.status).toBe('ok');
    expect(Buffer.byteLength(JSON.stringify(first), 'utf8')).toBeLessThanOrEqual(10_000);
    expect(first.documents).toHaveLength(1);
    const firstPage = first.documents[0]!;
    expect(firstPage).not.toHaveProperty('text');
    expect(firstPage.segments[0]?.chunkRef).toEqual({
      documentVersionId: seeded.currentVersionId,
      chunkIndex: 7,
    });
    expect(firstPage.segments[0]?.pageStart).toBe(1);
    expect(firstPage.segments[0]?.text).toContain('logical-first-');
    expect(firstPage.segments[1]?.chunkRef.chunkIndex).toBe(2);
    expect(firstPage.segments.at(-1)?.text).not.toContain('logical-second-page-');
    // The continuation points inside the second page-one chunk, so it must not
    // use the old current-page-plus-one approximation.
    expect(firstPage.continuation).toMatchObject({ positionKind: 'page', page: 1 });

    const second = (await executeTool(
      pools,
      scenario,
      'read_documents',
      {
        documents: [
          {
            documentVersionId: seeded.currentVersionId,
            continuationToken: firstPage.continuation!.token,
          },
        ],
      },
      scenario.users.owner,
      { remainingBudgetTokens: 24_576 },
    )) as DocumentToolPayload;
    expect(second.status).toBe('ok');
    expect(second.documents[0]!.segments[0]?.chunkRef.chunkIndex).toBe(2);
    expect(second.documents[0]!.segments[0]!.text).not.toContain('logical-first-');
  } finally {
    await pools.close();
  }
});

test('read_documents enforces read-once per run unless a continuation token is supplied', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: ['short complete document text'],
    });
    await updateRunConfig(pools, scenario, {
      resourceIds: [scenario.projectChatId],
      documentVersionIds: [seeded.currentVersionId],
    });
    const first = (await executeTool(pools, scenario, 'read_documents', {
      documents: [{ documentVersionId: seeded.currentVersionId }],
    })) as DocumentToolPayload;
    expect(first.status).toBe('ok');
    expect(first.documents[0]!.continuation).toBeNull();
    const readOperationId = randomUUID();
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) => {
        await client.query(
          `INSERT INTO app.ai_operations(id,org_id,run_id,step_id,call_occurrence,tool_name,
             tool_version,idempotency_mode,args,args_hash,snapshot_hash,approval_required,
             status,result,completed_at)
           VALUES ($1,$2,$3,$4,1,'read_documents',1,'read',$5::jsonb,
             'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
             'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
             false,'succeeded',$6::jsonb,clock_timestamp())`,
          [
            readOperationId,
            scenario.orgId,
            scenario.runId,
            scenario.stepId,
            JSON.stringify({ documents: [{ documentVersionId: seeded.currentVersionId }] }),
            JSON.stringify({
              status: 'ok',
              documents: [{ documentVersionId: seeded.currentVersionId }],
              unavailable: [],
            }),
          ],
        );
      },
    );
    const repeat = (await executeTool(pools, scenario, 'read_documents', {
      documents: [{ documentVersionId: seeded.currentVersionId }],
    })) as DocumentToolPayload;
    expect(repeat.status).toBe('error');
    expect(repeat.documents).toEqual([]);
    expect(repeat.unavailable).toEqual([
      { documentVersionId: seeded.currentVersionId, reason: 'already_read' },
    ]);
  } finally {
    await pools.close();
  }
});

test('read_documents uses chunk continuation for DOCX and rejects malformed tokens fail-closed', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pageCount: null,
      chunks: Array.from({ length: 5 }, (_, index) => `docx-${index}-` + 'y'.repeat(8_900)),
    });
    await updateRunConfig(pools, scenario, { resourceIds: [scenario.projectChatId], documentVersionIds: [seeded.currentVersionId] });
    const result = (await executeTool(pools, scenario, 'read_documents', {
      documents: [{ documentVersionId: seeded.currentVersionId }],
    })) as DocumentToolPayload;
    expect(result.status).toBe('ok');
    expect(result.documents[0]!.positionKind).toBe('chunk');
    expect(result.documents[0]!.continuation).toMatchObject({ positionKind: 'chunk', chunkIndex: expect.any(Number) });

    const malformed = (await executeTool(pools, scenario, 'read_documents', {
      documents: [{ documentVersionId: seeded.currentVersionId, continuationToken: 'not-a-token' }],
    })) as DocumentToolPayload;
    expect(malformed).toMatchObject({ status: 'error', documents: [], error: { kind: 'invalid_continuation' } });
  } finally {
    await pools.close();
  }
});

test('read_documents refuses superseded versions distinctly and hides invisible versions as not found', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const superseded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      versionCount: 2,
      chunks: ['current text'],
    });
    const personal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.editor,
      libraryScope: 'personal',
      chunks: ['private text'],
    });
    await updateRunConfig(pools, scenario, { resourceIds: [scenario.projectChatId], documentVersionIds: [superseded.versionIds[0], personal.currentVersionId] });
    const result = (await executeTool(pools, scenario, 'read_documents', {
      documents: [
        { documentVersionId: superseded.versionIds[0]! },
        { documentVersionId: personal.currentVersionId! },
      ],
    })) as DocumentToolPayload;
    expect(result.status).toBe('error');
    expect(result.unavailable).toEqual([
      { documentVersionId: superseded.versionIds[0], reason: 'not_current_version' },
      { documentVersionId: personal.currentVersionId, reason: 'not_found' },
    ]);
  } finally {
    await pools.close();
  }
});

test('search_documents defaults to the run scope instead of every accessible matter', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const phrase = 'klausuldebitorunik';
    const inMatter = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'in-matter.pdf',
      chunks: [`${phrase} dalam matter ini`],
    });
    const otherMatter = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Other searchable matter','F6-003','litigation')`,
      [otherMatter, scenario.orgId, scenario.users.owner],
    );
    const outsideMatter = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: otherMatter,
      displayName: 'other-matter.pdf',
      chunks: [`${phrase} dalam matter lain`],
    });
    const attached = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      libraryScope: 'personal',
      displayName: 'attached.pdf',
      chunks: [`${phrase} dalam lampiran`],
    });
    await updateRunConfig(pools, scenario, {
      resourceIds: [scenario.projectChatId],
      documentVersionIds: [attached.currentVersionId],
    });
    const result = (await executeTool(pools, scenario, 'search_documents', {
      query: phrase,
    })) as {
      status: string;
      matches: Array<{ citation: { documentId: string } }>;
    };
    expect(result.status).toBe('ok');
    expect(result.matches.map((match) => match.citation.documentId).sort()).toEqual(
      [inMatter.documentId, attached.documentId].sort(),
    );
    expect(result.matches.map((match) => match.citation.documentId)).not.toContain(
      outsideMatter.documentId,
    );
  } finally {
    await pools.close();
  }
});

test('find_in_document matches normalized phrases with stable anchors and bounded match count', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [
        'Preamble PASAL    12\nAYAT 1 mengatur pembayaran.',
        'pasal 12   ayat 1 pertama di sini. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. isi pemisah. pasal 12 ayat 1 kedua dalam chunk sama.',
        'pasal 12 ayat 1 ketiga.',
      ],
    });
    await updateRunConfig(pools, scenario, {
      resourceIds: [scenario.projectChatId],
      documentVersionIds: [seeded.currentVersionId],
    });
    const result = (await executeTool(pools, scenario, 'find_in_document', {
      documentVersionId: seeded.currentVersionId,
      phrase: 'pasal 12 ayat 1',
      maxMatches: 3,
    })) as DocumentToolPayload;
    expect(result).toMatchObject({
      status: 'ok',
      documentId: seeded.documentId,
      documentVersionId: seeded.currentVersionId,
      displayName: 'read-tool.pdf',
      phrase: 'pasal 12 ayat 1',
    });
    expect(result.matches).toHaveLength(3);
    expect(result.matches[0]).toMatchObject({
      chunkRef: { documentVersionId: seeded.currentVersionId, chunkIndex: 0 },
      chunkIndex: 0,
      pageStart: 1,
      pageEnd: 1,
    });
    // Excerpts preserve the document's capitalization while matching is
    // case-insensitive and whitespace-normalized.
    expect(result.matches[0]!.excerpt).toContain('PASAL 12 AYAT 1');
    expect(result.matches[1]!.chunkIndex).toBe(1);
    expect(result.matches[2]!.chunkIndex).toBe(1);
    expect(result.matches[2]!.excerpt).not.toBe(result.matches[1]!.excerpt);
  } finally {
    await pools.close();
  }
});

test('find_in_document never leaks matches from superseded or invisible versions', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const versions = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      versionCount: 2,
      chunks: ['current version without target'],
    });
    // Put the phrase only in the superseded first version.
    await pools.migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor)
       VALUES ($1,$2,0,'superseded secret phrase','lexon_indonesian',to_tsvector('app.lexon_indonesian','superseded secret phrase'),'{}')`,
      [scenario.orgId, versions.versionIds[0]],
    );
    const personal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.editor,
      libraryScope: 'personal',
      chunks: ['secret phrase in private document'],
    });
    await updateRunConfig(pools, scenario, {
      resourceIds: [scenario.projectChatId],
      documentVersionIds: [versions.currentVersionId, personal.currentVersionId],
    });
    const current = (await executeTool(pools, scenario, 'find_in_document', {
      documentVersionId: versions.currentVersionId,
      phrase: 'secret phrase',
    })) as DocumentToolPayload;
    expect(current.status).toBe('ok');
    expect(current.matches).toEqual([]);
    const invisible = (await executeTool(pools, scenario, 'find_in_document', {
      documentVersionId: personal.currentVersionId,
      phrase: 'secret phrase',
    })) as DocumentToolPayload;
    expect(invisible).toMatchObject({ status: 'error', error: { kind: 'not_found' }, matches: [] });
    expect(JSON.stringify(invisible)).not.toContain('private document');
  } finally {
    await pools.close();
  }
});
