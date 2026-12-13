import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { createHash } from 'node:crypto';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { RetentionPolicyService } from '../../src/modules/lifecycle/retention-policy.service.js';

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'retention.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'retention.pdf','application/pdf',128,decode($4,'hex'),'org/retention/v1.pdf','ready',$5)`,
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

test('retention sweep creates one seven-day warning, never deletes early, and is idempotent', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const now = new Date('2026-12-19T12:00:00.000Z');
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies
        (org_id,conversations_retention_days,documents_retention_days)
       VALUES($1,30,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET last_activity_at=$3,created_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET created_at=$3 WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, documentId, new Date('2026-11-01T00:00:00Z')],
    );
    const sweep = async () => {
      const client = await openBackendClient(services.appUrl);
      try {
        await client.query('SELECT set_config($1,$2,false)', [
          'app.org_id',
          scenario.orgId,
        ]);
        const result = await client.query<{ result: Record<string, unknown> }>(
          'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
          [scenario.orgId, now, 'test-prefix', 100],
        );
        return result.rows[0]?.result ?? {};
      } finally {
        await client.end().catch(() => undefined);
      }
    };
    const first = await sweep();
    const second = await sweep();
    expect(first).toMatchObject({ warningItemsCreated: 2, executed: 0 });
    expect(second).toMatchObject({ warningItemsCreated: 0, executed: 0 });
    const state = await pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.retention_warning_items WHERE org_id=$1 AND status='pending') AS pending,
        (SELECT count(*)::int FROM app.retention_warning_items WHERE org_id=$1) AS items,
        (SELECT count(*)::int FROM app.retention_warning_items WHERE org_id=$1 AND delete_after=$2) AS seven_day,
        (SELECT count(*)::int FROM app.chats WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL) AS live_chats,
        (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$4 AND deleted_at IS NULL) AS live_documents`,
      [
        scenario.orgId,
        new Date('2026-12-26T12:00:00.000Z'),
        scenario.projectChatId,
        documentId,
      ],
    );
    expect(state.rows[0]).toEqual({
      pending: 2,
      items: 2,
      seven_day: 2,
      live_chats: 1,
      live_documents: 1,
    });
    const audit = await pools.migrator.query(
      `SELECT type,metadata,actor_user_id FROM ops.audit_events
       WHERE org_id=$1 AND type IN ('retention.warning_created.v1','retention.sweep_completed.v1')
       ORDER BY occurred_at`,
      [scenario.orgId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      type: 'retention.warning_created.v1',
      actor_user_id: null,
    });
    expect(audit.rows[0].metadata).toMatchObject({ itemCount: 2 });
    expect(audit.rows[0].metadata.batchId).toMatch(/^[0-9a-f-]{36}$/i);
  } finally {
    await pools.close();
  }
});

test('due sweep skips held documents visibly, executes chats with stream keys, and executes after lift', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const warnAt = new Date('2026-12-19T12:00:00.000Z');
    const dueAt = new Date('2026-12-26T12:00:00.000Z');
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies
        (org_id,conversations_retention_days,documents_retention_days)
       VALUES($1,30,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET last_activity_at=$3,created_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET created_at=$3 WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, documentId, new Date('2026-11-01T00:00:00Z')],
    );
    const sweep = async (at: Date) => {
      const client = await openBackendClient(services.appUrl);
      try {
        await client.query('SELECT set_config($1,$2,false)', [
          'app.org_id',
          scenario.orgId,
        ]);
        const result = await client.query<{ result: Record<string, unknown> }>(
          'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
          [scenario.orgId, at, 'test-prefix', 100],
        );
        return result.rows[0]?.result ?? {};
      } finally {
        await client.end().catch(() => undefined);
      }
    };
    await sweep(warnAt);
    const holdId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES($1,$2,'document',$3,$4)`,
      [scenario.orgId, holdId, documentId, scenario.users.owner],
    );
    const due = await sweep(dueAt);
    expect(due).toMatchObject({ executed: 1, held: 1 });
    const duringHold = await pools.migrator.query(
      `SELECT
        (SELECT deleted_at IS NULL FROM app.documents WHERE org_id=$1 AND id=$2) AS document_live,
        (SELECT deleted_at IS NOT NULL FROM app.chats WHERE org_id=$1 AND id=$3) AS chat_deleted,
        (SELECT status FROM app.retention_warning_items WHERE org_id=$1 AND resource_type='document' AND resource_id=$2) AS document_item,
        (SELECT jsonb_array_length(stream_keys) FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='chat' AND resource_id=$3) AS stream_count`,
      [scenario.orgId, documentId, scenario.projectChatId],
    );
    expect(duringHold.rows[0]).toEqual({
      document_live: true,
      chat_deleted: true,
      document_item: 'held',
      stream_count: 1,
    });
    await pools.migrator.query(
      `UPDATE app.legal_holds SET lifted_by_user_id=$3,lifted_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, holdId, scenario.users.admin],
    );
    const afterLift = await sweep(new Date('2026-12-26T13:00:00.000Z'));
    expect(afterLift).toMatchObject({ executed: 1, held: 0 });
    const final = await pools.migrator.query(
      `SELECT deleted_at IS NOT NULL AS deleted,
        (SELECT status FROM app.retention_warning_items WHERE org_id=$1 AND resource_type='document' AND resource_id=$2) AS item,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='document' AND resource_id=$2) AS ledger
       FROM app.documents WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, documentId],
    );
    expect(final.rows[0]).toEqual({
      deleted: true,
      item: 'executed',
      ledger: 1,
    });
  } finally {
    await pools.close();
  }
});

