import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  chatShare,
  createProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';

async function asActor(
  appUrl: string,
  orgId: string,
  userId: string,
  query: string,
  values: readonly unknown[] = [],
) {
  const client = await openBackendClient(appUrl);
  try {
    await client.query(`SELECT set_config('app.org_id',$1,false)`, [orgId]);
    await client.query(`SELECT set_config('app.user_id',$1,false)`, [userId]);
    return await client.query(query, [...values]);
  } finally {
    await client.end().catch(() => undefined);
  }
}

test('migration 0140 enforces subagent run hierarchy and delegation invariants', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO ops.ai_engine_capacity
       (singleton,max_active,max_active_per_org,terminal_slots,max_len,event_bytes,slot_bytes,memory_budget_bytes,config_fingerprint)
       VALUES(true,24,6,6,1024,4096,6291456,188743680,'1024:4096:6291456:188743680:24:6:6')
       ON CONFLICT(singleton) DO NOTHING`,
    );
    const scenario = await createProjectScenario(pools);
    const childRunId = randomUUID();
    const childColumns = await pools.migrator.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema='app' AND table_name='ai_runs'
         AND column_name IN ('parent_run_id','root_run_id','depth')`,
    );
    expect(childColumns.rows.map((row) => row.column_name).sort()).toEqual([
      'depth',
      'parent_run_id',
      'root_run_id',
    ]);
    const parent = await pools.migrator.query(
      'SELECT depth,parent_run_id,root_run_id FROM app.ai_runs WHERE org_id=$1 AND id=$2',
      [scenario.orgId, scenario.runId],
    );
    expect(parent.rows[0]).toEqual({
      depth: 0,
      parent_run_id: null,
      root_run_id: null,
    });
    const indexes = await pools.migrator.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname='app' AND tablename IN ('ai_runs','ai_delegations')
         AND indexname IN (
           'ai_runs_parent_status','ai_runs_root_created',
           'ai_delegations_parent_status','ai_delegations_root_created'
         )`,
    );
    expect(indexes.rows.map((row) => row.indexname).sort()).toEqual([
      'ai_delegations_parent_status',
      'ai_delegations_root_created',
      'ai_runs_parent_status',
      'ai_runs_root_created',
    ]);
    const insertChild = async (overrides: Record<string, unknown> = {}) => {
      const values = {
        id: randomUUID(),
        parent: scenario.runId,
        root: scenario.runId,
        depth: 1,
        org: scenario.orgId,
        user: scenario.users.owner,
        ...overrides,
      };
      await pools.migrator.query(
        `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
           resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
           parent_run_id,root_run_id,depth)
         VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','child task','queued',1000,1000,$4,$5,$6)`,
        [
          values.id,
          values.org,
          values.user,
          values.parent,
          values.root,
          values.depth,
        ],
      );
      return values.id as string;
    };
    await expect(insertChild({ depth: 2 })).rejects.toMatchObject({
      code: '23514',
    });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
           resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens)
         VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','top-level task','queued',1000,1000)`,
        [randomUUID(), scenario.orgId, scenario.users.owner],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(insertChild({ parent: null })).rejects.toMatchObject({
      code: '23514',
    });
    await expect(insertChild({ org: randomUUID() })).rejects.toMatchObject({
      code: '23503',
    });
    await insertChild({ id: childRunId });

    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(org_id,delegation_id,parent_run_id,root_run_id,
         parent_operation_id,child_run_id,depth,title,effort,status,document_ids,budget_snapshot)
       VALUES ($1,$2,$3,$3,$4,$5,1,'Compare termination clauses','standard','queued',NULL,'{}')`,
      [
        scenario.orgId,
        delegationId,
        scenario.runId,
        scenario.operationId,
        childRunId,
      ],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.ai_delegations(org_id,delegation_id,parent_run_id,root_run_id,
           parent_operation_id,depth,title,effort,status,budget_snapshot)
         VALUES ($1,$2,$3,$3,$4,1,'duplicate operation','standard','queued','{}')`,
        [scenario.orgId, randomUUID(), scenario.runId, scenario.operationId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.ai_delegations(org_id,delegation_id,parent_run_id,root_run_id,
           parent_operation_id,depth,title,effort,status,budget_snapshot)
         VALUES ($1,$2,$3,$3,$4,2,'bad depth','standard','queued','{}')`,
        [scenario.orgId, randomUUID(), scenario.runId, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const forced = await pools.migrator.query(
      `SELECT relrowsecurity,relforcerowsecurity FROM pg_class c
       JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='app' AND c.relname='ai_delegations'`,
    );
    expect(forced.rows[0]).toEqual({
      relrowsecurity: true,
      relforcerowsecurity: true,
    });
  } finally {
    await pools.close();
  }
});

test('child run RLS allows the initiating owner and denies other tenant actors', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO ops.ai_engine_capacity
       (singleton,max_active,max_active_per_org,terminal_slots,max_len,event_bytes,slot_bytes,memory_budget_bytes,config_fingerprint)
       VALUES(true,24,6,6,1024,4096,6291456,188743680,'1024:4096:6291456:188743680:24:6:6')
       ON CONFLICT(singleton) DO NOTHING`,
    );
    const scenario = await createProjectScenario(pools);
    await chatShare(pools.migrator, {
      orgId: scenario.orgId,
      chatId: scenario.projectChatId,
      userId: scenario.users.member,
      grantedByUserId: scenario.users.owner,
    });
    const childRunId = randomUUID();
    const insert = await asActor(
      services.appUrl,
      scenario.orgId,
      scenario.users.owner,
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         parent_run_id,root_run_id,depth)
       VALUES ($1,$2,$3,'subagent',1,$4,'synthetic/test','child task','queued',1000,1000,$5,$5,1)
       RETURNING id`,
      [childRunId, scenario.orgId, scenario.users.owner, '{}', scenario.runId],
    );
    expect(insert.rows[0]?.id).toBe(childRunId);
    expect(
      (
        await asActor(
          services.appUrl,
          scenario.orgId,
          scenario.users.owner,
          'SELECT count(*)::int n FROM app.ai_runs WHERE id=$1',
          [childRunId],
        )
      ).rows[0]?.n,
    ).toBe(1);
    for (const userId of [
      scenario.users.viewer,
      scenario.users.member,
      scenario.users.outsider,
    ])
      expect(
        (
          await asActor(
            services.appUrl,
            scenario.orgId,
            userId,
            'SELECT count(*)::int n FROM app.ai_runs WHERE id=$1',
            [childRunId],
          )
        ).rows[0]?.n,
      ).toBe(0);
    const updated = await asActor(
      services.appUrl,
      scenario.orgId,
      scenario.users.owner,
      `UPDATE app.ai_runs SET status='running',run_version=run_version+1
       WHERE id=$1 RETURNING id`,
      [childRunId],
    );
    expect(updated.rows).toHaveLength(1);
  } finally {
    await pools.close();
  }
});
