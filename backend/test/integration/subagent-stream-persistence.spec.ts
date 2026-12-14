import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { ChatMessageRepository } from '../../src/infrastructure/db/index.js';
import { createChatFixture } from '../../src/infrastructure/db/testing/chat-fixture.js';

test('message_subagent_activity migration stores bounded canonical activity rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const table = await pools.migrator.query<{ present: string | null }>(
      "SELECT to_regclass('app.message_subagent_activity')::text AS present",
    );
    expect(table.rows[0]?.present).toBe('app.message_subagent_activity');
    const columns = await pools.migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name,data_type,is_nullable
       FROM information_schema.columns
       WHERE table_schema='app' AND table_name='message_subagent_activity'
       ORDER BY ordinal_position`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'org_id',
      'message_id',
      'activity_seq',
      'delegation_id',
      'operation_id',
      'child_run_id',
      'title',
      'effort',
      'model',
      'status',
      'step_count',
      'duration_ms',
      'task',
      'activity',
      'brief',
      'document_ids',
      'created_at',
    ]);
  } finally {
    await pools.close();
  }
});

test('a project viewer hydrates persisted subagent activity without child-run access', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const fixture = await createChatFixture(services);
  try {
    const scenario = await createProjectScenario(pools);
    const delegationId = crypto.randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,
         child_run_id,depth,title,effort,status,budget_snapshot,step_count,
         duration_ms,completed_at
       ) VALUES ($1,$2,$3,$3,$4,NULL,1,'Matter research','quick','refused',
         '{}'::jsonb,0,0,clock_timestamp())`,
      [scenario.orgId, delegationId, scenario.runId, scenario.operationId],
    );
    await pools.migrator.query(
      `INSERT INTO app.message_subagent_activity(
         org_id,message_id,activity_seq,delegation_id,operation_id,child_run_id,
         title,effort,model,status,step_count,duration_ms,task,activity,brief,document_ids
       ) VALUES ($1,$2,1,$3,$4,NULL,'Matter research','quick',NULL,'refused',
         0,0,'Viewer-visible delegated task',
         '{"v":1,"label":"Couldn''t finish","outcomeSummary":null}'::jsonb,
         'Viewer-visible bounded brief',NULL)`,
      [
        scenario.orgId,
        scenario.assistantMessageId,
        delegationId,
        scenario.operationId,
      ],
    );

    const viewerTree = await fixture.database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      (tx) => new ChatMessageRepository().tree(tx, scenario.projectChatId),
    );
    const assistant = viewerTree?.messages.find(
      (message) => message.id === scenario.assistantMessageId,
    );
    expect(assistant?.subagentActivity).toEqual([
      expect.objectContaining({
        delegationId,
        operationId: scenario.operationId,
        title: 'Matter research',
        status: 'refused',
        task: 'Viewer-visible delegated task',
        brief: 'Viewer-visible bounded brief',
      }),
    ]);

    const childRowsVisibleToViewer = await fixture.database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      async (tx) => {
        const { requireSession } =
          await import('../../src/infrastructure/db/index.js');
        const { client } = requireSession(tx);
        const rows = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM app.ai_delegations WHERE org_id=$1',
          [scenario.orgId],
        );
        return rows.rows[0]?.count;
      },
    );
    expect(childRowsVisibleToViewer).toBe('0');
  } finally {
    await fixture.close();
    await pools.close();
  }
});
