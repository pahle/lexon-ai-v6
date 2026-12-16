import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';

test('AI-result retention covers only terminal unreferenced run artifacts and deletes them after the warning window', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const orphanRunId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs
        (id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,completed_at)
       VALUES($1,$2,$3,'general',1,'{}','openai/test','retention artifact','completed',1000,1000,$4)`,
      [
        orphanRunId,
        scenario.orgId,
        scenario.users.owner,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,ai_results_retention_days) VALUES($1,30)`,
      [scenario.orgId],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query('SELECT set_config($1,$2,false)', [
        'app.org_id',
        scenario.orgId,
      ]);
      const warn = await client.query(
        'SELECT ops.retention_sweep_org($1,$2,$3,$4)',
        [scenario.orgId, new Date('2026-12-19T12:00:00Z'), 'test-prefix', 100],
      );
      void warn;
      const items = await pools.migrator.query(
        `SELECT resource_id,status FROM app.retention_warning_items WHERE org_id=$1`,
        [scenario.orgId],
      );
      expect(items.rows).toEqual([
        expect.objectContaining({
          resource_id: orphanRunId,
          status: 'pending',
        }),
      ]);
      const due = await client.query<{ result: Record<string, unknown> }>(
        'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
        [scenario.orgId, new Date('2026-12-26T12:00:00Z'), 'test-prefix', 100],
      );
      expect(due.rows[0]?.result).toMatchObject({ executed: 1, failed: 0 });
    } finally {
      await client.end().catch(() => undefined);
    }
    const final = await pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.ai_runs WHERE org_id=$1 AND id=$2) AS orphan_rows,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='ai_run_artifacts' AND resource_id=$2) AS ledger_rows,
        (SELECT count(*)::int FROM app.ai_runs WHERE org_id=$1 AND id<>$2) > 0 AS visible_runs_survive`,
      [scenario.orgId, orphanRunId],
    );
    expect(final.rows[0]).toEqual({
      orphan_rows: 0,
      ledger_rows: 1,
      visible_runs_survive: true,
    });
  } finally {
    await pools.close();
  }
});

test('AI-result retention inventory covers child streams and aggregate web-budget keys', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const parentRunId = randomUUID();
    const childRunId = randomUUID();
    const stepId = randomUUID();
    const operationId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs
        (id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,completed_at)
       VALUES($1,$2,$3,'general',1,'{}','openai/test','retention artifact','completed',1000,1000,$4)`,
      [
        parentRunId,
        scenario.orgId,
        scenario.users.owner,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    const app = await openBackendClient(services.appUrl);
    try {
      await app.query(
        'SELECT set_config($1,$2,false),set_config($3,$4,false)',
        ['app.org_id', scenario.orgId, 'app.user_id', scenario.users.owner],
      );
      await app.query(
        `INSERT INTO app.ai_steps(id,org_id,run_id,sequence,expected_version,state,fence)
         VALUES($1,$2,$3,1,1,'committed',1)`,
        [stepId, scenario.orgId, parentRunId],
      );
      await app.query(
        `INSERT INTO app.ai_operations(id,org_id,run_id,step_id,call_occurrence,tool_name,
           tool_version,idempotency_mode,args,args_hash,snapshot_hash,approval_required,
           status,result,completed_at)
         VALUES($1,$2,$3,$4,0,'delegate_subagent',1,'read','{}',
           'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
           'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
           false,'succeeded','{}',clock_timestamp())`,
        [operationId, scenario.orgId, parentRunId, stepId],
      );
    } finally {
      await app.end().catch(() => undefined);
    }
    await pools.migrator.query(
      `INSERT INTO app.ai_runs
        (id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,completed_at,parent_run_id,root_run_id,depth)
       VALUES($1,$2,$3,'subagent',1,'{}','openai/test','retention child','completed',1000,1000,$4,$5,$5,1)`,
      [
        childRunId,
        scenario.orgId,
        scenario.users.owner,
        new Date('2026-11-01T00:00:00Z'),
        parentRunId,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,duration_ms,started_at,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','completed','{}',2,10,
         clock_timestamp(),clock_timestamp())`,
      [scenario.orgId, delegationId, parentRunId, operationId, childRunId],
    );
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,ai_results_retention_days) VALUES($1,30)
       ON CONFLICT (org_id) DO UPDATE SET ai_results_retention_days=30`,
      [scenario.orgId],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query('SELECT set_config($1,$2,false)', [
        'app.org_id',
        scenario.orgId,
      ]);
      await client.query('SELECT ops.retention_sweep_org($1,$2,$3,$4)', [
        scenario.orgId,
        new Date('2026-12-19T12:00:00Z'),
        'test-prefix',
        100,
      ]);
      const due = await client.query<{ result: Record<string, unknown> }>(
        'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
        [scenario.orgId, new Date('2026-12-26T12:00:00Z'), 'test-prefix', 100],
      );
      expect(due.rows[0]?.result).toMatchObject({ executed: 1, failed: 0 });
    } finally {
      await client.end().catch(() => undefined);
    }
    const ledger = await pools.migrator.query<{
      stream_keys: string[];
      cache_keys: string[];
    }>(
      `SELECT stream_keys,cache_keys FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='ai_run_artifacts' AND resource_id=$2`,
      [scenario.orgId, parentRunId],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]?.stream_keys).toEqual(
      expect.arrayContaining([
        `test-prefix:{run-streams}:${parentRunId}:events`,
        `test-prefix:{run-streams}:${childRunId}:events`,
      ]),
    );
    expect(ledger.rows[0]?.cache_keys).toEqual(
      expect.arrayContaining([
        `test-prefix:{run-streams}:${childRunId}:guard`,
        `test-prefix:{run-streams}:${childRunId}:generation`,
        `test-prefix:subagent-web:${parentRunId}:search`,
        `test-prefix:subagent-web:${parentRunId}:read`,
      ]),
    );
    const rows = await pools.migrator.query<{
      parent_rows: number;
      child_rows: number;
      delegations: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM app.ai_runs WHERE org_id=$1 AND id=$2) AS parent_rows,
        (SELECT count(*)::int FROM app.ai_runs WHERE org_id=$1 AND id=$3) AS child_rows,
        (SELECT count(*)::int FROM app.ai_delegations WHERE org_id=$1 AND child_run_id=$3) AS delegations`,
      [scenario.orgId, parentRunId, childRunId],
    );
    expect(rows.rows[0]).toEqual({
      parent_rows: 0,
      child_rows: 0,
      delegations: 0,
    });
  } finally {
    await pools.close();
  }
});
