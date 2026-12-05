import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { durableRunState } from '../../src/infrastructure/db/testing/durable-state.js';
import {
  AiCapacityRepository,
  OutboxRepository,
  TenantDatabase,
  DispatcherSession,
  RunActorFactsRepository,
  AiRunRepository,
} from '../../src/infrastructure/db/index.js';
import {
  ModelAllowlistSchema,
  createScriptedModelGateway,
} from '../../src/infrastructure/ai/index.js';
import {
  QueueConsumer,
  QueueProducer,
  CancelSignals,
} from '../../src/infrastructure/queue/index.js';
import { CancelService } from '../../src/modules/chat/cancel.service.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import type { RunActor } from '../../src/modules/identity-access/index.js';
import {
  JobExecutor,
  JobRegistry,
  OutboxDispatcher,
} from '../../src/modules/platform/index.js';
import { createAiHarness, measureHop } from '../setup/ai-harness.js';
import type { RunProfile } from '../../src/modules/chat/run-contracts.js';
import { stepJobId } from '../../src/modules/chat/step-job-id.js';
import { requireSession } from '../../src/infrastructure/db/tenant-session.js';
import type { JobEnvelope } from '../../src/infrastructure/db/job-envelope.js';

// Boot the file-scoped services fixture inside the hook budget, not the
// test body's 30s: the fixture clones a database and provisions bucket/
// queue resources (~15s of container-boot variance), and this file's
// single test exists to measure a 3s path. See F6 review 2026-12-03.
test.beforeAll(({ services }) => {
  void services;
});

const model = 'openai/gpt-6-luna';
const profile: RunProfile = {
  id: 'hop-test-profile',
  version: 1,
  allowedModels: [model],
  defaultModel: model,
  queue: 'ai-interactive',
  priority: 5,
  maxIterations: 2,
  tokenBudget: 4000,
  maxOutputTokens: 100,
  contextBudgets: {},
  capabilities: [],
};

function actorScope<T>(
  tenant: { orgId: string; userId: string },
  auth: RunAuthorizationService,
  work: (actor: RunActor) => Promise<T>,
) {
  const request = {};
  const identities = new RequestIdentity();
  identities.prepare(
    request,
    {
      identity: {
        userId: tenant.userId,
        sessionId: randomUUID(),
        activeOrganizationId: tenant.orgId,
        channel: 'cookie',
        platformAdmin: false,
        mfaVerifiedAt: null,
        reauthenticatedAt: null,
      },
      tenant: { orgId: tenant.orgId, userId: tenant.userId, role: 'owner' },
      summary: {
        version: 1,
        user: {
          version: 1,
          id: tenant.userId,
          name: 'Fixture',
          email: 'fixture@example.test',
          emailVerified: true,
          twoFactorEnabled: false,
          jobTitle: null,
          onboardingCompleted: true,
        },
        organization: {
          version: 1,
          id: tenant.orgId,
          name: 'Fixture',
          slug: 'Fixture',
          kind: 'personal',
          state: 'active',
          require2fa: false,
          role: 'owner',
          createdAt: new Date().toISOString(),
        },
        platformAdmin: false,
        organizationMemberCount: null,
      },
    },
    new Headers(),
  );
  return identities.run(request, () =>
    auth.withActor(currentVerifiedIdentity(), work),
  );
}

