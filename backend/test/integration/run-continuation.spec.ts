import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import {
  AiRunRepository,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import { RunContinuationService } from '../../src/modules/chat/run-continuation.service.js';
import { StepCoordinator } from '../../src/modules/chat/step-coordinator.js';
import { JobExecutor } from '../../src/modules/platform/job-executor.js';
import { AttemptService } from '../../src/modules/usage/index.js';
import { stepJobId } from '../../src/modules/chat/step-job-id.js';
import {
  AiStepRepository,
  OutboxRepository,
} from '../../src/infrastructure/db/index.js';

test('enqueueWithin inserts the waiting parent continuation exactly once under concurrency', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const runs = new AiRunRepository();
    const runId = randomUUID();
    await ai.withTenant(0, async (tx) => {
      await runs.insert(tx, {
        id: runId,
        orgId: tenant.orgId,
        initiatingUserId: tenant.userId,
        profileId: 'test-profile',
        profileVersion: 1,
        resolvedConfig: {
          queue: 'ai-interactive',
          priority: 1,
        },
        modelId: 'synthetic/test',
        inputText: 'waiting parent',
        inputBudgetTokens: 1000,
        outputBudgetTokens: 100,
      });
      expect(
        await runs.transition(tx, {
          runId,
          expectedVersion: 1,
          from: 'queued',
          to: 'running',
          nextSequence: 2,
        }),
      ).toBe(true);
    });

    const service = new RunContinuationService();
    const outcomes = await Promise.all([
      ai.database.withTenant(tenant, (tx) => service.enqueueWithin(tx, runId)),
      ai.database.withTenant(tenant, (tx) => service.enqueueWithin(tx, runId)),
    ]);
    expect(outcomes.sort()).toEqual(['already pending', 'enqueued']);

    const rows = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const steps = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM app.ai_steps WHERE org_id=$1 AND run_id=$2 AND sequence=2',
        [tenant.orgId, runId],
      );
      const jobs = await client.query<{ count: string; queue_name: string }>(
        `SELECT count(*)::text AS count,min(queue_name) AS queue_name
         FROM ops.outbox WHERE org_id=$1 AND type='run.advance.v1'
         AND payload->>'runId'=$2 AND (payload->>'sequence')::int=2`,
        [tenant.orgId, runId],
      );
      return {
        steps: Number(steps.rows[0]?.count),
        jobs: Number(jobs.rows[0]?.count),
        queue: jobs.rows[0]?.queue_name,
      };
    });
    expect(rows).toEqual({ steps: 1, jobs: 1, queue: 'ai-interactive' });
  } finally {
    await ai.close();
  }
});

test('an external continuation commit waits without scheduling its successor', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const runs = new AiRunRepository();
    const steps = new AiStepRepository();
    const runId = randomUUID();
    await ai.withTenant(0, async (tx) => {
      await runs.insert(tx, {
        id: runId,
        orgId: tenant.orgId,
        initiatingUserId: tenant.userId,
        profileId: 'test-profile',
        profileVersion: 1,
        resolvedConfig: { queue: 'ai-interactive', priority: 1 },
        modelId: 'synthetic/test',
        inputText: 'waiting parent',
        inputBudgetTokens: 1000,
        outputBudgetTokens: 100,
      });
      await steps.insertInitial(tx, {
        id: randomUUID(),
        runId,
        sequence: 1,
        expectedVersion: 1,
      });
    });
    const coordinator = new StepCoordinator(
      ai.database,
      runs,
      steps,
      new AttemptService(),
      new OutboxRepository(),
      new JobExecutor(ai.database),
    );
    const job = {
      outboxId: stepJobId(runId, 1),
      type: 'run.start.v1' as const,
      ctx: tenant,
      payload: { runId, sequence: 1, expectedVersion: 1 },
    };
    const claimed = await coordinator.claim(job);
    expect(claimed.kind).toBe('claimed');
    if (claimed.kind !== 'claimed') throw new Error('Fixture claim failed');
    expect(
      await coordinator.commit(job, claimed.claim, {
        state: 'committed',
        text: '',
        data: { waiting: true },
        advancement: 'continuation',
        continuation: 'external',
        terminal: false,
        outcome: 'succeeded',
      }),
    ).toBe('committed');

    const before = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const stepCount = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM app.ai_steps WHERE org_id=$1 AND run_id=$2',
        [tenant.orgId, runId],
      );
      const outboxCount = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ops.outbox
         WHERE org_id=$1 AND type='run.advance.v1' AND payload->>'runId'=$2`,
        [tenant.orgId, runId],
      );
      return {
        steps: Number(stepCount.rows[0]?.count),
        jobs: Number(outboxCount.rows[0]?.count),
      };
    });
    expect(before).toEqual({ steps: 1, jobs: 0 });

    const service = new RunContinuationService();
    expect(
      await ai.database.withTenant(tenant, (tx) =>
        service.enqueueWithin(tx, runId),
      ),
    ).toBe('enqueued');
  } finally {
    await ai.close();
  }
});
