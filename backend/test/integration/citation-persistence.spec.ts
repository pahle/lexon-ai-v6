import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  chatShare,
  createProjectScenario,
  withAppTenant,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  AiRunRepository,
  ChatMessageRepository,
} from '../../src/infrastructure/db/index.js';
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

test('search activity persists the r22 query receipt without raw SQL or chunk content', async ({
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
          queryText: 'wanprestasi termin KUHPer Pasal 1266',
          interpretation: {
            keywordCount: 3,
            articleReferenceCount: 1,
            expansions: [
              {
                source: 'KUHPer',
                abbreviation: 'KUHPer',
                expansion: 'kitab undang-undang hukum perdata',
              },
            ],
            truncatedExpansions: 0,
          },
        },
      }),
    );
    expect(persisted).toMatchObject({
      activitySeq: 1,
      scopeLabel: 'matter',
      matchCount: 2,
      errorCategory: null,
      queryText: 'wanprestasi termin KUHPer Pasal 1266',
    });
    const rows = await pools.migrator.query(
      `SELECT scope_label,match_count,arm_stats,error_category,query_text,interpretation
       FROM app.message_search_activity WHERE message_id=$1`,
      [scenario.assistantMessageId],
    );
    expect(rows.rows).toEqual([
      {
        scope_label: 'matter',
        match_count: 2,
        arm_stats: { fullText: 2, trigram: 1 },
        error_category: null,
        query_text: 'wanprestasi termin KUHPer Pasal 1266',
        interpretation: {
          keywordCount: 3,
          articleReferenceCount: 1,
          expansions: [
            {
              source: 'KUHPer',
              abbreviation: 'KUHPer',
              expansion: 'kitab undang-undang hukum perdata',
            },
          ],
          truncatedExpansions: 0,
        },
      },
    ]);
    expect(JSON.stringify(rows.rows[0])).not.toContain('SELECT');
    expect(JSON.stringify(rows.rows[0])).not.toContain('chunk text');
  } finally {
    await pools.close();
  }
});

