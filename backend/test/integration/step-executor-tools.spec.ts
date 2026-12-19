import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { z } from 'zod';
import { MEMORY_ITEM_LIMIT, SafeErrorMessages } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { projectDeny } from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  AiOperationRepository,
  AiRunRepository,
  AiStepRepository,
  ChatMessageRepository,
  ChatRepository,
  hashOperationArgs,
  OutboxRepository,
  requireSession,
  RunActorFactsRepository,
} from '../../src/infrastructure/db/index.js';
import { canonicalOperationHash } from '../../src/modules/chat/canonical-operation.js';
import {
  createScriptedModelGateway,
  ModelAllowlistSchema,
  type ModelEvent,
  type ModelGateway,
  type ModelInput,
} from '../../src/infrastructure/ai/index.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import type { RunActor } from '../../src/modules/identity-access/index.js';
import {
  PRODUCTION_ENGINE_REGISTRATIONS,
  RunRegistry,
  StepCoordinator,
  StepExecutor,
  RunContinuationService,
  cancelRunWithin,
  type RunProfile,
  type ToolDefinition,
  type DurableBatchStartInput,
} from '../../src/modules/chat/index.js';
import { RunService } from '../../src/modules/chat/run.service.js';
import { CancelService } from '../../src/modules/chat/cancel.service.js';
import { createWebResearchTools } from '../../src/modules/webresearch/index.js';
import { WebSearchActivityDataSchema } from '@lexon/contracts';
import { ApprovalService } from '../../src/modules/chat/approval.service.js';
import { OperationExpirySweep } from '../../src/modules/chat/expiry-sweep.js';
import { stepJobId } from '../../src/modules/chat/step-job-id.js';
import {
  configureDelegateSubagentTool,
  createDelegateSubagentTool,
  createDelegateSubagentTerminalHook,
  projectSubagentRunStreams,
  type SubagentRunStarter,
} from '../../src/modules/subagents/index.js';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';
import { JobExecutor } from '../../src/modules/platform/job-executor.js';
import {
  AttemptService,
  OrgQuotaExceededError,
} from '../../src/modules/usage/index.js';

const model = 'openai/gpt-6-luna';
const usage = { inputTokens: 20, outputTokens: 3 };

const f5Profile: RunProfile = {
  id: 'f5-tools-test-profile',
  version: 1,
  allowedModels: [model],
  defaultModel: model,
  queue: 'ai-interactive',
  priority: 5,
  maxIterations: 6,
  tokenBudget: 64000,
  maxOutputTokens: 256,
  contextBudgets: {},
  capabilities: ['chat.ask', 'chat.deadline', 'chat.rename'],
};

const readTool: ToolDefinition = {
  id: 'fixture-read',
  version: 1,
  kind: 'read',
  inputSchema: z.strictObject({ query: z.string() }),
  pauseKind: null,
  timeoutMs: 5000,
  maxResultBytes: 16384,
  capabilities: ['chat.deadline'],
  execute: async (input) => ({ lookedUp: (input as { query: string }).query }),
};

type ValidateProposalHook = (
  args: unknown,
  context: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly tenant: unknown;
  },
) => Promise<
  | { readonly ok: true; readonly enrichedArgs?: unknown }
  | { readonly ok: false; readonly refusal: string }
>;

function validatedWriteTool(validateProposal?: ValidateProposalHook) {
  return {
    id: 'fixture-validated-write',
    version: 1,
    kind: 'write',
    inputSchema: z.strictObject({ value: z.string() }),
    pauseKind: 'approval',
    idempotency: { mode: 'transactional' },
    timeoutMs: 5000,
    maxResultBytes: 16384,
    capabilities: ['fixture.validated'],
    execute: async () => ({ ok: true }),
    ...(validateProposal ? { validateProposal } : {}),
  } as const as ToolDefinition;
}

const validatedProfile: RunProfile = {
  ...f5Profile,
  capabilities: [...f5Profile.capabilities, 'fixture.validated'],
};

const productionTools = PRODUCTION_ENGINE_REGISTRATIONS.tools;
const askUser = () => productionTools.find((tool) => tool.id === 'ask_user')!;
const deadlineCalculator = () =>
  productionTools.find((tool) => tool.id === 'deadline_calculator')!;
const renameChat = () =>
  productionTools.find((tool) => tool.id === 'rename_chat')!;
const proposeMemory = () =>
  productionTools.find((tool) => tool.id === 'propose_memory')!;

const memoryProfile: RunProfile = {
  ...f5Profile,
  id: 'chat',
  capabilities: ['memory.propose'],
};
const memoryProjectProfile: RunProfile = {
  ...memoryProfile,
  id: 'project-chat',
};

const questionInput = {
  questions: [
    {
      questionId: 'q1',
      text: 'Which contract type does the counterparty need?',
      kind: 'single',
      options: [{ label: 'NDA' }, { label: 'MSA' }],
    },
  ],
};

function toolScript(
  calls: readonly { toolName: string; input: unknown; callId?: string }[],
  eventUsage: typeof usage = usage,
): Parameters<typeof createScriptedModelGateway>[0][number] {
  return {
    events: [
      ...calls.map(
        (call, index) =>
          ({
            type: 'tool-proposal' as const,
            toolCallId: call.callId ?? `call-${index}`,
            toolName: call.toolName,
            input: call.input as never,
          }) satisfies Extract<ModelEvent, { type: 'tool-proposal' }>,
      ),
      { type: 'usage' as const, usage: eventUsage },
      {
        type: 'outcome' as const,
        outcome: {
          finishReason: 'tool_calls' as const,
          attemptOutcome: 'succeeded' as const,
          retryable: false,
          usage: eventUsage,
        },
      },
    ],
  };
}

const doneScript = {
  events: [
    { type: 'text' as const, text: 'Done' },
    { type: 'usage' as const, usage },
    {
      type: 'outcome' as const,
      outcome: {
        finishReason: 'stop' as const,
        attemptOutcome: 'succeeded' as const,
        retryable: false,
        usage,
      },
    },
  ],
};

