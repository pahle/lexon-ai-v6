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