test('measureHop records commit-ready to durable run claim across actual dispatcher and worker', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const tenant = ai.tenants[0]!;
  const database = ai.database as TenantDatabase;
  const authorization = new RunAuthorizationService();
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const claimAt = new Map<string, number>();
  const claimOutcomes = new Map<string, string[]>();
  const repoTraces: string[] = [];
  const readyAt = new Map<string, number>();
  const waiters = new Map<string, (at: number) => void>();
  const scripts = Array.from({ length: 21 }, () => ({
    events: [
      { type: 'text' as const, text: 'ok' },
      { type: 'usage' as const, usage: { inputTokens: 20, outputTokens: 1 } },
      {
        type: 'outcome' as const,
        outcome: {
          finishReason: 'length' as const,
          attemptOutcome: 'succeeded' as const,
          retryable: false,
          usage: { inputTokens: 20, outputTokens: 1 },
        },
      },
    ],
  }));
  // The real abort channel: cancel() only publishes; the executing step
  // aborts when the signal lands (or the subscriber's durable poll sees
  // 'cancelling') and commits the cancellation through the coordinator.
  const signals = new CancelSignals({
    url: services.valkey.streamsUrl,
    prefix: services.queuePrefix,
    databaseUrl: services.appUrl,
    database,
    runs: new AiRunRepository(),
  });
  const harness = await createAiHarness(
    {
      database,
      capacity: ai.capacity as AiCapacityRepository,
      capacityConfig: ai.capacityConfig,
      allowlist,
      authorization,
      close: async () => undefined,
    },
    { profiles: [profile], contexts: [], tools: [] },
    createScriptedModelGateway(scripts),
    {
      onStepClaim(outboxId, at) {
        claimAt.set(outboxId, at);
        const ready = readyAt.get(outboxId);
        if (ready !== undefined) waiters.get(outboxId)?.(at);
      },
      onClaimOutcome(outboxId, kind, envelopeUserId) {
        const list = claimOutcomes.get(outboxId) ?? [];
        list.push(envelopeUserId ? kind : `${kind}|envelope-user-missing`);
        claimOutcomes.set(outboxId, list);
      },
      onStepRepoTrace(op, input, result) {
        repoTraces.push(`${op}(${input.slice(0, 120)})->${result}`);
        if (repoTraces.length > 200) repoTraces.splice(0, 100);
      },
    },
    { cancelSignals: signals },
  );
  const prefix = `${services.queuePrefix}:run-hop`;
  // Permits are Valkey keys (`<prefix>:limiter:ai-step:<orgId>:<slot>`) held
  // for the whole step execution and released in the consumer's finally —
  // after the handler has already committed 'cancelled' durably. Observing
  // 'cancelled' therefore does not imply the organization slot is free; the
  // next sample must wait on the observable release or it can start while
  // the permit is still held and measure fairness backpressure (busy) as a
  // queue hop — the busyOutcomes=1 flake of CI run 47047400598's class.
  const permitProbe = new Redis(services.valkey.limiterUrl);
  const permitKeysRemaining = async () =>
    (await permitProbe.keys(`${prefix}:limiter:ai-step:${tenant.orgId}:*`))
      .length;
  const releaseWaitsMs: number[] = [];
  let heldAtCancelledObservations = 0;
  const producer = new QueueProducer({ url: services.valkey.queueUrl, prefix });
  const consumer = new QueueConsumer(
    {
      url: services.valkey.queueUrl,
      limiterUrl: services.valkey.limiterUrl,
      prefix,
    },
    new JobExecutor(database),
  );
  const registry = new JobRegistry();
  // Track each job's handler outcome. A warm sample must measure an uncontended
  // hop: a run started while two earlier runs of the same organization still
  // execute is deferred by the two-slot organization permit (busyRetryMs plus
  // BullMQ delayed promotion), which is fairness backpressure, not queue hop.
  let busyOutcomes = 0;
  for (const type of ['run.start.v1', 'run.advance.v1', 'run.resume.v1'])
    registry.register(type, {
      strategy: 'durable-step',
      handle: async (job, context) => {
        const result = await harness.execute(job, context);
        if (result.kind === 'busy') busyOutcomes++;
        return result;
      },
    });
  // Sample isolation via the product cancel path: once the hop is measured
  // (durable claim observed) the run no longer needs to execute — cancelling
  // transitions it to 'cancelled' durably and releases the organization
  // claims in one tenant transaction, so the next sample starts uncontended
  // without paying the run's natural terminalization (~1s/sample, which
  // overflowed the 30s timeout on slower CI runners — run 46900262253).
  const cancelService = new CancelService(
    database,
    harness.runs,
    harness.steps,
    new RunActorFactsRepository(),
    authorization,
    undefined,
    signals,
  );
  const dispatcher = new OutboxDispatcher(
    new OutboxRepository(database),
    new DispatcherSession(services.appUrl),
    producer,
    {
      pollMs: 1000,
      retryBaseMs: 100,
      retryCapMs: 1000,
      batchSize: 50,
      leaseMs: 30_000,
      enqueueTimeoutMs: 2000,
    },
  );
  // The claim waiter is bounded: a hop that never lands must fail with the
  // phase-specific state of every link in the dispatch chain, not the bare
  // 30s test timeout. Normal hops are ~14ms and the poll fallback bounds a
  // missed wake at ~1-2s, so 8s is far beyond every healthy path yet early
  // enough to beat the test budget with diagnostics attached. F3 task 0e.
  const introspect = new Queue('ai-interactive', {
    prefix,
    connection: { url: services.valkey.queueUrl, maxRetriesPerRequest: 1 },
  });
  const waitForClaimWithDiagnostics = async (
    outboxId: string,
    ready: number,
    runId: string,
  ): Promise<number> => {
    const claim = new Promise<number>((resolve) => {
      waiters.set(outboxId, (at) => resolve(at - ready));
    });
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('claim-timeout')), 8000),
    );
    try {
      return await Promise.race([claim, timeout]);
    } catch {
      // Diagnostics through the migrator-lane probe: ops.outbox is
      // dispatcher-internal state without tenant RLS read paths, so the
      // honest read is the same probe lane other migration tests use.
      const probe = await openBackendClient(services.migratorUrl).catch(
        () => null,
      );
      let outboxRow: unknown = 'probe-unavailable';
      let runRow: unknown = 'probe-unavailable';
      let stepRows: unknown = 'probe-unavailable';
      if (probe) {
        try {
          // The discriminating evidence for f3 task 0e: if the step row is
          // claimed the durable claim LANDED and the failure is in the
          // harness observation path; if it is pending on a live run the
          // worker completed the job without claiming (silent stall); if
          // the run is cancelled the access-loss settle fired.
          [outboxRow, runRow, stepRows] = await Promise.all([
            probe
              .query(
                `SELECT id, sent_at, claimed_at, next_attempt_at, last_error_code,
                        claim_expires_at, attempts, user_id, org_id
                 FROM ops.outbox WHERE id=$1`,
                [outboxId],
              )
              .then((r) => r.rows[0] ?? null),
            probe
              .query(
                `SELECT status, run_version, next_sequence, initiating_user_id,
                        updated_at
                 FROM app.ai_runs WHERE id=$1`,
                [runId],
              )
              .then((r) => r.rows[0] ?? null),
            probe
              .query(
                `SELECT sequence, state, fence, expected_version, lease_until,
                        updated_at
                 FROM app.ai_steps WHERE run_id=$1
                 ORDER BY sequence ASC LIMIT 4`,
                [runId],
              )
              .then((r) => r.rows),
          ]);
        } catch (error) {
          outboxRow = `outbox-query-failed: ${error}`;
        } finally {
          await probe.end().catch(() => undefined);
        }
      }
      const [job, jobState] = await Promise.all([
        introspect.getJob(outboxId).catch(() => null),
        introspect
          .getJobState(outboxId)
          .catch((error: unknown) => `jobstate-failed: ${error}`),
      ]);
      const diagnostics = {
        event: 'f3_hop_claim_never',
        outboxId,
        outbox: outboxRow,
        run: runRow,
        steps: stepRows,
        claimHookSeen: claimAt.get(outboxId) ?? null,
        claimOutcomes: claimOutcomes.get(outboxId) ?? [],
        repoTraces: repoTraces.slice(-40),
        bullmq: {
          present: job !== null,
          state: jobState,
          attemptsMade: job?.attemptsMade ?? null,
        },
        dispatcher: {
          status: dispatcher.status(),
          progressing: dispatcher.isProgressing(5000),
        },
      };
      console.error(JSON.stringify(diagnostics));
      throw new Error(
        `step claim never landed within 8s: ${JSON.stringify(diagnostics)}`,
      );
    }
  };
  const abort = new AbortController();
  let dispatcherTask: Promise<void> | undefined;
  try {
    await consumer.start(registry);
    dispatcherTask = dispatcher.start(abort.signal);
    const result = await measureHop(
      {
        async run(count) {
          const samples: number[] = [];
          for (let index = 0; index < count + 1; index++) {
            const run = await actorScope(tenant, authorization, (actor) =>
              harness.start(actor, {
                profileId: profile.id,
                prompt: `Synthetic hop ${index}`,
              }),
            );
            const outboxId = stepJobId(run.runId, 1);
            const ready = performance.now();
            readyAt.set(outboxId, ready);
            const seen = claimAt.get(outboxId);
            if (seen !== undefined) samples.push(seen - ready);
            else
              samples.push(
                await waitForClaimWithDiagnostics(outboxId, ready, run.runId),
              );
            // The hop ended at the durable claim — end the run through the
            // product cancel path (scripted 'length' keeps step 1
            // non-terminal, so the cancel lands before any natural
            // completion and 'cancelled' is deterministic), then wait on the
            // observable cancelled state before the next sample.
            await actorScope(tenant, authorization, (actor) =>
              cancelService.cancel(actor, run.runId),
            );
            try {
              await expect
                .poll(
                  async () =>
                    (await durableRunState(services.migratorUrl, run.runId))
                      ?.status,
                  { interval: 100, timeout: 10_000 },
                )
                .toBe('cancelled');
            } catch (error) {
              // Stuck-cancelling diagnostics: the settle path is deferred to
              // the worker when cancel() returns early on a live claim, so
              // the dump captures every link — run row version/status, step
              // claim/lease, BullMQ job position, dispatcher health, and
              // permit retention — to identify which one broke.
              const probe = await openBackendClient(services.migratorUrl);
              try {
                const [runRow, stepRows, outboxRows] = await Promise.all([
                  probe.query(
                    `SELECT status, run_version, next_sequence, updated_at
                     FROM app.ai_runs WHERE org_id=$1 AND id=$2`,
                    [tenant.orgId, run.runId],
                  ),
                  probe.query(
                    `SELECT sequence, state, fence, lease_until, expected_version,
                            updated_at
                     FROM app.ai_steps WHERE org_id=$1 AND run_id=$2
                     ORDER BY sequence DESC LIMIT 3`,
                    [tenant.orgId, run.runId],
                  ),
                  probe.query(
                    `SELECT id, type, sent_at, claimed_at, attempts,
                            last_error_code, next_attempt_at
                     FROM ops.outbox
                     WHERE type='ai.run.step.v1' AND created_at > now() - interval '2 minutes'
                     ORDER BY created_at DESC LIMIT 5`,
                  ),
                ]);
                // Permits live in Valkey (the limiter lane), not postgres —
                // the same probe the release-wait uses.
                const permitRows = {
                  rows: await permitProbe.keys(
                    `${prefix}:limiter:ai-step:${tenant.orgId}:*`,
                  ),
                };
                const diagnostics = {
                  event: 'f3_hop_stuck_cancelling',
                  runId: run.runId,
                  run: runRow.rows[0] ?? null,
                  steps: stepRows.rows,
                  outbox: outboxRows.rows,
                  permits: permitRows.rows,
                  job: await introspect
                    .getJobState(stepJobId(run.runId, 1))
                    .catch(() => 'jobstate-failed'),
                  dispatcher: {
                    status: dispatcher.status(),
                    progressing: dispatcher.isProgressing(5000),
                  },
                };
                console.error(JSON.stringify(diagnostics));
                throw new Error(
                  `run stuck cancelling past 10s: ${JSON.stringify(diagnostics)}`,
                  { cause: error },
                );
              } finally {
                await probe.end().catch(() => undefined);
              }
              throw error;
            }
            // The durable cancellation commit precedes the permit release
            // (the consumer releases in its finally after the handler
            // returns), so a sample can observe 'cancelled' while the slot
            // is still held. Measure that lag, then wait on the observable
            // release before the next sample starts uncontended.
            if ((await permitKeysRemaining()) > 0)
              heldAtCancelledObservations++;
            const releaseWaitStart = performance.now();
            await expect
              .poll(permitKeysRemaining, { interval: 50, timeout: 10_000 })
              .toBe(0);
            releaseWaitsMs.push(performance.now() - releaseWaitStart);
          }
          return samples;
        },
      },
      { samples: 20 },
    );
    console.log(
      JSON.stringify({
        event: 'f3_run_step_hop_latency',
        environment: {
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          valkeyPrefix: prefix,
          pollFallbackMs: 1000,
          path: 'RunService outbox commit -> OutboxDispatcher -> BullMQ QueueConsumer -> StepCoordinator.claim (model time excluded)',
        },
        ...result,
        releaseLag: {
          heldAtCancelledObservations,
          releaseWaitsMs: releaseWaitsMs.map((wait) => Math.round(wait)),
        },
      }),
    );
    expect(busyOutcomes).toBe(0);
    expect(result.samplesMs).toHaveLength(20);
    expect(
      [
        result.coldMs,
        result.medianMs,
        result.p95Ms,
        result.maxMs,
        ...result.samplesMs,
      ].every((sample) => Number.isFinite(sample) && sample >= 0),
    ).toBe(true);
  } finally {
    abort.abort();
    await dispatcherTask;
    await consumer.close();
    await introspect.close();
    permitProbe.disconnect();
    await producer.close();
    await signals.close();
    await ai.close();
  }
});

