import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  ChatDeletionRepository,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';
import { WorkflowsService } from '../../src/modules/workflows/workflows.service.js';

test('chat deletion admission writes exactly one schemaVersion-2 ledger row while preserving grace work', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const repository = new ChatDeletionRepository();
    const ctx = { orgId: scenario.orgId, userId: scenario.users.owner };
    await database.withTenant(ctx, async (tx) => {
      expect(await repository.request(tx, scenario.projectChatId, 60_000)).toBe(
        true,
      );
    });
    await database.withTenant(ctx, async (tx) => {
      expect(await repository.request(tx, scenario.projectChatId, 60_000)).toBe(
        false,
      );
    });
    const rows = await pools.migrator.query(
      `SELECT schema_version,resource_type,resource_id,cause,object_keys,stream_keys,cache_keys,
        (SELECT count(*)::int FROM app.chat_deletion_work WHERE chat_id=$1) AS work_count,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE resource_id=$1) AS ledger_count
       FROM ops.deletion_ledger WHERE resource_id=$1`,
      [scenario.projectChatId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      schema_version: 2,
      resource_type: 'chat',
      cause: 'chat_delete',
      work_count: 1,
      ledger_count: 1,
    });
    expect(rows.rows[0]?.object_keys).toEqual([]);
    expect(rows.rows[0]?.stream_keys).toEqual([]);
    expect(rows.rows[0]?.cache_keys).toEqual([]);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('workflow deletion writes a schemaVersion-2 ledger row and lifecycle work admission', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const workflowId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.workflows(org_id,id,scope,visibility,created_by,slug,title,instructions)
       VALUES($1,$2,'organization','organization',$3,'f18-convergence','F18 convergence','Return a short answer.')`,
      [scenario.orgId, workflowId, scenario.users.owner],
    );
    const service = new WorkflowsService(database);
    await service.remove(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      workflowId,
    );
    const rows = await pools.migrator.query(
      `SELECT schema_version,resource_type,resource_id,cause,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE resource_id=$1) AS work_count,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE resource_id=$1) AS ledger_count
       FROM ops.deletion_ledger WHERE resource_id=$1`,
      [workflowId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      schema_version: 2,
      resource_type: 'workflow',
      cause: 'workflow_delete',
      work_count: 1,
      ledger_count: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
