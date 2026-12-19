import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
} from '../../src/infrastructure/db/testing/project-fixture.js';

/** Worker-primitive invocation lane: OCR integration runs in the machine
 * context (org GUC set, user GUC empty), not inside a user request. */
async function callPrimitive<T>(
  pools: { app: import('pg').Pool },
  orgId: string,
  sql: string,
  params: unknown[],
): Promise<T> {
  return withAppTenant(
    pools.app,
    { orgId, userId: null as unknown as string },
    async (client) => {
      await client.query("SELECT set_config('app.user_id','',true)");
      const rows = (await client.query<{ result: T }>(sql, params)).rows;
      return rows[0]!.result;
    },
  );
}

async function integrateBatch(
  pools: ReturnType<typeof createPlatformPools>,
  orgId: string,
  versionId: string,
  pages: Array<{ page: number; outcome: string; confidence: number }>,
  chunks: Array<{ page: number; text: string; anchor: unknown }>,
): Promise<void> {
  const result = await callPrimitive<{
    integrated: boolean;
    chunksWritten: number;
  }>(
    pools,
    orgId,
    'SELECT ops.document_ocr_integrate($1,$2,$3::jsonb,$4::jsonb,$5,$6) AS result',
    [
      orgId,
      versionId,
      JSON.stringify(pages),
      JSON.stringify(chunks),
      null,
      null,
    ],
  );
  expect(result.integrated).toBe(true);
  expect(result.chunksWritten).toBe(chunks.length);
}

// C1 items 7-8: OCR replacement is allowed to change OCR text, never the
// stable (version, chunk_index) identity a citation already carries. The
// regression shape is incremental OCR: a later page batch sits above the
// first batch, so naive max+1 replacement moves the first batch on rerun.
test('OCR re-enrichment preserves cited pipeline and OCR chunk identities', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'stable-slots.pdf',1)`,
      [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES ($1,$2,$3,1,'stable-slots.pdf','application/pdf',128,
         decode(repeat('ab',32),'hex'),'active/x','ready',$4)`,
      [scenario.orgId, versionId, documentId, scenario.users.owner],
    );
    const pipelineAnchor = {
      versionId,
      pageStart: 1,
      pageEnd: 1,
      charStart: 0,
      charEnd: 15,
      bbox: null,
      paragraphStart: null,
      paragraphEnd: null,
    };
    await pools.migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no)
       VALUES ($1,$2,0,'digital page text','english',
         to_tsvector('english','digital page text'),$3::jsonb,NULL)`,
      [scenario.orgId, versionId, JSON.stringify(pipelineAnchor)],
    );

    const readChunk = async (chunkIndex: number) =>
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId: scenario.users.owner },
        async (client) =>
          (
            await client.query<{
              text: string;
              anchor: unknown;
              chunk_index: number;
            }>(
              'SELECT text,anchor,chunk_index FROM ops.document_chunk_read($1,$2)',
              [versionId, chunkIndex],
            )
          ).rows[0] ?? null,
      );
    const preOcrCitation = await readChunk(0);
    expect(preOcrCitation?.anchor).toEqual(pipelineAnchor);

    const page2Chunks = [
      {
        page: 2,
        text: 'scan page two first chunk',
        anchor: { versionId, pageStart: 2, pageEnd: 2 },
      },
      {
        page: 2,
        text: 'scan page two second chunk',
        anchor: { versionId, pageStart: 2, pageEnd: 2 },
      },
    ];
    await integrateBatch(
      pools,
      scenario.orgId,
      versionId,
      [{ page: 2, outcome: 'text', confidence: 90 }],
      page2Chunks,
    );
    const firstPage2Rows = (
      await pools.migrator.query<{
        chunk_index: number;
        text: string;
        anchor: unknown;
      }>(
        `SELECT chunk_index,text,anchor FROM app.document_chunks
           WHERE org_id=$1 AND document_version_id=$2 AND page_no=2
           ORDER BY chunk_index`,
        [scenario.orgId, versionId],
      )
    ).rows;
    expect(firstPage2Rows).toHaveLength(2);

    // A later incremental batch for page 3 sits above page 2's rows. This is
    // the state that made max+1 replacement renumber page 2 on re-enrichment.
    await integrateBatch(
      pools,
      scenario.orgId,
      versionId,
      [{ page: 3, outcome: 'text', confidence: 91 }],
      [
        {
          page: 3,
          text: 'scan page three chunk',
          anchor: { versionId, pageStart: 3, pageEnd: 3 },
        },
      ],
    );

    // OCR enrichment does not disturb the pre-OCR pipeline citation.
    expect(await readChunk(0)).toEqual(preOcrCitation);

    await integrateBatch(
      pools,
      scenario.orgId,
      versionId,
      [{ page: 2, outcome: 'text', confidence: 94 }],
      page2Chunks,
    );
    const rerunPage2Rows = (
      await pools.migrator.query<{
        chunk_index: number;
        text: string;
        anchor: unknown;
      }>(
        `SELECT chunk_index,text,anchor FROM app.document_chunks
           WHERE org_id=$1 AND document_version_id=$2 AND page_no=2
           ORDER BY chunk_index`,
        [scenario.orgId, versionId],
      )
    ).rows;
    expect(rerunPage2Rows).toEqual(firstPage2Rows);

    for (const row of firstPage2Rows) {
      const resolved = await readChunk(row.chunk_index);
      expect(resolved?.text).toBe(row.text);
      expect(resolved?.anchor).toEqual(row.anchor);
    }
  } finally {
    await pools.close();
  }
});
