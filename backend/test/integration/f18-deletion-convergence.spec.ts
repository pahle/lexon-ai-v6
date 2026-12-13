import { createHash, randomUUID } from 'node:crypto';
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
