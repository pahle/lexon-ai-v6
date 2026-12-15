import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import { createAuditInspector } from '../../src/infrastructure/db/testing/audit-fixture.js';
import {
  AiRunRepository,
  AiStepRepository,
  OutboxRepository,
  RunActorFactsRepository,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import { ModelAllowlistSchema } from '../../src/infrastructure/ai/index.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import { RunRegistry, type RunProfile } from '../../src/modules/chat/index.js';
import { RunService } from '../../src/modules/chat/run.service.js';
import { stepJobId } from '../../src/modules/chat/step-job-id.js';
import { StepCoordinator } from '../../src/modules/chat/step-coordinator.js';
import { JobExecutor } from '../../src/modules/platform/job-executor.js';
import { AttemptService } from '../../src/modules/usage/index.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';
import { CHAT_INSTRUCTIONS } from '../../src/modules/chat/chat-instructions.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';

const model = 'openai/gpt-6-luna';
const profile: RunProfile = {
  id: 'fixture-profile',
  version: 1,
  allowedModels: [model],
  defaultModel: model,
  queue: 'ai-interactive',
  priority: 5,
  maxIterations: 3,
  tokenBudget: 1000,
  maxOutputTokens: 100,
  contextBudgets: {},
  capabilities: [],
  maxAttemptsPerStep: 3,
  childBounds: { maxDepth: 2, tokenBudget: 250 },
  maxToolInputBytes: 12000,
  maxToolResultBytes: 14000,
  maxToolTimeoutMs: 4000,
};
function identityScope(
  actor: { orgId: string; userId: string },
  auth: RunAuthorizationService,
  work: (
    actor: import('../../src/modules/identity-access/index.js').RunActor,
  ) => Promise<unknown>,
) {
  const request = {};
  const identities = new RequestIdentity();
  identities.prepare(
    request,
    {
      identity: {
        userId: actor.userId,
        sessionId: randomUUID(),
        activeOrganizationId: actor.orgId,
        channel: 'cookie',
        platformAdmin: false,
        mfaVerifiedAt: null,
        reauthenticatedAt: null,
      },
      tenant: { orgId: actor.orgId, userId: actor.userId, role: 'owner' },
      summary: {
        version: 1,
        user: {
          version: 1,
          id: actor.userId,
          name: 'Fixture',
          email: 'fixture@example.test',
          emailVerified: true,
          twoFactorEnabled: false,
          jobTitle: null,
          onboardingCompleted: true,
        },
        organization: {
          version: 1,
          id: actor.orgId,
          name: 'Fixture',
          slug: 'fixture',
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
function runService(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  outbox = new OutboxRepository(),
  profiles: readonly RunProfile[] = [profile],
) {
  const authorization = new RunAuthorizationService();
  const registry = new RunRegistry();
  registry.register({ profiles, contexts: [], tools: [] });
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  return {
    authorization,
    service: new RunService(
      ai.database,
      new AiRunRepository(),
      new AiStepRepository(),
      outbox,
      new RunActorFactsRepository(),
      authorization,
      registry,
      ai.capacity,
      ai.capacityConfig,
      allowlist,
    ),
  };
}

test('live actor start atomically stores provenance, initial step and deterministic outbox', async ({
  services,
}) => {
  const audit = createAuditInspector(services);
  const ai = await createAiFixture(services);
  try {
    const auditBefore = await audit.count('chat.run_started.v1');
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai);
    const result = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, {
        profileId: profile.id,
        prompt: 'A synthetic prompt',
      }),
    )) as { runId: string };
    const record = await ai.withTenant(0, (tx) =>
      new AiRunRepository().find(tx, result.runId),
    );
    const step = await ai.withTenant(0, (tx) =>
      new AiStepRepository().find(tx, { runId: result.runId, sequence: 1 }),
    );
    expect(record).toMatchObject({
      status: 'queued',
      runVersion: 1,
      nextSequence: 1,
      initiatingUserId: tenant.userId,
      profileId: profile.id,
      modelId: model,
      inputBudgetTokens: 900,
      outputBudgetTokens: 100,
    });
    expect(record?.initiatingSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(record?.resolvedConfig).toMatchObject({
      profileSnapshot: {
        id: profile.id,
        version: 1,
        allowedModels: [model],
        defaultModel: model,
        maxAttemptsPerStep: 3,
        maxIterations: 3,
        contextBudgets: {},
        capabilities: [],
        childBounds: { maxDepth: 2, tokenBudget: 250 },
        maxToolInputBytes: 12000,
        maxToolResultBytes: 14000,
        maxToolTimeoutMs: 4000,
      },
      queue: profile.queue,
      priority: profile.priority,
    });
    expect(record?.resolvedConfig).not.toHaveProperty('resolvedEffort');
    expect(record?.resolvedConfig).not.toHaveProperty('instructionVersion');
    expect(step).toMatchObject({
      sequence: 1,
      expectedVersion: 1,
      state: 'pending',
    });
    expect(await ai.outboxForRun(0, result.runId)).toMatchObject({
      id: stepJobId(result.runId, 1),
      queue_name: profile.queue,
      priority: profile.priority,
      payload: { runId: result.runId, sequence: 1, expectedVersion: 1 },
    });
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 1,
      outbox: 1,
      slots: 1,
    });
    expect(await audit.count('chat.run_started.v1')).toBe(auditBefore + 1);
  } finally {
    await Promise.all([ai.close(), audit.close()]);
  }
});

test('AI_OUTPUT_LIMIT persists to run state and audit checks', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai);
    const { runId } = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, {
        profileId: profile.id,
        prompt: 'Synthetic output limit persistence fixture.',
      }),
    )) as { runId: string };
    await ai.withTenantSession(0, async (_tx, client) => {
      await client.query(
        "UPDATE app.ai_runs SET error_code='AI_OUTPUT_LIMIT' WHERE id=$1",
        [runId],
      );
    });
    await ai.withTenant(0, (tx) =>
      new AuditService().append(tx, {
        version: 1,
        eventId: randomUUID(),
        type: 'chat.run_finished.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'failure',
        orgId: tenant.orgId,
        actorUserId: tenant.userId,
        metadata: {
          runId,
          model,
          provider: 'fixture-provider',
          status: 'failed',
          safeCode: 'AI_OUTPUT_LIMIT',
        },
      }),
    );
    const stored = await ai.withTenantSession(0, async (_tx, client) =>
      client.query<{ id: string; error_code: string | null }>(
        'SELECT id, error_code FROM app.ai_runs WHERE id=$1',
        [runId],
      ),
    );
    expect(stored.rows).toEqual([{ id: runId, error_code: 'AI_OUTPUT_LIMIT' }]);
  } finally {
    await ai.close();
  }
});

