import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { test } from '../setup/file-services.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import type { OpenRouterGenerationClient } from '../../src/infrastructure/ai/index.js';
import { UsageReconciliationService } from '../../src/modules/usage/usage-reconciliation.service.js';

type BackendClient = Awaited<ReturnType<typeof openBackendClient>>;
async function seedUsage(
  migrator: BackendClient,
  input: {
    orgId: string;
    userId: string;
    attemptId: string;
    generationId: string;
  },
) {
  await migrator.query(
    `INSERT INTO app.usage_events(
      attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
      profile_id,estimated_input_tokens,reserved_input_tokens,reserved_output_tokens,
      estimator_version,generation_id,outcome,settled_at)
     VALUES($1,$2,$3,$4,$5,'openai/test','openai','chat',1,1,1,'test-v1',$6,'unknown',now() - interval '1 minute')`,
    [
      input.attemptId,
      input.orgId,
      input.userId,
      randomUUID(),
      randomUUID(),
      input.generationId,
    ],
  );
}
function metadata(totalCost = '0.0000000000000100') {
  return {
    id: 'gen-test',
    totalCost,
    inputTokens: 12,
    outputTokens: 7,
    cachedInputTokens: 2,
    reasoningOutputTokens: 3,
    provider: 'openai',
  };
}
function database(services: { appUrl: string }) {
  return new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 4,
    statementTimeoutMs: 5000,
  });
}

test('F17 concurrent reconciliation sweeps claim each generation once and backfill exact metadata idempotently', async ({
  services,
}) => {
  const migrator = await openBackendClient(services.migratorUrl);
  const db = database(services);
  try {
    const orgId = randomUUID();
    const userId = randomUUID();
    const attemptId = randomUUID();
    await seedUsage(migrator, {
      orgId,
      userId,
      attemptId,
      generationId: 'gen-exact',
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const fetchMetadata = vi
      .fn()
      .mockImplementationOnce(async () => {
        await firstGate;
        return metadata();
      })
      .mockImplementation(async () => metadata());
    const service = new UsageReconciliationService(db, {
      fetchMetadata,
    } as unknown as OpenRouterGenerationClient);
    const firstPromise = service.sweep();
    await expect
      .poll(() => fetchMetadata.mock.calls.length, { timeout: 5000 })
      .toBe(1);
    const second = await service.sweep();
    expect(second).toEqual({
      scanned: 0,
      backfilled: 0,
      failed: 0,
      skipped: 1,
    });
    releaseFirst();
    await expect(firstPromise).resolves.toEqual({
      scanned: 1,
      backfilled: 1,
      failed: 0,
      skipped: 0,
    });
    expect(fetchMetadata).toHaveBeenCalledTimes(1);
    const row = await migrator.query<{
      cost_usd: string;
      reported_input_tokens: number;
      reported_output_tokens: number;
    }>(
      `SELECT cost_usd::text,reported_input_tokens,reported_output_tokens
       FROM app.usage_events WHERE attempt_id=$1`,
      [attemptId],
    );
    expect(row.rows[0]).toEqual({
      cost_usd: '0.0000000000000100',
      reported_input_tokens: 12,
      reported_output_tokens: 7,
    });
    await expect(service.sweep()).resolves.toEqual({
      scanned: 0,
      backfilled: 0,
      failed: 0,
      skipped: 0,
    });
  } finally {
    await db.close();
    await migrator.end().catch(() => undefined);
  }
});

test('F17 reconciliation failure is bounded, audited to the system lane, and retried later', async ({
  services,
}) => {
  const migrator = await openBackendClient(services.migratorUrl);
  const db = database(services);
  try {
    const orgId = randomUUID();
    const userId = randomUUID();
    const attemptId = randomUUID();
    await seedUsage(migrator, {
      orgId,
      userId,
      attemptId,
      generationId: 'gen-failure',
    });
    const fetchMetadata = vi.fn(async () => {
      throw new Error('upstream unavailable');
    });
    const service = new UsageReconciliationService(db, {
      fetchMetadata,
    } as unknown as OpenRouterGenerationClient);
    await expect(service.sweep()).resolves.toEqual({
      scanned: 1,
      backfilled: 0,
      failed: 1,
      skipped: 0,
    });
    const row = await migrator.query<{
      reconciliation_attempts: number;
      reconciliation_error_code: string;
      delayed: boolean;
    }>(
      `SELECT reconciliation_attempts,reconciliation_error_code,
              reconciliation_next_attempt_at > now() AS delayed
       FROM app.usage_events WHERE attempt_id=$1`,
      [attemptId],
    );
    expect(row.rows[0]).toEqual({
      reconciliation_attempts: 1,
      reconciliation_error_code: 'metadata_fetch_failed',
      delayed: true,
    });
    const audit = await migrator.query<{
      actor_user_id: string | null;
      outcome: string;
    }>(
      `SELECT actor_user_id,outcome FROM ops.audit_events
       WHERE type='usage.reconciliation_completed.v1' AND org_id=$1`,
      [orgId],
    );
    expect(audit.rows[0]).toEqual({ actor_user_id: null, outcome: 'failure' });
  } finally {
    await db.close();
    await migrator.end().catch(() => undefined);
  }
});

test('F17 reconciliation audit counts are tenant-correct when one sweep spans organizations', async ({
  services,
}) => {
  const migrator = await openBackendClient(services.migratorUrl);
  const db = database(services);
  try {
    const firstOrg = randomUUID();
    const secondOrg = randomUUID();
    await seedUsage(migrator, {
      orgId: firstOrg,
      userId: randomUUID(),
      attemptId: randomUUID(),
      generationId: 'gen-org-one',
    });
    await seedUsage(migrator, {
      orgId: secondOrg,
      userId: randomUUID(),
      attemptId: randomUUID(),
      generationId: 'gen-org-two',
    });
    const fetchMetadata = vi.fn(async () => metadata('0.0100'));
    const service = new UsageReconciliationService(db, {
      fetchMetadata,
    } as unknown as OpenRouterGenerationClient);
    await expect(service.sweep()).resolves.toEqual({
      scanned: 2,
      backfilled: 2,
      failed: 0,
      skipped: 0,
    });
    const audit = await migrator.query<{
      org_id: string;
      metadata: {
        sweepId: string;
        scanned: number;
        backfilled: number;
        failed: number;
        skipped: number;
      };
    }>(
      `SELECT org_id,metadata FROM ops.audit_events
       WHERE type='usage.reconciliation_completed.v1' AND org_id = ANY($1::uuid[])
       ORDER BY org_id`,
      [[firstOrg, secondOrg].sort()],
    );
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows.map((row) => row.org_id).sort()).toEqual(
      [firstOrg, secondOrg].sort(),
    );
    for (const row of audit.rows) {
      expect(row.metadata).toMatchObject({
        scanned: 1,
        backfilled: 1,
        failed: 0,
        skipped: 0,
      });
    }
    expect(new Set(audit.rows.map((row) => row.metadata.sweepId)).size).toBe(1);
  } finally {
    await db.close();
    await migrator.end().catch(() => undefined);
  }
});