test('a shared-chat reader receives citation metadata snapshots while the underlying document stays independently denied', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedChunks(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
    });
    const sharedRunId = randomUUID();
    const sharedUserMessageId = randomUUID();
    const sharedAssistantMessageId = randomUUID();
    const runConfig = JSON.stringify({
      resourceIds: [scenario.standaloneChatId],
      profileSnapshot: { maxIterations: 2, maxToolProposalsPerGeneration: 4 },
    });
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at,run_version,next_sequence)
       VALUES ($1,$2,$3,'chat',1,$4::jsonb,'synthetic/test','shared citation question',
         'completed',1000,1000,'done',clock_timestamp(),1,2)`,
      [sharedRunId, scenario.orgId, scenario.users.owner, runConfig],
    );
    await pools.migrator.query(
      `INSERT INTO app.chat_runs(org_id,chat_id,run_id,kind)
       VALUES ($1,$2,$3,'answer')`,
      [scenario.orgId, scenario.standaloneChatId, sharedRunId],
    );
    await pools.migrator.query(
      `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
       VALUES ($1,$2,$3,NULL,'user','shared citation question','high')`,
      [sharedUserMessageId, scenario.orgId, scenario.standaloneChatId],
    );
    await pools.migrator.query(
      `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
       VALUES ($1,$2,$3,$4,'assistant',$5)`,
      [
        sharedAssistantMessageId,
        scenario.orgId,
        scenario.standaloneChatId,
        sharedUserMessageId,
        sharedRunId,
      ],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET viewed_leaf_id=$3 WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, scenario.standaloneChatId, sharedAssistantMessageId],
    );

    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    const receipts = await withAppTenantSession(pools.app, owner, (tx) =>
      verifyAndPersistMessageCitations(tx, {
        runId: sharedRunId,
        citations: [
          {
            documentVersionId: seed.versionId,
            chunkIndex: 0,
            quote:
              'Supplier shall defend, indemnify, and hold harmless Customer',
            position: 24,
          },
        ],
      }),
    );
    expect(receipts[0]).toMatchObject({ status: 'verified', citationSeq: 1 });

    await chatShare(pools.migrator, {
      orgId: scenario.orgId,
      chatId: scenario.standaloneChatId,
      userId: scenario.users.member,
      grantedByUserId: scenario.users.owner,
    });
    const member = { orgId: scenario.orgId, userId: scenario.users.member };
    const messageTree = new ChatMessageRepository();
    const runSnapshots = new AiRunRepository();

    const tree = await withAppTenantSession(pools.app, member, (tx) =>
      messageTree.tree(tx, scenario.standaloneChatId),
    );
    const assistant = tree?.messages.find(
      (message) => message.role === 'assistant',
    );
    expect(assistant?.citations).toEqual([
      expect.objectContaining({
        quote: 'Supplier shall defend, indemnify, and hold harmless Customer',
        status: 'verified',
        document: {
          documentId: seed.documentId,
          projectId: scenario.projectId,
          title: 'citations.pdf',
        },
      }),
    ]);

    const replay = await withAppTenantSession(pools.app, member, (tx) =>
      runSnapshots.authorizedChatSnapshot(tx, sharedRunId, member.userId),
    );
    expect(replay?.readerView).toBe(true);
    expect(
      replay?.snapshot.parts.some(
        (part) =>
          part.type === 'data-citation' &&
          part.data.document?.documentId === seed.documentId &&
          part.data.document.title === 'citations.pdf',
      ),
    ).toBe(true);

    // The citation receipt is display metadata only. It does not widen the
    // document authorization boundary: the same reader still cannot resolve
    // the underlying chunk or document through tenant-scoped reads.
    const deniedChunk = await withAppTenant(pools.app, member, (client) =>
      client.query(
        `SELECT id FROM app.document_versions
         WHERE org_id=$1 AND id=$2 AND document_id=$3`,
        [scenario.orgId, seed.versionId, seed.documentId],
      ),
    );
    expect(deniedChunk.rows).toEqual([]);
  } finally {
    await pools.close();
  }
});

test('authorized chat snapshots replay durable web and workflow activity', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const workflowId = randomUUID();
    const webPayload = {
      v: 1,
      query: 'uu pdp pasal 26 sanksi',
      results: [
        {
          url: 'https://peraturan.go.id/e2e-uu-27-2022',
          title: 'UU No. 27 Tahun 2022',
        },
      ],
      errorKind: null,
      state: 'done',
    };
    await pools.migrator.query(
      `INSERT INTO app.message_web_activity
        (org_id,message_id,activity_seq,operation_id,kind,payload)
       VALUES ($1,$2,1,$3,'web_search',$4::jsonb)`,
      [
        scenario.orgId,
        scenario.assistantMessageId,
        scenario.operationId,
        JSON.stringify(webPayload),
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.message_workflow_applications
        (org_id,message_id,workflow_id,workflow_title,workflow_scope,source,operation_id)
       VALUES ($1,$2,$3,'Lease review','personal','tool',$4)`,
      [
        scenario.orgId,
        scenario.assistantMessageId,
        workflowId,
        scenario.operationId,
      ],
    );
    const attachedWorkflowId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.message_workflow_applications
        (org_id,message_id,workflow_id,workflow_title,workflow_scope,source,operation_id)
       VALUES ($1,$2,$3,'Attached review','personal','attached',NULL)`,
      [scenario.orgId, scenario.assistantMessageId, attachedWorkflowId],
    );

    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    await withAppTenant(pools.app, owner, (client) =>
      client.query(
        `UPDATE app.ai_runs
         SET resolved_config=$3::jsonb
         WHERE org_id=$1 AND id=$2`,
        [
          scenario.orgId,
          scenario.runId,
          JSON.stringify({
            resourceIds: [scenario.projectChatId],
            profileSnapshot: {
              maxIterations: 2,
              maxToolProposalsPerGeneration: 4,
            },
          }),
        ],
      ),
    );
    const snapshot = await withAppTenantSession(pools.app, owner, (tx) =>
      new AiRunRepository().authorizedChatSnapshot(
        tx,
        scenario.runId,
        owner.userId,
      ),
    );
    expect(snapshot?.snapshot.parts).toContainEqual(
      expect.objectContaining({
        type: 'data-web-search',
        id: scenario.operationId,
        data: expect.objectContaining({
          operationId: scenario.operationId,
          query: webPayload.query,
          state: 'done',
        }),
      }),
    );
    expect(snapshot?.snapshot.parts).toContainEqual(
      expect.objectContaining({
        type: 'data-workflow-applied',
        id: scenario.operationId,
        data: expect.objectContaining({
          workflowId,
          title: 'Lease review',
          scope: 'personal',
          source: 'tool',
          operationId: scenario.operationId,
        }),
      }),
    );
    expect(snapshot?.snapshot.parts).toContainEqual(
      expect.objectContaining({
        type: 'data-workflow-applied',
        data: expect.objectContaining({
          workflowId: attachedWorkflowId,
          title: 'Attached review',
          source: 'attached',
          operationId: null,
        }),
      }),
    );
  } finally {
    await pools.close();
  }
});