// f3 task 0e: deterministic reproduction of the binding-race window. A run
// whose chat_runs binding is not yet committed is exactly what the worker
// snapshot sees when it executes inside the race window. The coordinator
// must NOT silently noop — that strands the run permanently. It must defer
// (busy) so the delivery retries once the binding commits.
test('coordinator defers instead of stranding a run whose binding is not yet visible', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const tenant = ai.tenants[0]!;
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const scripts = [
    {
      events: [
        { type: 'text' as const, text: 'ok' },
        {
          type: 'usage' as const,
          usage: { inputTokens: 20, outputTokens: 1 },
        },
      ],
    },
  ];
  const authorization = new RunAuthorizationService();
  const database = ai.database as TenantDatabase;
  const harness = await createAiHarness(
    {
      database,
      capacity: ai.capacity as AiCapacityRepository,
      capacityConfig: ai.capacityConfig,
      allowlist,
      authorization,
      close: async () => undefined,
    },
    { profiles: [profile], contexts: [], tools: [] },
    createScriptedModelGateway(scripts),
  );
  try {
    const outcome = await actorScope(tenant, authorization, async (actor) => {
      const chatId = randomUUID();
      await database.withTenant(actor, async (tx) => {
        const { client } = requireSession(tx);
        await client.query(
          'INSERT INTO app.chats(id,org_id,owner_user_id) VALUES($1,$2,$3)',
          [chatId, actor.orgId, actor.userId],
        );
      });
      // Race-window reproduction: the run is created with resourceIds naming
      // the chat but the chat_runs binding NEVER commits — the exact database
      // shape the worker sees when it executes before the binding transaction.
      const run = await harness.runService.start(actor, {
        profileId: profile.id,
        prompt: 'binding race probe',
        resourceIds: [chatId],
      });
      const job: JobEnvelope = {
        outboxId: stepJobId(run.runId, 1),
        type: 'run.start.v1',
        ctx: { orgId: actor.orgId, userId: actor.userId },
        payload: { runId: run.runId, sequence: 1, expectedVersion: 1 },
      };
      return harness.dispatch(job);
    });
    expect(outcome.kind).toBe('busy');
  } finally {
    await harness.close();
  }
});