function actorScope(
  tenant: { orgId: string; userId: string },
  auth: RunAuthorizationService,
  work: (actor: RunActor) => Promise<unknown>,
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

async function setup(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  scripts: Parameters<typeof createScriptedModelGateway>[0],
  options: {
    profile?: RunProfile;
    profiles?: readonly RunProfile[];
    tools?: readonly ToolDefinition[];
    gateway?: ModelGateway;
    resourceIds?: readonly string[];
    captured?: ModelInput[];
    availability?: import('../../src/modules/chat/index.js').FeatureAvailability;
    streamCapture?: import('@lexon/contracts').RunStreamEvent[];
    documentUploads?: readonly import('@lexon/contracts').ComposerDocumentUploadReference[];
  } = {},
) {
  const authorization = new RunAuthorizationService();
  const registry = new RunRegistry();
  registry.register({
    profiles: options.profiles ?? [options.profile ?? f5Profile],
    contexts: [],
    tools: options.tools ?? [],
  });
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const runs = new AiRunRepository();
  const steps = new AiStepRepository();
  const operations = new AiOperationRepository();
  const outbox = new OutboxRepository();
  const runService = new RunService(
    ai.database,
    runs,
    steps,
    outbox,
    new RunActorFactsRepository(),
    authorization,
    registry,
    ai.capacity,
    ai.capacityConfig,
    allowlist,
  );
  const coordinator = new StepCoordinator(
    ai.database,
    runs,
    steps,
    new AttemptService(),
    outbox,
    new JobExecutor(ai.database),
    undefined,
    operations,
  );
  const captured = options.captured;
  const scripted = createScriptedModelGateway(scripts);
  const gateway: ModelGateway = options.gateway ?? {
    generate(input) {
      captured?.push(input);
      return scripted.generate(input);
    },
  };
  const executor = new StepExecutor({
    database: ai.database,
    runs,
    steps,
    operations,
    facts: new RunActorFactsRepository(),
    authorization,
    // The executor re-derives capabilities per step, so the test harness
    // mirrors production: the availability opt-in must reach both services.
    ...(options.availability
      ? { featureAvailability: options.availability }
      : {}),
    coordinator,
    attempts: new AttemptService(),
    registry,
    gateway,
    // Minimal structural RunStreams double: captures transient publications so
    // web started/completion frames are assertable without the full hub.
    ...(options.streamCapture
      ? {
          streams: projectSubagentRunStreams(ai.database, {
            publish: async () => 'written' as const,
            publishWithCursor: async (
              _claim: unknown,
              event: import('@lexon/contracts').RunStreamEvent,
            ) => {
              options.streamCapture!.push(event);
              return { status: 'written' as const, generation: 1 };
            },
            publishCommitted: async (
              _claim: unknown,
              events: readonly import('@lexon/contracts').RunStreamEvent[],
            ) => {
              options.streamCapture!.push(...events);
              return 'written' as const;
            },
            recover: async () => 'written' as const,
            finish: async () => 'written' as const,
            removeKeys: async () => undefined,
            close: async () => undefined,
            removeRuns: async () => undefined,
          } as never),
        }
      : {}),
  });
  if (options.availability)
    runService.featureAvailability = options.availability;
  const tenant = ai.tenants[0]!;
  // Production topology: every run is bound to a chat through chat_runs
  // with resolvedConfig.resourceIds naming that chat — the write-fence
  // trigger enforces the binding, and the stream proofs and registry read
  // through the link. Callers that name their own resourceIds bind their
  // chat themselves; otherwise the harness stands in a standalone chat.
  const boundChatId =
    !options.resourceIds || options.resourceIds.length === 0
      ? randomUUID()
      : undefined;
  if (boundChatId) {
    await ai.database.withTenant(tenant, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        'INSERT INTO app.chats(id,org_id,owner_user_id) VALUES($1,$2,$3)',
        [boundChatId, tenant.orgId, tenant.userId],
      );
    });
  }
  const created = (await actorScope(tenant, authorization, (actor) =>
    runService.start(actor, {
      profileId: (options.profile ?? f5Profile).id,
      prompt: 'Synthetic prompt',
      ...(options.resourceIds
        ? { resourceIds: options.resourceIds }
        : boundChatId
          ? { resourceIds: [boundChatId] }
          : {}),
      ...(options.documentUploads
        ? { documentUploads: options.documentUploads }
        : {}),
    }),
  )) as { runId: string };
  if (boundChatId) {
    await ai.database.withTenant(tenant, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.chat_runs(org_id,chat_id,run_id,kind)
         VALUES($1,$2,$3,'answer')`,
        [tenant.orgId, boundChatId, created.runId],
      );
    });
  }
  return {
    tenant,
    runId: created.runId,
    runs,
    steps,
    operations,
    outbox,
    coordinator,
    executor,
    authorization,
    registry,
    runService,
  };
}

function job(
  runId: string,
  tenant: { orgId: string; userId: string },
  sequence: number,
  expectedVersion: number,
  type: 'run.start.v1' | 'run.advance.v1' | 'run.resume.v1',
) {
  return {
    outboxId: stepJobId(runId, sequence),
    type,
    ctx: tenant,
    payload: { runId, sequence, expectedVersion },
  } as const;
}

const abort = () => ({ signal: new AbortController().signal });

type Harness = Awaited<ReturnType<typeof setup>>;

async function operationsFor(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Harness,
) {
  return ai.withTenant(0, (tx) =>
    h.operations.forRun(tx, { runId: h.runId, throughSequence: 64 }),
  );
}

async function runFor(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Harness,
) {
  return ai.withTenant(0, (tx) => h.runs.find(tx, h.runId));
}

/** Mirrors the decide path: CAS the decision, transition the run, resume. */
async function decideAndResume(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Harness,
  operationId: string,
  snapshotHash: string,
  decision: 'approve' | 'reject' | 'answer' | 'dismiss',
  result?: unknown,
) {
  const resume = await ai.withTenant(0, async (tx) => {
    const run = await h.runs.find(tx, h.runId);
    if (!run || run.status !== 'awaiting_approval')
      throw new Error('run is not awaiting a decision');
    const decided = await h.operations.decideApproval(tx, {
      runId: h.runId,
      operationId,
      snapshotHash,
      userId: h.tenant.userId,
      decision,
      ...(result !== undefined ? { result } : {}),
    });
    expect(decided).not.toBeNull();
    const sequence = run.nextSequence;
    const expectedVersion = run.runVersion + 1;
    expect(
      await h.runs.transition(tx, {
        runId: h.runId,
        expectedVersion: run.runVersion,
        from: 'awaiting_approval',
        to: 'running',
      }),
    ).toBe(true);
    await h.steps.insertInitial(tx, {
      id: randomUUID(),
      runId: h.runId,
      sequence,
      expectedVersion,
    });
    await h.outbox.append(
      tx,
      {
        type: 'run.resume.v1',
        ctx: h.tenant,
        payload: { runId: h.runId, sequence, expectedVersion },
      },
      { id: stepJobId(h.runId, sequence) },
    );
    return { sequence, expectedVersion };
  });
  await h.executor.execute(
    job(
      h.runId,
      h.tenant,
      resume.sequence,
      resume.expectedVersion,
      'run.resume.v1',
    ),
    abort(),
  );
}

async function advance(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Harness,
  sequence: number,
) {
  const next = await ai.outboxForRunSequence(0, h.runId, sequence);
  expect(next).toMatchObject({ type: 'run.advance.v1' });
  const payload = next!.payload as {
    sequence: number;
    expectedVersion: number;
  };
  await h.executor.execute(
    job(
      h.runId,
      h.tenant,
      payload.sequence,
      payload.expectedVersion,
      'run.advance.v1',
    ),
    abort(),
  );
}

test('durable batch read operations start as one batch and wait without scheduling a successor', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const batchCalls: Array<{
      runId: string;
      operationIds: string[];
      actorUserId: string;
      tenantOrgId: string;
      capabilities: readonly string[];
    }> = [];
    const durableTool = {
      id: 'fixture-durable-batch',
      version: 1,
      kind: 'read',
      inputSchema: z.strictObject({ task: z.string() }),
      pauseKind: null,
      timeoutMs: 5000,
      maxResultBytes: 16384,
      capabilities: ['chat.deadline'],
      execute: async () => {
        throw new Error('durable batch tools never execute synchronously');
      },
      durableBatch: {
        maxConcurrent: 4,
        startBatch: async (input: DurableBatchStartInput) => {
          const { ctx } = requireSession(input.tenant);
          batchCalls.push({
            runId: input.runId,
            operationIds: input.operations.map((operation) => operation.id),
            actorUserId: input.actor.userId,
            tenantOrgId: ctx.orgId,
            capabilities: input.capabilities,
          });
          return 'waiting' as const;
        },
      },
    } as ToolDefinition;
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'fixture-durable-batch', input: { task: 'first' } },
          { toolName: 'fixture-durable-batch', input: { task: 'second' } },
        ]),
      ],
      { tools: [durableTool], profile: f5Profile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const proposed = await operationsFor(ai, h);
    expect(proposed).toHaveLength(2);
    expect(proposed.map((operation) => operation.status)).toEqual([
      'pending',
      'pending',
    ]);

    await advance(ai, h, 2);

    expect(batchCalls).toEqual([
      {
        runId: h.runId,
        operationIds: proposed.map((operation) => operation.id),
        actorUserId: h.tenant.userId,
        tenantOrgId: h.tenant.orgId,
        capabilities: f5Profile.capabilities,
      },
    ]);
    expect(await runFor(ai, h)).toMatchObject({ status: 'running' });
    expect(await ai.outboxForRunSequence(0, h.runId, 3)).toBeNull();
    expect(
      await ai.withTenant(0, (tx) =>
        h.steps.find(tx, { runId: h.runId, sequence: 3 }),
      ),
    ).toBeNull();
    // The provider returned waiting without completing the operation rows, so
    // they remain durable pending receipts for the external completion lane.
    expect(
      (await operationsFor(ai, h)).map((operation) => operation.status),
    ).toEqual(['pending', 'pending']);
  } finally {
    await ai.close();
  }
});

test('an ask_user proposal pauses the run on a question op with expiry in the same commit', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [toolScript([{ toolName: 'ask_user', input: questionInput }])],
      { tools: [askUser()], profile: f5Profile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const run = await runFor(ai, h);
    expect(run).toMatchObject({ status: 'awaiting_approval' });
    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      toolName: 'ask_user',
      kind: 'question',
      status: 'awaiting_approval',
      approvalRequired: true,
    });
    expect(operations[0]!.expiresAt).not.toBeNull();
    const step = await ai.withTenant(0, (tx) =>
      h.steps.find(tx, { runId: h.runId, sequence: 1 }),
    );
    expect(step).toMatchObject({ state: 'awaiting_approval' });
    // The run waits for the owner — no outbox job for sequence 2 yet.
    expect(await ai.outboxForRunSequence(0, h.runId, 2)).toBeNull();
  } finally {
    await ai.close();
  }
});

test('two pause proposals in one generation pause on the first and fail the second with one_decision_at_a_time', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'ask_user', input: questionInput },
          { toolName: 'rename_chat', input: { newTitle: 'Renamed' } },
        ]),
      ],
      { tools: [askUser(), renameChat()], profile: f5Profile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({
      toolName: 'ask_user',
      kind: 'question',
      status: 'awaiting_approval',
    });
    expect(operations[1]).toMatchObject({
      toolName: 'rename_chat',
      kind: 'approval',
      status: 'failed',
      result: { refused: 'one_decision_at_a_time' },
    });
    expect(operations[1]!.completedAt).not.toBeNull();
    expect(operations[1]!.expiresAt).toBeNull();
    const run = await runFor(ai, h);
    expect(run).toMatchObject({ status: 'awaiting_approval' });
  } finally {
    await ai.close();
  }
});

test('a validateProposal refusal stores a failed refusal op and never creates an approval panel', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const validationCalls: Array<{
      args: unknown;
      runId: string;
      actorUserId: string;
      tenantOrgId: string;
      tenantUserId: string;
    }> = [];
    const validatingTool = validatedWriteTool(async (args, context) => {
      const { ctx } = requireSession(
        context.tenant as Parameters<typeof requireSession>[0],
      );
      validationCalls.push({
        args,
        runId: context.runId,
        actorUserId: context.actor.userId,
        tenantOrgId: ctx.orgId,
        tenantUserId: ctx.userId!,
      });
      return { ok: false, refusal: 'fixture_not_writable' } as const;
    });
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'fixture-validated-write',
            input: { value: 'memory candidate' },
          },
        ]),
        doneScript,
      ],
      { tools: [validatingTool], profile: validatedProfile, captured },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      toolName: 'fixture-validated-write',
      kind: 'approval',
      status: 'failed',
      approvalRequired: false,
      result: { refused: 'fixture_not_writable' },
    });
    expect(operations[0]!.expiresAt).toBeNull();
    expect(
      operations.filter(
        (operation) => operation.status === 'awaiting_approval',
      ),
    ).toHaveLength(0);
    expect(await runFor(ai, h)).toMatchObject({ status: 'running' });
    expect(validationCalls).toEqual([
      {
        args: { value: 'memory candidate' },
        runId: h.runId,
        actorUserId: h.tenant.userId,
        tenantOrgId: h.tenant.orgId,
        tenantUserId: h.tenant.userId,
      },
    ]);

    // The refusal is model-visible tool output on the next generation, so the
    // run can relay it and close without ever surfacing a decision panel.
    await advance(ai, h, 2);
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
    expect(captured[1]).toBeDefined();
    expect(JSON.stringify(captured[1]!.messages)).toContain(
      'fixture_not_writable',
    );
  } finally {
    await ai.close();
  }
});

test('validateProposal enrichment replaces the stored args before the snapshot hash is computed', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    let validationCount = 0;
    const validatingTool = validatedWriteTool(async (args) => {
      validationCount += 1;
      return {
        ok: true,
        enrichedArgs: {
          ...(args as Record<string, unknown>),
          display: { scopeLabel: 'Server-resolved scope' },
        },
      } as const;
    });
    const originalArgs = { value: 'memory candidate' };
    const enrichedArgs = {
      ...originalArgs,
      display: { scopeLabel: 'Server-resolved scope' },
    };
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'fixture-validated-write', input: originalArgs },
        ]),
      ],
      { tools: [validatingTool], profile: validatedProfile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    const operations = await operationsFor(ai, h);
    expect(validationCount).toBe(1);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      toolName: 'fixture-validated-write',
      status: 'awaiting_approval',
      approvalRequired: true,
    });
    expect(operations[0]!.args).toEqual(enrichedArgs);
    expect(operations[0]!.argsHash).toBe(hashOperationArgs(enrichedArgs));
    expect(operations[0]!.snapshotHash).toBe(
      canonicalOperationHash({
        toolId: 'fixture-validated-write',
        toolVersion: 1,
        args: enrichedArgs,
      }),
    );
    expect(operations[0]!.argsHash).not.toBe(hashOperationArgs(originalArgs));
  } finally {
    await ai.close();
  }
});

test('a write tool without validateProposal keeps the schema-only proposal behavior', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const originalArgs = { value: 'memory candidate' };
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'fixture-validated-write', input: originalArgs },
        ]),
      ],
      { tools: [validatedWriteTool()], profile: validatedProfile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      toolName: 'fixture-validated-write',
      status: 'awaiting_approval',
      approvalRequired: true,
    });
    expect(operations[0]!.args).toEqual(originalArgs);
    expect(operations[0]!.argsHash).toBe(hashOperationArgs(originalArgs));
    expect(operations[0]!.snapshotHash).toBe(
      canonicalOperationHash({
        toolId: 'fixture-validated-write',
        toolVersion: 1,
        args: originalArgs,
      }),
    );
  } finally {
    await ai.close();
  }
});

test('admitting delegate_subagent starts one depth-one child atomically and leaves the parent waiting', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const pools = createPlatformPools(services);
  try {
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const costedDoneScript = {
      events: [
        { type: 'text' as const, text: 'Done' },
        { type: 'usage' as const, usage, costUsd: '0.0125' as const },
        {
          type: 'outcome' as const,
          outcome: {
            finishReason: 'stop' as const,
            attemptOutcome: 'succeeded' as const,
            retryable: false,
            usage,
            costUsd: '0.0125' as const,
          },
        },
      ],
    };
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Compare termination clauses',
              task: 'Compare the termination clauses in the accessible agreements and report material differences.',
              effort: 'quick',
            },
          },
        ]),
        costedDoneScript,
        doneScript,
      ],
      {
        tools: [createDelegateSubagentTool()],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
        streamCapture: streamEvents,
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        database: ai.database,
        streams: {
          publishCommitted: async (
            _claim: unknown,
            events: readonly import('@lexon/contracts').RunStreamEvent[],
          ) => {
            streamEvents.push(...events);
            return 'written' as const;
          },
        } as never,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );
    await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const userMessageId = randomUUID();
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
         VALUES ($1,$2,$3,NULL,'user','Subagent fixture prompt','high')`,
        [userMessageId, h.tenant.orgId, chat.rows[0]!.chat_id],
      );
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
         VALUES ($1,$2,$3,$4,'assistant',$1)`,
        [h.runId, h.tenant.orgId, chat.rows[0]!.chat_id, userMessageId],
      );
    });

    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);

    const proof = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const delegation = await client.query<{
        delegation_id: string;
        parent_operation_id: string;
        status: string;
        child_run_id: string | null;
        effort: string;
        budget_snapshot: Record<string, unknown>;
      }>(
        `SELECT delegation_id,parent_operation_id,status,child_run_id,effort,budget_snapshot
         FROM app.ai_delegations WHERE org_id=$1 AND parent_run_id=$2`,
        [h.tenant.orgId, h.runId],
      );
      expect(delegation.rows).toHaveLength(1);
      const childRunId = delegation.rows[0]!.child_run_id;
      expect(childRunId).not.toBeNull();
      const child = await h.runs.find(tx, childRunId!);
      const steps = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM app.ai_steps WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, childRunId],
      );
      const jobs = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ops.outbox
         WHERE org_id=$1 AND type='run.start.v1' AND payload->>'runId'=$2`,
        [h.tenant.orgId, childRunId],
      );
      return {
        row: delegation.rows[0]!,
        child,
        steps: Number(steps.rows[0]?.count),
        jobs: Number(jobs.rows[0]?.count),
      };
    });
    expect(proof.row).toMatchObject({ status: 'running', effort: 'quick' });
    expect(proof.row.budget_snapshot).toMatchObject({
      maxIterations: 10,
      tokenBudget: 150_000,
      wallClockMs: 180_000,
      webSearchBudget: 4,
      webReadBudget: 6,
      reasoningEffort: 'low',
    });
    expect(proof.child).toMatchObject({
      parentRunId: h.runId,
      rootRunId: h.runId,
      depth: 1,
      profileId: 'subagent',
      modelId: model,
    });
    const resolved = proof.child!.resolvedConfig as {
      resourceIds: string[];
      tokenBudget: number;
      maxOutputTokens: number;
      maxIterations?: number;
      webResearchBudget?: { searches: number; reads: number };
      profileSnapshot?: { capabilities?: string[] };
    };
    expect(resolved.resourceIds).toEqual([]);
    expect(resolved.tokenBudget).toBe(150_000);
    expect(resolved.maxOutputTokens).toBe(4_096);
    expect(resolved.maxIterations).toBe(10);
    expect(resolved.webResearchBudget).toEqual({ searches: 4, reads: 6 });
    expect(new Set(resolved.profileSnapshot?.capabilities)).toEqual(
      new Set(['chat.deadline', 'documents.retrieve']),
    );
    expect(proof.steps).toBe(1);
    expect(proof.jobs).toBe(1);
    expect(await operationsFor(ai, h)).toMatchObject([
      { toolName: 'delegate_subagent', status: 'pending' },
    ]);
    expect(await runFor(ai, h)).toMatchObject({ status: 'running' });
    expect(await ai.outboxForRunSequence(0, h.runId, 3)).toBeNull();

    await h.executor.execute(
      job(proof.child!.id, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    expect(
      await ai.withTenant(0, (tx) => h.runs.find(tx, proof.child!.id)),
    ).toMatchObject({ status: 'completed' });
    const finished = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const delegation = await client.query<{
        status: string;
        step_count: number;
        duration_ms: number | null;
      }>(
        `SELECT status,step_count,duration_ms FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2`,
        [h.tenant.orgId, h.runId],
      );
      return delegation.rows[0];
    });
    expect(finished).toMatchObject({ status: 'completed', step_count: 1 });
    expect(finished?.duration_ms).toEqual(expect.any(Number));
    const completedOperations = await operationsFor(ai, h);
    expect(completedOperations).toHaveLength(1);
    expect(completedOperations[0]).toMatchObject({
      status: 'succeeded',
      result: {
        status: 'completed',
        title: 'Compare termination clauses',
        effort: 'quick',
      },
    });
    const result = completedOperations[0]!.result as {
      brief: string;
      status: string;
    };
    expect(result.brief).toMatch(/^BEGIN SUBAGENT BRIEF [0-9a-f-]{36}\n/);
    expect(result.brief).toContain('Done');
    expect(result.brief).toMatch(/\nEND SUBAGENT BRIEF [0-9a-f-]{36}$/);
    expect(await ai.outboxForRunSequence(0, h.runId, 3)).not.toBeNull();
    expect(
      await ai.withTenant(0, (tx) =>
        h.steps.find(tx, { runId: h.runId, sequence: 3 }),
      ),
    ).not.toBeNull();
    const continuation = await ai.outboxForRunSequence(0, h.runId, 3);
    expect(continuation).toMatchObject({ type: 'run.advance.v1' });
    const continuationPayload = continuation!.payload as {
      sequence: number;
      expectedVersion: number;
    };
    await h.executor.execute(
      job(
        h.runId,
        h.tenant,
        continuationPayload.sequence,
        continuationPayload.expectedVersion,
        'run.advance.v1',
      ),
      abort(),
    );
    const continuedRun = await runFor(ai, h);
    expect(continuedRun).toMatchObject({
      status: 'completed',
      finalOutput: 'Done',
    });

    const auditRows = await pools.migrator.query<{
      type: string;
      outcome: string;
      metadata: Record<string, unknown>;
    }>(
      `SELECT type,outcome,metadata FROM ops.audit_events
       WHERE type IN ('subagent.delegation_started.v1','subagent.delegation_finished.v1')
         AND metadata->>'parentRunId'=$1
       ORDER BY type`,
      [h.runId],
    );
    expect(auditRows.rows).toHaveLength(2);
    const started = auditRows.rows.find(
      (row) => row.type === 'subagent.delegation_started.v1',
    );
    const auditFinished = auditRows.rows.find(
      (row) => row.type === 'subagent.delegation_finished.v1',
    );
    expect(started).toMatchObject({
      outcome: 'success',
      metadata: {
        parentRunId: h.runId,
        childRunId: proof.child!.id,
        delegationId: proof.row.delegation_id,
        effort: 'quick',
        depth: 1,
        model,
        scoped: false,
        documentCount: 0,
      },
    });
    expect(auditFinished).toMatchObject({
      outcome: 'success',
      metadata: {
        parentRunId: h.runId,
        childRunId: proof.child!.id,
        delegationId: proof.row.delegation_id,
        outcome: 'completed',
        stepCount: 1,
      },
    });
    expect(auditFinished?.metadata.durationMs).toEqual(expect.any(Number));
    const serializedAudit = JSON.stringify(auditRows.rows);
    expect(serializedAudit).not.toContain('Compare termination clauses');
    expect(serializedAudit).not.toContain('Compare the termination clauses');
    expect(serializedAudit).not.toContain('Done');

    const forbiddenMetadata = {
      parentRunId: h.runId,
      childRunId: proof.child!.id,
      delegationId: proof.row.delegation_id,
      effort: 'quick',
      depth: 1,
      model,
      scoped: false,
      documentCount: 0,
      title: 'AUDIT_TITLE_SENTINEL',
    };
    await expect(
      pools.app.query(
        `INSERT INTO ops.audit_events(
           event_id,version,type,occurred_at,outcome,org_id,actor_user_id,metadata
         ) VALUES($1,1,'subagent.delegation_started.v1',now(),'success',$2,$3,$4::jsonb)`,
        [
          randomUUID(),
          h.tenant.orgId,
          h.tenant.userId,
          JSON.stringify(forbiddenMetadata),
        ],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    const usageRows = await pools.migrator.query<{
      run_id: string;
      profile_id: string;
      rows: string;
      input_tokens: string;
      output_tokens: string;
      unsettled: string;
    }>(
      `SELECT run_id,profile_id,count(*)::text AS rows,
              sum(reported_input_tokens)::text AS input_tokens,
              sum(reported_output_tokens)::text AS output_tokens,
              count(*) FILTER (WHERE outcome<>'succeeded')::text AS unsettled
       FROM app.usage_events
       WHERE org_id=$1 AND run_id=ANY($2::uuid[])
       GROUP BY run_id,profile_id
       ORDER BY run_id`,
      [h.tenant.orgId, [h.runId, proof.child!.id]],
    );
    expect(usageRows.rows).toHaveLength(2);
    expect(usageRows.rows).toEqual(
      expect.arrayContaining([
        {
          run_id: proof.child!.id,
          profile_id: 'subagent',
          rows: '1',
          input_tokens: '20',
          output_tokens: '3',
          unsettled: '0',
        },
        {
          run_id: h.runId,
          profile_id: parentProfile.id,
          rows: '2',
          input_tokens: '40',
          output_tokens: '6',
          unsettled: '0',
        },
      ]),
    );

    const usageReconciliation = await pools.migrator.query<{
      attempts: string;
      usage_rows: string;
      attributed_rows: string;
      token_rows: string;
      cost_rows: string;
    }>(
      `SELECT count(*)::text AS attempts,
              count(ue.attempt_id)::text AS usage_rows,
              count(*) FILTER (
                WHERE child.parent_run_id=$3 AND child.root_run_id=$3
              )::text AS attributed_rows,
              count(*) FILTER (
                WHERE ue.reported_input_tokens IS NOT NULL
                  AND ue.reported_output_tokens IS NOT NULL
              )::text AS token_rows,
              count(*) FILTER (WHERE ue.cost_usd IS NOT NULL)::text AS cost_rows
       FROM app.ai_attempts attempt
       JOIN app.ai_runs child
         ON child.org_id=attempt.org_id AND child.id=attempt.run_id
       LEFT JOIN app.usage_events ue
         ON ue.org_id=attempt.org_id AND ue.attempt_id=attempt.id
       WHERE attempt.org_id=$1 AND attempt.run_id=$2`,
      [h.tenant.orgId, proof.child!.id, h.runId],
    );
    expect(usageReconciliation.rows).toEqual([
      {
        attempts: '1',
        usage_rows: '1',
        attributed_rows: '1',
        token_rows: '1',
        cost_rows: '1',
      },
    ]);

    const subagentActivity = await pools.migrator.query<{
      delegation_id: string;
      operation_id: string;
      child_run_id: string | null;
      title: string;
      effort: string;
      model: string | null;
      status: string;
      step_count: number;
      duration_ms: number | null;
      task: string;
      activity: { v?: number; label?: string; outcomeSummary?: string | null };
      brief: string;
      document_ids: unknown;
    }>(
      `SELECT delegation_id,operation_id,child_run_id,title,effort,model,status,
              step_count,duration_ms,task,activity,brief,document_ids
       FROM app.message_subagent_activity
       WHERE org_id=$1`,
      [h.tenant.orgId],
    );
    expect(subagentActivity.rows).toHaveLength(1);
    expect(subagentActivity.rows[0]).toMatchObject({
      delegation_id: proof.row.delegation_id,
      operation_id: proof.row.parent_operation_id,
      child_run_id: proof.child!.id,
      title: 'Compare termination clauses',
      effort: 'quick',
      model,
      status: 'completed',
      step_count: 1,
      task: 'Compare the termination clauses in the accessible agreements and report material differences.',
      activity: {
        v: 1,
        label: 'Completed',
        outcomeSummary: null,
        activitySummary: 'Wrote the brief',
      },
      brief: 'Done',
      document_ids: null,
    });
    expect(subagentActivity.rows[0]?.duration_ms).toEqual(expect.any(Number));

    const hydrated = await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const tree = await new ChatMessageRepository().tree(
        tx,
        chat.rows[0]!.chat_id,
      );
      return tree?.messages.find(
        (message) => message.role === 'assistant' && message.runId === h.runId,
      );
    });
    expect(
      (hydrated as { subagentActivity?: unknown[] } | undefined)
        ?.subagentActivity,
    ).toEqual([
      expect.objectContaining({
        v: 1,
        delegationId: proof.row.delegation_id,
        operationId: proof.row.parent_operation_id,
        childRunId: proof.child!.id,
        parentRunId: h.runId,
        title: 'Compare termination clauses',
        effort: 'quick',
        model,
        status: 'completed',
        activity: 'Completed',
        stepCount: 1,
        outcomeSummary: null,
        activitySummary: 'Wrote the brief',
        task: 'Compare the termination clauses in the accessible agreements and report material differences.',
        brief: 'Done',
        documentIds: null,
      }),
    ]);

    const subagentFrames = streamEvents.filter(
      (event) => event.type === 'data-subagent',
    );
    expect(subagentFrames.length).toBeGreaterThan(0);
    expect(subagentFrames.at(-1)).toMatchObject({
      runId: h.runId,
      type: 'data-subagent',
      data: {
        v: 1,
        delegationId: proof.row.delegation_id,
        operationId: proof.row.parent_operation_id,
        childRunId: proof.child!.id,
        parentRunId: h.runId,
        title: 'Compare termination clauses',
        effort: 'quick',
        model,
        status: 'completed',
        activity: 'Completed',
        stepCount: 1,
        outcomeSummary: null,
      },
    });
    expect(JSON.stringify(subagentFrames)).not.toContain(
      'Compare the termination clauses in the accessible agreements',
    );
    expect(JSON.stringify(subagentFrames)).not.toContain('Done');

    const snapshotResult = await ai.database.withTenant(h.tenant, (tx) =>
      h.runs.authorizedChatSnapshot(tx, h.runId, h.tenant.userId),
    );
    const subagentSnapshot = snapshotResult?.snapshot.parts.find(
      (part) => part.type === 'data-subagent',
    );
    expect(subagentSnapshot).toMatchObject({
      type: 'data-subagent',
      id: proof.row.delegation_id,
      data: {
        v: 1,
        delegationId: proof.row.delegation_id,
        operationId: proof.row.parent_operation_id,
        childRunId: proof.child!.id,
        parentRunId: h.runId,
        title: 'Compare termination clauses',
        effort: 'quick',
        model,
        status: 'completed',
        activity: 'Completed',
        stepCount: 1,
        outcomeSummary: null,
      },
    });
    expect(JSON.stringify(subagentSnapshot)).not.toContain(
      'Compare the termination clauses in the accessible agreements',
    );
    expect(JSON.stringify(subagentSnapshot)).not.toContain('Done');
  } finally {
    await pools.close();
    await ai.close();
  }
});

