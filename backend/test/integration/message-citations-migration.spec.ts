import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertMessageCitations0084ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';

const versionId = '123e4567-e89b-42d3-a456-426614174000';

async function insertCitation(
  pools: ReturnType<typeof createPlatformPools>,
  actor: { orgId: string; userId: string },
  messageId: string,
) {
  return withAppTenant(pools.app, actor, async (client) =>
    client.query(
      `INSERT INTO app.message_citations
        (org_id,message_id,citation_seq,document_version_id,chunk_index,quote,
         char_offset,status,tier,ocr_low_confidence,anchor,verified_at)
       VALUES ($1,$2,1,$3,2,'quoted source',17,'verified',2,false,
         '{"pageStart":3}'::jsonb,clock_timestamp())`,
      [actor.orgId, messageId, versionId],
    ),
  );
}

test('0084 message citations and search activity persist with message-audience RLS and cascade', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    const viewer = { orgId: scenario.orgId, userId: scenario.users.viewer };
    const outsider = { orgId: scenario.orgId, userId: scenario.users.outsider };

    const columns = await pools.migrator.query(
      `SELECT table_name,column_name,data_type,is_nullable
       FROM information_schema.columns
       WHERE table_schema='app'
         AND table_name IN ('message_citations','message_search_activity')
       ORDER BY table_name,ordinal_position`,
    );
    expect(
      columns.rows.map((row) => `${row.table_name}.${row.column_name}`),
    ).toEqual([
      'message_citations.org_id',
      'message_citations.message_id',
      'message_citations.citation_seq',
      'message_citations.document_version_id',
      'message_citations.chunk_index',
      'message_citations.quote',
      'message_citations.char_offset',
      'message_citations.status',
      'message_citations.tier',
      'message_citations.ocr_low_confidence',
      'message_citations.anchor',
      'message_citations.document_id',
      'message_citations.project_id',
      'message_citations.document_title',
      'message_citations.verified_at',
      'message_citations.created_at',
      'message_search_activity.org_id',
      'message_search_activity.message_id',
      'message_search_activity.activity_seq',
      'message_search_activity.operation_id',
      'message_search_activity.scope_label',
      'message_search_activity.match_count',
      'message_search_activity.coverage',
      'message_search_activity.arm_stats',
      'message_search_activity.error_category',
      'message_search_activity.query_text',
      'message_search_activity.interpretation',
      'message_search_activity.created_at',
    ]);

    const inserted = await insertCitation(
      pools,
      owner,
      scenario.assistantMessageId,
    );
    expect(inserted.rowCount).toBe(1);
    await withAppTenant(pools.app, owner, async (client) => {
      const activity = await client.query(
        `INSERT INTO app.message_search_activity
          (org_id,message_id,activity_seq,operation_id,scope_label,match_count,
           coverage,arm_stats,error_category)
         VALUES ($1,$2,1,$3,'matter',2,'{"total":2}'::jsonb,
           '{"fullText":2,"trigram":1}'::jsonb,NULL)`,
        [scenario.orgId, scenario.assistantMessageId, scenario.operationId],
      );
      expect(activity.rowCount).toBe(1);
    });

    for (const [actor, count] of [
      [owner, 1],
      [viewer, 1],
      [outsider, 0],
    ] as const) {
      await withAppTenant(pools.app, actor, async (client) => {
        const citations = await client.query(
          'SELECT citation_seq,status,tier,char_offset FROM app.message_citations WHERE message_id=$1',
          [scenario.assistantMessageId],
        );
        expect(citations.rows).toHaveLength(count);
        const activities = await client.query(
          'SELECT activity_seq,scope_label,match_count FROM app.message_search_activity WHERE message_id=$1',
          [scenario.assistantMessageId],
        );
        expect(activities.rows).toHaveLength(count);
      });
    }

    await pools.migrator.query('DELETE FROM app.chat_messages WHERE id=$1', [
      scenario.assistantMessageId,
    ]);
    const remaining = await pools.migrator.query(
      `SELECT
        (SELECT count(*)::integer FROM app.message_citations WHERE message_id=$1) AS citations,
        (SELECT count(*)::integer FROM app.message_search_activity WHERE message_id=$1) AS activities`,
      [scenario.assistantMessageId],
    );
    expect(remaining.rows[0]).toEqual({ citations: 0, activities: 0 });
  } finally {
    await pools.close();
  }
});

test(
  '0084 revert rewinds the chain head and replay restores the migration exactly once',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lexon_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      const tableCount = async () => {
        const client = await openBackendClient(migratorUrl);
        try {
          const result = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM information_schema.tables
             WHERE table_schema='app'
               AND table_name IN ('message_citations','message_search_activity')`,
          );
          return result.rows[0]!.count;
        } finally {
          await client.end();
        }
      };

      expect(await tableCount()).toBe(2);
      await revertMessageCitations0084ForUpgradeTest(migratorUrl);
      expect(await tableCount()).toBe(0);
      await migrateDatabase(migratorUrl);
      expect(await tableCount()).toBe(2);
    } finally {
      await dropDatabase(adminConnection, cloneName);
    }
  },
);
