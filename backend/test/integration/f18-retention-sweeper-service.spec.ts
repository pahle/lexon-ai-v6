import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { RetentionSweepService } from '../../src/modules/lifecycle/retention-sweep.service.js';
import { RunStreams } from '../../src/infrastructure/queue/run-streams.js';

test('service-lane retention sweep discovers policy organizations and is bounded/idempotent', async ({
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
      `UPDATE app.chats SET last_activity_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    const service = new RetentionSweepService(database, 'test-prefix');
    const at = new Date('2026-12-19T12:00:00.000Z');
    const first = await service.sweep(at, 100);
    const second = await service.sweep(at, 100);
    expect(first).toMatchObject({ organizations: 1, warningItemsCreated: 1 });
    expect(second).toMatchObject({ organizations: 1, warningItemsCreated: 0 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('AI-results retention physically removes terminal run stream and cache keys', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const redis = new Redis(services.valkey.streamsUrl);
  const streams = new RunStreams({
    url: services.valkey.streamsUrl,
    prefix: 'test-prefix',
    authority: {
      authorizeActive: async () => undefined,
      authorizeTerminal: async () => undefined,
      reconcile: async () => [],
    },
  });
  try {
    const scenario = await createProjectScenario(pools);
    const runId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at)
       VALUES ($1,$2,$3,'test-profile',1,'{}','synthetic/test','orphan','completed',1000,1000,'done',$4)`,
      [
        runId,
        scenario.orgId,
        scenario.users.owner,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    await pools.migrator.query(
      'INSERT INTO app.organization_retention_policies(org_id,ai_results_retention_days) VALUES($1,30)',
      [scenario.orgId],
    );
    const keys = [
      `test-prefix:{run-streams}:${runId}:events`,
      `test-prefix:{run-streams}:${runId}:guard`,
      `test-prefix:{run-streams}:${runId}:generation`,
    ];
    const [eventsKey, guardKey, generationKey] = keys as [
      string,
      string,
      string,
    ];
    await redis.set(eventsKey, 'stream');
    await redis.set(guardKey, 'guard');
    await redis.set(generationKey, 'generation');
    const service = new RetentionSweepService(database, 'test-prefix', streams);
    await service.sweep(new Date('2026-12-19T12:00:00.000Z'), 100);
    expect(await redis.exists(...keys)).toBe(3);
    await service.sweep(new Date('2026-12-26T12:00:00.000Z'), 100);
    expect(await redis.exists(...keys)).toBe(0);
  } finally {
    await streams.close().catch(() => undefined);
    redis.disconnect();
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('malformed AI artifact ledger keys fail closed and remain retryable', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const redis = new Redis(services.valkey.streamsUrl);
  const streams = new RunStreams({
    url: services.valkey.streamsUrl,
    prefix: 'test-prefix',
    authority: {
      authorizeActive: async () => undefined,
      authorizeTerminal: async () => undefined,
      reconcile: async () => [],
    },
  });
  try {
    const scenario = await createProjectScenario(pools);
    const artifactId = randomUUID();
    const workId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.lifecycle_deletion_work
        (org_id,id,resource_type,resource_id,basis,idempotency_key,status,started_at)
       VALUES($1,$2,'ai_run_artifacts',$3,'ai_results_retention',$4,'running',clock_timestamp())`,
      [scenario.orgId, workId, artifactId, `test:${workId}`],
    );
    await pools.migrator.query(
      `INSERT INTO ops.deletion_ledger
        (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
       VALUES($1,$2,2,'ai_run_artifacts',$3::uuid,'[]'::jsonb,'[]'::jsonb,
         jsonb_build_array('test-prefix:{run-streams}:'||$3::text||':events',7),
         jsonb_build_array('test-prefix:{run-streams}:'||$3::text||':guard'),NULL,'ai_results_retention',clock_timestamp())`,
      [scenario.orgId, randomUUID(), artifactId],
    );
    const service = new RetentionSweepService(database, 'test-prefix', streams);
    await expect(service.sweep(new Date(), 100)).rejects.toMatchObject({
      name: 'ZodError',
    });
    const state = await pools.migrator.query(
      `SELECT status FROM app.lifecycle_deletion_work WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, workId],
    );
    expect(state.rows[0]?.status).toBe('running');
  } finally {
    await streams.close().catch(() => undefined);
    redis.disconnect();
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
