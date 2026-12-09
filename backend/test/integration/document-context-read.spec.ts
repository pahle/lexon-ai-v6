import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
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
    ]);

    const complete = (await readContext(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      seed.versionId,
    )) as Record<string, any>;
    expect(complete).toMatchObject({
      totalBytes: 14,
      totalChunks: 3,
      returnedBytes: 14,
      returnedChunks: 3,
    });
    expect(complete.chunks.map((chunk: any) => chunk.chunkIndex)).toEqual([
      0, 1, 2,
    ]);
    expect(complete.chunks.map((chunk: any) => chunk.text)).toEqual([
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
    )) as Record<string, any>;
    expect(capped).toMatchObject({
      totalBytes: 14,
      totalChunks: 3,
      returnedBytes: 9,
      returnedChunks: 2,
    });
    expect(capped.chunks.map((chunk: any) => chunk.text)).toEqual([
      'alpha',
      'beta',
    ]);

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
