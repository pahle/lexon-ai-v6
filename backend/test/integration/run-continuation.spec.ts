import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import {
  AiRunRepository,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import { RunContinuationService } from '../../src/modules/chat/run-continuation.service.js';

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