test('a quota-refused child is typed per delegation without rolling back admitted siblings', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Admitted child',
              task: 'Research the admitted item and return a concise brief.',
              effort: 'quick',
            },
          },
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Quota child',
              task: 'Research the quota-refused item and return a concise brief.',
              effort: 'quick',
            },
          },
        ]),
      ],
      {
        tools: [createDelegateSubagentTool()],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
        streamCapture: streamEvents,
      },
    );
    const baseStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    const subagentStarter: SubagentRunStarter = {
      startWithin: async (tx, actor, input) => {
        if (input.prompt.includes('quota-refused item'))
          throw new OrgQuotaExceededError({
            usageCredits: '100.00',
            monthlyCreditLimit: '100.00',
            ratioBasisPoints: 10_000,
            guidance: 'Raise the monthly credit budget.',
          });
        return baseStarter.startWithin(tx, actor, input);
      },
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );

    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);

    const proof = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{
        title: string;
        status: string;
        child_run_id: string | null;
      }>(
        `SELECT title,status,child_run_id FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 ORDER BY title`,
        [h.tenant.orgId, h.runId],
      );
      return rows.rows;
    });
    expect(proof).toEqual([
      {
        title: 'Admitted child',
        status: 'running',
        child_run_id: expect.any(String),
      },
      { title: 'Quota child', status: 'refused', child_run_id: null },
    ]);
    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({
      status: 'pending',
      args: { title: 'Admitted child' },
    });
    expect(operations[1]).toMatchObject({
      status: 'failed',
      args: { title: 'Quota child' },
      result: { refused: 'subagent_quota' },
    });
    expect(await runFor(ai, h)).toMatchObject({ status: 'running' });
    expect(
      streamEvents.filter((event) => event.type === 'data-subagent'),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          runId: h.runId,
          data: expect.objectContaining({
            title: 'Quota child',
            status: 'refused',
            activity: "Couldn't finish",
          }),
        }),
      ]),
    );
  } finally {
    await ai.close();
  }
});

test('a provider-failed child remains failed even when committed partial output exists', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Failure child',
              task: 'Research a failure child.',
              effort: 'quick',
            },
          },
        ]),
        {
          events: [
            { type: 'text' as const, text: 'committed partial findings' },
            {
              type: 'tool-proposal' as const,
              toolCallId: 'deadline-call',
              toolName: 'deadline_calculator',
              input: {
                startDate: '2026-01-01',
                amount: 1,
                unit: 'calendar_days',
                countStartDay: false,
                nonWorkingDayRule: 'none',
              } as never,
            },
            { type: 'usage' as const, usage },
            {
              type: 'outcome' as const,
              outcome: {
                finishReason: 'tool_calls' as const,
                attemptOutcome: 'succeeded' as const,
                retryable: false,
                usage,
              },
            },
          ],
        },
        {
          events: [
            { type: 'text' as const, text: 'uncommitted provider text' },
            {
              type: 'outcome' as const,
              outcome: {
                finishReason: 'error' as const,
                attemptOutcome: 'failed' as const,
                retryable: false,
                safeCode: 'AI_PROVIDER_UNAVAILABLE' as const,
              },
            },
          ],
        },
      ],
      {
        tools: [createDelegateSubagentTool(), deadlineCalculator()],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);
    const childRunId = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{ child_run_id: string }>(
        `SELECT child_run_id FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND child_run_id IS NOT NULL`,
        [h.tenant.orgId, h.runId],
      );
      return rows.rows[0]!.child_run_id;
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const childNext = await ai.outboxForRunSequence(0, childRunId, 2);
    expect(childNext).toMatchObject({ type: 'run.advance.v1' });
    const childPayload = childNext!.payload as {
      sequence: number;
      expectedVersion: number;
    };
    await h.executor.execute(
      job(
        childRunId,
        h.tenant,
        childPayload.sequence,
        childPayload.expectedVersion,
        'run.advance.v1',
      ),
      abort(),
    );
    const childGeneration = await ai.outboxForRunSequence(0, childRunId, 3);
    expect(childGeneration).toMatchObject({ type: 'run.advance.v1' });
    const generationPayload = childGeneration!.payload as {
      sequence: number;
      expectedVersion: number;
    };
    await h.executor.execute(
      job(
        childRunId,
        h.tenant,
        generationPayload.sequence,
        generationPayload.expectedVersion,
        'run.advance.v1',
      ),
      abort(),
    );

    const proof = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const child = await h.runs.find(tx, childRunId);
      const delegation = await client.query<{ status: string }>(
        `SELECT status FROM app.ai_delegations
         WHERE org_id=$1 AND child_run_id=$2`,
        [h.tenant.orgId, childRunId],
      );
      const operation = await client.query<{
        status: string;
        result: { status?: string; brief?: string } | null;
      }>(
        `SELECT status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2 AND tool_name='delegate_subagent'`,
        [h.tenant.orgId, h.runId],
      );
      return {
        child,
        delegation: delegation.rows[0],
        operation: operation.rows[0],
      };
    });
    expect(proof.child).toMatchObject({
      status: 'failed',
      errorCode: 'AI_PROVIDER_UNAVAILABLE',
    });
    expect(proof.child?.partialOutput).toContain('committed partial findings');
    expect(proof.delegation).toMatchObject({ status: 'failed' });
    expect(proof.operation).toMatchObject({
      status: 'failed',
      result: { status: 'failed', errorCode: 'AI_PROVIDER_UNAVAILABLE' },
    });
  } finally {
    await ai.close();
  }
});