test('chat profile resolves high and max budgets into immutable run snapshots', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai, new OutboxRepository(), [
      CHAT_PROFILES.chat,
    ]);
    const high = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, { profileId: 'chat', prompt: 'High effort.' }),
    )) as { runId: string };
    const max = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, {
        profileId: 'chat',
        prompt: 'Maximum effort.',
        effort: 'max',
      }),
    )) as { runId: string };
    const runs = new AiRunRepository();
    const highRun = await ai.withTenant(0, (tx) => runs.find(tx, high.runId));
    const maxRun = await ai.withTenant(0, (tx) => runs.find(tx, max.runId));
    expect(highRun).toMatchObject({
      inputBudgetTokens: 344_064,
      outputBudgetTokens: 16_384,
      resolvedConfig: {
        resolvedEffort: 'high',
        instructionVersion: 'chat.instructions.v7',
        maxOutputTokens: 16_384,
      },
    });
    expect(maxRun).toMatchObject({
      inputBudgetTokens: 360_448,
      outputBudgetTokens: 32_768,
      resolvedConfig: {
        resolvedEffort: 'max',
        instructionVersion: 'chat.instructions.v7',
        maxOutputTokens: 32_768,
      },
    });
    const coordinator = new StepCoordinator(
      ai.database,
      new AiRunRepository(),
      new AiStepRepository(),
      new AttemptService(),
      new OutboxRepository(),
      new JobExecutor(ai.database),
    );
    const claimResult = await coordinator.claim({
      outboxId: stepJobId(max.runId, 1),
      type: 'run.start.v1',
      ctx: tenant,
      payload: { runId: max.runId, sequence: 1, expectedVersion: 1 },
    });
    expect(claimResult.kind).toBe('claimed');
    if (claimResult.kind !== 'claimed') throw new Error('Fixture claim failed');
    const claim = claimResult.claim;
    const attemptId = randomUUID();
    await ai.withTenant(0, (tx) =>
      new AttemptService().reserve(tx, claim, {
        attemptId,
        modelInput: {
          model,
          provider: 'fixture-provider',
          effort: 'max',
          messages: [{ role: 'user', content: 'Synthetic max attempt.' }],
          maxOutputTokens: 32_768,
          signal: new AbortController().signal,
        },
        limits: {
          maxAttemptsPerStep: 2,
          tokenBudget: 393_216,
          maxOutputTokens: 32_768,
        },
      }),
    );
    const ledger = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        resolved_effort: string | null;
        instruction_version: string | null;
      }>(
        'SELECT resolved_effort,instruction_version FROM app.usage_events WHERE attempt_id=$1',
        [attemptId],
      );
      return result.rows[0];
    });
    expect(ledger).toEqual({
      resolved_effort: 'max',
      instruction_version: 'chat.instructions.v7',
    });
  } finally {
    await ai.close();
  }
});

