import { createHash, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  ChatDeletionRepository,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';
import { WorkflowsService } from '../../src/modules/workflows/workflows.service.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';
import { DocumentRepository } from '../../src/modules/documents/document.repository.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { FolderDeleteService } from '../../src/modules/documents/folder-delete.service.js';
import { RunStreams } from '../../src/infrastructure/queue/run-streams.js';

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'held.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'held.pdf','application/pdf',128,decode($4,'hex'),'org/held/v1.pdf','ready',$5)`,
    [
      scenario.orgId,
      versionId,
      documentId,
      createHash('sha256').update('x').digest('hex'),
      scenario.users.owner,
    ],
  );
  return { documentId, versionId };
}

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
      expect(
        await repository.request(tx, scenario.projectChatId, 60_000, 'test'),
      ).toBe(true);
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
    expect(rows.rows[0]?.stream_keys).toEqual([
      `test:{run-streams}:${scenario.runId}:events`,
    ]);
    expect(rows.rows[0]?.cache_keys).toEqual([
      `test:{run-streams}:${scenario.runId}:guard`,
      `test:{run-streams}:${scenario.runId}:generation`,
    ]);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('chat deletion inventory covers descendant subagent rows and deterministic web-budget keys', async ({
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
    const childRunId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at,parent_run_id,root_run_id,depth)
       VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','child input','completed',
         1000,1000,'child brief',clock_timestamp(),$4,$4,1)`,
      [childRunId, scenario.orgId, scenario.users.owner, scenario.runId],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,duration_ms,started_at,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','completed','{}',2,10,
         clock_timestamp(),clock_timestamp())`,
      [
        scenario.orgId,
        delegationId,
        scenario.runId,
        scenario.operationId,
        childRunId,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.message_subagent_activity(
         org_id,message_id,activity_seq,delegation_id,operation_id,child_run_id,
         title,effort,model,status,step_count,duration_ms,task,activity,brief)
       VALUES($1,$2,1,$3,$4,$5,'Compare clauses','quick','synthetic/test','completed',
         2,10,'Compare clauses','{}','child brief')`,
      [
        scenario.orgId,
        scenario.assistantMessageId,
        delegationId,
        scenario.operationId,
        childRunId,
      ],
    );

    const repository = new ChatDeletionRepository();
    const ctx = { orgId: scenario.orgId, userId: scenario.users.owner };
    await database.withTenant(ctx, async (tx) => {
      expect(
        await repository.request(tx, scenario.projectChatId, 60_000, 'test'),
      ).toBe(true);
    });

    const proof = await pools.migrator.query<{
      run_ids: string[];
      stream_keys: string[];
      cache_keys: string[];
    }>(
      `SELECT w.run_ids,l.stream_keys,l.cache_keys
       FROM app.chat_deletion_work w
       JOIN ops.deletion_ledger l
         ON l.org_id=w.org_id AND l.resource_type='chat' AND l.resource_id=w.chat_id
       WHERE w.org_id=$1 AND w.chat_id=$2`,
      [scenario.orgId, scenario.projectChatId],
    );
    expect(proof.rows[0]?.run_ids).toEqual(
      expect.arrayContaining([scenario.runId, childRunId]),
    );
    expect(proof.rows[0]?.stream_keys).toEqual(
      expect.arrayContaining([
        `test:{run-streams}:${scenario.runId}:events`,
        `test:{run-streams}:${childRunId}:events`,
      ]),
    );
    expect(proof.rows[0]?.cache_keys).toEqual(
      expect.arrayContaining([
        `test:{run-streams}:${scenario.runId}:guard`,
        `test:{run-streams}:${scenario.runId}:generation`,
        `test:{run-streams}:${childRunId}:guard`,
        `test:{run-streams}:${childRunId}:generation`,
        `test:subagent-web:${scenario.runId}:search`,
        `test:subagent-web:${scenario.runId}:read`,
      ]),
    );
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('chat deletion terminalizes and purges an active depth-one child with its parent', async ({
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
    const childRunId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO ops.ai_engine_capacity
        (singleton,max_active,max_active_per_org,terminal_slots,max_len,event_bytes,slot_bytes,memory_budget_bytes,config_fingerprint)
       VALUES(true,100,100,0,1000,100,6291456,629145600,'f18-subagent-test')
       ON CONFLICT (singleton) DO NOTHING`,
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         parent_run_id,root_run_id,depth)
       VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','child input','running',
         1000,1000,$4,$4,1)`,
      [childRunId, scenario.orgId, scenario.users.owner, scenario.runId],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,started_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','running','{}',1,clock_timestamp())`,
      [
        scenario.orgId,
        delegationId,
        scenario.runId,
        scenario.operationId,
        childRunId,
      ],
    );

    const repository = new ChatDeletionRepository();
    const ctx = { orgId: scenario.orgId, userId: scenario.users.owner };
    await database.withTenant(ctx, async (tx) => {
      expect(
        await repository.request(tx, scenario.projectChatId, 60_000, 'test'),
      ).toBe(true);
    });
    const begun = await pools.migrator.query<{ status: string }>(
      'SELECT status FROM app.ai_runs WHERE org_id=$1 AND id=$2',
      [scenario.orgId, childRunId],
    );
    expect(begun.rows[0]?.status).toBe('cancelling');

    await database.withTenant(ctx, async (tx) => {
      expect(
        await repository.moveToNextPhase(
          tx,
          scenario.projectChatId,
          'grace',
          'purge_db',
        ),
      ).toBe(true);
      expect(await repository.terminalizeRuns(tx, scenario.projectChatId)).toBe(
        true,
      );
    });
    const terminal = await pools.migrator.query<{ status: string }>(
      'SELECT status FROM app.ai_runs WHERE org_id=$1 AND id=$2',
      [scenario.orgId, childRunId],
    );
    expect(terminal.rows[0]?.status).toBe('cancelled');

    await database.withTenant(ctx, async (tx) => {
      expect(await repository.purgeContent(tx, scenario.projectChatId)).toBe(
        true,
      );
    });
    const orphans = await pools.migrator.query<{
      child_runs: number;
      delegations: number;
      permit_refs: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM app.ai_runs WHERE org_id=$1 AND id=$2) AS child_runs,
        (SELECT count(*)::int FROM app.ai_delegations WHERE org_id=$1 AND child_run_id=$2) AS delegations,
        (SELECT count(*)::int FROM app.ai_step_permit_references WHERE org_id=$1 AND run_id=$2) AS permit_refs`,
      [scenario.orgId, childRunId],
    );
    expect(orphans.rows[0]).toEqual({
      child_runs: 0,
      delegations: 0,
      permit_refs: 0,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('run stream cleanup removes deterministic subagent web-budget keys without scanning', async ({
  services,
}) => {
  const prefix = `f18${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  const rootRunId = randomUUID();
  const authority = {
    authorizeActive: async () => undefined,
    authorizeTerminal: async () => undefined,
    reconcile: async (entries: readonly { runId: string }[]) =>
      entries.map(({ runId }) => ({ runId, state: 'missing' as const })),
  };
  const streams = new RunStreams({
    url: services.valkey.streamsUrl,
    prefix,
    authority,
  });
  const redis = new Redis(services.valkey.streamsUrl);
  const keys = [
    `${prefix}:subagent-web:${rootRunId}:search`,
    `${prefix}:subagent-web:${rootRunId}:read`,
  ];
  try {
    for (const key of keys) await redis.hset(key, 'total', 1);
    await streams.removeRuns([rootRunId]);
    expect(await redis.exists(...keys)).toBe(0);

    for (const key of keys) await redis.hset(key, 'total', 1);
    await streams.removeKeys(keys);
    expect(await redis.exists(...keys)).toBe(0);
  } finally {
    await redis.del(...keys).catch(() => undefined);
    redis.disconnect();
    await streams.close();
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
    await pools.migrator.query(
      `INSERT INTO app.message_workflow_applications
        (org_id,message_id,workflow_id,workflow_title,workflow_scope,source,operation_id)
       VALUES($1,$2,$3,'F18 convergence','organization','tool',$4)`,
      [
        scenario.orgId,
        scenario.assistantMessageId,
        workflowId,
        scenario.operationId,
      ],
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
    const applications = await pools.migrator.query(
      `SELECT workflow_title,workflow_scope,operation_id FROM app.message_workflow_applications
       WHERE org_id=$1 AND workflow_id=$2`,
      [scenario.orgId, workflowId],
    );
    expect(applications.rows).toEqual([
      {
        workflow_title: 'F18 convergence',
        workflow_scope: 'organization',
        operation_id: scenario.operationId,
      },
    ]);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('single document delete uses lifecycle admission while preserving the existing response path', async ({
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
    const { documentId } = await seedDocument(pools, scenario);
    const service = new DocumentsService(
      database,
      new DocumentRepository(),
      undefined as never,
      undefined as never,
    );
    await service.delete(
      { orgId: scenario.orgId, userId: scenario.users.owner, role: 'owner' },
      scenario.projectId,
      documentId,
    );
    const rows = await pools.migrator.query(
      `SELECT status,basis,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE resource_id=$1) AS ledger_count
       FROM app.lifecycle_deletion_work WHERE resource_id=$1`,
      [documentId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      status: 'running',
      basis: 'document_delete',
      ledger_count: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('bulk document delete uses the same lifecycle admission lane per item', async ({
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
    const { documentId } = await seedDocument(pools, scenario);
    const result = await new FolderDeleteService(database).deleteDocuments(
      { orgId: scenario.orgId, userId: scenario.users.owner, role: 'owner' },
      { kind: 'project', projectId: scenario.projectId },
      [documentId],
    );
    expect(result.succeeded).toEqual([documentId]);
    const rows = await pools.migrator.query(
      `SELECT basis,status FROM app.lifecycle_deletion_work WHERE resource_id=$1`,
      [documentId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      basis: 'document_delete',
      status: 'running',
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('project cascade writes v2 ledger rows for contained chats as well as documents', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query(
        'SELECT set_config($1,$2,false),set_config($3,$4,false)',
        ['app.org_id', scenario.orgId, 'app.user_id', scenario.users.owner],
      );
      const result = await client.query<{ project_delete: unknown }>(
        'SELECT ops.project_delete($1,$2,$3,$4,$5) AS project_delete',
        [
          scenario.orgId,
          scenario.users.owner,
          scenario.projectId,
          1000,
          'test',
        ],
      );
      expect(result.rows[0]?.project_delete).toBeTruthy();
    } finally {
      await client.end().catch(() => undefined);
    }
    const rows = await pools.migrator.query(
      `SELECT resource_type,resource_id,cause,schema_version,stream_keys,cache_keys FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_id IN ($2,$3) ORDER BY resource_type`,
      [scenario.orgId, documentId, scenario.projectChatId],
    );
    expect(rows.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          resource_type: 'document',
          resource_id: documentId,
          cause: 'project_cascade',
        }),
        expect.objectContaining({
          resource_type: 'chat',
          resource_id: scenario.projectChatId,
          cause: 'project_cascade',
          schema_version: 2,
          stream_keys: [`test:{run-streams}:${scenario.runId}:events`],
          cache_keys: [
            `test:{run-streams}:${scenario.runId}:guard`,
            `test:{run-streams}:${scenario.runId}:generation`,
          ],
        }),
      ]),
    );
  } finally {
    await pools.close();
  }
});

test('project cascade inventory covers descendant subagent stream and budget keys', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const childRunId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at,parent_run_id,root_run_id,depth)
       VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','child input','completed',
         1000,1000,'child brief',clock_timestamp(),$4,$4,1)`,
      [childRunId, scenario.orgId, scenario.users.owner, scenario.runId],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,duration_ms,started_at,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','completed','{}',2,10,
         clock_timestamp(),clock_timestamp())`,
      [
        scenario.orgId,
        delegationId,
        scenario.runId,
        scenario.operationId,
        childRunId,
      ],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query(
        'SELECT set_config($1,$2,false),set_config($3,$4,false)',
        ['app.org_id', scenario.orgId, 'app.user_id', scenario.users.owner],
      );
      const result = await client.query<{ project_delete: unknown }>(
        'SELECT ops.project_delete($1,$2,$3,$4,$5) AS project_delete',
        [
          scenario.orgId,
          scenario.users.owner,
          scenario.projectId,
          1000,
          'test',
        ],
      );
      expect(result.rows[0]?.project_delete).toBeTruthy();
    } finally {
      await client.end().catch(() => undefined);
    }
    const proof = await pools.migrator.query<{
      run_ids: string[];
      stream_keys: string[];
      cache_keys: string[];
    }>(
      `SELECT w.run_ids,l.stream_keys,l.cache_keys
       FROM app.chat_deletion_work w
       JOIN ops.deletion_ledger l
         ON l.org_id=w.org_id AND l.resource_type='chat' AND l.resource_id=w.chat_id
       WHERE w.org_id=$1 AND w.chat_id=$2`,
      [scenario.orgId, scenario.projectChatId],
    );
    expect(proof.rows[0]?.run_ids).toEqual(
      expect.arrayContaining([scenario.runId, childRunId]),
    );
    expect(proof.rows[0]?.stream_keys).toEqual(
      expect.arrayContaining([
        `test:{run-streams}:${scenario.runId}:events`,
        `test:{run-streams}:${childRunId}:events`,
      ]),
    );
    expect(proof.rows[0]?.cache_keys).toEqual(
      expect.arrayContaining([
        `test:{run-streams}:${childRunId}:guard`,
        `test:{run-streams}:${childRunId}:generation`,
        `test:subagent-web:${scenario.runId}:search`,
        `test:subagent-web:${scenario.runId}:read`,
      ]),
    );
  } finally {
    await pools.close();
  }
});

test('workflow deletion honors an existing lifecycle admission without a second handler or ledger row', async ({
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
       VALUES($1,$2,'organization','organization',$3,$4,'Concurrent workflow','Return a short answer.')`,
      [
        scenario.orgId,
        workflowId,
        scenario.users.owner,
        `f18-concurrent-${workflowId}`,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.lifecycle_deletion_work
        (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
       VALUES($1,'workflow',$2,'workflow_delete',$3,$4,'running',clock_timestamp())`,
      [
        scenario.orgId,
        workflowId,
        scenario.users.owner,
        `workflow_delete:workflow:${workflowId}`,
      ],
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
    const state = await pools.migrator.query<{
      workflows: number;
      work: number;
      ledger: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM app.workflows WHERE org_id=$1 AND id=$2) AS workflows,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE org_id=$1 AND resource_id=$2) AS work,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2) AS ledger`,
      [scenario.orgId, workflowId],
    );
    expect(state.rows[0]).toEqual({ workflows: 1, work: 1, ledger: 0 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