test('cancelling a parent cascades to its active child and reconciles the delegation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const h = await setup(
      ai,
      [
        toolScript(
          Array.from({ length: 5 }, (_, index) => ({
            toolName: 'delegate_subagent',
            input: {
              title: `Cancellation child ${index + 1}`,
              task: `Research cancellation child ${index + 1}.`,
              effort: 'quick',
            },
          })),
        ),
        doneScript,
      ],
      {
        tools: [createDelegateSubagentTool()],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
        streamCapture: streamEvents,
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    configureDelegateSubagentTool(subagentStarter);
    const terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
        database: ai.database,
        streams: {
          publishCommitted: async (
            _claim: unknown,
            events: readonly import('@lexon/contracts').RunStreamEvent[],
          ) => {
            streamEvents.push(...events);
            return 'written' as const;
          },
        } as never,
      },
    );
    h.coordinator.terminalHook = terminalHook;
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);
    const before = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{ child_run_id: string }>(
        `SELECT child_run_id FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND child_run_id IS NOT NULL
         ORDER BY created_at,delegation_id`,
        [h.tenant.orgId, h.runId],
      );
      expect(rows.rows).toHaveLength(4);
      return rows.rows[0]!;
    });
    const cancellation = new CancelService(
      ai.database,
      h.runs,
      h.steps,
      new RunActorFactsRepository(),
      h.authorization,
    );
    cancellation.terminalHook = terminalHook;

    await actorScope(h.tenant, h.authorization, (actor) =>
      cancellation.cancel(actor, h.runId),
    );

    expect(await runFor(ai, h)).toMatchObject({ status: 'cancelled' });
    const proof = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const child = await h.runs.find(tx, before.child_run_id);
      const delegations = await client.query<{
        status: string;
        completed_at: Date | null;
      }>(
        `SELECT status,completed_at FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2`,
        [h.tenant.orgId, h.runId],
      );
      const operations = await client.query<{
        status: string;
        result: { status?: string } | null;
      }>(
        `SELECT status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2 AND tool_name='delegate_subagent'`,
        [h.tenant.orgId, h.runId],
      );
      return {
        child,
        delegations: delegations.rows,
        operations: operations.rows,
      };
    });
    expect(proof.child).toMatchObject({ status: 'cancelled' });
    expect(proof.delegations).toHaveLength(5);
    expect(proof.delegations.map((row) => row.status).sort()).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
      'cancelled',
      'cancelled',
    ]);
    expect(proof.delegations.every((row) => row.completed_at !== null)).toBe(
      true,
    );
    expect(proof.operations).toHaveLength(5);
    expect(proof.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: 'failed',
          result: expect.objectContaining({ status: 'cancelled' }),
        }),
      ]),
    );
    expect(
      proof.operations.every(
        (row) => row.status === 'failed' && row.result?.status === 'cancelled',
      ),
    ).toBe(true);
    const cancellationFrames = streamEvents.filter(
      (event): event is Extract<typeof event, { type: 'data-subagent' }> =>
        event.type === 'data-subagent' && event.data.status === 'cancelled',
    );
    expect(cancellationFrames).toHaveLength(5);
    expect(
      cancellationFrames.filter((event) => event.data.childRunId === undefined),
    ).toHaveLength(1);
  } finally {
    await ai.close();
  }
});

test('a scoped delegated child searches only its validated document set end to end', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const pools = createPlatformPools(services);
  try {
    const tenant = ai.tenants[0]!;
    const seedDocument = async (displayName: string, text: string) => {
      const documentId = randomUUID();
      const versionId = randomUUID();
      {
        const client = pools.migrator;
        await client.query(
          `INSERT INTO app.documents
             (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
              uploaded_by_user_id,display_name,version_count)
           VALUES ($1,$2,NULL,'personal','files',$3,$3,$4,1)`,
          [tenant.orgId, documentId, tenant.userId, displayName],
        );
        await client.query(
          `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,
              size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
           VALUES ($1,$2,$3,1,$4,'application/pdf',1024,
             decode(repeat('cd',32),'hex'),$5,'ready',$6,'ind','not_needed')`,
          [
            tenant.orgId,
            versionId,
            documentId,
            displayName,
            `active/${versionId}`,
            tenant.userId,
          ],
        );
        await client.query(
          `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
           VALUES ($1,$2,0,$3,'lexon_indonesian',
             to_tsvector('app.lexon_indonesian'::regconfig,$3),'{}'::jsonb,1,false)`,
          [tenant.orgId, versionId, text],
        );
        for (const [chunkIndex, neighborText] of [
          [1, 'neutral adjacent passage'],
          [2, 'second neutral adjacent passage'],
        ] as const) {
          await client.query(
            `INSERT INTO app.document_chunks
               (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
             VALUES ($1,$2,$3,$4,'lexon_indonesian',
               to_tsvector('app.lexon_indonesian'::regconfig,$4),'{}'::jsonb,1,false)`,
            [tenant.orgId, versionId, chunkIndex, neighborText],
          );
        }
        // The controlled retrieval boundary searches only the document's
        // current version; without this back-pointer the fixture seeds an
        // unreachable version and the scoped search legitimately finds nothing.
        await client.query(
          'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
          [tenant.orgId, documentId, versionId],
        );
      }
      return { documentId, versionId };
    };
    const scoped = await seedDocument(
      'scoped.pdf',
      'zqxsharedterm scoped clause alpha',
    );
    await seedDocument('outside.pdf', 'zqxsharedterm outside clause omega');

    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const searchDocuments = productionTools.find(
      (tool) => tool.id === 'search_documents',
    )!;
    const readChunk = productionTools.find((tool) => tool.id === 'read_chunk')!;
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Scoped document research',
              task: 'Search the scoped document set and report what is present.',
              effort: 'quick',
              documentIds: [scoped.documentId],
            },
          },
        ]),
        toolScript([
          {
            toolName: 'search_documents',
            input: { query: 'zqxsharedterm' },
          },
        ]),
        toolScript([
          {
            toolName: 'read_chunk',
            input: {
              chunkRef: {
                documentVersionId: scoped.versionId,
                chunkIndex: 1,
              },
              includeNeighbors: true,
            },
          },
        ]),
        doneScript,
        doneScript,
      ],
      {
        tools: [createDelegateSubagentTool(), searchDocuments, readChunk],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
        streamCapture: streamEvents,
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );

    await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const userMessageId = randomUUID();
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
         VALUES ($1,$2,$3,NULL,'user','Scoped subagent fixture prompt','high')`,
        [userMessageId, h.tenant.orgId, chat.rows[0]!.chat_id],
      );
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
         VALUES ($1,$2,$3,$4,'assistant',$1)`,
        [h.runId, h.tenant.orgId, chat.rows[0]!.chat_id, userMessageId],
      );
    });

    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);
    const delegation = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{ child_run_id: string }>(
        `SELECT child_run_id FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND child_run_id IS NOT NULL`,
        [h.tenant.orgId, h.runId],
      );
      return rows.rows[0];
    });
    expect(delegation?.child_run_id).toEqual(expect.any(String));
    const childRunId = delegation!.child_run_id;
    const activeSnapshot = async () => {
      const snapshot = await ai.database.withTenant(h.tenant, (tx) =>
        h.runs.authorizedChatSnapshot(tx, h.runId, h.tenant.userId),
      );
      const part = snapshot?.snapshot.parts.find(
        (candidate) => candidate.type === 'data-subagent',
      );
      if (part?.type !== 'data-subagent')
        throw new Error('Authorized active subagent snapshot part missing');
      return part.data;
    };
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    expect(await activeSnapshot()).toMatchObject({
      status: 'running',
      activity: 'Searching documents…',
      stepCount: 1,
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 2, 2, 'run.advance.v1'),
      abort(),
    );

    const searchOperation = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{
        status: string;
        result: {
          status?: string;
          matches?: { citation: { documentId: string } }[];
          coverage?: { totalDocuments?: number };
        } | null;
      }>(
        `SELECT status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2 AND tool_name='search_documents'`,
        [h.tenant.orgId, childRunId],
      );
      return rows.rows[0];
    });
    expect(searchOperation).toMatchObject({ status: 'succeeded' });
    expect(searchOperation?.result?.status).toBe('ok');
    expect(searchOperation?.result?.matches).toHaveLength(1);
    expect(searchOperation?.result?.matches?.[0]?.citation.documentId).toBe(
      scoped.documentId,
    );
    expect(searchOperation?.result?.coverage?.totalDocuments).toBe(1);
    const progress = streamEvents.filter(
      (event) =>
        event.type === 'data-subagent' &&
        event.runId === h.runId &&
        event.data.status === 'running',
    );
    expect(progress).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            activity: 'Searching documents…',
            operationId: searchOperation ? expect.any(String) : '',
          }),
        }),
      ]),
    );
    expect(await activeSnapshot()).toMatchObject({
      status: 'running',
      activity: 'Searching documents…',
      stepCount: 2,
    });

    await h.executor.execute(
      job(childRunId, h.tenant, 3, 3, 'run.advance.v1'),
      abort(),
    );
    const readingProgress = streamEvents.filter(
      (event) =>
        event.type === 'data-subagent' &&
        event.runId === h.runId &&
        event.data.status === 'running',
    );
    expect(readingProgress).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            activity: 'Reading documents…',
            stepCount: 3,
          }),
        }),
      ]),
    );
    expect(await activeSnapshot()).toMatchObject({
      status: 'running',
      activity: 'Reading documents…',
      stepCount: 3,
    });
    expect(JSON.stringify(progress)).not.toContain('zqxsharedterm');
    expect(JSON.stringify(progress)).not.toContain('scoped clause alpha');
    expect(JSON.stringify(readingProgress)).not.toContain('zqxsharedterm');
    expect(JSON.stringify(readingProgress)).not.toContain(
      'scoped clause alpha',
    );

    for (const sequence of [4, 5, 6]) {
      const next = await ai.outboxForRunSequence(0, childRunId, sequence);
      if (!next) break;
      const payload = next.payload as {
        sequence: number;
        expectedVersion: number;
      };
      await h.executor.execute(
        job(
          childRunId,
          h.tenant,
          payload.sequence,
          payload.expectedVersion,
          'run.advance.v1',
        ),
        abort(),
      );
    }
    expect(
      await ai.withTenant(0, (tx) => h.runs.find(tx, childRunId)),
    ).toMatchObject({
      status: 'completed',
    });
    const readOperation = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{
        status: string;
        result: { status?: string; neighbors?: { after?: unknown } } | null;
      }>(
        `SELECT status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2 AND tool_name='read_chunk'`,
        [h.tenant.orgId, childRunId],
      );
      return rows.rows[0];
    });
    expect(readOperation).toMatchObject({
      status: 'succeeded',
      result: {
        status: 'ok',
        neighbors: { before: expect.anything(), after: expect.anything() },
      },
    });

    const parentContinuation = await ai.outboxForRunSequence(0, h.runId, 3);
    expect(parentContinuation).toMatchObject({ type: 'run.advance.v1' });
    const continuationPayload = parentContinuation!.payload as {
      sequence: number;
      expectedVersion: number;
    };
    await h.executor.execute(
      job(
        h.runId,
        h.tenant,
        continuationPayload.sequence,
        continuationPayload.expectedVersion,
        'run.advance.v1',
      ),
      abort(),
    );
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
    const terminalActivity = await pools.migrator.query<{
      activity: { activitySummary?: string | null };
    }>(`SELECT activity FROM app.message_subagent_activity WHERE org_id=$1`, [
      h.tenant.orgId,
    ]);
    expect(terminalActivity.rows).toHaveLength(1);
    expect(terminalActivity.rows[0]?.activity.activitySummary).toBe(
      'Searched documents, read 3 chunks, wrote the brief',
    );
  } finally {
    await ai.close();
  }
});

test('a budget-limited subagent gets exactly one final tool-less partial brief generation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const subagentProfile = {
      ...CHAT_PROFILES.subagent,
      contextBudgets: {},
    } satisfies RunProfile;
    const partialScript = {
      events: [
        {
          type: 'text' as const,
          text: '## Findings\nPartial finding.\n\n## Gaps\nThe remaining comparison was not finished.\n\nStatus: incomplete',
        },
        { type: 'usage' as const, usage },
        {
          type: 'outcome' as const,
          outcome: {
            finishReason: 'stop' as const,
            attemptOutcome: 'succeeded' as const,
            retryable: false,
            usage,
          },
        },
      ],
    };
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'fixture-read', input: { query: 'x' } }]),
        toolScript([
          {
            toolName: 'fixture-read',
            input: { query: 'y' },
            callId: 'second-read',
          },
        ]),
        partialScript,
      ],
      {
        profiles: [f5Profile, subagentProfile],
        tools: [readTool],
        captured,
      },
    );
    const childRunId = await ai.database.withTenant(h.tenant, async (tx) => {
      const created = (await actorScope(h.tenant, h.authorization, (actor) =>
        h.runService.startWithin(tx, actor, {
          profileId: 'subagent',
          prompt: 'Research the scoped issue and return a structured brief.',
          effort: 'low',
          hierarchy: { parentRunId: h.runId, rootRunId: h.runId, depth: 1 },
          capabilityLimit: ['chat.deadline'],
          maxIterations: 2,
          deadlineAt: new Date(Date.now() + 180_000).toISOString(),
        }),
      )) as { runId: string };
      return created.runId;
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    for (const sequence of [2, 3, 4, 5, 6]) {
      const next = await ai.outboxForRunSequence(0, childRunId, sequence);
      if (!next) break;
      expect(next).toMatchObject({ type: 'run.advance.v1' });
      const payload = next.payload as {
        sequence: number;
        expectedVersion: number;
      };
      await h.executor.execute(
        job(
          childRunId,
          h.tenant,
          payload.sequence,
          payload.expectedVersion,
          'run.advance.v1',
        ),
        abort(),
      );
    }
    expect(captured).toHaveLength(3);
    expect(captured[0]!.schemas).toBeDefined();
    expect(captured[1]!.schemas).toBeDefined();
    expect(captured[2]!.schemas).toBeUndefined();
    expect(JSON.stringify(captured[2]!.messages)).toContain(
      'marked incomplete',
    );
    const child = await ai.withTenant(0, (tx) => h.runs.find(tx, childRunId));
    expect(child).toMatchObject({
      status: 'failed',
      errorCode: 'AI_ITERATION_LIMIT',
    });
    expect(child?.partialOutput).toContain('Status: incomplete');
  } finally {
    await ai.close();
  }
});