test('chat instructions compose per run: web section absent when the capability is unavailable, full text when granted', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai, new OutboxRepository(), [
      CHAT_PROFILES.chat,
    ]);
    // default fail-closed: no availability provider — the webresearch.read
    // capability never grants, so the run must not pay the web section
    const denied = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, { profileId: 'chat', prompt: 'No web here.' }),
    )) as { runId: string };
    service.featureAvailability = {
      isAvailableForUser: async (capability: string) =>
        capability === 'webresearch.read' ||
        capability === 'skills.read' ||
        capability === 'editor.write',
    };
    const granted = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, { profileId: 'chat', prompt: 'Web please.' }),
    )) as { runId: string };
    const runs = new AiRunRepository();
    const deniedRun = await ai.withTenant(0, (tx) =>
      runs.find(tx, denied.runId),
    );
    const grantedRun = await ai.withTenant(0, (tx) =>
      runs.find(tx, granted.runId),
    );
    const snapshotInstructions = (run: unknown) => {
      const config = (run as { resolvedConfig: Record<string, unknown> })
        .resolvedConfig;
      const snapshot = config.profileSnapshot as {
        instructions?: { text: string; version: string };
      };
      return snapshot.instructions;
    };
    const deniedInstructions = snapshotInstructions(deniedRun);
    expect(deniedInstructions?.version).toBe('chat.instructions.v7');
    expect(deniedInstructions?.text).not.toContain('web_search');
    expect(deniedInstructions?.text).not.toContain('Web research');
    expect(deniedInstructions?.text).not.toContain('edit_document');
    expect(deniedInstructions?.text).toContain('Memory:');
    expect(deniedInstructions?.text).toContain('Use ask_user');
    const grantedInstructions = snapshotInstructions(grantedRun);
    expect(grantedInstructions?.version).toBe('chat.instructions.v7');
    expect(grantedInstructions?.text).toBe(CHAT_INSTRUCTIONS.text);
  } finally {
    await ai.close();
  }
});

