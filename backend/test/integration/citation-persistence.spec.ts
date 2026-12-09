import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  persistMessageSearchActivity,
  verifyAndPersistMessageCitations,
} from '../../src/modules/chat/citation-persistence.js';

async function seedChunks(
  pools: ReturnType<typeof createPlatformPools>,
  input: { orgId: string; userId: string; projectId: string },
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
      (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'citations.pdf',1)`,
    [input.orgId, documentId, input.projectId, input.userId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
      (org_id,id,document_id,version_number,original_file_name,media_type,
       size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
     VALUES ($1,$2,$3,1,'citations.pdf','application/pdf',1024,
       decode(repeat('ce',32),'hex'),$4,'ready',$5,'ind','not_needed')`,
    [input.orgId, versionId, documentId, `active/${versionId}`, input.userId],
  );
  const rows = [
    ['Supplier shall defend, indemnify, and hold harmless Customer.', false],
    ['Neighbor text continues the obligation.', false],
  ] as const;
  for (const [index, [text, ocr]] of rows.entries()) {
    await pools.migrator.query(
      `INSERT INTO app.document_chunks
        (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
       VALUES ($1,$2,$3,$4,'lexon_indonesian',
         to_tsvector('app.lexon_indonesian'::regconfig,$4),$5::jsonb,$6,$7)`,
      [
        input.orgId,
        versionId,
        index,
        text,
        JSON.stringify({ pageStart: index + 1, pageEnd: index + 1 }),
        index + 1,
        ocr,
      ],
    );
  }
  return { documentId, versionId };
}

test('citation verification uses controlled reads, persists receipts once, and fails closed for unauthorized or missing chunks', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    const outsider = { orgId: scenario.orgId, userId: scenario.users.outsider };
    const seed = await seedChunks(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
    });

    const persisted = await withAppTenantSession(pools.app, owner, (tx) =>
      verifyAndPersistMessageCitations(tx, {
        runId: scenario.runId,
        citations: [
          {
            documentVersionId: seed.versionId,
            chunkIndex: 0,
            quote:
              'Supplier shall defend, indemnify, and hold harmless Customer',
            position: 24,
          },
          {
            documentVersionId: seed.versionId,
            chunkIndex: 99,
            quote: 'invented citation',
            position: 80,
          },
        ],
      }),
    );

    expect(persisted).toHaveLength(2);
    expect(persisted[0]).toMatchObject({
      citationSeq: 1,
      status: 'verified',
      tier: 1,
      ocrLowConfidence: false,
      position: 24,
    });
    expect(persisted[1]).toMatchObject({
      citationSeq: 2,
      status: 'unverified',
      tier: null,
      position: 80,
    });
    expect(persisted[0]?.anchor).toEqual({ pageStart: 1, pageEnd: 1 });

    const rows = await pools.migrator.query(
      `SELECT citation_seq,status,tier,char_offset,quote
       FROM app.message_citations
       WHERE org_id=$1 AND message_id=$2 ORDER BY citation_seq`,
      [scenario.orgId, scenario.assistantMessageId],
    );
    expect(rows.rows).toEqual([
      {
        citation_seq: 1,
        status: 'verified',
        tier: 1,
        char_offset: 24,
        quote: 'Supplier shall defend, indemnify, and hold harmless Customer',
      },
      {
        citation_seq: 2,
        status: 'unverified',
        tier: null,
        char_offset: 80,
        quote: 'invented citation',
      },
    ]);

    const denied = await withAppTenantSession(pools.app, outsider, (tx) =>
      verifyAndPersistMessageCitations(tx, {
        runId: scenario.runId,
        citations: [
          {
            documentVersionId: seed.versionId,
            chunkIndex: 0,
            quote: 'Supplier shall defend',
            position: 1,
          },
        ],
      }),
    );
    expect(denied).toEqual([]);
  } finally {
    await pools.close();
  }
});

test('search activity persists categorized aggregate shape without the raw query', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    const persisted = await withAppTenantSession(pools.app, owner, (tx) =>
      persistMessageSearchActivity(tx, {
        runId: scenario.runId,
        operationId: scenario.operationId,
        activity: {
          scopeLabel: 'matter',
          matchCount: 2,
          coverage: { total: 3, indexed: 2, pending: 1, failed: 0 },
          armStats: { fullText: 2, trigram: 1 },
          errorCategory: null,
        },
      }),
    );
    expect(persisted).toMatchObject({
      activitySeq: 1,
      scopeLabel: 'matter',
      matchCount: 2,
      errorCategory: null,
    });
    const rows = await pools.migrator.query(
      'SELECT scope_label,match_count,arm_stats,error_category FROM app.message_search_activity WHERE message_id=$1',
      [scenario.assistantMessageId],
    );
    expect(rows.rows).toEqual([
      {
        scope_label: 'matter',
        match_count: 2,
        arm_stats: { fullText: 2, trigram: 1 },
        error_category: null,
      },
    ]);
    expect(JSON.stringify(rows.rows[0])).not.toContain('pasal');
  } finally {
    await pools.close();
  }
});