test('a token-limited subagent spends only its reserved margin on the final partial generation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const subagentReasoning = CHAT_PROFILES.subagent.reasoning!;
    const subagentProfile = {
      ...CHAT_PROFILES.subagent,
      contextBudgets: {},
      reasoning: {
        ...subagentReasoning,
        runBudgets: { ...subagentReasoning.runBudgets, low: 12_000 },
      },
    } satisfies RunProfile;
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'fixture-read', input: { query: 'x' } }], {
          inputTokens: 1_000,
          outputTokens: 3_000,
        }),
        {
          events: [
            {
              type: 'text' as const,
              text: '## Findings\nPartial token finding.\n\n## Gaps\nThe remaining synthesis was not finished.\n\nStatus: incomplete',
            },
            { type: 'usage' as const, usage },
            {
              type: 'outcome' as const,
              outcome: {
                finishReason: 'stop' as const,
                attemptOutcome: 'succeeded' as const,
                retryable: false,
                usage,
              },
            },
          ],
        },
      ],
      {
        profiles: [f5Profile, subagentProfile],
        tools: [readTool],
        captured,
      },
    );
    const childRunId = await ai.database.withTenant(h.tenant, async (tx) => {
      const created = (await actorScope(h.tenant, h.authorization, (actor) =>
        h.runService.startWithin(tx, actor, {
          profileId: 'subagent',
          prompt: 'Research the scoped issue and return a structured brief.',
          effort: 'low',
          hierarchy: { parentRunId: h.runId, rootRunId: h.runId, depth: 1 },
          capabilityLimit: ['chat.deadline'],
          maxIterations: 10,
          deadlineAt: new Date(Date.now() + 180_000).toISOString(),
        }),
      )) as { runId: string };
      return created.runId;
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    for (const sequence of [2, 3]) {
      const next = await ai.outboxForRunSequence(0, childRunId, sequence);
      expect(next).toMatchObject({ type: 'run.advance.v1' });
      const payload = next!.payload as {
        sequence: number;
        expectedVersion: number;
      };
      await h.executor.execute(
        job(
          childRunId,
          h.tenant,
          payload.sequence,
          payload.expectedVersion,
          'run.advance.v1',
        ),
        abort(),
      );
    }
    expect(captured).toHaveLength(2);
    expect(captured[0]!.schemas).toBeDefined();
    expect(captured[1]!.schemas).toBeUndefined();
    expect(captured[1]!.maxOutputTokens).toBeLessThanOrEqual(1024);
    const child = await ai.withTenant(0, (tx) => h.runs.find(tx, childRunId));
    expect(child).toMatchObject({
      status: 'failed',
      errorCode: 'AI_BUDGET_EXCEEDED',
    });
    expect(child?.partialOutput).toContain('Status: incomplete');
  } finally {
    await ai.close();
  }
});

test('a wall-clock-limited subagent starts its only generation without tools', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const subagentProfile = {
      ...CHAT_PROFILES.subagent,
      contextBudgets: {},
    } satisfies RunProfile;
    const h = await setup(
      ai,
      [
        {
          events: [
            {
              type: 'text' as const,
              text: '## Findings\nPartial deadline finding.\n\n## Gaps\nThe deadline stopped the remaining work.\n\nStatus: incomplete',
            },
            { type: 'usage' as const, usage },
            {
              type: 'outcome' as const,
              outcome: {
                finishReason: 'stop' as const,
                attemptOutcome: 'succeeded' as const,
                retryable: false,
                usage,
              },
            },
          ],
        },
      ],
      {
        profiles: [f5Profile, subagentProfile],
        tools: [readTool],
        captured,
      },
    );
    const childRunId = await ai.database.withTenant(h.tenant, async (tx) => {
      const created = (await actorScope(h.tenant, h.authorization, (actor) =>
        h.runService.startWithin(tx, actor, {
          profileId: 'subagent',
          prompt: 'Research the scoped issue and return a structured brief.',
          effort: 'low',
          hierarchy: { parentRunId: h.runId, rootRunId: h.runId, depth: 1 },
          capabilityLimit: ['chat.deadline'],
          maxIterations: 10,
          deadlineAt: new Date(Date.now() - 1_000).toISOString(),
        }),
      )) as { runId: string };
      return created.runId;
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]!.schemas).toBeUndefined();
    const child = await ai.withTenant(0, (tx) => h.runs.find(tx, childRunId));
    expect(child).toMatchObject({
      status: 'failed',
      errorCode: 'AI_BUDGET_EXCEEDED',
    });
    expect(child?.partialOutput).toContain('Status: incomplete');
  } finally {
    await ai.close();
  }
});

test('a budget-limited delegated child returns a typed incomplete brief to its parent', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const partialScript = {
      events: [
        {
          type: 'text' as const,
          text: '## Findings\nDelegated partial finding.\n\n## Gaps\nThe final comparison was not finished.\n\nStatus: incomplete',
        },
        { type: 'usage' as const, usage },
        {
          type: 'outcome' as const,
          outcome: {
            finishReason: 'stop' as const,
            attemptOutcome: 'succeeded' as const,
            retryable: false,
            usage,
          },
        },
      ],
    };
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'delegate_subagent',
            input: {
              title: 'Limited research',
              task: 'Research the issue and return a concise structured brief.',
              effort: 'quick',
            },
          },
        ]),
        toolScript([{ toolName: 'fixture-read', input: { query: 'x' } }]),
        toolScript([
          {
            toolName: 'fixture-read',
            input: { query: 'y' },
            callId: 'second-read',
          },
        ]),
        partialScript,
        doneScript,
      ],
      {
        tools: [createDelegateSubagentTool(), readTool],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, {
          ...input,
          maxIterations: 2,
        }),
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);
    const childRunId = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query<{ child_run_id: string }>(
        `SELECT child_run_id FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND child_run_id IS NOT NULL`,
        [h.tenant.orgId, h.runId],
      );
      return rows.rows[0]!.child_run_id;
    });
    await h.executor.execute(
      job(childRunId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    for (const sequence of [2, 3, 4, 5]) {
      const next = await ai.outboxForRunSequence(0, childRunId, sequence);
      expect(next).toMatchObject({ type: 'run.advance.v1' });
      const payload = next!.payload as {
        sequence: number;
        expectedVersion: number;
      };
      await h.executor.execute(
        job(
          childRunId,
          h.tenant,
          payload.sequence,
          payload.expectedVersion,
          'run.advance.v1',
        ),
        abort(),
      );
    }

    const proof = await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      const child = await h.runs.find(tx, childRunId);
      const delegation = await client.query<{ status: string }>(
        `SELECT status FROM app.ai_delegations
         WHERE org_id=$1 AND child_run_id=$2`,
        [h.tenant.orgId, childRunId],
      );
      const operation = await client.query<{
        status: string;
        result: { status?: string; brief?: string; errorCode?: string } | null;
      }>(
        `SELECT status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2 AND tool_name='delegate_subagent'`,
        [h.tenant.orgId, h.runId],
      );
      return {
        child,
        delegation: delegation.rows[0],
        operation: operation.rows[0],
      };
    });
    expect(proof.child).toMatchObject({
      status: 'failed',
      errorCode: 'AI_ITERATION_LIMIT',
    });
    expect(proof.delegation).toMatchObject({ status: 'incomplete' });
    expect(proof.operation).toMatchObject({
      status: 'succeeded',
      result: {
        status: 'incomplete',
        errorCode: 'AI_ITERATION_LIMIT',
      },
    });
    expect(proof.operation?.result?.brief).toContain(
      'Delegated partial finding.',
    );
    expect(proof.operation?.result?.brief).toMatch(
      /^BEGIN SUBAGENT BRIEF [0-9a-f-]+/,
    );

    const parentContinuation = await ai.outboxForRunSequence(0, h.runId, 3);
    expect(parentContinuation).toMatchObject({ type: 'run.advance.v1' });
  } finally {
    await ai.close();
  }
});

test('six delegations run four at once and queued children start as running children finish', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const parentProfile: RunProfile = {
      ...f5Profile,
      capabilities: [
        'chat.deadline',
        'documents.retrieve',
        'subagents.delegate',
      ],
      childBounds: { maxDepth: 1, tokenBudget: 900_000 },
    };
    const calls = Array.from({ length: 6 }, (_, index) => ({
      toolName: 'delegate_subagent',
      input: {
        title: `Research item ${index + 1}`,
        task: `Research item ${index + 1} and return a concise brief.`,
        effort: 'quick',
      },
    }));
    const h = await setup(
      ai,
      [
        toolScript(calls),
        doneScript,
        doneScript,
        doneScript,
        doneScript,
        doneScript,
        doneScript,
      ],
      {
        tools: [createDelegateSubagentTool()],
        profile: parentProfile,
        profiles: [
          parentProfile,
          { ...CHAT_PROFILES.subagent, contextBudgets: {} },
        ],
      },
    );
    const subagentStarter: SubagentRunStarter = {
      startWithin: (tx, actor, input) =>
        h.runService.startWithin(tx, actor, input),
    };
    configureDelegateSubagentTool(subagentStarter);
    h.coordinator.terminalHook = createDelegateSubagentTerminalHook(
      new RunContinuationService(),
      {
        ...subagentStarter,
        facts: new RunActorFactsRepository(),
        authorization: h.authorization,
        cancelWithin: (tx, input) =>
          cancelRunWithin(
            tx,
            {
              runs: h.runs,
              steps: h.steps,
              facts: new RunActorFactsRepository(),
              authorization: h.authorization,
            },
            input,
          ),
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await advance(ai, h, 2);

    const delegationRows = async () =>
      ai.withTenant(0, async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{
          status: string;
          child_run_id: string | null;
          title: string;
        }>(
          `SELECT status,child_run_id,title FROM app.ai_delegations
           WHERE org_id=$1 AND parent_run_id=$2
           ORDER BY created_at,delegation_id`,
          [h.tenant.orgId, h.runId],
        );
        return rows.rows;
      });
    const initial = await delegationRows();
    expect(initial.map((row) => row.status).sort()).toEqual([
      'queued',
      'queued',
      'running',
      'running',
      'running',
      'running',
    ]);
    expect(initial.filter((row) => row.child_run_id !== null)).toHaveLength(4);

    const firstChild = initial.find(
      (row) => row.child_run_id !== null,
    )!.child_run_id!;
    const firstChildConfig = await ai.withTenant(0, async (tx) => {
      const child = await h.runs.find(tx, firstChild);
      return child?.resolvedConfig as { webResearchBudget?: unknown };
    });
    expect(firstChildConfig.webResearchBudget).toEqual({
      searches: 4,
      reads: 6,
    });
    await h.executor.execute(
      job(firstChild, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    const afterFirst = await delegationRows();
    expect(afterFirst.map((row) => row.status).sort()).toEqual([
      'completed',
      'queued',
      'running',
      'running',
      'running',
      'running',
    ]);
    expect(afterFirst.filter((row) => row.child_run_id !== null)).toHaveLength(
      5,
    );
    expect(await ai.outboxForRunSequence(0, h.runId, 3)).toBeNull();

    for (let iteration = 0; iteration < 6; iteration += 1) {
      const running = (await delegationRows()).find(
        (row) => row.status === 'running' && row.child_run_id !== null,
      );
      if (!running) break;
      await h.executor.execute(
        job(running.child_run_id!, h.tenant, 1, 1, 'run.start.v1'),
        abort(),
      );
    }

    const terminalRows = await delegationRows();
    expect(terminalRows.map((row) => row.status)).toEqual([
      'completed',
      'completed',
      'completed',
      'completed',
      'completed',
      'completed',
    ]);
    expect(terminalRows.every((row) => row.child_run_id !== null)).toBe(true);
    expect(
      (await operationsFor(ai, h)).map((operation) => operation.status),
    ).toEqual([
      'succeeded',
      'succeeded',
      'succeeded',
      'succeeded',
      'succeeded',
      'succeeded',
    ]);
    expect(await ai.outboxForRunSequence(0, h.runId, 3)).not.toBeNull();
    expect(
      await ai.withTenant(0, (tx) =>
        h.steps.find(tx, { runId: h.runId, sequence: 3 }),
      ),
    ).not.toBeNull();
  } finally {
    await ai.close();
  }
});

test('a tool-specific max-per-run refusal shape reaches the next generation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const limitedTool = {
      ...readTool,
      id: 'fixture-limited-read',
      maxPerRun: 1,
      maxPerRunRefusal: {
        refused: 'fixture_limit',
        message: 'Only one fixture read can run.',
      },
    } as ToolDefinition;
    const captured: ModelInput[] = [];
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'fixture-limited-read', input: { query: 'one' } },
          { toolName: 'fixture-limited-read', input: { query: 'two' } },
        ]),
        doneScript,
      ],
      { tools: [limitedTool], profile: f5Profile, captured },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(2);
    expect(operations[1]).toMatchObject({
      status: 'failed',
      result: {
        refused: 'fixture_limit',
        maxPerRun: 1,
        message: 'Only one fixture read can run.',
      },
    });
    await advance(ai, h, 2);
    expect(await runFor(ai, h)).toMatchObject({ status: 'running' });
    await advance(ai, h, 3);
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
  } finally {
    await ai.close();
  }
});