test('disabling or extending retention cancels unaffected pending warning items', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const warnAt = new Date('2026-12-19T12:00:00.000Z');
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,conversations_retention_days) VALUES($1,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET last_activity_at=$3,created_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query('SELECT set_config($1,$2,false)', [
        'app.org_id',
        scenario.orgId,
      ]);
      await client.query('SELECT ops.retention_sweep_org($1,$2,$3,$4)', [
        scenario.orgId,
        warnAt,
        'test-prefix',
        100,
      ]);
      await pools.migrator.query(
        `UPDATE app.organization_retention_policies SET conversations_retention_days=3650 WHERE org_id=$1`,
        [scenario.orgId],
      );
      const result = await client.query<{ result: Record<string, unknown> }>(
        'SELECT ops.retention_sweep_org($1,$2,$3,$4) AS result',
        [
          scenario.orgId,
          new Date('2026-12-20T12:00:00.000Z'),
          'test-prefix',
          100,
        ],
      );
      expect(result.rows[0]?.result).toMatchObject({
        cancelled: 1,
        executed: 0,
      });
    } finally {
      await client.end().catch(() => undefined);
    }
    const item = await pools.migrator.query(
      `SELECT status,(SELECT deleted_at IS NULL FROM app.chats WHERE org_id=$1 AND id=$2) AS live
       FROM app.retention_warning_items WHERE org_id=$1 AND resource_id=$2`,
      [scenario.orgId, scenario.projectChatId],
    );
    expect(item.rows[0]).toEqual({ status: 'cancelled', live: true });
  } finally {
    await pools.close();
  }
});

test('owner retry requeues a failed due item and the retry executes idempotently', async ({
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
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,conversations_retention_days) VALUES($1,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET last_activity_at=$3,created_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    const batchId = randomUUID();
    const itemId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.retention_warning_batches(org_id,id,delete_after,item_count,failed_count)
       VALUES($1,$2,$3,1,1)`,
      [scenario.orgId, batchId, new Date('2026-12-01T00:00:00.000Z')],
    );
    await pools.migrator.query(
      `INSERT INTO app.retention_warning_items
        (org_id,id,batch_id,resource_type,resource_id,status,delete_after,failure_code)
       VALUES($1,$2,$3,'chat',$4,'failed',$5,'execution_failed')`,
      [
        scenario.orgId,
        itemId,
        batchId,
        scenario.projectChatId,
        new Date('2026-12-01T00:00:00.000Z'),
      ],
    );
    const service = new RetentionPolicyService(database);
    const first = await service.retryFailed({
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner',
    });
    expect(first).toEqual({ retriedCount: 1 });
    const state = await pools.migrator.query<{
      item: string;
      deleted: boolean;
      ledger: number;
    }>(
      `SELECT
        (SELECT status FROM app.retention_warning_items WHERE org_id=$1 AND id=$2) AS item,
        (SELECT deleted_at IS NOT NULL FROM app.chats WHERE org_id=$1 AND id=$3) AS deleted,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='chat' AND resource_id=$3) AS ledger`,
      [scenario.orgId, itemId, scenario.projectChatId],
    );
    expect(state.rows[0]).toEqual({
      item: 'executed',
      deleted: true,
      ledger: 1,
    });
    const second = await service.retryFailed({
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner',
    });
    expect(second).toEqual({ retriedCount: 0 });
    const ledger = await pools.migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='chat' AND resource_id=$2`,
      [scenario.orgId, scenario.projectChatId],
    );
    expect(ledger.rows[0]?.n).toBe(1);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