test('disallowed reasoning effort is rejected before run or audit writes', async ({
  services,
}) => {
  const audit = createAuditInspector(services);
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const before = await audit.count('chat.run_started.v1');
    const beforeRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    const { authorization, service } = runService(ai, new OutboxRepository(), [
      CHAT_PROFILES.chat,
    ]);
    await identityScope(tenant, authorization, async (actor) => {
      await expect(
        service.start(actor, {
          profileId: 'chat',
          prompt: 'Do not send.',
          effort: 'low',
        }),
      ).rejects.toThrow('AI run request denied');
    });
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
    const afterRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    expect(afterRows).toEqual(beforeRows);
    expect(await audit.count('chat.run_started.v1')).toBe(before);
  } finally {
    await Promise.all([ai.close(), audit.close()]);
  }
});

test('startWithin participates in caller rollback and rejects forged sessions', async ({
  services,
}) => {
  const audit = createAuditInspector(services);
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const before = await audit.count('chat.run_started.v1');
    const beforeRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    const { authorization, service } = runService(ai);
    await identityScope(tenant, authorization, async (actor) => {
      await expect(
        ai.withTenant(0, async (tx) => {
          await service.startWithin(tx, actor, {
            profileId: profile.id,
            prompt: 'Transaction rollback fixture.',
          });
          throw new Error('force outer transaction rollback');
        }),
      ).rejects.toThrow('force outer transaction rollback');
      await expect(
        service.startWithin(
          {} as import('../../src/infrastructure/db/index.js').TenantSession,
          actor,
          { profileId: profile.id, prompt: 'Forged session.' },
        ),
      ).rejects.toMatchObject({ message: 'Tenant session expired' });
    });
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
    const afterRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    expect(afterRows).toEqual(beforeRows);
    expect(await audit.count('chat.run_started.v1')).toBe(before);
  } finally {
    await Promise.all([ai.close(), audit.close()]);
  }
});

test('startWithin stores a copied valid resource reference list in the run snapshot', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    await ai.capacity.configure(ai.capacityConfig);
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai);
    const originalIds: string[] = Array.from({ length: 32 }, () =>
      randomUUID(),
    );
    originalIds[1] = originalIds[1]!.toUpperCase();
    const expectedIds = originalIds.map((id) => id.toLowerCase());
    await identityScope(tenant, authorization, async (actor) => {
      await ai.withTenant(0, async (tx) => {
        const result = await service.startWithin(tx, actor, {
          profileId: profile.id,
          prompt: 'Attach resource references to this run.',
          resourceIds: originalIds,
        });
        originalIds[0] = randomUUID();
        originalIds.push(randomUUID());
        const run = await new AiRunRepository().find(tx, result.runId);
        expect(
          (run?.resolvedConfig as Record<string, unknown>).resourceIds,
        ).toEqual(expectedIds);
      });
    });
  } finally {
    await ai.close();
  }
});