test('the third ask_user proposal in a run persists failed question_limit and the run continues', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
        doneScript,
      ],
      { tools: [askUser()], profile: f5Profile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const answers = {
      answers: [{ questionId: 'q1', choice: { kind: 'option', index: 0 } }],
    };
    let operations = await operationsFor(ai, h);
    await decideAndResume(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'answer',
      answers,
    );
    operations = await operationsFor(ai, h);
    await decideAndResume(
      ai,
      h,
      operations[1]!.id,
      operations[1]!.snapshotHash,
      'answer',
      answers,
    );
    operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(3);
    expect(operations[0]).toMatchObject({ status: 'answered' });
    expect(operations[1]).toMatchObject({ status: 'answered' });
    expect(operations[2]).toMatchObject({
      toolName: 'ask_user',
      kind: 'question',
      status: 'failed',
      result: { refused: 'question_limit', maxPerRun: 2 },
    });
    // Approach F: the refusal is a stored result the model reads — the run
    // keeps going to a closing generation.
    await advance(ai, h, 4);
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
  } finally {
    await ai.close();
  }
});

test('an answered ask_user result reaches the next generation fenced as untrusted tool output', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
        doneScript,
      ],
      { tools: [askUser()], profile: f5Profile, captured },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const operations = await operationsFor(ai, h);
    const answers = {
      answers: [{ questionId: 'q1', choice: { kind: 'option', index: 0 } }],
    };
    await decideAndResume(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'answer',
      answers,
    );
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
    // The resume generation read the stored decision as a fenced tool result.
    const second = captured[1];
    expect(second).toBeDefined();
    const toolMessages = second!.messages.filter(
      (message) => message.role === 'tool',
    );
    expect(toolMessages).toHaveLength(1);
    const part = (
      toolMessages[0]!.content as unknown as readonly {
        result: { untrusted: string };
      }[]
    )[0]!;
    expect(part.result.untrusted).toContain('BEGIN UNTRUSTED CONTEXT');
    expect(part.result.untrusted).toContain('answered');
    expect(part.result.untrusted).toContain(`Tool result ${operations[0]!.id}`);
  } finally {
    await ai.close();
  }
});

test('a pending read op beside a pause op executes on the resumed continuation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'fixture-read', input: { query: 'statute' } },
          { toolName: 'ask_user', input: questionInput },
        ]),
        doneScript,
      ],
      {
        tools: [readTool, askUser()],
        profile: { ...f5Profile, capabilities: ['chat.ask', 'chat.deadline'] },
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    let operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({
      toolName: 'fixture-read',
      status: 'pending',
    });
    expect(operations[1]).toMatchObject({
      toolName: 'ask_user',
      status: 'awaiting_approval',
    });
    expect(await runFor(ai, h)).toMatchObject({
      status: 'awaiting_approval',
    });
    // The read is still pending while the run pauses.
    await decideAndResume(
      ai,
      h,
      operations[1]!.id,
      operations[1]!.snapshotHash,
      'answer',
      { answers: [{ questionId: 'q1', choice: { kind: 'option', index: 0 } }] },
    );
    operations = await operationsFor(ai, h);
    expect(operations[0]).toMatchObject({
      toolName: 'fixture-read',
      status: 'succeeded',
    });
    expect(operations[0]!.result).toMatchObject({ lookedUp: 'statute' });
    await advance(ai, h, 3);
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
  } finally {
    await ai.close();
  }
});

test('a deadline_calculator refusal persists the failed op result verbatim and the run continues', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'deadline_calculator',
            input: {
              startDate: '2028-06-15',
              amount: 10,
              unit: 'working_days',
              countStartDay: false,
              nonWorkingDayRule: 'none',
            },
          },
        ]),
        doneScript,
      ],
      { tools: [deadlineCalculator()], profile: f5Profile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    // The proposal is a read op — it executes on the advance continuation.
    await advance(ai, h, 2);
    const operations = await operationsFor(ai, h);
    expect(operations[0]).toMatchObject({
      toolName: 'deadline_calculator',
      status: 'failed',
      result: {
        refused: 'outside_calendar_range',
        coveredYears: [2026, 2027],
      },
    });
    await advance(ai, h, 3);
    expect(await runFor(ai, h)).toMatchObject({ status: 'completed' });
  } finally {
    await ai.close();
  }
});

test('an approved rename_chat executes once on resume and stamps the previous title', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const chatId = randomUUID();
    await ai.withTenant(0, (tx) =>
      new ChatRepository().insert(tx, chatId, 'Original title'),
    );
    const h = await setup(
      ai,
      [
        toolScript([
          { toolName: 'rename_chat', input: { newTitle: 'Renamed chat' } },
        ]),
        doneScript,
      ],
      {
        tools: [renameChat()],
        profile: { ...f5Profile, capabilities: ['chat.rename'] },
        resourceIds: [chatId],
      },
    );
    // lockLiveForRun only claims a resourceIds run once the run is linked
    // to the chat it names.
    await ai.withTenant(0, async (tx) => {
      if (!(await new ChatRepository().lockLive(tx, chatId)))
        throw new Error('Chat fixture unavailable');
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.chat_runs(org_id,chat_id,run_id,kind)
         VALUES($1,$2,$3,'answer')`,
        [h.tenant.orgId, chatId, h.runId],
      );
    });
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    let operations = await operationsFor(ai, h);
    expect(operations[0]).toMatchObject({
      toolName: 'rename_chat',
      kind: 'approval',
      status: 'awaiting_approval',
    });
    expect(await runFor(ai, h)).toMatchObject({
      status: 'awaiting_approval',
    });
    await decideAndResume(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'approve',
    );
    operations = await operationsFor(ai, h);
    expect(operations[0]).toMatchObject({
      status: 'succeeded',
      result: { renamed: true, previousTitle: 'Original title' },
    });
    const chat = await ai.withTenant(0, (tx) =>
      new ChatRepository().readLive(tx, chatId),
    );
    expect(chat).toMatchObject({
      title: 'Renamed chat',
      titleSource: 'user',
    });
  } finally {
    await ai.close();
  }
});

test('a proposal for a tool outside the run capabilities fails the run AI_INVALID_TOOL', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [toolScript([{ toolName: 'ask_user', input: questionInput }])],
      {
        tools: [askUser()],
        profile: { ...f5Profile, capabilities: [] },
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const run = await runFor(ai, h);
    expect(run).toMatchObject({
      status: 'failed',
      errorCode: 'AI_INVALID_TOOL',
    });
  } finally {
    await ai.close();
  }
});

test('a run that burned its iterations on tool pauses fails AI_ITERATION_LIMIT with the standard surface', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
        toolScript([{ toolName: 'ask_user', input: questionInput }]),
      ],
      {
        tools: [askUser()],
        profile: { ...f5Profile, maxIterations: 2 },
      },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    const answers = {
      answers: [{ questionId: 'q1', choice: { kind: 'option', index: 0 } }],
    };
    let operations = await operationsFor(ai, h);
    await decideAndResume(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'answer',
      answers,
    );
    operations = await operationsFor(ai, h);
    await decideAndResume(
      ai,
      h,
      operations[1]!.id,
      operations[1]!.snapshotHash,
      'answer',
      answers,
    );
    const run = await runFor(ai, h);
    expect(run).toMatchObject({
      status: 'failed',
      errorCode: 'AI_ITERATION_LIMIT',
    });
    expect(SafeErrorMessages.AI_ITERATION_LIMIT).toBe(
      'The AI could not complete this request. Please try again.',
    );
  } finally {
    await ai.close();
  }
});

function memoryInput(overrides: Record<string, unknown> = {}) {
  return {
    scope: 'user',
    operation: 'add',
    content: 'Use synthetic memory content for tests.',
    reason: 'durable synthetic preference',
    ...overrides,
  };
}

async function startMemoryProposal(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  input: Record<string, unknown>,
  scripts: Parameters<typeof createScriptedModelGateway>[0] = [doneScript],
  resourceIds?: readonly string[],
  profile: RunProfile = memoryProfile,
) {
  const h = await setup(
    ai,
    [toolScript([{ toolName: 'propose_memory', input }]), ...scripts],
    {
      tools: [proposeMemory()],
      profile,
      ...(resourceIds ? { resourceIds } : {}),
    },
  );
  if (resourceIds?.[0]) await linkRunToChat(ai, h, resourceIds[0]);
  await h.executor.execute(
    job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
    abort(),
  );
  const operations = await operationsFor(ai, h);
  return { h, operations };
}

async function decideMemoryProposal(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Awaited<ReturnType<typeof setup>>,
  operationId: string,
  snapshotHash: string,
  decision: 'approve' | 'reject',
) {
  const before = await runFor(ai, h);
  if (!before || before.status !== 'awaiting_approval')
    throw new Error('memory proposal run is not awaiting approval');
  const sequence = before.nextSequence;
  const expectedVersion = before.runVersion + 1;
  const service = new ApprovalService(
    ai.database,
    h.runs,
    h.steps,
    h.operations,
    new RunActorFactsRepository(),
    h.authorization,
    h.outbox,
    h.registry,
  );
  await actorScope(h.tenant, h.authorization, async (actor) => {
    await service.decideOperation(actor, {
      runId: h.runId,
      operationId,
      snapshotHash,
      decision,
    });
  });
  await h.executor.execute(
    job(h.runId, h.tenant, sequence, expectedVersion, 'run.resume.v1'),
    abort(),
  );
}

async function decideMemoryProposalExpectAccessLoss(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Awaited<ReturnType<typeof setup>>,
  operationId: string,
  snapshotHash: string,
) {
  const service = new ApprovalService(
    ai.database,
    h.runs,
    h.steps,
    h.operations,
    new RunActorFactsRepository(),
    h.authorization,
    h.outbox,
    h.registry,
  );
  let refusal: unknown;
  await actorScope(h.tenant, h.authorization, async (actor) => {
    try {
      await service.decideOperation(actor, {
        runId: h.runId,
        operationId,
        snapshotHash,
        decision: 'approve',
      });
    } catch (error) {
      refusal = error;
    }
  });
  expect(refusal).toBeInstanceOf(Error);
  expect((refusal as Error).message).toBe('AI approval decision refused');
}

async function memoryRowsDirect(
  services: Parameters<typeof createPlatformPools>[0],
  orgId: string,
  scope: 'user' | 'project',
  projectId?: string,
) {
  const pools = createPlatformPools(services);
  try {
    const rows = await pools.migrator.query<{ id: string; content: string }>(
      `SELECT id, content FROM app.memory_items
       WHERE org_id=$1 AND scope=$2
         AND (scope='user' OR project_id=$3::uuid)`,
      [orgId, scope, projectId ?? null],
    );
    return rows.rows;
  } finally {
    await pools.close();
  }
}

async function memoryAccessLossState(
  services: Parameters<typeof createPlatformPools>[0],
  runId: string,
  operationId: string,
) {
  const pools = createPlatformPools(services);
  try {
    const operation = await pools.migrator.query<{
      status: string;
      decision: string | null;
      result: Record<string, unknown> | null;
      error_code: string | null;
    }>(
      `SELECT status, decision, result, error_code
       FROM app.ai_operations WHERE id=$1`,
      [operationId],
    );
    const run = await pools.migrator.query<{
      status: string;
      error_code: string | null;
    }>(`SELECT status, error_code FROM app.ai_runs WHERE id=$1`, [runId]);
    return { operation: operation.rows[0], run: run.rows[0] };
  } finally {
    await pools.close();
  }
}

async function memoryRows(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  scope: 'user' | 'project',
  projectId?: string,
) {
  return ai.withTenant(0, async (tx) => {
    const { client, ctx } = requireSession(tx);
    const rows = await client.query<{
      id: string;
      content: string;
      source: string;
      source_chat_id: string | null;
      updated_by: string;
    }>(
      `SELECT id, content, source, source_chat_id, updated_by
       FROM app.memory_items
       WHERE org_id = $1 AND scope = $2
         AND (scope = 'user' OR project_id = $3::uuid)
       ORDER BY updated_at ASC`,
      [ctx.orgId, scope, projectId ?? null],
    );
    return rows.rows;
  });
}

async function insertMemoryItem(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  input: {
    scope: 'user' | 'project';
    content: string;
    projectId?: string;
    updatedAt?: string;
  },
) {
  const id = randomUUID();
  await ai.withTenant(0, async (tx) => {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.memory_items (
         id, org_id, scope, user_id, project_id, content, source,
         source_chat_id, created_by, updated_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,'manual',NULL,$7,$7,$8)`,
      [
        id,
        ctx.orgId,
        input.scope,
        input.scope === 'user' ? ctx.userId : null,
        input.scope === 'project' ? input.projectId : null,
        input.content,
        ctx.userId,
        input.updatedAt ?? new Date().toISOString(),
      ],
    );
  });
  return id;
}

async function setMemoryEnabled(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  scope: 'user' | 'project',
  enabled: boolean,
  projectId?: string,
) {
  await ai.withTenant(0, async (tx) => {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.memory_settings (
         org_id, scope, user_id, project_id, enabled
       ) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT ON CONSTRAINT memory_settings_scope_key
       DO UPDATE SET enabled = EXCLUDED.enabled`,
      [
        ctx.orgId,
        scope,
        scope === 'user' ? ctx.userId : null,
        scope === 'project' ? projectId : null,
        enabled,
      ],
    );
  });
}

async function seedMemoryMatter(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
) {
  const seeded = await ai.seedProjectScenarios({
    memory: 'synthetic matter instructions',
  });
  const chatId = seeded.get(0)!.get('memory')!;
  const projectId = await ai.withTenant(0, async (tx) => {
    const { client } = requireSession(tx);
    const row = await client.query<{ project_id: string | null }>(
      'SELECT project_id FROM app.chats WHERE id = $1',
      [chatId],
    );
    return row.rows[0]?.project_id ?? null;
  });
  if (!projectId) throw new Error('memory matter seed missing project id');
  return { chatId, projectId };
}

async function linkRunToChat(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  h: Awaited<ReturnType<typeof setup>>,
  chatId: string,
) {
  await ai.withTenant(0, async (tx) => {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.chat_runs (org_id, chat_id, run_id, kind)
       VALUES ($1,$2,$3,'answer')`,
      [ctx.orgId, chatId, h.runId],
    );
  });
}

