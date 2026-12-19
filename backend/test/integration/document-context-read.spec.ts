import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { DocumentsContextProvider } from '../../src/modules/chat/documents-context.js';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';
import { CHAT_TOOLS } from '../../src/modules/chat/chat-tools.js';
import type { ReadToolDefinition } from '../../src/modules/chat/run-contracts.js';
import type { DocumentContextRead } from '../../src/modules/documents/index.js';
import {
  createProjectScenario,
  withAppTenant,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

async function seedReadyDocument(
  migrator: Queryable,
  input: {
    orgId: string;
    uploaderUserId: string;
    projectId?: string | null;
    texts: readonly string[];
  },
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'context-read.pdf',1)`,
    [input.orgId, documentId, input.projectId ?? null, input.uploaderUserId],
  );
  await migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
     VALUES ($1,$2,$3,1,'context-read.pdf','application/pdf',1024,
       decode(repeat('cd',32),'hex'),$4,'ready',$5,'ind','not_needed')`,
    [
      input.orgId,
      versionId,
      documentId,
      `active/${versionId}`,
      input.uploaderUserId,
    ],
  );
  for (const [chunkIndex, text] of input.texts.entries()) {
    await migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
       VALUES ($1,$2,$3,$4,'lexon_indonesian',
         to_tsvector('app.lexon_indonesian'::regconfig,$4),
         $5::jsonb,$6,false)`,
      [
        input.orgId,
        versionId,
        chunkIndex,
        text,
        JSON.stringify({
          pageStart: chunkIndex + 1,
          pageEnd: chunkIndex + 1,
          paragraphStart: chunkIndex * 2 + 1,
          paragraphEnd: chunkIndex * 2 + 2,
        }),
        chunkIndex + 1,
      ],
    );
  }
  return { documentId, versionId };
}

async function readContext(
  pools: ReturnType<typeof createPlatformPools>,
  actor: { orgId: string; userId: string },
  versionId: string,
  maxBytes = 10_000,
) {
  return withAppTenant(pools.app, actor, async (client) => {
    const result = await client.query<{ context: unknown }>(
      'SELECT ops.document_context_read($1,$2) AS context',
      [versionId, maxBytes],
    );
    return result.rows[0]?.context;
  });
}

test('document_context_read is a controlled definer read with exact totals, logical order, caps, and fail-closed authorization', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedReadyDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      texts: ['alpha', 'beta', 'gamma'],
    });

    const catalog = await pools.migrator.query(
      `SELECT p.proname, p.prosecdef, r.rolname AS owner
       FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       JOIN pg_roles r ON r.oid=p.proowner
       WHERE n.nspname='ops' AND p.proname='document_context_read'`,
    );
    expect(catalog.rows).toEqual([
      {
        proname: 'document_context_read',
        prosecdef: true,
        owner: 'lexon_migrator',
      },
      {
        proname: 'document_context_read',
        prosecdef: true,
        owner: 'lexon_migrator',
      },
    ]);

    const complete = (await readContext(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      seed.versionId,
    )) as DocumentContextRead;
    expect(complete).toMatchObject({
      totalBytes: 14,
      totalChunks: 3,
      returnedBytes: 14,
      returnedChunks: 3,
    });
    expect(complete.chunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 1, 2]);
    expect(complete.chunks.map((chunk) => chunk.text)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
    expect(complete.chunks[0]).toMatchObject({
      pageNo: 1,
      anchor: { pageStart: 1, pageEnd: 1, paragraphStart: 1, paragraphEnd: 2 },
      ocrLowConfidence: false,
    });

    const capped = (await readContext(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      seed.versionId,
      9,
    )) as DocumentContextRead;
    expect(capped).toMatchObject({
      totalBytes: 14,
      totalChunks: 3,
      returnedBytes: 9,
      returnedChunks: 2,
    });
    expect(capped.chunks.map((chunk) => chunk.text)).toEqual(['alpha', 'beta']);

    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      async (client) => {
        const inScope = await client.query(
          'SELECT * FROM ops.document_chunk_read($1,$2,$3)',
          [seed.versionId, 0, [seed.documentId]],
        );
        expect(inScope.rows).toHaveLength(1);
        const outOfScope = await client.query(
          'SELECT * FROM ops.document_chunk_read($1,$2,$3)',
          [seed.versionId, 0, []],
        );
        expect(outOfScope.rows).toHaveLength(0);
        const scopedContext = await client.query<{ context: unknown }>(
          'SELECT ops.document_context_read($1,$2,$3) AS context',
          [seed.versionId, 10_000, []],
        );
        expect(scopedContext.rows[0]?.context).toEqual({
          totalBytes: 0,
          totalChunks: 0,
          returnedBytes: 0,
          returnedChunks: 0,
          chunks: [],
        });
      },
    );

    for (const userId of [
      scenario.users.outsider,
      '00000000-0000-0000-0000-000000000000',
    ]) {
      const denied = await readContext(
        pools,
        { orgId: scenario.orgId, userId },
        seed.versionId,
      );
      expect(denied).toEqual({
        totalBytes: 0,
        totalChunks: 0,
        returnedBytes: 0,
        returnedChunks: 0,
        chunks: [],
      });
    }
  } finally {
    await pools.close();
  }
});

test('document_context_read orders OCR slots by anchor geometry rather than insertion indexes', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedReadyDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      texts: ['alpha', 'beta', 'gamma'],
    });
    // Incremental OCR can commit page 3 before page 2. Swap the durable slot
    // indexes without swapping anchors: chunk_index is identity, not logical
    // reading order.
    await pools.migrator.query(
      `UPDATE app.document_chunks SET chunk_index=-1
         WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=1`,
      [scenario.orgId, seed.versionId],
    );
    await pools.migrator.query(
      `UPDATE app.document_chunks SET chunk_index=1
         WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=2`,
      [scenario.orgId, seed.versionId],
    );
    await pools.migrator.query(
      `UPDATE app.document_chunks SET chunk_index=2
         WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=-1`,
      [scenario.orgId, seed.versionId],
    );

    const actor = { orgId: scenario.orgId, userId: scenario.users.viewer };
    const read = (await readContext(
      pools,
      actor,
      seed.versionId,
    )) as DocumentContextRead;
    expect(read.chunks.map((chunk) => chunk.text)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
    expect(read.chunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 2, 1]);

    await withAppTenant(pools.app, actor, async (client) => {
      const scoped = await client.query<{ context: DocumentContextRead }>(
        'SELECT ops.document_context_read($1,$2,$3) AS context',
        [seed.versionId, 10_000, [seed.documentId]],
      );
      expect(scoped.rows[0]?.context.chunks.map((chunk) => chunk.text)).toEqual(
        ['alpha', 'beta', 'gamma'],
      );
    });
  } finally {
    await pools.close();
  }
});

function tenantDatabase(services: {
  appUrl: string;
  migratorUrl: string;
}): TenantDatabase {
  return new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5_000,
  });
}

function tool(id: string): ReadToolDefinition {
  const found = CHAT_TOOLS.find((candidate) => candidate.id === id);
  if (!found || found.kind !== 'read') throw new Error(`${id} unavailable`);
  return found;
}

function toolContext(tenant: unknown, userId: string, orgId: string) {
  return {
    actor: { orgId, userId },
    runId: randomUUID(),
    operationId: randomUUID(),
    signal: new AbortController().signal,
    tenant,
  } as never;
}

test('search_documents and read_chunk execute end-to-end through controlled retrieval functions', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = tenantDatabase(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedReadyDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      texts: [
        'Dalam pasal 12 ayat 1 diatur pembayaran termin.',
        'Tetangga berikutnya menjelaskan jadwal pembayaran.',
      ],
    });
    const actor = { orgId: scenario.orgId, userId: scenario.users.viewer };

    const search = await database.withTenant(actor, (tx) =>
      tool('search_documents').execute(
        { query: 'pasal 12', scope: 'document', documentId: seed.documentId },
        toolContext(tx, actor.userId, actor.orgId),
      ),
    );
    expect(search).toMatchObject({
      status: 'ok',
      coverage: {
        total: 1,
        indexed: 1,
        pending: 0,
        failed: 0,
        ocrIncomplete: 0,
      },
      matches: [
        {
          chunkRef: { documentVersionId: seed.versionId, chunkIndex: 0 },
          documentId: seed.documentId,
          pageNo: 1,
          pageStart: 1,
          paragraphStart: 1,
        },
      ],
    });
    expect(JSON.stringify(search)).not.toContain('rrfScore');

    const read = await database.withTenant(actor, (tx) =>
      tool('read_chunk').execute(
        {
          chunkRef: { documentVersionId: seed.versionId, chunkIndex: 0 },
          includeNeighbors: true,
        },
        toolContext(tx, actor.userId, actor.orgId),
      ),
    );
    expect(read).toMatchObject({
      status: 'ok',
      chunk: {
        chunkRef: { documentVersionId: seed.versionId, chunkIndex: 0 },
        text: 'Dalam pasal 12 ayat 1 diatur pembayaran termin.',
      },
      neighbors: {
        after: {
          chunkRef: { documentVersionId: seed.versionId, chunkIndex: 1 },
          text: 'Tetangga berikutnya menjelaskan jadwal pembayaran.',
        },
      },
    });

    const outsider = { orgId: scenario.orgId, userId: scenario.users.outsider };
    const deniedSearch = await database.withTenant(outsider, (tx) =>
      tool('search_documents').execute(
        { query: 'pasal 12', scope: 'document', documentId: seed.documentId },
        toolContext(tx, outsider.userId, outsider.orgId),
      ),
    );
    expect(deniedSearch).toMatchObject({
      status: 'ok',
      matches: [],
      coverage: {
        total: 0,
        indexed: 0,
        pending: 0,
        failed: 0,
        ocrIncomplete: 0,
      },
    });
    const deniedRead = await database.withTenant(outsider, (tx) =>
      tool('read_chunk').execute(
        {
          chunkRef: { documentVersionId: seed.versionId, chunkIndex: 0 },
          includeNeighbors: true,
        },
        toolContext(tx, outsider.userId, outsider.orgId),
      ),
    );
    expect(deniedRead).toEqual({ status: 'not_found' });
  } finally {
    await database.close();
    await pools.close();
  }
});

test('DocumentsContextProvider injects one complete visible document and falls back for invisible input', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = tenantDatabase(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedReadyDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      texts: ['alpha context', 'beta context'],
    });
    const provider = new DocumentsContextProvider(database);
    const actor = { orgId: scenario.orgId, userId: scenario.users.viewer };
    const pieces = await provider.collect({
      actor: actor as never,
      runId: randomUUID(),
      input: {
        prompt: 'Answer from the selected document.',
        documentVersionIds: [seed.versionId],
      },
      budget: CHAT_PROFILES.chat.contextBudgets.documents!,
    });

    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.label).toBe(`selected document ${seed.versionId}`);
    expect(pieces[0]!.text).toContain(
      '[document-chunk chunkIndex="0" pageStart="1"',
    );
    expect(pieces[0]!.text).toContain('alpha context');
    expect(pieces[0]!.text).toContain('[document-chunk chunkIndex="1"');
    expect(pieces[0]!.text).toContain('beta context');

    const outsiderPieces = await provider.collect({
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.outsider,
      } as never,
      runId: randomUUID(),
      input: {
        prompt: 'Answer from the selected document.',
        documentVersionIds: [seed.versionId],
      },
      budget: CHAT_PROFILES.chat.contextBudgets.documents!,
    });
    expect(outsiderPieces).toEqual([]);
  } finally {
    await database.close();
    await pools.close();
  }
});