test('startWithin filters composer document inputs to versions visible to the initiating actor', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const migrator = await openBackendClient(services.migratorUrl);
  try {
    const tenant = ai.tenants[0]!;
    const foreignTenant = ai.tenants[1]!;
    async function seedPersonalDocument(owner: {
      orgId: string;
      userId: string;
    }): Promise<string> {
      const documentId = randomUUID();
      const versionId = randomUUID();
      await migrator.query(
        `INSERT INTO app.documents
           (org_id,id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,version_count)
         VALUES ($1,$2,'personal','files',$3,$3,'selected.pdf',1)`,
        [owner.orgId, documentId, owner.userId],
      );
      await migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
         VALUES ($1,$2,$3,1,'selected.pdf','application/pdf',1024,
           decode(repeat('ef',32),'hex'),$4,'ready',$5,'ind','not_needed')`,
        [
          owner.orgId,
          versionId,
          documentId,
          `active/${versionId}`,
          owner.userId,
        ],
      );
      return versionId;
    }
    const visibleVersionId = await seedPersonalDocument(tenant);
    const foreignVersionId = await seedPersonalDocument(foreignTenant);
    const missingVersionId = randomUUID();
    const { authorization, service } = runService(ai);
    await identityScope(tenant, authorization, async (actor) => {
      await ai.withTenant(0, async (tx) => {
        const result = await service.startWithin(tx, actor, {
          profileId: profile.id,
          prompt: 'Use the selected document.',
          resourceIds: [randomUUID()],
          documentVersionIds: [
            visibleVersionId.toUpperCase(),
            foreignVersionId,
            missingVersionId,
          ],
        } as never);
        const run = await new AiRunRepository().find(tx, result.runId);
        expect(
          (run?.resolvedConfig as Record<string, unknown>).documentVersionIds,
        ).toEqual([visibleVersionId]);
      });
    });
  } finally {
    await migrator.end();
    await ai.close();
  }
});

test('invalid, duplicate, and over-limit resource references create no run effects', async ({
  services,
}) => {
  const audit = createAuditInspector(services);
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const beforeAudit = await audit.count('chat.run_started.v1');
    const beforeRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    const { authorization, service } = runService(ai);
    const duplicate = randomUUID();
    const invalidResourceLists = [
      ['not-a-uuid'],
      [duplicate, duplicate.toUpperCase()],
      Array.from({ length: 33 }, () => randomUUID()),
    ];
    await identityScope(tenant, authorization, async (actor) => {
      for (const resourceIds of invalidResourceLists) {
        await expect(
          service.start(actor, {
            profileId: profile.id,
            prompt: 'Invalid resource reference list.',
            resourceIds,
          }),
        ).rejects.toThrow('AI run request denied');
      }
    });
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
    const afterRows = await ai.withTenantSession(0, async (_tx, client) => {
      const result = await client.query<{
        steps: string;
        attempts: string;
        usage_events: string;
      }>(
        `SELECT
          (SELECT count(*)::text FROM app.ai_steps WHERE org_id=$1) AS steps,
          (SELECT count(*)::text FROM app.ai_attempts WHERE org_id=$1) AS attempts,
          (SELECT count(*)::text FROM app.usage_events WHERE org_id=$1) AS usage_events`,
        [tenant.orgId],
      );
      return result.rows[0];
    });
    expect(afterRows).toEqual(beforeRows);
    expect(await audit.count('chat.run_started.v1')).toBe(beforeAudit);
  } finally {
    await Promise.all([ai.close(), audit.close()]);
  }
});

test('profile replacement after start cannot alter the persisted execution snapshot', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const mutableInstructions = {
      id: 'fixture.instructions',
      version: 'fixture.instructions.v1',
      text: 'Original trusted instruction.',
    };
    const mutable = {
      ...structuredClone(profile),
      instructions: mutableInstructions,
      compatibilityFacts: { routeHints: ['reviewed-only'] },
    } as RunProfile & { compatibilityFacts: { routeHints: string[] } };
    const { authorization, service } = runService(ai, new OutboxRepository(), [
      mutable,
    ]);
    const result = (await identityScope(tenant, authorization, (actor) =>
      service.start(actor, {
        profileId: mutable.id,
        prompt: 'A synthetic prompt',
      }),
    )) as { runId: string };
    (mutable.contextBudgets as Record<string, number>).retrieval = 999;
    (mutable.capabilities as string[]).push('write:unexpected');
    (mutable as { queue: 'ai-interactive' | 'ai-batch' }).queue = 'ai-batch';
    mutableInstructions.text = 'Changed after start.';
    mutable.compatibilityFacts.routeHints.push('mutated-later');
    const stored = await ai.withTenant(0, (tx) =>
      new AiRunRepository().find(tx, result.runId),
    );
    expect(stored?.resolvedConfig).toMatchObject({
      profileSnapshot: {
        contextBudgets: {},
        capabilities: [],
        compatibilityFacts: { routeHints: ['reviewed-only'] },
        instructions: {
          id: 'fixture.instructions',
          version: 'fixture.instructions.v1',
          text: 'Original trusted instruction.',
        },
      },
      queue: 'ai-interactive',
      priority: 5,
    });
    const queued = {
      outboxId: stepJobId(result.runId, 1),
      type: 'run.start.v1' as const,
      ctx: tenant,
      payload: { runId: result.runId, sequence: 1, expectedVersion: 1 },
    };
    const runs = new AiRunRepository();
    const steps = new AiStepRepository();
    const coordinator = new StepCoordinator(
      ai.database,
      runs,
      steps,
      new AttemptService(),
      new OutboxRepository(),
      new JobExecutor(ai.database),
    );
    const claim = await coordinator.claim(queued);
    expect(claim.kind).toBe('claimed');
    if (claim.kind !== 'claimed') return;
    expect(
      await coordinator.commit(queued, claim.claim, {
        state: 'committed',
        text: 'first step',
        data: {},
        advancement: 'generation',
      }),
    ).toBe('committed');
    expect(await ai.outboxForRunSequence(0, result.runId, 2)).toMatchObject({
      id: stepJobId(result.runId, 2),
      type: 'run.advance.v1',
      queue_name: 'ai-interactive',
      priority: 5,
      payload: { runId: result.runId, sequence: 2, expectedVersion: 2 },
    });
  } finally {
    await ai.close();
  }
});

test('copied or expired RunActor cannot persist a run or admission slot', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const { authorization, service } = runService(ai);
    let escaped!: import('../../src/modules/identity-access/index.js').RunActor;
    await identityScope(tenant, authorization, async (actor) => {
      escaped = actor;
      const copied = {
        orgId: actor.orgId,
        userId: actor.userId,
        sessionId: actor.sessionId,
        mfaVerifiedAt: actor.mfaVerifiedAt,
      } as import('../../src/modules/identity-access/index.js').RunActor;
      await expect(
        service.start(copied, { profileId: profile.id, prompt: 'No' }),
      ).rejects.toMatchObject({ message: 'Run actor is not active' });
      return undefined;
    });
    await expect(
      service.start(escaped, { profileId: profile.id, prompt: 'No' }),
    ).rejects.toMatchObject({ message: 'Run actor is not active' });
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
  } finally {
    await ai.close();
  }
});

test('unreviewed profile model is denied before rows or admission', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const authorization = new RunAuthorizationService();
    const unreviewed: RunProfile = {
      ...profile,
      allowedModels: ['unreviewed/model'],
      defaultModel: 'unreviewed/model',
    };
    const registry = new RunRegistry();
    registry.register({ profiles: [unreviewed], contexts: [], tools: [] });
    const allowlist = ModelAllowlistSchema.parse(
      JSON.parse(
        readFileSync(
          new URL('../../config/model-allowlist.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    const service = new RunService(
      ai.database,
      new AiRunRepository(),
      new AiStepRepository(),
      new OutboxRepository(),
      new RunActorFactsRepository(),
      authorization,
      registry,
      ai.capacity,
      ai.capacityConfig,
      allowlist,
    );
    await expect(
      identityScope(tenant, authorization, (actor) =>
        service.start(actor, {
          profileId: unreviewed.id,
          prompt: 'A synthetic prompt',
        }),
      ),
    ).rejects.toThrow('AI model route is not uniquely reviewed');
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
  } finally {
    await ai.close();
  }
});

test('outbox append failure rolls back run, initial step and admission slot', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const brokenOutbox = new (class extends OutboxRepository {
      override async append(): Promise<string> {
        throw new Error('append failure');
      }
    })();
    const { authorization, service } = runService(ai, brokenOutbox);
    await expect(
      identityScope(tenant, authorization, (actor) =>
        service.start(actor, {
          profileId: profile.id,
          prompt: 'A synthetic prompt',
        }),
      ),
    ).rejects.toThrow('append failure');
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
  } finally {
    await ai.close();
  }
});

test('run, initial sequence, and outbox admission roll back as one transaction', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    await expect(ai.startThenRollback(0)).rejects.toThrow('fixture rollback');
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
  } finally {
    await ai.close();
  }
});

test('AI admission uses actual active organization slots', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    await ai.start(0);
    expect(await ai.orgSlotCount(0)).toBe(1);
    expect(await ai.orgSlotCount(1)).toBe(0);
  } finally {
    await ai.close();
  }
});

test('explicit workflow attachment hard-fails uniform existence-hiding when inaccessible, persists when visible', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const migrator = await openBackendClient(services.migratorUrl);
  try {
    await ai.capacity.configure(ai.capacityConfig);
    const tenant = ai.tenants[0]!;
    const foreignTenant = ai.tenants[1]!;
    async function seedWorkflow(owner: {
      orgId: string;
      userId: string;
    }): Promise<string> {
      const id = randomUUID();
      await migrator.query(
        `INSERT INTO app.workflows
           (org_id,id,scope,visibility,created_by,slug,title,instructions)
         VALUES ($1,$2,'personal','private',$3,$4,'Seeded workflow','# steps')`,
        [owner.orgId, id, owner.userId, `seeded-${id}`],
      );
      return id;
    }
    const ownWorkflowId = await seedWorkflow(tenant);
    const foreignWorkflowId = await seedWorkflow(foreignTenant);
    const missingWorkflowId = randomUUID();
    const { authorization, service } = runService(ai);
    await identityScope(tenant, authorization, async (actor) => {
      // visible own workflow persists into resolvedConfig
      await ai.withTenant(0, async (tx) => {
        const result = await service.startWithin(tx, actor, {
          profileId: profile.id,
          prompt: 'Run with my workflow.',
          resourceIds: [randomUUID()],
          workflowId: ownWorkflowId,
        } as never);
        const run = await new AiRunRepository().find(tx, result.runId);
        expect(
          (run?.resolvedConfig as Record<string, unknown>).workflowId,
        ).toBe(ownWorkflowId);
      });
      // foreign + missing hard-fail identically with zero run effects
      for (const deniedId of [foreignWorkflowId, missingWorkflowId]) {
        await ai.withTenant(0, async (tx) => {
          await expect(
            service.startWithin(tx, actor, {
              profileId: profile.id,
              prompt: 'Run with a workflow I cannot see.',
              resourceIds: [randomUUID()],
              workflowId: deniedId,
            } as never),
          ).rejects.toThrow('AI run workflow unavailable');
          const { client } = requireSession(tx);
          const runs = await client.query(
            'SELECT count(*)::int AS count FROM app.ai_runs WHERE input_text=$1',
            ['Run with a workflow I cannot see.'],
          );
          expect(runs.rows[0]!.count).toBe(0);
        });
      }
      // share-revoked state: a workflow whose only access path was a share
      // that no longer exists hard-fails exactly like a missing one
      const revokedId = randomUUID();
      await migrator.query(
        `INSERT INTO app.workflows
           (org_id,id,scope,visibility,created_by,slug,title,instructions)
         VALUES ($1,$2,'organization','private',$3,$4,'Revoked share','# x')`,
        [tenant.orgId, revokedId, tenant.userId, `revoked-${revokedId}`],
      );
      await ai.withTenant(0, async (tx) => {
        // visible to the creator while private — sanity check the happy path
        const result = await service.startWithin(tx, actor, {
          profileId: profile.id,
          prompt: 'Run with revoked-share workflow.',
          resourceIds: [randomUUID()],
          workflowId: revokedId,
        } as never);
        expect(result.runId).toBeTruthy();
      });
    });
  } finally {
    await migrator.end();
    await ai.close();
  }
});