async function memoryAuditEvents(
  services: Parameters<typeof createPlatformPools>[0],
  eventType: string,
  runId: string,
) {
  const pools = createPlatformPools(services);
  try {
    const rows = await pools.migrator.query<{
      type: string;
      actor_user_id: string | null;
      outcome: string;
      metadata: Record<string, unknown>;
    }>(
      `SELECT type, actor_user_id, outcome, metadata
       FROM ops.audit_events
       WHERE type = $1 AND (metadata->>'runId' = $2 OR metadata->>'itemId' = $2)
       ORDER BY occurred_at,event_id`,
      [eventType, runId],
    );
    return rows.rows;
  } finally {
    await pools.close();
  }
}

function boundChatId(run: { resolvedConfig: unknown } | null) {
  const resolved = run?.resolvedConfig as { resourceIds?: unknown } | undefined;
  const ids = resolved?.resourceIds;
  if (!Array.isArray(ids) || typeof ids[0] !== 'string')
    throw new Error('memory test run has no bound chat');
  return ids[0];
}

test('propose_memory validates and enriches an add proposal, then approval writes user memory with minimal confirmation and metadata-only audit', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const input = memoryInput({ content: 'Prefer concise synthetic answers.' });
    const { h, operations } = await startMemoryProposal(ai, input);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      toolName: 'propose_memory',
      status: 'awaiting_approval',
      approvalRequired: true,
    });
    expect(operations[0]!.args).toMatchObject({
      scope: 'user',
      operation: 'add',
      content: input.content,
      display: { scopeLabel: 'Personal memory' },
    });
    expect(
      (operations[0]!.args as Record<string, unknown>).display,
    ).not.toHaveProperty('previousContent');

    await decideMemoryProposal(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'approve',
    );
    const stored = await operationsFor(ai, h);
    expect(stored[0]).toMatchObject({
      status: 'succeeded',
      result: { saved: true, scope: 'user', operation: 'add' },
    });
    expect(stored[0]!.result).not.toHaveProperty('content');
    expect(stored[0]!.result).not.toHaveProperty('reason');

    const rows = await memoryRows(ai, 'user');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      content: input.content,
      source: 'ai_proposed',
      updated_by: h.tenant.userId,
    });
    const run = await runFor(ai, h);
    expect(rows[0]!.source_chat_id).toBe(boundChatId(run));

    const audits = await memoryAuditEvents(
      services,
      'memory.item_created.v1',
      rows[0]!.id,
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor_user_id: h.tenant.userId,
      outcome: 'success',
    });
    expect(audits[0]!.metadata).toMatchObject({
      scope: 'user',
      source: 'ai_proposed',
    });
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(input.content);
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(
      'synthetic preference',
    );
  } finally {
    await ai.close();
  }
});

test('propose_memory update enriches previous content and approval is last-writer-wins without resurrecting or leaking content', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const targetItemId = await insertMemoryItem(ai, {
      scope: 'user',
      content: 'original synthetic preference',
    });
    const input = memoryInput({
      operation: 'update',
      targetItemId,
      content: 'approved synthetic preference',
    });
    const { h, operations } = await startMemoryProposal(ai, input);
    expect(operations[0]).toMatchObject({ status: 'awaiting_approval' });
    expect(
      (operations[0]!.args as Record<string, unknown>).display,
    ).toMatchObject({
      scopeLabel: 'Personal memory',
      previousContent: 'original synthetic preference',
    });

    await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        'UPDATE app.memory_items SET content = $2, updated_at = now() WHERE id = $1',
        [targetItemId, 'intervening synthetic preference'],
      );
    });

    await decideMemoryProposal(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'approve',
    );
    const rows = await memoryRows(ai, 'user');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: targetItemId,
      content: 'approved synthetic preference',
      source: 'ai_proposed',
    });
    const stored = await operationsFor(ai, h);
    expect(stored[0]).toMatchObject({
      status: 'succeeded',
      result: { saved: true, scope: 'user', operation: 'update' },
    });
    expect(JSON.stringify(stored[0]!.result)).not.toContain(
      'approved synthetic preference',
    );
  } finally {
    await ai.close();
  }
});

test('propose_memory validation refuses disabled, capped, unavailable-scope, and missing-target proposals before any approval exists', async ({
  services,
}) => {
  const cases: readonly {
    name: string;
    input: (target?: string) => Record<string, unknown>;
    prepare?: (
      ai: Awaited<ReturnType<typeof createAiFixture>>,
    ) => Promise<string | undefined>;
    refusal: string;
  }[] = [
    {
      name: 'memory cap',
      input: () => memoryInput(),
      prepare: async (ai) => {
        for (let index = 0; index < MEMORY_ITEM_LIMIT; index += 1) {
          await insertMemoryItem(ai, {
            scope: 'user',
            content: `synthetic cap item ${index}`,
            updatedAt: new Date(1_700_000_000_000 + index).toISOString(),
          });
        }
        return undefined;
      },
      refusal: 'memory_cap_reached',
    },
    {
      name: 'project scope unavailable standalone',
      input: () => memoryInput({ scope: 'project' }),
      refusal: 'memory_scope_unavailable',
    },
    {
      name: 'target missing',
      input: () =>
        memoryInput({ operation: 'update', targetItemId: randomUUID() }),
      refusal: 'memory_target_missing',
    },
  ];
  for (const scenario of cases) {
    const ai = await createAiFixture(services);
    try {
      await scenario.prepare?.(ai);
      const { h, operations } = await startMemoryProposal(ai, scenario.input());
      expect(operations, scenario.name).toHaveLength(1);
      expect(operations[0], scenario.name).toMatchObject({
        status: 'failed',
        approvalRequired: false,
        result: { refused: scenario.refusal },
      });
      expect(await memoryRows(ai, 'user'), scenario.name).toHaveLength(
        scenario.refusal === 'memory_cap_reached' ? MEMORY_ITEM_LIMIT : 0,
      );
      expect(await runFor(ai, h), scenario.name).not.toMatchObject({
        status: 'awaiting_approval',
      });
    } finally {
      await ai.close();
    }
  }
});

test('deleting a propose_memory target after the panel is created makes approval fail visibly without reinserting the item', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const targetItemId = await insertMemoryItem(ai, {
      scope: 'user',
      content: 'doomed synthetic memory',
    });
    const input = memoryInput({
      operation: 'update',
      targetItemId,
      content: 'must not resurrect memory',
    });
    const { h, operations } = await startMemoryProposal(ai, input);
    expect(operations[0]).toMatchObject({ status: 'awaiting_approval' });

    await ai.withTenant(0, async (tx) => {
      const { client } = requireSession(tx);
      await client.query('DELETE FROM app.memory_items WHERE id = $1', [
        targetItemId,
      ]);
    });
    await decideMemoryProposal(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'approve',
    );

    const stored = await operationsFor(ai, h);
    expect(stored[0]!.result).toMatchObject({
      saved: false,
      refusal: 'memory_target_missing',
    });
    expect(await memoryRows(ai, 'user')).toHaveLength(0);
  } finally {
    await ai.close();
  }
});

test('approve-time audience races for propose_memory fail closed with zero writes', async ({
  services,
}) => {
  const races: readonly {
    name: string;
    scope: 'user' | 'project';
    mutate: (
      ai: Awaited<ReturnType<typeof createAiFixture>>,
      ids: { chatId: string; projectId: string },
    ) => Promise<void>;
  }[] = [
    {
      name: 'bound chat becomes shared',
      scope: 'user',
      mutate: async (ai, ids) => {
        const pools = createPlatformPools(services);
        try {
          await pools.migrator.query(
            `INSERT INTO app.chat_shares (
               org_id, chat_id, user_id, granted_by_user_id
             ) VALUES ($1,$2,$3,$4)`,
            [
              ai.tenants[0]!.orgId,
              ids.chatId,
              ai.tenants[1]!.userId,
              ai.tenants[0]!.userId,
            ],
          );
        } finally {
          await pools.close();
        }
      },
    },
    {
      name: 'matter member is added',
      scope: 'user',
      mutate: async (ai, ids) => {
        const pools = createPlatformPools(services);
        try {
          await pools.migrator.query(
            `INSERT INTO app.project_members (
               org_id, project_id, user_id, role
             ) VALUES ($1,$2,$3,'viewer')`,
            [ai.tenants[0]!.orgId, ids.projectId, ai.tenants[1]!.userId],
          );
        } finally {
          await pools.close();
        }
      },
    },
    {
      name: 'ethical wall is applied',
      scope: 'project',
      mutate: async (ai, ids) => {
        const pools = createPlatformPools(services);
        try {
          await projectDeny(pools.migrator, {
            orgId: ai.tenants[0]!.orgId,
            projectId: ids.projectId,
            userId: ai.tenants[0]!.userId,
            setByUserId: ai.tenants[0]!.userId,
          });
        } finally {
          await pools.close();
        }
      },
    },
    {
      name: 'memory is toggled off',
      scope: 'user',
      mutate: async (ai) => setMemoryEnabled(ai, 'user', false),
    },
  ];

  // These mutations are migrator-level fault injections of post-commit data
  // states, not claims that every row is creatable through today's API. In
  // particular project-chat shares are not API-creatable yet, but the audience
  // matrix deliberately remains defense-in-depth against shared-bound chats.
  for (const race of races) {
    const ai = await createAiFixture(services);
    try {
      const ids = await seedMemoryMatter(ai);
      const input = memoryInput({ scope: race.scope });
      const { h, operations } = await startMemoryProposal(
        ai,
        input,
        [doneScript],
        [ids.chatId],
        memoryProjectProfile,
      );
      expect(operations[0], race.name).toMatchObject({
        status: 'awaiting_approval',
      });

      await race.mutate(ai, ids);
      const wall = race.name === 'ethical wall is applied';
      if (wall) {
        // Once the wall lands the run is intentionally RLS-invisible to the
        // initiator. Production settles the click through the definer-backed
        // access-loss arm; do not pre-read the hidden run as the visible-path
        // helper does. The service throws after committing the terminal settle.
        await decideMemoryProposalExpectAccessLoss(
          ai,
          h,
          operations[0]!.id,
          operations[0]!.snapshotHash,
        );
        expect(
          await memoryRowsDirect(
            services,
            ai.tenants[0]!.orgId,
            race.scope,
            ids.projectId,
          ),
          race.name,
        ).toHaveLength(0);
        const state = await memoryAccessLossState(
          services,
          h.runId,
          operations[0]!.id,
        );
        expect(state.operation, race.name).toMatchObject({
          status: 'rejected',
          decision: 'reject',
          error_code: 'AI_ACCESS_REVOKED',
        });
        expect(state.operation?.result, race.name).toMatchObject({
          errorCode: 'AI_ACCESS_REVOKED',
        });
        expect(state.run, race.name).toMatchObject({
          status: 'failed',
          error_code: 'AI_ACCESS_REVOKED',
        });
        expect(
          JSON.stringify(state.operation?.result ?? {}),
          race.name,
        ).not.toContain(input.content);
        continue;
      }

      // Share/member/toggle races leave the run visible to its initiator: the
      // normal precheck plus resume execution path must remain the path under
      // test, with execute revalidating the now-ineligible scope in-transaction.
      await decideMemoryProposal(
        ai,
        h,
        operations[0]!.id,
        operations[0]!.snapshotHash,
        'approve',
      );

      const stored = await operationsFor(ai, h);
      expect(
        await memoryRows(ai, race.scope, ids.projectId),
        race.name,
      ).toHaveLength(0);
      const failedClosed =
        stored[0]!.status === 'rejected' ||
        (stored[0]!.result as { saved?: boolean } | null)?.saved === false;
      expect(failedClosed, race.name).toBe(true);
      expect(JSON.stringify(stored[0]!.result ?? {}), race.name).not.toContain(
        input.content,
      );
    } finally {
      await ai.close();
    }
  }
});

test('rejecting a propose_memory approval writes nothing and emits the zero-content rejection audit', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const input = memoryInput({ content: 'rejected synthetic memory' });
    const { h, operations } = await startMemoryProposal(ai, input);
    await decideMemoryProposal(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'reject',
    );
    expect(await memoryRows(ai, 'user')).toHaveLength(0);
    const stored = await operationsFor(ai, h);
    expect(stored[0]).toMatchObject({ status: 'rejected' });
    const audits = await memoryAuditEvents(
      services,
      'memory.proposal_rejected.v1',
      h.runId,
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor_user_id: h.tenant.userId,
      outcome: 'success',
    });
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(input.content);
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(input.reason);
  } finally {
    await ai.close();
  }
});

test('expiring a propose_memory approval writes nothing and emits the actorless zero-content expiry audit', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const input = memoryInput({ content: 'expired synthetic memory' });
    const { h, operations } = await startMemoryProposal(ai, input);
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.ai_operations SET expires_at = now() - interval '1 minute'
         WHERE id = $1`,
        [operations[0]!.id],
      );
    } finally {
      await pools.close();
    }
    const sweep = new OperationExpirySweep({
      database: ai.database,
      runs: h.runs,
      steps: h.steps,
      operations: new AiOperationRepository(ai.database),
      facts: new RunActorFactsRepository(),
      authorization: h.authorization,
      outbox: h.outbox,
      registry: h.registry,
    });
    await sweep.sweep();

    expect(await memoryRows(ai, 'user')).toHaveLength(0);
    const stored = await operationsFor(ai, h);
    expect(stored[0]).toMatchObject({ status: 'expired' });
    const audits = await memoryAuditEvents(
      services,
      'memory.proposal_expired.v1',
      h.runId,
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor_user_id: null,
      outcome: 'failure',
    });
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(input.content);
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain(input.reason);
  } finally {
    await ai.close();
  }
});

test('propose_memory enforces maxPerRun=2 and refuses the third proposal in the same run without additional writes', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const first = memoryInput({ content: 'first approved synthetic memory' });
    const second = memoryInput({ content: 'second approved synthetic memory' });
    const third = memoryInput({ content: 'third refused synthetic memory' });
    const h = await setup(
      ai,
      [
        toolScript([{ toolName: 'propose_memory', input: first }]),
        toolScript([{ toolName: 'propose_memory', input: second }]),
        toolScript([{ toolName: 'propose_memory', input: third }]),
        doneScript,
      ],
      { tools: [proposeMemory()], profile: memoryProfile },
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    let operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(1);
    await decideMemoryProposal(
      ai,
      h,
      operations[0]!.id,
      operations[0]!.snapshotHash,
      'approve',
    );
    await advance(ai, h, 3);

    operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(2);
    await decideMemoryProposal(
      ai,
      h,
      operations[1]!.id,
      operations[1]!.snapshotHash,
      'approve',
    );
    await advance(ai, h, 5);

    operations = await operationsFor(ai, h);
    expect(operations).toHaveLength(3);
    expect(operations[2]).toMatchObject({
      status: 'failed',
      approvalRequired: false,
    });
    expect(operations[2]!.result).toMatchObject({ maxPerRun: 2 });
    expect(operations[2]!.result).toHaveProperty('refused');
    expect(await memoryRows(ai, 'user')).toHaveLength(2);
    expect(proposeMemory().maxPerRun).toBe(2);
  } finally {
    await ai.close();
  }
});

test('memory.propose is not advertised when the capability gate removes it before generation', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const captured: ModelInput[] = [];
    const h = await setup(ai, [doneScript], {
      tools: [proposeMemory()],
      profile: memoryProfile,
      captured,
    });
    const run = await runFor(ai, h);
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.chat_shares (
           org_id, chat_id, user_id, granted_by_user_id
         ) VALUES ($1,$2,$3,$4)`,
        [
          ai.tenants[0]!.orgId,
          boundChatId(run),
          ai.tenants[1]!.userId,
          ai.tenants[0]!.userId,
        ],
      );
    } finally {
      await pools.close();
    }
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]!.schemas ?? {}).not.toHaveProperty('propose_memory');
  } finally {
    await ai.close();
  }
});

test('propose_memory validation still refuses a disabled personal scope when project scope keeps the umbrella capability advertised', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const ids = await seedMemoryMatter(ai);
    await setMemoryEnabled(ai, 'user', false);
    const { operations } = await startMemoryProposal(
      ai,
      memoryInput(),
      [doneScript],
      [ids.chatId],
      memoryProjectProfile,
    );
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      status: 'failed',
      approvalRequired: false,
      result: { refused: 'memory_disabled' },
    });
    expect(await memoryRows(ai, 'user')).toHaveLength(0);
  } finally {
    await ai.close();
  }
});
// ---------------------------------------------------------------------------
// F11 T6: web activity emission — a completed web_search op persists the
// message_web_activity row in the same commit and the payload matches the
// data-web-search wire schema exactly (the reload-hydration contract).
// ---------------------------------------------------------------------------
test('a completed web_search op persists web activity matching the wire schema', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const provider = {
      async search() {
        return {
          ok: true as const,
          results: [
            {
              url: 'https://peraturan.go.id/uu-27-2022',
              title: 'UU No. 27 Tahun 2022',
              snippet: 'Perlindungan data pribadi',
            },
          ],
        };
      },
    };
    const webTools = createWebResearchTools({
      provider: provider as never,
    });
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'web_search',
            input: { query: 'uu pdp pasal 26 sanksi' },
          },
        ]),
        doneScript,
      ],
      {
        tools: webTools,
        availability: { isAvailableForUser: async () => true },
        streamCapture: streamEvents,
        profile: {
          ...f5Profile,
          id: 'f5-tools-web-test-profile',
          capabilities: [...f5Profile.capabilities, 'webresearch.read'],
        },
      },
    );
    // The assistant message must exist before execution — the emission path
    // resolves message_id through it, exactly as production runs always have.
    await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const userMessageId = randomUUID();
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
         VALUES ($1,$2,$3,NULL,'user','Web fixture prompt','high')`,
        [userMessageId, h.tenant.orgId, chat.rows[0]!.chat_id],
      );
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
         VALUES ($1,$2,$3,$4,'assistant',$1)`,
        [h.runId, h.tenant.orgId, chat.rows[0]!.chat_id, userMessageId],
      );
    });
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 2, 2, 'run.advance.v1'),
      abort(),
    );
    const pools = createPlatformPools(services);
    let rows: { operation_id: string; kind: string; payload: unknown }[];
    try {
      const result = await pools.migrator.query<{
        operation_id: string;
        kind: string;
        payload: unknown;
      }>(
        `SELECT operation_id, kind, payload
         FROM app.message_web_activity
         WHERE org_id = $1`,
        [h.tenant.orgId],
      );
      rows = result.rows;
    } finally {
      await pools.close();
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe('web_search');
    const wire = WebSearchActivityDataSchema.safeParse({
      operationId: rows[0]!.operation_id,
      ...(rows[0]!.payload as Record<string, unknown>),
    });
    expect(wire.success).toBe(true);
    if (wire.success) {
      expect(wire.data.state).toBe('done');
      expect(wire.data.results.length).toBeGreaterThan(0);
      expect(wire.data.results[0]!.url).toContain('peraturan.go.id');
    }
    // S14: the started frame streamed before execution — same operation id,
    // state 'started', empty results — so the pill shimmers in flight and
    // the completion frame updates it in place.
    const startedFrame = streamEvents.find(
      (event) =>
        event.type === 'data-web-search' &&
        (event as { data?: { state?: string } }).data?.state === 'started',
    ) as
      | { data?: { query?: string; results?: unknown[]; state?: string } }
      | undefined;
    expect(startedFrame).toBeDefined();
    expect(startedFrame?.data?.query).toBe('uu pdp pasal 26 sanksi');
    expect(startedFrame?.data?.results).toEqual([]);
  } finally {
    await ai.close();
  }
});

// F11 S5 regression: when the availability provider does not approve the
// capability for the initiating user — the never-enabled default — a scripted
// web_search proposal must die before execution: the provider is never
// invoked and no web frame ever streams, because the execution path
// re-derives capabilities through the same feature gate as run start.
test('a capability-stripped web_search proposal never executes and never streams a frame', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  let providerCalls = 0;
  try {
    const provider = {
      async search() {
        providerCalls += 1;
        return {
          ok: true as const,
          results: [
            {
              title: 'UU No. 27 Tahun 2022',
              url: 'https://peraturan.go.id/uu-27-2022',
              snippet: 'Perlindungan data pribadi',
            },
          ],
        };
      },
    };
    const webTools = createWebResearchTools({
      provider: provider as never,
    });
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const h = await setup(
      ai,
      [
        toolScript([
          {
            toolName: 'web_search',
            input: { query: 'uu pdp pasal 26 sanksi' },
          },
        ]),
        doneScript,
      ],
      {
        tools: webTools,
        // No availability wiring — the never-enabled production default.
        streamCapture: streamEvents,
        profile: {
          ...f5Profile,
          id: 'f5-tools-web-stripped-test-profile',
          capabilities: [...f5Profile.capabilities, 'webresearch.read'],
        },
      },
    );
    await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const userMessageId = randomUUID();
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
         VALUES ($1,$2,$3,NULL,'user','Web fixture prompt','high')`,
        [userMessageId, h.tenant.orgId, chat.rows[0]!.chat_id],
      );
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
         VALUES ($1,$2,$3,$4,'assistant',$1)`,
        [h.runId, h.tenant.orgId, chat.rows[0]!.chat_id, userMessageId],
      );
    });
    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );
    await h.executor.execute(
      job(h.runId, h.tenant, 2, 2, 'run.advance.v1'),
      abort(),
    );
    expect(providerCalls).toBe(0);
    expect(
      streamEvents.filter(
        (event) =>
          event.type === 'data-web-search' || event.type === 'data-web-read',
      ),
    ).toHaveLength(0);
  } finally {
    await ai.close();
  }
});

// C1 F5: the server-side composer-upload wait is conversation activity, not
// plumbing. It streams started/done frames, persists the receipt in operation
// metadata (the design's no-new-table decision), and hydrates both the tree
// and stream-replay snapshot without exposing a generic internal tool row.
test('composer upload readiness emits and persists a truthful document wait activity', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const uploadSessionId = randomUUID();
    const fileId = randomUUID();
    const documentId = randomUUID();
    const versionId = randomUUID();
    const reference = {
      uploadSessionId,
      fileId,
      displayName: 'Perjanjian-Sewa.pdf',
      mediaType: 'application/pdf' as const,
      state: 'uploading' as const,
    };
    const streamEvents: import('@lexon/contracts').RunStreamEvent[] = [];
    const h = await setup(ai, [doneScript], {
      streamCapture: streamEvents,
      documentUploads: [reference],
    });
    await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const userMessageId = randomUUID();
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,user_text,effort)
         VALUES ($1,$2,$3,NULL,'user','Read the uploaded agreement','high')`,
        [userMessageId, h.tenant.orgId, chat.rows[0]!.chat_id],
      );
      await client.query(
        `INSERT INTO app.chat_messages(id,org_id,chat_id,parent_message_id,role,run_id)
         VALUES ($1,$2,$3,$4,'assistant',$1)`,
        [h.runId, h.tenant.orgId, chat.rows[0]!.chat_id, userMessageId],
      );
    });
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.documents
           (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
            uploaded_by_user_id,display_name,version_count)
         VALUES ($1,$2,NULL,'personal','files',$3,$3,'Perjanjian-Sewa.pdf',1)`,
        [h.tenant.orgId, documentId, h.tenant.userId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state,page_count)
         VALUES ($1,$2,$3,1,'Perjanjian-Sewa.pdf','application/pdf',1024,
           decode(repeat('ab',32),'hex'),$4,'ready',$5,'ind','not_needed',3)`,
        [
          h.tenant.orgId,
          versionId,
          documentId,
          `active/${versionId}`,
          h.tenant.userId,
        ],
      );
      await pools.migrator.query(
        'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
        [h.tenant.orgId, documentId, versionId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_upload_sessions
           (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
            owner_user_id,state,file_count,total_bytes)
         VALUES ($1,$2,NULL,'personal','files',$3,$3,'completed',1,1024)`,
        [h.tenant.orgId, uploadSessionId, h.tenant.userId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_upload_session_files
           (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,state,
            resulting_document_id,resulting_version_id)
         VALUES ($1,$2,$3,'Perjanjian-Sewa.pdf','application/pdf',1024,
           decode(repeat('ab',32),'hex'),'completed',$4,$5)`,
        [h.tenant.orgId, uploadSessionId, fileId, documentId, versionId],
      );
    } finally {
      await pools.close();
    }

    await h.executor.execute(
      job(h.runId, h.tenant, 1, 1, 'run.start.v1'),
      abort(),
    );

    const waitFrames = streamEvents.filter(
      (event) => event.type === 'data-document-wait',
    ) as Extract<
      import('@lexon/contracts').RunStreamEvent,
      { type: 'data-document-wait' }
    >[];
    expect(waitFrames.map((event) => event.data.state)).toEqual([
      'started',
      'done',
    ]);
    expect(waitFrames[0]?.data.operationId).toBe(
      waitFrames[1]?.data.operationId,
    );
    expect(waitFrames[0]?.data.documents).toEqual([
      { displayName: 'Perjanjian-Sewa.pdf' },
    ]);
    expect(waitFrames[1]?.data.documents).toEqual([
      {
        documentVersionId: versionId,
        displayName: 'Perjanjian-Sewa.pdf',
        outcome: 'ready',
      },
    ]);
    expect(JSON.stringify(waitFrames)).not.toMatch(
      /object key|quarantine|INSTREAM/,
    );

    const verificationPools = createPlatformPools(services);
    try {
      const operations = await verificationPools.migrator.query<{
        tool_name: string;
        status: string;
        result: unknown;
      }>(
        `SELECT tool_name,status,result FROM app.ai_operations
         WHERE org_id=$1 AND run_id=$2`,
        [h.tenant.orgId, h.runId],
      );
      const waitOperation = operations.rows.find(
        (row) => row.tool_name === 'wait_for_documents',
      );
      expect(waitOperation).toMatchObject({ status: 'succeeded' });
      expect(waitOperation?.result).toMatchObject({
        operationId: waitFrames[1]?.data.operationId,
        state: 'done',
        elapsedMs: expect.any(Number),
      });
    } finally {
      await verificationPools.close();
    }

    const reloaded = await ai.database.withTenant(h.tenant, async (tx) => {
      const { client } = requireSession(tx);
      const chat = await client.query<{ chat_id: string }>(
        'SELECT chat_id FROM app.chat_runs WHERE org_id=$1 AND run_id=$2',
        [h.tenant.orgId, h.runId],
      );
      const tree = await new ChatMessageRepository().tree(
        tx,
        chat.rows[0]!.chat_id,
      );
      const snapshot = await h.runs.authorizedChatSnapshot(
        tx,
        h.runId,
        h.tenant.userId,
      );
      return { tree, snapshot };
    });
    const assistant = reloaded.tree?.messages.find(
      (message) => message.role === 'assistant',
    );
    expect(assistant?.documentWait).toEqual([
      expect.objectContaining({
        state: 'done',
        documents: [
          expect.objectContaining({
            documentVersionId: versionId,
            displayName: 'Perjanjian-Sewa.pdf',
            outcome: 'ready',
          }),
        ],
      }),
    ]);
    expect(assistant?.operations ?? []).not.toContainEqual(
      expect.objectContaining({ toolName: 'wait_for_documents' }),
    );
    expect(reloaded.snapshot?.snapshot.parts[0]).toMatchObject({
      type: 'data-document-wait',
      data: expect.objectContaining({ state: 'done' }),
    });
    expect(reloaded.snapshot?.snapshot.operations ?? []).not.toContainEqual(
      expect.objectContaining({ toolName: 'wait_for_documents' }),
    );
  } finally {
    await ai.close();
  }
});
