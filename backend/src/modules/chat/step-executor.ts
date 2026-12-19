import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { composeInstructionsForCapabilities } from './chat-instructions.js';
import type { DurableBatchReadToolDefinition } from './run-contracts.js';
import {
  ChatSearchActivityDataSchema,
  WebSearchActivityDataSchema,
  WebReadActivityDataSchema,
  SkillLoadActivityDataSchema,
  SkillReferenceActivityDataSchema,
  RunErrorCodeSchema,
  FEATURE_GATED_CAPABILITIES,
  ComposerDocumentUploadsSchema,
  type ComposerDocumentUploadReference,
  type OperationStatus,
  type RunStreamEvent,
  SKILL_KEY_PATTERN,
} from '@lexon/contracts';
import type {
  AiOperationRepository,
  AiRunRepository,
  AiStepRepository,
  OperationRecord,
  RunActorFactsRepository,
  RunRecord,
  StepClaim,
  TenantSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import {
  hashOperationArgs,
  isRunStepJob,
  jsonbTextBytes,
  requireSession,
  TenantTransactionTimeoutError,
} from '../../infrastructure/db/index.js';
import { capRequiredEvent } from '../../infrastructure/queue/run-stream-parts.js';
import { MAX_COMMITTED_EVENTS_PER_PUBLICATION } from '../../infrastructure/queue/index.js';
import type {
  JsonValue,
  ModelEvent,
  ModelGateway,
  ModelInput,
  ModelOutcome,
  ReportedUsage,
} from '../../infrastructure/ai/index.js';
import type { RunStreams } from '../../infrastructure/queue/index.js';
import type { CancelSignals } from '../../infrastructure/queue/index.js';
import type {
  JobEnvelope,
  OperationProposal,
} from '../../infrastructure/db/index.js';
import { AttemptService, UsagePolicyError } from '../usage/index.js';
import { AuditService } from '../audit/index.js';
import {
  getSafeAiTracer,
  type SafeAiTracer,
} from '../../infrastructure/telemetry/index.js';
import type { RunAuthorizationService } from '../identity-access/index.js';
import type { RunRegistry } from './run-registry.js';
import type {
  ContextPiece,
  FeatureAvailability,
  RunProfile,
} from './run-contracts.js';
import {
  DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION,
  MAX_TOOL_PROPOSALS_PER_GENERATION,
} from './run-contracts.js';
import {
  StepCoordinator,
  type StepCoordinatorCommit,
} from './step-coordinator.js';
import type { ChatTitleService } from './chat-title.service.js';
import { renderContexts } from './untrusted-context.js';
import { fitModelContext } from './model-input.js';
import { canonicalOperationHash } from './canonical-operation.js';
import {
  ToolApprovalRequiredOutcome,
  ToolExecutor,
  ToolPolicyOutcome,
  toolResultsAsMessages,
} from './tool-executor.js';
import { DeadlineCalculatorRefusalError } from './deadline-calculator.js';
import {
  composerUploadReadinessNote,
  readComposerUploadRow,
  waitForComposerUploads,
  type ComposerUploadWaitResult,
} from '../documents/index.js';
import { ToolExecutionRefusalError } from './tool-execution-refusal.js';
import { sanitizeDocumentToolOutputForClient } from './document-tool-output.js';
import { createCitationMarkerParser } from './citation-marker-parser.js';
import {
  DOCUMENT_WAIT_CALL_OCCURRENCE,
  DOCUMENT_WAIT_TOOL_NAME,
  DOCUMENT_WAIT_TOOL_VERSION,
  documentWaitDone,
  documentWaitError,
  documentWaitOperationId,
  documentWaitStarted,
} from './document-wait-activity.js';
import {
  nextMessageCitationSeq,
  persistMessageSearchActivity,
  persistMessageSkillActivity,
  persistMessageWebActivity,
  persistMessageWorkflowApplication,
  verifyAndPersistMessageCitations,
  verifyMessageCitation,
  type PreparedCitationMarkerReference,
} from './citation-persistence.js';

const CHECKPOINT_INTERVAL_MS = 1000;
const CHECKPOINT_BYTES = 8192;
const DEFAULT_MODEL_CALL_TIMEOUT_MS = 60_000;
const SUBAGENT_FINAL_OUTPUT_RESERVE_TOKENS = 4096;

export interface StepExecutorOptions {
  readonly database: TenantDatabase;
  readonly runs: AiRunRepository;
  readonly steps: AiStepRepository;
  readonly operations?: AiOperationRepository;
  readonly facts: RunActorFactsRepository;
  readonly authorization: RunAuthorizationService;
  readonly coordinator: StepCoordinator;
  readonly attempts: AttemptService;
  readonly registry: RunRegistry;
  readonly gateway: ModelGateway;
  readonly streams?: RunStreams;
  readonly cancelSignals?: CancelSignals;
  readonly modelCallTimeoutMs?: number;
  readonly chatTitles?: ChatTitleService;
  readonly featureAvailability?: FeatureAvailability | null;
}

/** The commit object the coordinator reads after `transactionWork`; these
 * three fields stay writable so in-transaction proposal validation can settle
 * the exact operations and pause state before the coordinator persists them. */
type MutableStepCommit = Omit<
  StepCoordinatorCommit,
  'state' | 'continuation' | 'transactionWork' | 'transactionTimeoutMs'
> & {
  state: StepCoordinatorCommit['state'];
  continuation?: StepCoordinatorCommit['continuation'];
  transactionWork?: NonNullable<StepCoordinatorCommit['transactionWork']>;
  transactionTimeoutMs?: number;
};

/**
 * The chat that started the run rides `resolvedConfig.resourceIds[0]` — the
 * same extraction chat-tools.ts applies for rename_chat.
 */
function pausedRunChatId(resolvedConfig: unknown): string | null {
  if (resolvedConfig === null || typeof resolvedConfig !== 'object')
    return null;
  const resources = (resolvedConfig as Record<string, unknown>).resourceIds;
  if (!Array.isArray(resources)) return null;
  const chatId = resources[0];
  return typeof chatId === 'string' ? chatId : null;
}

export class StepExecutor {
  readonly #audit = new AuditService();
  readonly #aiTracer: SafeAiTracer = getSafeAiTracer();
  readonly #modelCallTimeoutMs: number;
  readonly #toolExecutor?: ToolExecutor;

  constructor(private readonly options: StepExecutorOptions) {
    this.#modelCallTimeoutMs =
      options.modelCallTimeoutMs ?? DEFAULT_MODEL_CALL_TIMEOUT_MS;
    if (options.operations)
      this.#toolExecutor = new ToolExecutor(
        options.operations,
        options.runs,
        options.steps,
        options.facts,
        options.authorization,
        options.registry,
      );
    if (
      !Number.isSafeInteger(this.#modelCallTimeoutMs) ||
      this.#modelCallTimeoutMs < 1
    )
      throw new Error('Invalid model-call timeout');
  }

  exhausted(job: JobEnvelope): Promise<'done' | 'retry'> {
    return this.#finalizeExhausted(job);
  }

  async #finalizeExhausted(job: JobEnvelope): Promise<'done' | 'retry'> {
    if (!isRunStepJob(job)) return 'done';
    const result = await this.options.coordinator.finalizeExhausted(job);
    if (result !== 'done' || !this.options.streams) return result;
    try {
      const reference = await this.options.database.withTenant(job.ctx, (tx) =>
        this.options.runs.terminalStreamReference(tx, job.payload.runId),
      );
      if (reference)
        await this.options.streams.finish(reference, {
          version: 1,
          runId: job.payload.runId,
          type: 'finish',
        });
      return 'done';
    } catch {
      return 'retry';
    }
  }

  async execute(
    job: JobEnvelope,
    durable: {
      signal: AbortSignal;
      recordClaim?: (claim: StepClaim) => Promise<void>;
    },
  ): Promise<{ kind: 'done' } | { kind: 'busy'; retryAtMs: number }> {
    if (!isRunStepJob(job)) return { kind: 'done' };
    const claimed = await this.options.coordinator.claim(job);
    if (claimed.kind === 'noop') return { kind: 'done' };
    if (claimed.kind === 'busy')
      return { kind: 'busy', retryAtMs: claimed.retryAtMs };
    if (claimed.kind === 'cancelled') {
      // The access-loss/deleted-chat settle never ran a recover, so the
      // finish must reset subscribers to the durable terminal snapshot.
      await this.options.streams?.finish(
        claimed.reference,
        {
          version: 1,
          runId: job.payload.runId,
          type: 'finish',
        },
        { resetToSnapshot: true },
      );
      return { kind: 'done' };
    }
    const claim = claimed.claim;
    await durable.recordClaim?.(claim);
    let runSpan: ReturnType<SafeAiTracer['startSpan']> | undefined;
    let stepSpan: ReturnType<SafeAiTracer['startSpan']> | undefined;
    let runSpanStatus:
      'started' | 'succeeded' | 'failed' | 'cancelled' | 'continued' =
      'started';
    let stepSpanStatus:
      'started' | 'succeeded' | 'failed' | 'cancelled' | 'continued' =
      'started';
    const setRunSpanStatus = (status: typeof runSpanStatus) => {
      runSpanStatus = status;
      runSpan?.setAttribute('status', status);
    };
    const setStepSpanStatus = (status: typeof stepSpanStatus) => {
      stepSpanStatus = status;
      stepSpan?.setAttribute('status', status);
    };
    const unbindCancelContext = this.options.cancelSignals?.bind(claim.runId, {
      orgId: claim.orgId,
      userId: claim.userId,
    });
    const cancelController = new AbortController();
    let cancelRequested = false;
    let unsubscribeCancel: (() => Promise<void>) | undefined;
    try {
      unsubscribeCancel = await this.options.cancelSignals?.subscribe(
        claim.runId,
        () => {
          cancelRequested = true;
          cancelController.abort(new Error('AI run cancelled'));
        },
      );
    } catch (error) {
      unbindCancelContext?.();
      throw error;
    }
    const workerSignal = AbortSignal.any([
      durable.signal,
      cancelController.signal,
    ]);
    const heartbeat = claimHeartbeat(
      this.options.coordinator,
      claim,
      workerSignal,
    );
    let text = '';
    let citations: readonly PreparedCitationMarkerReference[] = [];
    let proposals: Extract<ModelEvent, { type: 'tool-proposal' }>[] = [];
    let finalOutcome: ModelOutcome | undefined;
    let settledUsage: Partial<ReportedUsage> | undefined;
    let costUsd: string | undefined;
    let lastCheckpoint = Date.now();
    let checkpointBytes = 0;
    let attemptId = '';
    let attemptReserved = false;
    let retainedKnownResult:
      | {
          attemptId: string;
          outcome: 'succeeded' | 'failed';
          usage?: Partial<ReportedUsage>;
          costUsd?: string;
        }
      | undefined;
    const retainOutcome = (
      currentAttemptId: string,
      outcome: ModelOutcome,
      usage: Partial<ReportedUsage> | undefined,
      costUsd: string | undefined,
    ) => {
      if (
        outcome.attemptOutcome === 'succeeded' ||
        outcome.attemptOutcome === 'failed'
      ) {
        const retainedUsage = outcome.usage ?? usage;
        const retainedCost = outcome.costUsd ?? costUsd;
        retainedKnownResult = {
          attemptId: currentAttemptId,
          outcome: outcome.attemptOutcome,
          ...(retainedUsage ? { usage: retainedUsage } : {}),
          ...(retainedCost !== undefined ? { costUsd: retainedCost } : {}),
        };
      } else retainedKnownResult = undefined;
    };
    const retainUsage = (
      currentAttemptId: string,
      usage: Partial<ReportedUsage>,
      costUsd: string | undefined,
    ) => {
      if (retainedKnownResult?.attemptId !== currentAttemptId) return;
      retainedKnownResult = {
        ...retainedKnownResult,
        ...(retainedKnownResult.usage ? {} : { usage }),
        ...(retainedKnownResult.costUsd !== undefined || costUsd === undefined
          ? {}
          : { costUsd }),
      };
    };
    let lateCancellationSettlement:
      | {
          attemptId: string;
          outcome: 'succeeded' | 'failed';
          usage?: Partial<ReportedUsage>;
          costUsd?: string;
        }
      | undefined;
    const lateSettledAttempts = new Set<string>();
    const accountLateOutcome = async (input: {
      attemptId: string;
      outcome: ModelOutcome | undefined;
      usage: Partial<ReportedUsage> | undefined;
      costUsd: string | undefined;
    }) => {
      const claimLost =
        heartbeat.signal.reason instanceof Error &&
        heartbeat.signal.reason.message === 'AI step claim lost';
      const lateOutcome = input.outcome;
      if (
        lateSettledAttempts.has(input.attemptId) ||
        !attemptReserved ||
        !heartbeat.signal.aborted ||
        (!cancelRequested && !claimLost) ||
        !lateOutcome ||
        (lateOutcome.attemptOutcome !== 'succeeded' &&
          lateOutcome.attemptOutcome !== 'failed')
      )
        return;
      const lateUsage = lateOutcome.usage ?? input.usage;
      const lateCost = lateOutcome.costUsd ?? input.costUsd;
      if (cancelRequested) {
        lateCancellationSettlement = {
          attemptId: input.attemptId,
          outcome: lateOutcome.attemptOutcome,
          ...(lateUsage ? { usage: lateUsage } : {}),
          ...(lateCost !== undefined ? { costUsd: lateCost } : {}),
        };
      } else {
        await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) =>
            this.options.attempts.settleDetached(tx, input.attemptId, {
              outcome: lateOutcome.attemptOutcome,
              ...(lateUsage?.inputTokens !== undefined
                ? { inputTokens: lateUsage.inputTokens }
                : {}),
              ...(lateUsage?.outputTokens !== undefined
                ? { outputTokens: lateUsage.outputTokens }
                : {}),
              ...(lateUsage?.cachedInputTokens !== undefined
                ? { cachedInputTokens: lateUsage.cachedInputTokens }
                : {}),
              ...(lateUsage?.reasoningOutputTokens !== undefined
                ? { reasoningOutputTokens: lateUsage.reasoningOutputTokens }
                : {}),
              ...(lateCost !== undefined ? { costUsd: lateCost } : {}),
            }),
        );
      }
      lateSettledAttempts.add(input.attemptId);
    };
    let activeAttemptText = '';
    let uiStepStarted = false;
    let textPartOpen = false;
    let streamMessageStarted: boolean;
    let streamFramingAvailable = true;
    let streamSnapshotRequired = true;

    const loadInitial = async () => {
      try {
        return await this.#loadAndAuthorize(claim);
      } catch (error) {
        if (
          !(error instanceof ToolPolicyOutcome) ||
          error.code !== 'AI_ACCESS_REVOKED'
        )
          throw error;
        await this.#failRevokedResume(
          job,
          claim,
          heartbeat,
          streamSnapshotRequired,
        );
        return null;
      }
    };

    try {
      heartbeat.throwIfAborted();
      let initial = await loadInitial();
      if (!initial) return { kind: 'done' };
      try {
        const recovery = await this.options.streams?.recover(claim, {
          version: 1,
          runId: claim.runId,
          type: 'reset',
          sequence: claim.sequence,
        });
        streamSnapshotRequired =
          recovery !== undefined && recovery !== 'written';
        if (recovery === 'stale') throw new StaleStreamOwnershipError('reset');
        streamMessageStarted =
          (await this.#publish(claim, {
            version: 1,
            runId: claim.runId,
            type: 'start',
            messageId: claim.runId,
          })) === 'written';
        streamFramingAvailable = streamMessageStarted;
        streamSnapshotRequired ||= !streamMessageStarted;
        heartbeat.throwIfAborted();
      } catch (error) {
        if (!(error instanceof StaleStreamOwnershipError)) throw error;
        initial = await loadInitial();
        if (!initial) return { kind: 'done' };
        throw error;
      }
      const { run, profile, actorScope, activeCapabilities } = initial;
      const citationsEnabled =
        run.profileId === 'chat' || run.profileId === 'project-chat';
      const citationPositionBase = citationsEnabled
        ? run.partialOutput.length
        : 0;
      runSpan = this.#aiTracer.startSpan('ai.run', {
        runId: run.id,
        model: run.modelId,
        provider: initial.provider,
        status: 'started',
      });
      stepSpan = this.#aiTracer.startSpan('ai.step', {
        runId: claim.runId,
        stepId: claim.stepId,
        model: run.modelId,
        provider: initial.provider,
        status: 'started',
      });
      await this.#publish(claim, {
        version: 1,
        runId: claim.runId,
        type: 'status',
        status: 'running',
      });
      text = await this.options.database.withTenant(
        { orgId: claim.orgId, userId: claim.userId },
        (tx) =>
          this.options.runs.latestCheckpointText(tx, run.id, claim.sequence),
      );
      if (this.options.operations && this.#toolExecutor && claim.sequence > 1) {
        const previousOperations = await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) => this.options.operations!.pendingFromPreviousStep(tx, claim),
        );
        if (previousOperations.length) {
          const operation = previousOperations[0]!;
          if (operation.status === 'awaiting_approval') {
            const paused = await this.options.coordinator.commit(job, claim, {
              state: 'awaiting_approval',
              text: '',
              data: { operationId: operation.id },
              advancement: 'continuation',
              terminal: false,
              outcome: 'succeeded',
            });
            if (paused === 'committed') {
              await heartbeat.stop();
              const pausedRun = await this.options.database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => this.options.runs.find(tx, claim.runId),
              );
              if (pausedRun)
                await this.#publishCommittedLifecycle(claim, pausedRun, [
                  operation.id,
                ]);
            }
            setRunSpanStatus('continued');
            setStepSpanStatus('continued');
            return { kind: 'done' };
          }
          const tool = this.options.registry.tool(operation.toolName);
          if (
            !tool ||
            (tool.kind === 'read' && operation.mode !== 'read') ||
            (tool.kind === 'write' &&
              (tool.idempotency.mode !== 'transactional' ||
                operation.mode !== 'transactional'))
          ) {
            const failed = await this.options.coordinator.commit(job, claim, {
              state: 'committed',
              text: '',
              data: { operationId: operation.id },
              advancement: 'continuation',
              terminal: true,
              outcome: 'failed',
              errorCode: 'AI_INVALID_TOOL',
              ...(operation.status === 'approved'
                ? {
                    transactionTimeoutMs: 5_000,
                    transactionWork: async (tx: TenantSession) => {
                      if (
                        !(await this.options.operations!.complete(
                          tx,
                          operation.id,
                          {
                            status: 'failed',
                            result: { errorCode: 'AI_INVALID_TOOL' },
                            errorCode: 'AI_INVALID_TOOL',
                          },
                        ))
                      )
                        throw new Error('AI operation failure receipt failed');
                    },
                  }
                : {}),
            });
            if (failed === 'committed') {
              await heartbeat.stop();
              const failedRun = await this.options.database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => this.options.runs.find(tx, claim.runId),
              );
              if (failedRun)
                await this.#publishCommittedLifecycle(claim, failedRun, [
                  operation.id,
                ]);
              await this.#finishIfTerminal(claim, streamSnapshotRequired);
            }
            setRunSpanStatus('failed');
            setStepSpanStatus('failed');
            return { kind: 'done' };
          }
          if (
            tool.kind === 'read' &&
            (
              tool as {
                readonly durableBatch?: DurableBatchReadToolDefinition['durableBatch'];
              }
            ).durableBatch !== undefined
          ) {
            const durableBatch = (
              tool as {
                readonly durableBatch?: DurableBatchReadToolDefinition['durableBatch'];
              }
            ).durableBatch!;
            const batchOperations = previousOperations.filter(
              (candidate) =>
                candidate.toolName === operation.toolName &&
                candidate.toolVersion === operation.toolVersion &&
                candidate.mode === 'read' &&
                candidate.status === 'pending',
            );
            const batchCommit: MutableStepCommit = {
              state: 'committed',
              text: '',
              data: {
                operationIds: batchOperations.map((candidate) => candidate.id),
              },
              advancement: 'continuation',
              continuation: 'advance',
              terminal: false,
              outcome: 'succeeded',
              transactionTimeoutMs: tool.timeoutMs,
              transactionWork: async (tx) => {
                const outcome = await actorScope.run((actor) =>
                  durableBatch.startBatch({
                    actor,
                    runId: claim.runId,
                    tenant: tx,
                    operations: batchOperations,
                    capabilities: activeCapabilities,
                  }),
                );
                if (outcome === 'waiting')
                  batchCommit.continuation = 'external';
                else if (outcome !== 'completed')
                  throw new Error('Invalid durable batch outcome');
              },
            };
            const batchCommitted = await this.options.coordinator.commit(
              job,
              claim,
              batchCommit,
            );
            if (batchCommitted === 'committed') {
              await heartbeat.stop();
              const committedRun = await this.options.database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => this.options.runs.find(tx, claim.runId),
              );
              if (committedRun)
                await this.#publishCommittedLifecycle(
                  claim,
                  committedRun,
                  batchOperations.map((candidate) => candidate.id),
                );
            }
            setRunSpanStatus(
              batchCommitted === 'committed' ? 'continued' : 'failed',
            );
            setStepSpanStatus(
              batchCommitted === 'committed' ? 'succeeded' : 'failed',
            );
            return { kind: 'done' };
          }
          let committed: 'committed' | 'stale';
          let searchActivityEvents: RunStreamEvent[] = [];
          let webActivityEvents: RunStreamEvent[] = [];
          let skillActivityEvents: RunStreamEvent[] = [];
          let workflowAppliedEvents: RunStreamEvent[] = [];
          // F11 S14: web operations announce their started state before
          // execution so the activity pill shimmers while the search or
          // page read is in flight. The completion frame re-emits with the
          // same operation id and the data part updates in place; the
          // frame carries no persisted state and rides the transient
          // publish path exactly like the lifecycle frames.
          if (
            (operation.toolName === 'load_skill' ||
              operation.toolName === 'read_skill_reference') &&
            this.options.streams
          ) {
            const skillArgs = operation.args as Record<string, unknown>;
            const isLoadStart = operation.toolName === 'load_skill';
            const startedData = isLoadStart
              ? {
                  operationId: operation.id,
                  v: 1 as const,
                  skillName:
                    typeof skillArgs.name === 'string' ? skillArgs.name : '',
                  scope: null,
                  errorKind: null,
                  state: 'started' as const,
                }
              : {
                  operationId: operation.id,
                  v: 1 as const,
                  skillName:
                    typeof skillArgs.name === 'string' ? skillArgs.name : '',
                  path:
                    typeof skillArgs.path === 'string' ? skillArgs.path : '',
                  errorKind: null,
                  state: 'started' as const,
                };
            const startedValid = (
              isLoadStart
                ? SkillLoadActivityDataSchema
                : SkillReferenceActivityDataSchema
            ).safeParse(startedData);
            if (startedValid.success)
              void (await this.#publish(claim, {
                version: 1,
                runId: claim.runId,
                type: isLoadStart ? 'data-skill-load' : 'data-skill-reference',
                id: operation.id,
                data: startedValid.data,
              } as RunStreamEvent));
          }
          if (
            (operation.toolName === 'web_search' ||
              operation.toolName === 'read_webpage') &&
            this.options.streams
          ) {
            const webArgs = operation.args as Record<string, unknown>;
            const isSearchStart = operation.toolName === 'web_search';
            const startedData = isSearchStart
              ? {
                  operationId: operation.id,
                  v: 1 as const,
                  query: typeof webArgs.query === 'string' ? webArgs.query : '',
                  results: [],
                  errorKind: null,
                  state: 'started' as const,
                }
              : {
                  operationId: operation.id,
                  v: 1 as const,
                  url: typeof webArgs.url === 'string' ? webArgs.url : '',
                  finalUrl: null,
                  title: null,
                  errorKind: null,
                  state: 'started' as const,
                };
            const startedValid = (
              isSearchStart
                ? WebSearchActivityDataSchema
                : WebReadActivityDataSchema
            ).safeParse(startedData);
            if (startedValid.success)
              void (await this.#publish(claim, {
                version: 1,
                runId: claim.runId,
                type: isSearchStart ? 'data-web-search' : 'data-web-read',
                id: operation.id,
                data: startedValid.data,
              } as RunStreamEvent));
          }
          try {
            committed = await this.options.coordinator.commit(job, claim, {
              state: 'committed',
              text: '',
              data: { operationId: operation.id },
              advancement: 'continuation',
              terminal: false,
              outcome: 'succeeded',
              transactionTimeoutMs: tool.timeoutMs,
              transactionWork: async (tx, signal) => {
                const result = await this.#aiTracer.withSpan(
                  'ai.tool',
                  {
                    runId: claim.runId,
                    stepId: claim.stepId,
                    operationId: operation.id,
                    model: run.modelId,
                    provider: initial.provider,
                    status: 'started',
                  },
                  async (span) => {
                    try {
                      const result = await this.#toolExecutor!.execute(
                        tx,
                        claim,
                        operation.id,
                        signal ?? heartbeat.signal,
                      );
                      span.setAttribute(
                        'status',
                        result.status === 'succeeded' ? 'succeeded' : 'failed',
                      );
                      return result;
                    } catch (error: unknown) {
                      span.setAttribute('status', 'failed');
                      if (error instanceof ToolPolicyOutcome)
                        span.setAttribute('safeCode', error.code);
                      throw error;
                    }
                  },
                );
                if (
                  result.status !== 'succeeded' &&
                  result.status !== 'rejected'
                )
                  throw new Error('AI tool operation was not successful');
                await this.#appendToolAudit(
                  tx,
                  claim,
                  operation.id,
                  result.status === 'succeeded' ? 'completed' : 'failed',
                );
                if (
                  operation.toolName === 'search_documents' &&
                  result.status === 'succeeded' &&
                  result.result !== null &&
                  typeof result.result === 'object' &&
                  !Array.isArray(result.result) &&
                  'activity' in result.result
                ) {
                  const activity = (result.result as Record<string, unknown>)
                    .activity;
                  if (activity !== null && typeof activity === 'object') {
                    const parsed = ChatSearchActivityDataSchema.safeParse({
                      operationId: operation.id,
                      ...(activity as Record<string, unknown>),
                    });
                    if (parsed.success) {
                      const { operationId: _operationId, ...shape } =
                        parsed.data;
                      void _operationId;
                      const persisted = await persistMessageSearchActivity(tx, {
                        runId: claim.runId,
                        operationId: operation.id,
                        activity: shape,
                      });
                      if (persisted)
                        searchActivityEvents = [
                          {
                            version: 1,
                            runId: claim.runId,
                            type: 'data-search-activity',
                            id: operation.id,
                            data: {
                              operationId: operation.id,
                              scopeLabel: persisted.scopeLabel,
                              matchCount: persisted.matchCount,
                              coverage: persisted.coverage,
                              armStats: persisted.armStats,
                              errorCategory: persisted.errorCategory,
                              queryText: persisted.queryText,
                              interpretation: persisted.interpretation,
                            },
                          },
                        ];
                    }
                  }
                }
                if (
                  (operation.toolName === 'web_search' ||
                    operation.toolName === 'read_webpage') &&
                  result.status === 'succeeded' &&
                  result.result !== null &&
                  typeof result.result === 'object' &&
                  !Array.isArray(result.result) &&
                  'activity' in result.result
                ) {
                  const activity = (result.result as Record<string, unknown>)
                    .activity;
                  if (activity !== null && typeof activity === 'object') {
                    const isSearch = operation.toolName === 'web_search';
                    const schema = isSearch
                      ? WebSearchActivityDataSchema
                      : WebReadActivityDataSchema;
                    const parsed = schema.safeParse({
                      operationId: operation.id,
                      ...(activity as Record<string, unknown>),
                    });
                    if (parsed.success) {
                      const { operationId: _operationId, ...payload } =
                        parsed.data as Record<string, unknown> & {
                          operationId: string;
                        };
                      void _operationId;
                      const persisted = await persistMessageWebActivity(tx, {
                        runId: claim.runId,
                        operationId: operation.id,
                        kind: isSearch ? 'web_search' : 'web_read',
                        payload,
                      });
                      if (persisted)
                        webActivityEvents = [
                          {
                            version: 1,
                            runId: claim.runId,
                            type: isSearch
                              ? 'data-web-search'
                              : 'data-web-read',
                            id: operation.id,
                            data: { operationId: operation.id, ...payload },
                          } as RunStreamEvent,
                        ];
                    }
                  }
                }
                if (
                  (operation.toolName === 'load_skill' ||
                    operation.toolName === 'read_skill_reference') &&
                  result.status === 'succeeded' &&
                  result.result !== null &&
                  typeof result.result === 'object' &&
                  !Array.isArray(result.result) &&
                  'activity' in result.result
                ) {
                  const activity = (result.result as Record<string, unknown>)
                    .activity;
                  if (activity !== null && typeof activity === 'object') {
                    const isLoad = operation.toolName === 'load_skill';
                    const schema = isLoad
                      ? SkillLoadActivityDataSchema
                      : SkillReferenceActivityDataSchema;
                    const parsed = schema.safeParse({
                      operationId: operation.id,
                      ...(activity as Record<string, unknown>),
                    });
                    if (parsed.success) {
                      const { operationId: _operationId, ...payload } =
                        parsed.data as Record<string, unknown> & {
                          operationId: string;
                        };
                      void _operationId;
                      const persisted = await persistMessageSkillActivity(tx, {
                        runId: claim.runId,
                        operationId: operation.id,
                        kind: isLoad ? 'skill_load' : 'skill_reference',
                        payload,
                      });
                      if (persisted)
                        skillActivityEvents = [
                          {
                            version: 1,
                            runId: claim.runId,
                            type: isLoad
                              ? 'data-skill-load'
                              : 'data-skill-reference',
                            id: operation.id,
                            data: { operationId: operation.id, ...payload },
                          } as RunStreamEvent,
                        ];
                    }
                  }
                }
                if (
                  operation.toolName === 'read_workflow' &&
                  result.status === 'succeeded' &&
                  result.result !== null &&
                  typeof result.result === 'object' &&
                  !Array.isArray(result.result) &&
                  'application' in result.result
                ) {
                  const application = (result.result as Record<string, unknown>)
                    .application;
                  if (application !== null && typeof application === 'object') {
                    const shape = application as Record<string, unknown>;
                    if (
                      typeof shape.workflowId === 'string' &&
                      typeof shape.title === 'string' &&
                      typeof shape.scope === 'string'
                    ) {
                      const persisted = await persistMessageWorkflowApplication(
                        tx,
                        {
                          runId: claim.runId,
                          operationId: operation.id,
                          application: {
                            workflowId: shape.workflowId,
                            title: shape.title,
                            scope: shape.scope as
                              'built_in' | 'organization' | 'personal',
                            source: 'tool',
                          },
                        },
                      );
                      if (persisted)
                        workflowAppliedEvents = [
                          {
                            version: 1,
                            runId: claim.runId,
                            type: 'data-workflow-applied',
                            id: operation.id,
                            data: {
                              workflowId: persisted.workflowId,
                              title: persisted.title,
                              scope: persisted.scope,
                              source: 'tool',
                              operationId: operation.id,
                            },
                          },
                        ];
                    }
                  }
                }
              },
            });
          } catch (error) {
            if (error instanceof ToolApprovalRequiredOutcome) {
              const paused = await this.options.coordinator.commit(job, claim, {
                state: 'awaiting_approval',
                text: '',
                data: { operationId: operation.id },
                advancement: 'continuation',
                terminal: false,
                outcome: 'succeeded',
                transactionTimeoutMs: 5_000,
                transactionWork: async (tx) => {
                  if (
                    !(await this.options.operations!.stageApproval(
                      tx,
                      operation.id,
                    ))
                  )
                    throw new Error('AI operation approval staging failed');
                },
              });
              if (paused === 'committed') {
                await heartbeat.stop();
                const pausedRun = await this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) => this.options.runs.find(tx, claim.runId),
                );
                if (pausedRun)
                  await this.#publishCommittedLifecycle(claim, pausedRun, [
                    operation.id,
                  ]);
              }
              setRunSpanStatus('continued');
              setStepSpanStatus('continued');
              return { kind: 'done' };
            }
            if (error instanceof ToolPolicyOutcome) {
              const failed = await this.options.coordinator.commit(job, claim, {
                state: 'committed',
                text: '',
                data: { operationId: operation.id },
                advancement: 'continuation',
                terminal: true,
                outcome: 'failed',
                errorCode: error.code,
                ...(operation.status === 'approved'
                  ? { transactionTimeoutMs: 5_000 }
                  : {}),
                ...(operation.status === 'approved'
                  ? {
                      transactionWork: async (tx: TenantSession) => {
                        if (operation.status === 'approved') {
                          if (
                            error.code === 'AI_ACCESS_REVOKED'
                              ? !(await this.options.operations!.rejectApprovedForAccessLoss(
                                  tx,
                                  operation.id,
                                ))
                              : !(await this.options.operations!.complete(
                                  tx,
                                  operation.id,
                                  {
                                    status: 'failed',
                                    result: { errorCode: error.code },
                                    errorCode: error.code,
                                  },
                                ))
                          )
                            throw new Error('AI operation rejection failed');
                        }
                        await this.#appendToolAudit(
                          tx,
                          claim,
                          operation.id,
                          'failed',
                        );
                      },
                    }
                  : {}),
              });
              if (failed === 'committed') {
                await heartbeat.stop();
                const failedRun = await this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) => this.options.runs.find(tx, claim.runId),
                );
                if (failedRun)
                  await this.#publishCommittedLifecycle(claim, failedRun, [
                    operation.id,
                  ]);
                await this.#finishIfTerminal(claim, streamSnapshotRequired);
              }
              setRunSpanStatus('failed');
              setStepSpanStatus('failed');
              return { kind: 'done' };
            }
            if (error instanceof TenantTransactionTimeoutError) {
              const recorded = await this.options.coordinator.commit(
                job,
                claim,
                {
                  state: 'committed',
                  text: '',
                  data: {
                    operationId: operation.id,
                    errorCode: 'AI_TOOL_TIMEOUT',
                  },
                  advancement: 'continuation',
                  terminal: false,
                  outcome: 'succeeded',
                  transactionTimeoutMs: 5_000,
                  transactionWork: async (tx) => {
                    if (
                      !(await this.options.operations!.complete(
                        tx,
                        operation.id,
                        {
                          status: 'failed',
                          result: { errorCode: 'AI_TOOL_TIMEOUT' },
                          errorCode: 'AI_TOOL_TIMEOUT',
                        },
                      ))
                    )
                      throw new Error('AI operation timeout receipt failed');
                    await this.#appendToolAudit(
                      tx,
                      claim,
                      operation.id,
                      'failed',
                    );
                  },
                },
              );
              if (recorded === 'committed') {
                await heartbeat.stop();
                const recordedRun = await this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) => this.options.runs.find(tx, claim.runId),
                );
                if (recordedRun)
                  await this.#publishCommittedLifecycle(claim, recordedRun, [
                    operation.id,
                  ]);
              }
              setRunSpanStatus('continued');
              setStepSpanStatus('failed');
              return { kind: 'done' };
            }
            const executionRefusal =
              error instanceof DeadlineCalculatorRefusalError
                ? error.refusal
                : error instanceof ToolExecutionRefusalError
                  ? error.refusal
                  : undefined;
            if (executionRefusal) {
              // Typed domain refusals land as the `failed` op result verbatim —
              // the model reads them on the next generation while unexpected
              // infrastructure errors keep the retry/failure semantics below.
              const recorded = await this.options.coordinator.commit(
                job,
                claim,
                {
                  state: 'committed',
                  text: '',
                  data: { operationId: operation.id },
                  advancement: 'continuation',
                  terminal: false,
                  outcome: 'succeeded',
                  transactionTimeoutMs: 5_000,
                  transactionWork: async (tx) => {
                    if (
                      !(await this.options.operations!.complete(
                        tx,
                        operation.id,
                        { status: 'failed', result: executionRefusal },
                      ))
                    )
                      throw new Error('AI operation refusal receipt failed');
                    await this.#appendToolAudit(
                      tx,
                      claim,
                      operation.id,
                      'failed',
                    );
                  },
                },
              );
              if (recorded === 'committed') {
                await heartbeat.stop();
                const recordedRun = await this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) => this.options.runs.find(tx, claim.runId),
                );
                if (recordedRun)
                  await this.#publishCommittedLifecycle(claim, recordedRun, [
                    operation.id,
                  ]);
              }
              setRunSpanStatus('continued');
              setStepSpanStatus('failed');
              return { kind: 'done' };
            }
            throw error;
          }
          if (committed === 'committed') {
            await heartbeat.stop();
            const committedRun = await this.options.database.withTenant(
              { orgId: claim.orgId, userId: claim.userId },
              (tx) => this.options.runs.find(tx, claim.runId),
            );
            if (committedRun)
              await this.#publishCommittedLifecycle(
                claim,
                committedRun,
                [operation.id],
                [
                  ...searchActivityEvents,
                  ...webActivityEvents,
                  ...skillActivityEvents,
                  ...workflowAppliedEvents,
                ],
              );
          }
          setRunSpanStatus(committed === 'committed' ? 'continued' : 'failed');
          setStepSpanStatus(committed === 'committed' ? 'succeeded' : 'failed');
          return { kind: 'done' };
        }
      }
      const entryConfig = record(run.resolvedConfig);
      const deadlineMs =
        typeof entryConfig.deadlineAt === 'string'
          ? Date.parse(entryConfig.deadlineAt)
          : Number.NaN;
      const deadlineExceeded =
        Number.isFinite(deadlineMs) && Date.now() >= deadlineMs;
      const iterationLimitReached =
        run.modelIterations >= profile.maxIterations;
      const partialAtEntry =
        run.depth === 1 && (deadlineExceeded || iterationLimitReached);
      let partialErrorCode: 'AI_ITERATION_LIMIT' | 'AI_BUDGET_EXCEEDED' =
        deadlineExceeded ? 'AI_BUDGET_EXCEEDED' : 'AI_ITERATION_LIMIT';
      if (iterationLimitReached && !partialAtEntry) {
        const limited = await this.options.coordinator.commit(job, claim, {
          state: 'committed',
          text: '',
          data: { outcome: 'iteration-limit' },
          advancement: 'continuation',
          terminal: true,
          outcome: 'failed',
          errorCode: 'AI_ITERATION_LIMIT',
        });
        if (limited === 'committed') {
          await heartbeat.stop();
          await this.#finishIfTerminal(claim, streamSnapshotRequired);
        }
        setRunSpanStatus('failed');
        setStepSpanStatus('failed');
        return { kind: 'done' };
      }
      const maxAttempts = profile.maxAttemptsPerStep ?? 2;
      const pinnedDocumentVersionIds = documentVersionInputs(
        run.resolvedConfig,
      );
      const composerUploads = composerDocumentUploadInputs(run.resolvedConfig);
      let uploadDocumentVersionIds: readonly string[] = Object.freeze([]);
      let composerUploadReadiness: ComposerUploadWaitResult | null = null;
      if (claim.sequence === 1 && composerUploads.length > 0) {
        const waitOperationId = documentWaitOperationId(claim.runId);
        const startedActivity = documentWaitStarted(
          waitOperationId,
          composerUploads,
        );
        if (this.options.operations) {
          await this.options.database.withTenant(
            { orgId: claim.orgId, userId: claim.userId },
            async (tx) => {
              const argsHash = hashOperationArgs(startedActivity);
              await this.options.operations!.persist(tx, claim, {
                id: waitOperationId,
                callOccurrence: DOCUMENT_WAIT_CALL_OCCURRENCE,
                toolName: DOCUMENT_WAIT_TOOL_NAME,
                toolVersion: DOCUMENT_WAIT_TOOL_VERSION,
                mode: 'read',
                args: startedActivity,
                argsHash,
                snapshotHash: canonicalOperationHash({
                  toolId: DOCUMENT_WAIT_TOOL_NAME,
                  toolVersion: DOCUMENT_WAIT_TOOL_VERSION,
                  args: startedActivity,
                }),
                approvalRequired: false,
              });
            },
          );
        }
        await this.#publish(claim, {
          version: 1,
          runId: claim.runId,
          type: 'data-document-wait',
          id: waitOperationId,
          data: startedActivity,
        });
        try {
          composerUploadReadiness = await waitForComposerUploads(
            composerUploads,
            {
              read: (uploadSessionId, fileId) =>
                this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) => readComposerUploadRow(tx, uploadSessionId, fileId),
                ),
              checkContinue: () => heartbeat.throwIfAborted(),
            },
          );
        } catch (error) {
          const errorActivity = documentWaitError(
            waitOperationId,
            composerUploads,
            'interrupted',
          );
          if (this.options.operations)
            await this.options.database
              .withTenant({ orgId: claim.orgId, userId: claim.userId }, (tx) =>
                this.options.operations!.complete(tx, waitOperationId, {
                  status: 'failed',
                  result: errorActivity,
                  errorCode: 'AI_INTERNAL',
                }),
              )
              .catch(() => false);
          await this.#publish(claim, {
            version: 1,
            runId: claim.runId,
            type: 'data-document-wait',
            id: waitOperationId,
            data: errorActivity,
          });
          throw error;
        }
        heartbeat.throwIfAborted();
        const doneActivity = documentWaitDone(
          waitOperationId,
          composerUploadReadiness,
        );
        if (this.options.operations)
          await this.options.database.withTenant(
            { orgId: claim.orgId, userId: claim.userId },
            (tx) =>
              this.options.operations!.complete(tx, waitOperationId, {
                status: 'succeeded',
                result: doneActivity,
              }),
          );
        await this.#publish(claim, {
          version: 1,
          runId: claim.runId,
          type: 'data-document-wait',
          id: waitOperationId,
          data: doneActivity,
        });
        uploadDocumentVersionIds = Object.freeze(
          composerUploadReadiness.documents.flatMap((document) =>
            document.outcome === 'ready' && document.documentVersionId
              ? [document.documentVersionId]
              : [],
          ),
        );
      }
      const effectiveDocumentVersionIds = Object.freeze([
        ...new Set([...pinnedDocumentVersionIds, ...uploadDocumentVersionIds]),
      ]);
      const contexts = await actorScope.run(async (actor) => {
        const pieces: ContextPiece[] = [];
        for (const [id, budget] of Object.entries(profile.contextBudgets)) {
          const provider = this.options.registry.context(id);
          // Absence is a designed state, not a wiring failure: evaluation
          // compositions register context providers conditionally per family
          // so unused families contribute exactly zero tokens (the owner
          // envelope ruling). Production injects all providers by type in one
          // factory tuple, so a genuinely missing production provider is a
          // compile-time shape error rather than a silent runtime skip.
          if (!provider) continue;
          const found = await provider.collect({
            actor,
            runId: run.id,
            input: Object.freeze({
              prompt: run.inputText,
              documentVersionIds: effectiveDocumentVersionIds,
              workflowId: workflowInput(run.resolvedConfig),
              wordContext: wordContextInput(run.resolvedConfig),
              skillKeys: skillKeysInput(run.resolvedConfig),
              // The snapshot profile's instructions are already composed for
              // this run's effective capabilities (owner envelope ruling) —
              // context providers that size history against the instruction
              // cost must measure with the same text the assembly will use,
              // or capability-less runs lose history budget they actually have.
              instructions: profile.instructions,
            }),
            budget,
          });
          heartbeat.throwIfAborted();
          validateContextPieces(found, budget);
          pieces.push(...found);
        }
        const uploadReadinessNote = composerUploadReadiness
          ? composerUploadReadinessNote(composerUploadReadiness)
          : null;
        if (uploadReadinessNote)
          pieces.push({
            label: 'composer upload readiness',
            text: uploadReadinessNote,
          });
        return pieces;
      });
      const committedHistory = await this.options.database.withTenant(
        { orgId: claim.orgId, userId: claim.userId },
        async (tx) => ({
          steps: await this.options.steps.committedHistory(tx, {
            runId: claim.runId,
            beforeSequence: claim.sequence,
          }),
          operations: this.options.operations
            ? await this.options.operations.forRun(tx, {
                runId: claim.runId,
                throughSequence: claim.sequence,
              })
            : [],
        }),
      );
      const operationHistory = committedHistory.operations;
      const historyMessages = committedHistory.steps.flatMap((step) => [
        ...(step.committedText
          ? [{ role: 'assistant' as const, content: step.committedText }]
          : []),
        ...toolResultsAsMessages(
          operationHistory.filter(
            (operation) =>
              operation.stepId === step.id &&
              operation.toolName !== DOCUMENT_WAIT_TOOL_NAME,
          ),
        ),
      ]);
      let partialRetryRequested = false;
      let partialGeneration = partialAtEntry;
      for (let ordinal = 1; ordinal <= maxAttempts; ordinal++) {
        partialGeneration = partialAtEntry || partialRetryRequested;
        heartbeat.throwIfAborted();
        let attemptText = '';
        const citationParser = createCitationMarkerParser();
        const attemptCitations: PreparedCitationMarkerReference[] = [];
        let nextCitationSeq: number | null = null;
        let attemptReasoningSummary = '';
        let attemptReasoningDurationMs: number | null = null;
        let checkpointDirty = false;
        activeAttemptText = '';
        const attemptProposals: Extract<
          ModelEvent,
          { type: 'tool-proposal' }
        >[] = [];
        checkpointBytes = 0;
        heartbeat.throwIfAborted();
        attemptId = randomUUID();
        retainedKnownResult = undefined;
        lateCancellationSettlement = undefined;
        const configSnapshot = record(run.resolvedConfig);
        const generationProfile = partialGeneration
          ? partialBriefProfile(profile)
          : profile;
        const schemas = partialGeneration
          ? undefined
          : permittedToolSchemas(this.options.registry, activeCapabilities);
        const modelContext = profile.reasoning
          ? [
              ...(contexts.length
                ? [
                    {
                      role: 'system' as const,
                      content: renderContexts(contexts),
                    },
                  ]
                : []),
              ...historyMessages,
            ]
          : {
              beforePrompt: contexts.length
                ? [
                    {
                      role: 'system' as const,
                      content: renderContexts(contexts),
                    },
                  ]
                : [],
              afterPrompt: historyMessages,
            };
        const modelInputBase = fitModelContext(
          generationProfile,
          modelContext,
          run.inputText,
          typeof configSnapshot.resolvedEffort === 'string'
            ? (configSnapshot.resolvedEffort as NonNullable<
                RunProfile['reasoning']
              >['default'])
            : undefined,
          heartbeat.signal,
          schemas,
        ).input;
        const modelInput: ModelInput = {
          ...modelInputBase,
          runId: claim.runId,
          stepId: claim.stepId,
          attemptId,
          provider: initial.provider,
        };
        try {
          await this.options.database.withTenant(
            { orgId: claim.orgId, userId: claim.userId },
            async (tx) => {
              if (
                !(await this.options.steps.lockClaim(tx, claim)) ||
                !(await this.options.runs.markRunningForClaim(tx, {
                  runId: claim.runId,
                  stepId: claim.stepId,
                  expectedVersion: claim.expectedVersion,
                  sequence: claim.sequence,
                  fence: claim.fence,
                }))
              )
                throw new Error('AI step claim lost');
              const facts = await this.options.facts.read(tx, {
                orgId: claim.orgId,
                userId: claim.userId,
                runId: run.id,
              });
              if (!facts) throw new Error('AI run authorization denied');
              const decision = await this.options.authorization.authorize(
                tx,
                facts,
                {
                  profileId: run.profileId,
                  capabilities: profile.capabilities,
                },
                'resume',
              );
              if (!decision.allowed)
                throw new Error('AI run authorization denied');
              const reserved = await this.options.attempts.reserve(tx, claim, {
                attemptId,
                modelInput,
                limits: {
                  maxAttemptsPerStep: maxAttempts,
                  tokenBudget: run.inputBudgetTokens + run.outputBudgetTokens,
                  maxOutputTokens: modelInput.maxOutputTokens,
                  ...(run.depth === 1
                    ? {
                        finalOutputReserveTokens:
                          SUBAGENT_FINAL_OUTPUT_RESERVE_TOKENS,
                        useFinalOutputReserve: partialGeneration,
                      }
                    : {}),
                },
              });
              attemptReserved = true;
              if (
                reserved.ordinal > 1 &&
                !(await this.options.steps.checkpoint(tx, claim, {
                  attemptId,
                  text: '',
                  reasoningSummary: null,
                  reasoningDurationMs: null,
                }))
              )
                throw new Error('AI reasoning checkpoint reset failed');
              return reserved;
            },
          );
        } catch (error) {
          if (
            error instanceof UsagePolicyError &&
            (error.code === 'AI_BUDGET_EXCEEDED' ||
              error.code === 'AI_ATTEMPT_LIMIT')
          ) {
            if (
              error.code === 'AI_BUDGET_EXCEEDED' &&
              run.depth === 1 &&
              !partialGeneration &&
              ordinal < maxAttempts
            ) {
              partialRetryRequested = true;
              partialErrorCode = 'AI_BUDGET_EXCEEDED';
              continue;
            }
            const refusal = await this.options.coordinator.commit(job, claim, {
              state: 'committed',
              text,
              data: { error: error.code },
              advancement: 'continuation',
              terminal: true,
              outcome: 'failed',
              errorCode: error.code,
            });
            if (refusal === 'committed') {
              await heartbeat.stop();
              await this.#finishIfTerminal(claim, streamSnapshotRequired);
            }
            setRunSpanStatus('failed');
            setStepSpanStatus('failed');
            return { kind: 'done' };
          }
          throw error;
        }
        heartbeat.throwIfAborted();
        let usage: Partial<ReportedUsage> | undefined;
        let attemptCost: string | undefined;
        let outcome: ModelOutcome | undefined;
        let checkpointRevision = 0;
        let persistedRevision = 0;
        let dirtyBytes = 0;
        let checkpointOwner: Promise<void> | undefined;
        let checkpointError: unknown;
        let deletionFenceObserved = false;
        const publishBeforeDeletion = async <T>(
          publish: () => Promise<T>,
        ): Promise<T | undefined> => {
          try {
            return await publish();
          } catch (error) {
            if (
              !(error instanceof StaleStreamOwnershipError) ||
              !(await this.options.coordinator.isDeletedChatCancellation(
                job,
                claim,
              ))
            )
              throw error;
            deletionFenceObserved = true;
            streamFramingAvailable = false;
            streamSnapshotRequired = true;
            return undefined;
          }
        };
        let checkpointStreamGeneration = 0;
        let checkpointStreamEventId: string | undefined;
        const appendCitationParsedText = async (
          input: string,
          final = false,
        ): Promise<void> => {
          const output = citationsEnabled
            ? final
              ? citationParser.finish()
              : citationParser.push(input)
            : { text: input, citations: [] };
          if (output.text.length > 0) {
            if (streamFramingAvailable && !uiStepStarted) {
              uiStepStarted =
                (await publishBeforeDeletion(() =>
                  this.#publish(claim, {
                    version: 1,
                    runId: claim.runId,
                    type: 'start-step',
                  }),
                )) === 'written';
              if (!uiStepStarted) {
                streamFramingAvailable = false;
                streamSnapshotRequired = true;
              }
            }
            if (streamFramingAvailable && !textPartOpen) {
              textPartOpen =
                (await publishBeforeDeletion(() =>
                  this.#publish(claim, {
                    version: 1,
                    runId: claim.runId,
                    type: 'text-start',
                    id: attemptId,
                  }),
                )) === 'written';
              if (!textPartOpen) {
                streamFramingAvailable = false;
                streamSnapshotRequired = true;
              }
            }
            if (streamFramingAvailable && textPartOpen) {
              const published = await publishBeforeDeletion(() =>
                this.#publishCursor(claim, {
                  version: 1,
                  runId: claim.runId,
                  type: 'text-delta',
                  id: attemptId,
                  delta: output.text,
                }),
              );
              if (
                published?.status === 'written' &&
                published.eventId &&
                published.generation !== undefined
              ) {
                checkpointStreamEventId = published.eventId;
                checkpointStreamGeneration = published.generation;
              } else {
                streamFramingAvailable = false;
                streamSnapshotRequired = true;
              }
            }
          }
          attemptText += output.text;
          activeAttemptText = attemptText;
          for (const parsedCitation of output.citations) {
            const adjusted = {
              ...parsedCitation,
              position: parsedCitation.position + citationPositionBase,
            };
            const prepared = await this.options.database.withTenant(
              { orgId: claim.orgId, userId: claim.userId },
              async (tx) => {
                const verified = await verifyMessageCitation(tx, {
                  runId: claim.runId,
                  citation: adjusted,
                });
                if (!verified) return null;
                if (nextCitationSeq === null)
                  nextCitationSeq = await nextMessageCitationSeq(
                    tx,
                    verified.messageId,
                  );
                const citationSeq = nextCitationSeq;
                nextCitationSeq += 1;
                return {
                  ...adjusted,
                  citationSeq,
                  citationId: `${verified.messageId}:${citationSeq}`,
                  verification: verified.verification,
                };
              },
            );
            if (!prepared) {
              attemptCitations.push(adjusted);
              continue;
            }
            attemptCitations.push(prepared);
            if (streamFramingAvailable) {
              const published = await publishBeforeDeletion(() =>
                this.#publish(claim, {
                  version: 1,
                  runId: claim.runId,
                  type: 'data-citation',
                  id: prepared.citationId,
                  data: {
                    citationId: prepared.citationId,
                    chunkRef: {
                      documentVersionId: prepared.documentVersionId,
                      chunkIndex: prepared.chunkIndex,
                    },
                    quote: prepared.quote,
                    status: prepared.verification.status,
                    tier: prepared.verification.tier,
                    ocrLowConfidence: prepared.verification.ocrLowConfidence,
                    anchor: prepared.verification.anchor,
                    position: prepared.position,
                    ...(prepared.verification.document
                      ? { document: prepared.verification.document }
                      : {}),
                  },
                }),
              );
              if (published !== 'written') {
                streamFramingAvailable = false;
                streamSnapshotRequired = true;
              }
            }
          }
          checkpointDirty = true;
          const deltaBytes = Buffer.byteLength(output.text, 'utf8');
          checkpointBytes += deltaBytes;
          dirtyBytes += deltaBytes;
          checkpointRevision++;
          if (
            checkpointBytes >= CHECKPOINT_BYTES ||
            Date.now() - lastCheckpoint >= CHECKPOINT_INTERVAL_MS
          )
            await flushCheckpoint();
        };
        const flushCheckpoint = async () => {
          if (deletionFenceObserved) return;
          while (persistedRevision < checkpointRevision) {
            try {
              heartbeat.throwIfAborted();
            } catch (error) {
              if (
                await this.options.coordinator.isDeletedChatCancellation(
                  job,
                  claim,
                )
              ) {
                deletionFenceObserved = true;
                return;
              }
              throw error;
            }
            if (checkpointOwner) {
              await checkpointOwner;
              continue;
            }
            const revision = checkpointRevision;
            const bytes = dirtyBytes;
            const snapshot = attemptText;
            const summarySnapshot = attemptReasoningSummary || null;
            const durationSnapshot = attemptReasoningDurationMs;
            const resumableSnapshot =
              streamFramingAvailable &&
              checkpointStreamGeneration > 0 &&
              checkpointStreamEventId !== undefined;
            const owner = (async () => {
              const accepted = await this.options.database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) =>
                  this.options.steps.checkpoint(tx, claim, {
                    attemptId,
                    text: snapshot,
                    reasoningSummary: summarySnapshot,
                    reasoningDurationMs: durationSnapshot,
                    streamGeneration: resumableSnapshot
                      ? checkpointStreamGeneration
                      : 0,
                    streamEventId: resumableSnapshot
                      ? checkpointStreamEventId!
                      : null,
                    streamRevision: revision,
                    streamResumable: resumableSnapshot,
                  }),
              );
              if (!accepted) {
                if (
                  await this.options.coordinator.isDeletedChatCancellation(
                    job,
                    claim,
                  )
                ) {
                  deletionFenceObserved = true;
                  return;
                }
                throw new Error('AI step claim lost');
              }
              persistedRevision = revision;
              dirtyBytes -= bytes;
              checkpointDirty = false;
              checkpointBytes -= bytes;
              lastCheckpoint = Date.now();
            })();
            checkpointOwner = owner;
            try {
              await owner;
            } catch (error) {
              checkpointError = error;
              heartbeat.abort(error);
              throw error;
            } finally {
              if (checkpointOwner === owner) checkpointOwner = undefined;
            }
          }
        };
        const checkpointTimer = setInterval(() => {
          if (
            checkpointDirty &&
            Date.now() - lastCheckpoint >= CHECKPOINT_INTERVAL_MS
          )
            void flushCheckpoint().catch(() => undefined);
        }, CHECKPOINT_INTERVAL_MS);
        const deadline = modelCallDeadline(
          heartbeat.signal,
          this.#modelCallTimeoutMs,
        );
        const modelSpan = this.#aiTracer.startSpan('ai.model', {
          runId: claim.runId,
          stepId: claim.stepId,
          attemptId,
          model: run.modelId,
          provider: initial.provider,
          status: 'started',
        });
        let iterator: AsyncIterator<ModelEvent> | undefined;
        let engineError: unknown;
        let engineFailed = false;
        let cleanupError: unknown;
        let cleanupFailed = false;
        try {
          await actorScope.run(async (actor) => {
            try {
              iterator = this.options.gateway
                .generate({ ...modelInput, signal: deadline.signal })
                [Symbol.asyncIterator]();
            } catch {
              outcome = {
                finishReason: 'error',
                attemptOutcome: 'unknown',
                retryable: false,
                safeCode: 'AI_PROVIDER_UNAVAILABLE',
              };
              return;
            }
            while (true) {
              let next: IteratorResult<ModelEvent>;
              try {
                next = await iterator.next();
              } catch (error) {
                if (checkpointError !== undefined) throw checkpointError;
                if (heartbeat.signal.aborted) {
                  const claimLost =
                    heartbeat.signal.reason instanceof Error &&
                    heartbeat.signal.reason.message === 'AI step claim lost';
                  if (
                    (cancelRequested || claimLost) &&
                    (outcome?.attemptOutcome === 'succeeded' ||
                      outcome?.attemptOutcome === 'failed')
                  )
                    break;
                  throw heartbeat.signal.reason;
                }
                if (deadline.timedOut) {
                  outcome = {
                    finishReason: 'error',
                    attemptOutcome: 'unknown',
                    retryable: false,
                    safeCode: 'AI_PROVIDER_UNAVAILABLE',
                  };
                  break;
                }
                void error;
                outcome = {
                  finishReason: 'error',
                  attemptOutcome: 'unknown',
                  retryable: false,
                  safeCode: 'AI_PROVIDER_UNAVAILABLE',
                };
                break;
              }
              if (next.done) break;
              const event = next.value;
              if (deletionFenceObserved) {
                if (event.type === 'usage') {
                  usage = event.usage;
                  attemptCost = event.costUsd;
                  retainUsage(attemptId, usage, attemptCost);
                } else if (event.type === 'outcome') {
                  outcome = event.outcome;
                  retainOutcome(attemptId, outcome, usage, attemptCost);
                  break;
                }
                continue;
              }
              const claimLost =
                heartbeat.signal.reason instanceof Error &&
                heartbeat.signal.reason.message === 'AI step claim lost';
              if (heartbeat.signal.aborted && (cancelRequested || claimLost)) {
                if (event.type === 'usage') {
                  usage = event.usage;
                  attemptCost = event.costUsd;
                  retainUsage(attemptId, usage, attemptCost);
                } else if (event.type === 'outcome') {
                  outcome = event.outcome;
                  retainOutcome(attemptId, outcome, usage, attemptCost);
                  break;
                }
                continue;
              }
              heartbeat.throwIfAborted();
              if (event.type === 'metadata' && event.generationId) {
                await this.options.database.withTenant(
                  { orgId: claim.orgId, userId: claim.userId },
                  (tx) =>
                    this.options.attempts.metadata(tx, claim, {
                      attemptId,
                      generationId: event.generationId!,
                      ...(event.provider ? { provider: event.provider } : {}),
                    }),
                );
              } else if (event.type === 'reasoning-start') {
                if (event.attemptId !== attemptId) continue;
                if (streamFramingAvailable && !uiStepStarted) {
                  uiStepStarted =
                    (await publishBeforeDeletion(() =>
                      this.#publish(claim, {
                        version: 1,
                        runId: claim.runId,
                        type: 'start-step',
                      }),
                    )) === 'written';
                  if (!uiStepStarted) {
                    streamFramingAvailable = false;
                    streamSnapshotRequired = true;
                  }
                }
                if (streamFramingAvailable) {
                  const published = await publishBeforeDeletion(() =>
                    this.#publish(claim, {
                      version: 2,
                      runId: claim.runId,
                      type: 'reasoning-start',
                      id: attemptId,
                    }),
                  );
                  if (published !== 'written') {
                    streamFramingAvailable = false;
                    streamSnapshotRequired = true;
                  }
                }
              } else if (event.type === 'reasoning-summary-delta') {
                if (event.attemptId !== attemptId) continue;
                if (streamFramingAvailable) {
                  const published = await publishBeforeDeletion(() =>
                    this.#publishCursor(claim, {
                      version: 2,
                      runId: claim.runId,
                      type: 'reasoning-delta',
                      id: attemptId,
                      delta: event.text,
                    }),
                  );
                  if (
                    published?.status === 'written' &&
                    published.eventId &&
                    published.generation !== undefined
                  ) {
                    checkpointStreamEventId = published.eventId;
                    checkpointStreamGeneration = published.generation;
                  } else {
                    streamFramingAvailable = false;
                    streamSnapshotRequired = true;
                  }
                }
                attemptReasoningSummary += event.text;
                const deltaBytes = Buffer.byteLength(event.text, 'utf8');
                checkpointBytes += deltaBytes;
                dirtyBytes += deltaBytes;
                checkpointRevision++;
                checkpointDirty = true;
                if (
                  checkpointBytes >= CHECKPOINT_BYTES ||
                  Date.now() - lastCheckpoint >= CHECKPOINT_INTERVAL_MS
                )
                  await flushCheckpoint();
              } else if (event.type === 'reasoning-end') {
                if (event.attemptId !== attemptId) continue;
                if (streamFramingAvailable) {
                  const published = await publishBeforeDeletion(() =>
                    this.#publishCursor(claim, {
                      version: 2,
                      runId: claim.runId,
                      type: 'reasoning-end',
                      id: attemptId,
                      durationMs: event.durationMs,
                    }),
                  );
                  if (
                    published?.status === 'written' &&
                    published.eventId &&
                    published.generation !== undefined
                  ) {
                    checkpointStreamEventId = published.eventId;
                    checkpointStreamGeneration = published.generation;
                  } else {
                    streamFramingAvailable = false;
                    streamSnapshotRequired = true;
                  }
                }
                attemptReasoningDurationMs = event.durationMs;
                checkpointRevision++;
                checkpointDirty = true;
                if (
                  checkpointBytes >= CHECKPOINT_BYTES ||
                  Date.now() - lastCheckpoint >= CHECKPOINT_INTERVAL_MS
                )
                  await flushCheckpoint();
              } else if (event.type === 'text') {
                await appendCitationParsedText(event.text);
              } else if (event.type === 'tool-proposal') {
                attemptProposals.push(event);
              } else if (event.type === 'usage') {
                usage = event.usage;
                attemptCost = event.costUsd;
                retainUsage(attemptId, usage, attemptCost);
              } else if (event.type === 'outcome') {
                outcome = event.outcome;
                retainOutcome(attemptId, outcome, usage, attemptCost);
              }
            }
            void actor;
          });
        } catch (error) {
          engineError = error;
          engineFailed = true;
          throw error;
        } finally {
          clearInterval(checkpointTimer);
          if (engineFailed) deadline.abort(engineError);
          else if (heartbeat.signal.aborted)
            deadline.abort(heartbeat.signal.reason);
          deadline.stop();
          try {
            if (iterator?.return) await iterator.return();
          } catch (returnError) {
            if (!engineFailed && !deadline.timedOut) {
              cleanupFailed = true;
              cleanupError = returnError;
            }
          }
          try {
            if (engineFailed) {
              if (checkpointOwner) await checkpointOwner;
            } else {
              await flushCheckpoint();
            }
          } catch (checkpointCleanupError) {
            if (!engineFailed && !cleanupFailed) {
              cleanupFailed = true;
              cleanupError = checkpointCleanupError;
            }
          }
          modelSpan.setAttribute(
            'status',
            outcome?.attemptOutcome === 'succeeded' ? 'succeeded' : 'failed',
          );
          if (outcome?.safeCode)
            modelSpan.setAttribute('safeCode', outcome.safeCode);
          modelSpan.end();
          await accountLateOutcome({
            attemptId,
            outcome,
            usage: outcome?.usage ?? usage,
            costUsd: outcome?.costUsd ?? attemptCost,
          });
        }
        await accountLateOutcome({
          attemptId,
          outcome,
          usage: outcome?.usage ?? usage,
          costUsd: outcome?.costUsd ?? attemptCost,
        });
        if (deletionFenceObserved) {
          const attemptOutcome = outcome?.attemptOutcome;
          const cancellationUsage = outcome?.usage ?? usage;
          const cancellationCost = outcome?.costUsd ?? attemptCost;
          const cancellation =
            await this.options.coordinator.commitCancellation(job, claim, {
              text: '',
              ...(attemptOutcome === 'succeeded' || attemptOutcome === 'failed'
                ? {
                    settlement: {
                      attemptId,
                      outcome: attemptOutcome,
                      ...(cancellationUsage
                        ? { usage: cancellationUsage }
                        : {}),
                      ...(cancellationCost !== undefined
                        ? { costUsd: cancellationCost }
                        : {}),
                    },
                  }
                : attemptReserved
                  ? { attemptId }
                  : {}),
            });
          if (cancellation === 'committed') {
            await heartbeat.stop();
            setStepSpanStatus('cancelled');
            setRunSpanStatus('cancelled');
            return { kind: 'done' };
          }
          throw new Error('AI step claim lost');
        }
        if (cleanupFailed) throw cleanupError;
        await appendCitationParsedText('', true);
        finalOutcome = outcome;
        text = attemptText;
        citations = attemptCitations;
        proposals = attemptProposals;
        settledUsage = outcome?.usage ?? usage;
        costUsd = outcome?.costUsd ?? attemptCost;
        if (!outcome) {
          finalOutcome = {
            finishReason: 'error',
            attemptOutcome: 'unknown',
            retryable: false,
            safeCode: 'AI_INTERNAL',
          };
        }
        const currentOutcome = finalOutcome;
        if (!currentOutcome) throw new Error('AI model outcome unavailable');
        if (
          (currentOutcome.attemptOutcome === 'failed' ||
            currentOutcome.attemptOutcome === 'unknown') &&
          currentOutcome.retryable &&
          ordinal < maxAttempts
        ) {
          if (textPartOpen) {
            const closed = await this.#publish(claim, {
              version: 1,
              runId: claim.runId,
              type: 'text-end',
              id: attemptId,
            });
            textPartOpen = false;
            if (closed === 'unavailable') {
              streamFramingAvailable = false;
              streamSnapshotRequired = true;
            }
          }
          await this.options.database.withTenant(
            { orgId: claim.orgId, userId: claim.userId },
            (tx) =>
              this.options.attempts.settle(tx, claim, {
                attemptId,
                outcome:
                  currentOutcome.attemptOutcome === 'unknown'
                    ? 'unknown'
                    : 'failed',
                ...(settledUsage ? { usage: settledUsage } : {}),
                ...(costUsd !== undefined ? { costUsd } : {}),
              }),
          );
          attemptReserved = false;
          retainedKnownResult = undefined;
          await accountLateOutcome({
            attemptId,
            outcome: currentOutcome,
            usage: settledUsage,
            costUsd,
          });
          heartbeat.throwIfAborted();
          const reset = await this.#publish(claim, {
            version: 1,
            runId: claim.runId,
            type: 'reset-step',
          });
          uiStepStarted = false;
          if (reset === 'written' && streamMessageStarted) {
            streamFramingAvailable = true;
            streamSnapshotRequired = false;
          } else {
            streamFramingAvailable = false;
            streamSnapshotRequired = true;
          }
          await delay(250, heartbeat.signal);
          continue;
        }
        if (uiStepStarted) {
          if (textPartOpen) {
            const closed = await this.#publish(claim, {
              version: 1,
              runId: claim.runId,
              type: 'text-end',
              id: attemptId,
            });
            textPartOpen = false;
            if (closed !== 'written') {
              streamFramingAvailable = false;
              streamSnapshotRequired = true;
            }
          }
          if (streamFramingAvailable) {
            const finished = await this.#publish(claim, {
              version: 1,
              runId: claim.runId,
              type: 'finish-step',
            });
            if (finished !== 'written') streamSnapshotRequired = true;
          }
          uiStepStarted = false;
        }
        break;
      }
      if (!finalOutcome) throw new Error('AI model outcome unavailable');
      let budgetExceeded = finalOutcome.safeCode === 'AI_BUDGET_EXCEEDED';
      const succeeded =
        finalOutcome.attemptOutcome === 'succeeded' && !budgetExceeded;
      const prepared =
        succeeded && proposals.length && !partialGeneration
          ? proposals.length >
            (initial.profile.maxToolProposalsPerGeneration ??
              DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION)
            ? null
            : prepareOperationProposals(
                proposals,
                this.options.registry,
                activeCapabilities,
                operationHistory,
              )
          : { operations: [], refusals: [] };
      const invalidProposals = prepared === null;
      const operationProposals = prepared?.operations ?? [];
      const refusedProposals = prepared?.refusals ?? [];
      const requiresApproval = operationProposals.some(
        (operation) => operation.approvalRequired,
      );
      const iterationLimit =
        run.modelIterations + 1 >= initial.profile.maxIterations;
      const continueLength =
        succeeded &&
        finalOutcome.finishReason === 'length' &&
        !proposals.length &&
        !initial.profile.reasoning &&
        !iterationLimit;
      await accountLateOutcome({
        attemptId,
        outcome: finalOutcome,
        usage: settledUsage,
        costUsd,
      });
      heartbeat.throwIfAborted();
      const unknown = finalOutcome.attemptOutcome === 'unknown';
      await accountLateOutcome({
        attemptId,
        outcome: finalOutcome,
        usage: settledUsage,
        costUsd,
      });
      heartbeat.throwIfAborted();
      if (unknown) {
        const settlement = await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) =>
            this.options.attempts.settle(tx, claim, {
              attemptId,
              outcome: 'unknown',
              ...(settledUsage ? { usage: settledUsage } : {}),
              ...(costUsd !== undefined ? { costUsd } : {}),
            }),
        );
        budgetExceeded ||= settlement.budgetExceeded;
      }
      if (unknown) attemptReserved = false;
      // A generation with only refused proposals is not terminal: the
      // refusals are stored results the model reads on the next generation.
      const terminal =
        invalidProposals ||
        (!continueLength &&
          operationProposals.length === 0 &&
          refusedProposals.length === 0);
      const requiresProposalValidation = operationProposals.some(
        (operation) =>
          this.options.registry.tool(operation.toolName)?.validateProposal !==
          undefined,
      );
      const commit: MutableStepCommit = {
        state: requiresApproval ? 'awaiting_approval' : 'committed',
        text,
        data: { outcome: finalOutcome.finishReason },
        advancement: 'generation',
        terminal,
        outcome:
          finalOutcome.attemptOutcome === 'succeeded' ? 'succeeded' : 'failed',
        ...(this.options.chatTitles
          ? {
              onCompleted: (tx: TenantSession, completedRun: RunRecord) =>
                completedRun.profileId === 'chat-title'
                  ? this.options
                      .chatTitles!.applyWithin(tx, completedRun.id)
                      .then(() => undefined)
                  : this.options.chatTitles!.scheduleWithin(tx, completedRun),
            }
          : {}),
        ...(partialGeneration
          ? { errorCode: partialErrorCode }
          : invalidProposals
            ? { errorCode: 'AI_INVALID_TOOL' as const }
            : initial.profile.reasoning &&
                finalOutcome.finishReason === 'length' &&
                budgetExceeded
              ? { errorCode: 'AI_BUDGET_EXCEEDED' as const }
              : initial.profile.reasoning &&
                  finalOutcome.finishReason === 'length'
                ? { errorCode: 'AI_OUTPUT_LIMIT' as const }
                : iterationLimit && finalOutcome.finishReason === 'length'
                  ? { errorCode: 'AI_ITERATION_LIMIT' as const }
                  : budgetExceeded
                    ? { errorCode: 'AI_BUDGET_EXCEEDED' as const }
                    : unknown || finalOutcome.attemptOutcome === 'failed'
                      ? {
                          errorCode:
                            finalOutcome.safeCode ?? 'AI_PROVIDER_UNAVAILABLE',
                        }
                      : {}),
        ...(operationProposals.length ? { operationProposals } : {}),
        ...(!unknown
          ? {
              attemptSettlement: {
                attemptId,
                outcome:
                  finalOutcome.attemptOutcome === 'succeeded'
                    ? 'succeeded'
                    : 'failed',
                ...(settledUsage ? { usage: settledUsage } : {}),
                ...(costUsd ? { costUsd } : {}),
              },
            }
          : {}),
      };
      const transactionWork = async (tx: TenantSession) => {
        if (citations.length > 0)
          await verifyAndPersistMessageCitations(tx, {
            runId: claim.runId,
            citations,
          });
        if (requiresProposalValidation) {
          // validateProposal is deliberately transaction-local: the hook sees
          // the same tenant snapshot as the commit, and its enriched/refused
          // outcome is settled before the coordinator persists operation rows.
          const validatedOperations: OperationProposal[] = [];
          await actorScope.run(async (actor) => {
            for (const operation of operationProposals) {
              const tool = this.options.registry.tool(operation.toolName);
              if (!tool?.validateProposal) {
                validatedOperations.push(operation);
                continue;
              }
              const validation = await tool.validateProposal(operation.args, {
                actor,
                runId: claim.runId,
                tenant: tx,
              });
              if (!validation.ok) {
                refusedProposals.push({
                  operation: { ...operation, approvalRequired: false },
                  result: { refused: validation.refusal },
                });
                continue;
              }
              if (validation.enrichedArgs === undefined) {
                validatedOperations.push(operation);
                continue;
              }
              validatedOperations.push({
                ...operation,
                args: validation.enrichedArgs,
                argsHash: hashOperationArgs(validation.enrichedArgs),
                snapshotHash: canonicalOperationHash({
                  toolId: operation.toolName,
                  toolVersion: operation.toolVersion,
                  args: validation.enrichedArgs,
                }),
              });
            }
          });
          operationProposals.length = 0;
          operationProposals.push(...validatedOperations);
          commit.state = operationProposals.some(
            (operation) => operation.approvalRequired,
          )
            ? 'awaiting_approval'
            : 'committed';
        }
        for (const refusal of refusedProposals) {
          // Every tool call keeps a stored result: a refused proposal
          // persists as a `failed` op in the same commit.
          const operation = await this.options.operations!.persist(
            tx,
            claim,
            refusal.operation,
          );
          if (
            !(await this.options.operations!.complete(tx, operation.id, {
              status: 'failed',
              result: refusal.result,
            }))
          )
            throw new Error('AI operation refusal receipt failed');
          await this.#appendToolAudit(tx, claim, operation.id, 'failed');
        }
      };
      if (
        citations.length > 0 ||
        refusedProposals.length > 0 ||
        requiresProposalValidation
      ) {
        commit.transactionTimeoutMs = 5_000;
        commit.transactionWork = transactionWork;
      }
      const committed = await this.options.coordinator.commit(
        job,
        claim,
        commit,
      );
      const completedOutcome = finalOutcome;
      if (committed === 'stale' && !unknown && completedOutcome)
        await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) =>
            this.options.attempts.settleDetached(tx, attemptId, {
              outcome:
                completedOutcome.attemptOutcome === 'succeeded'
                  ? 'succeeded'
                  : 'failed',
              ...(settledUsage?.inputTokens !== undefined
                ? { inputTokens: settledUsage.inputTokens }
                : {}),
              ...(settledUsage?.outputTokens !== undefined
                ? { outputTokens: settledUsage.outputTokens }
                : {}),
              ...(settledUsage?.cachedInputTokens !== undefined
                ? { cachedInputTokens: settledUsage.cachedInputTokens }
                : {}),
              ...(settledUsage?.reasoningOutputTokens !== undefined
                ? { reasoningOutputTokens: settledUsage.reasoningOutputTokens }
                : {}),
              ...(costUsd !== undefined ? { costUsd } : {}),
            }),
        );
      let committedRun:
        Awaited<ReturnType<AiRunRepository['find']>> | undefined;
      if (committed === 'committed') {
        await heartbeat.stop();
        committedRun = await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) => this.options.runs.find(tx, claim.runId),
        );
        if (committedRun)
          await this.#publishCommittedLifecycle(claim, committedRun);
        await this.#finishIfTerminal(claim, streamSnapshotRequired);
      }
      if (committedRun?.errorCode) {
        runSpan?.setAttribute('safeCode', committedRun.errorCode);
        stepSpan?.setAttribute('safeCode', committedRun.errorCode);
      }
      setStepSpanStatus(
        committed !== 'committed' || committedRun?.status === 'failed'
          ? 'failed'
          : committedRun?.status === 'cancelled'
            ? 'cancelled'
            : 'succeeded',
      );
      setRunSpanStatus(
        committed !== 'committed'
          ? 'failed'
          : committedRun?.status === 'completed'
            ? 'succeeded'
            : committedRun?.status === 'failed'
              ? 'failed'
              : committedRun?.status === 'cancelled'
                ? 'cancelled'
                : 'continued',
      );
      return { kind: 'done' };
    } catch (error) {
      const claimLost =
        heartbeat.signal.reason instanceof Error &&
        heartbeat.signal.reason.message === 'AI step claim lost';
      const confirmedAbort =
        heartbeat.signal.aborted &&
        error === heartbeat.signal.reason &&
        (cancelRequested || claimLost);
      if (!confirmedAbort) {
        if (cancelRequested) {
          setStepSpanStatus('cancelled');
          setRunSpanStatus('cancelled');
        } else {
          setStepSpanStatus('failed');
          setRunSpanStatus('failed');
        }
        throw error;
      }
      const retained = retainedKnownResult;
      if (retained && !lateSettledAttempts.has(retained.attemptId)) {
        if (cancelRequested) {
          lateCancellationSettlement = retained;
        } else {
          await this.options.database.withTenant(
            { orgId: claim.orgId, userId: claim.userId },
            (tx) =>
              this.options.attempts.settleDetached(tx, retained.attemptId, {
                outcome: retained.outcome,
                ...(retained.usage?.inputTokens !== undefined
                  ? { inputTokens: retained.usage.inputTokens }
                  : {}),
                ...(retained.usage?.outputTokens !== undefined
                  ? { outputTokens: retained.usage.outputTokens }
                  : {}),
                ...(retained.usage?.cachedInputTokens !== undefined
                  ? { cachedInputTokens: retained.usage.cachedInputTokens }
                  : {}),
                ...(retained.usage?.reasoningOutputTokens !== undefined
                  ? {
                      reasoningOutputTokens:
                        retained.usage.reasoningOutputTokens,
                    }
                  : {}),
                ...(retained.costUsd !== undefined
                  ? { costUsd: retained.costUsd }
                  : {}),
              }),
          );
        }
        lateSettledAttempts.add(retained.attemptId);
      }
      if (!cancelRequested) {
        setStepSpanStatus('failed');
        setRunSpanStatus('failed');
        throw error;
      }
      setStepSpanStatus('cancelled');
      setRunSpanStatus('cancelled');
      const result = await this.options.coordinator.commitCancellation(
        job,
        claim,
        {
          text: activeAttemptText || text,
          ...(lateCancellationSettlement
            ? { settlement: lateCancellationSettlement }
            : attemptReserved && attemptId
              ? { attemptId }
              : {}),
        },
      );
      const lateSettlement = retained;
      if (result === 'stale' && lateSettlement)
        await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          (tx) =>
            this.options.attempts.settleDetached(tx, lateSettlement.attemptId, {
              outcome: lateSettlement.outcome,
              ...(lateSettlement.usage?.inputTokens !== undefined
                ? {
                    inputTokens: lateSettlement.usage.inputTokens,
                  }
                : {}),
              ...(lateSettlement.usage?.outputTokens !== undefined
                ? {
                    outputTokens: lateSettlement.usage.outputTokens,
                  }
                : {}),
              ...(lateSettlement.usage?.cachedInputTokens !== undefined
                ? {
                    cachedInputTokens: lateSettlement.usage.cachedInputTokens,
                  }
                : {}),
              ...(lateSettlement.usage?.reasoningOutputTokens !== undefined
                ? {
                    reasoningOutputTokens:
                      lateSettlement.usage.reasoningOutputTokens,
                  }
                : {}),
              ...(lateSettlement.costUsd !== undefined
                ? { costUsd: lateSettlement.costUsd }
                : {}),
            }),
        );
      if (result === 'committed') {
        await heartbeat.stop();
        await this.#finishIfTerminal(claim, streamSnapshotRequired);
      }
      return { kind: 'done' };
    } finally {
      if (stepSpan) {
        if (stepSpanStatus === 'started') setStepSpanStatus('failed');
        stepSpan.end();
      }
      if (runSpan) {
        if (runSpanStatus === 'started') setRunSpanStatus('failed');
        runSpan.end();
      }
      await heartbeat.stop();
      await unsubscribeCancel?.();
      unbindCancelContext?.();
    }
  }

  async #loadAndAuthorize(claim: StepClaim) {
    return this.options.database.withTenant(
      { orgId: claim.orgId, userId: claim.userId },
      async (tx) => {
        const run = await this.options.runs.find(tx, claim.runId);
        if (!run) {
          // F6 §9: the run is invisible to the initiator's claim — project
          // access loss. The definer verifies the claim coordinates against
          // the locked rows, fails this step + the run AI_ACCESS_REVOKED,
          // settles every outstanding op and notifies the bound chats. A
          // refused probe (absent run, stale coords, already terminal) maps
          // to the same null as a lost claim.
          await this.options.steps.finalizeAccessLoss(tx, claim);
          return null;
        }
        if (!(await this.options.steps.lockClaim(tx, claim))) return null;
        if (
          run.profileId === 'chat-title' &&
          (!this.options.chatTitles ||
            !(await this.options.chatTitles.isCurrentRun(tx, run.id)))
        )
          throw new ToolPolicyOutcome('AI_ACCESS_REVOKED');
        const snapshot = record(run.resolvedConfig);
        const profile = record(
          snapshot.profileSnapshot,
        ) as unknown as RunProfile;
        validateSnapshot(profile, run.modelId);
        const resolvedProfileBase = {
          ...profile,
          tokenBudget: run.inputBudgetTokens + run.outputBudgetTokens,
          maxOutputTokens: run.outputBudgetTokens,
          maxToolProposalsPerGeneration:
            profile.maxToolProposalsPerGeneration ??
            DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION,
        };
        const facts = await this.options.facts.read(tx, {
          orgId: claim.orgId,
          userId: claim.userId,
          runId: run.id,
        });
        if (!facts) throw new ToolPolicyOutcome('AI_ACCESS_REVOKED');
        const currentProfile = this.options.registry.profile(run.profileId);
        if (!currentProfile) throw new ToolPolicyOutcome('AI_ACCESS_REVOKED');
        const currentProfileCapabilities = profile.capabilities.filter(
          (capability) => currentProfile.capabilities.includes(capability),
        );
        // F11 S5: the execution path re-derives capabilities on every step,
        // so the feature gate must hold here exactly as it does at run start —
        // otherwise a capability stripped for the initiating user at creation
        // is silently regained the moment the first step executes.
        const effectiveCapabilities: string[] = [];
        for (const capability of currentProfileCapabilities) {
          if (!(capability in FEATURE_GATED_CAPABILITIES)) {
            effectiveCapabilities.push(capability);
            continue;
          }
          const availability = this.options.featureAvailability;
          const available =
            availability != null &&
            (await availability.isAvailableForUser(
              capability,
              {
                userId: facts.initiatingUserId,
                orgId: facts.orgId,
              },
              tx,
            ));
          if (available) effectiveCapabilities.push(capability);
        }
        const composedInstructions = composeInstructionsForCapabilities(
          profile.instructions,
          effectiveCapabilities,
        );
        const resolvedProfile = composedInstructions
          ? { ...resolvedProfileBase, instructions: composedInstructions }
          : resolvedProfileBase;
        const decision = await this.options.authorization.authorize(
          tx,
          facts,
          {
            profileId: run.profileId,
            capabilities: effectiveCapabilities,
          },
          'resume',
        );
        if (!decision.allowed) throw new ToolPolicyOutcome('AI_ACCESS_REVOKED');
        const actorScope = this.options.authorization.workerActorScope(
          tx,
          facts,
        );
        return {
          run,
          profile: resolvedProfile,
          actorScope,
          activeCapabilities: decision.capabilities,
          provider:
            typeof snapshot.provider === 'string' ? snapshot.provider : '',
        };
      },
    );
  }

  async #failRevokedResume(
    job: JobEnvelope,
    claim: StepClaim,
    heartbeat: ReturnType<typeof claimHeartbeat>,
    streamSnapshotRequired: boolean,
  ): Promise<void> {
    const committed = await this.options.coordinator.commit(job, claim, {
      state: 'committed',
      text: '',
      data: {
        errorCode: 'AI_ACCESS_REVOKED',
      },
      advancement: 'continuation',
      terminal: true,
      outcome: 'failed',
      errorCode: 'AI_ACCESS_REVOKED',
      transactionTimeoutMs: 5_000,
      transactionWork: async (tx: TenantSession) => {
        if (!this.options.operations) return;
        const outstanding =
          await this.options.operations.pendingFromPreviousStep(tx, claim);
        for (const operation of outstanding) {
          switch (operation.status) {
            case 'approved':
              if (
                !(await this.options.operations.rejectApprovedForAccessLoss(
                  tx,
                  operation.id,
                ))
              )
                throw new Error('AI operation access-loss update failed');
              break;
            case 'awaiting_approval':
              if (
                !(await this.options.operations.rejectApprovalForAccessLoss(
                  tx,
                  {
                    runId: operation.runId,
                    operationId: operation.id,
                    snapshotHash: operation.snapshotHash,
                    initiatorUserId: claim.userId,
                  },
                ))
              )
                throw new Error('AI operation access-loss update failed');
              break;
            case 'pending':
              if (
                !(await this.options.operations.failPendingForAccessLoss(
                  tx,
                  operation.id,
                ))
              )
                throw new Error('AI operation access-loss update failed');
              break;
            default:
              throw new Error('AI operation access-loss state is invalid');
          }
          await this.#appendToolAudit(tx, claim, operation.id, 'failed');
        }
      },
    });
    if (committed === 'committed') {
      await heartbeat.stop();
      await this.#finishIfTerminal(claim, streamSnapshotRequired);
    }
  }

  async #publish(
    claim: StepClaim,
    event: RunStreamEvent,
  ): Promise<'written' | 'unavailable'> {
    return (await this.#publishCursor(claim, event)).status;
  }

  async #publishCursor(
    claim: StepClaim,
    event: RunStreamEvent,
  ): Promise<{
    readonly status: 'written' | 'unavailable';
    readonly eventId?: string;
    readonly generation?: number;
  }> {
    const result = await this.options.streams?.publishWithCursor(claim, event);
    if (result?.status === 'stale')
      throw new StaleStreamOwnershipError(event.type);
    return result?.status === 'written'
      ? {
          status: 'written',
          ...(result.eventId ? { eventId: result.eventId } : {}),
          ...(result.generation !== undefined
            ? { generation: result.generation }
            : {}),
        }
      : { status: 'unavailable' };
  }

  async #publishCommittedLifecycle(
    claim: StepClaim,
    run: RunRecord,
    operationIds: readonly string[] = [],
    extraEvents: readonly RunStreamEvent[] = [],
  ): Promise<void> {
    if (!this.options.streams) return;
    if (run.status === 'queued' || run.status === 'cancelling') return;
    const pausedChatId =
      run.status === 'awaiting_approval'
        ? pausedRunChatId(run.resolvedConfig)
        : null;
    const { operations, chatTitle } = this.options.operations
      ? await this.options.database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          async (tx) => {
            const ops = await this.options.operations!.forRun(tx, {
              runId: claim.runId,
              throughSequence: claim.sequence + 1,
            });
            let title: string | null = null;
            if (pausedChatId) {
              const { client } = requireSession(tx);
              if (
                ops.some((operation) => operation.toolName === 'rename_chat')
              ) {
                const row = await client.query<{ title: string }>(
                  'SELECT title FROM app.chats WHERE id=$1',
                  [pausedChatId],
                );
                title = row.rows[0]?.title ?? null;
              }
              // §6.5: a pause invalidates the chat view — the notify fires at
              // this read transaction's commit, after the pause committed.
              await client.query(`SELECT pg_notify('lexon_chat_title', $1)`, [
                JSON.stringify({
                  orgId: claim.orgId,
                  chatId: pausedChatId,
                }),
              ]);
            }
            return { operations: ops, chatTitle: title };
          },
        )
      : { operations: [], chatTitle: null };
    const reference = {
      runId: claim.runId,
      orgId: claim.orgId,
      userId: claim.userId,
      stepId: claim.stepId,
      sequence: claim.sequence,
      expectedVersion: claim.expectedVersion,
      fence: claim.fence,
      committedRunVersion: run.runVersion,
      committedStatus: run.status,
    };
    const terminal = ['completed', 'failed', 'cancelled'].includes(run.status);
    // §9 + the F3/F4 32-event writer bound: the durable lifecycle spine (run
    // status, every op status, pending decision panels) publishes ahead of
    // the tool-* replay frames. With ~3 replay frames per op the batch outgrew
    // the bound, so publication slices into ordered chunks — and a bounded
    // partial write always lands the authoritative op states first, which is
    // exactly the partial state consumers resync from.
    const lifecycle: RunStreamEvent[] = terminal
      ? []
      : [
          {
            version: 1,
            runId: claim.runId,
            type: 'status',
            status: run.status,
          },
        ];
    const replay: RunStreamEvent[] = [];
    for (const operation of operations.filter(
      (entry) =>
        entry.toolName !== DOCUMENT_WAIT_TOOL_NAME &&
        (entry.stepId === claim.stepId || operationIds.includes(entry.id)),
    )) {
      const wireStatus: OperationStatus =
        operation.status === 'succeeded' ? 'completed' : operation.status;
      lifecycle.push({
        version: 1,
        runId: claim.runId,
        type: 'operation-status',
        operationId: operation.id,
        status: wireStatus,
      });
      // §9: rows render from tool-* events bound to the operation; the stored
      // decision is replayed identically for decided ops.
      const args =
        operation.args !== null &&
        typeof operation.args === 'object' &&
        !Array.isArray(operation.args)
          ? (operation.args as Record<string, unknown>)
          : {};
      const summary = {
        operationId: operation.id,
        kind: operation.kind,
        status: wireStatus,
        approvalRequired: operation.approvalRequired,
        snapshotHash: operation.snapshotHash,
        expiresAt: operation.expiresAt
          ? operation.expiresAt.toISOString()
          : null,
        decidedAt: operation.decidedAt
          ? operation.decidedAt.toISOString()
          : null,
        toolName: operation.toolName,
        input: args,
        ...(operation.toolName === 'rename_chat' && chatTitle !== null
          ? { display: { currentTitle: chatTitle } }
          : {}),
        ...(operation.result !== null && operation.result !== undefined
          ? { output: operation.result }
          : {}),
      };
      if (operation.status === 'awaiting_approval')
        lifecycle.push(
          ...capRequiredEvent(
            operation.kind === 'question'
              ? {
                  version: 1,
                  runId: claim.runId,
                  type: 'question-required',
                  operationId: operation.id,
                  kind: 'question' as const,
                  operation: {
                    ...summary,
                    kind: 'question' as const,
                  },
                }
              : {
                  version: 1,
                  runId: claim.runId,
                  type: 'approval-required',
                  operationId: operation.id,
                  kind: 'approval' as const,
                  operation: {
                    ...summary,
                    kind: 'approval' as const,
                  },
                },
          ),
        );
      replay.push({
        version: 1,
        runId: claim.runId,
        type: 'tool-input-available',
        toolCallId: operation.id,
        toolName: operation.toolName,
        operationId: operation.id,
        input: args,
      });
      if (
        operation.status === 'succeeded' ||
        operation.status === 'failed' ||
        operation.status === 'outcome_unknown' ||
        operation.status === 'answered'
      )
        replay.push({
          version: 1,
          runId: claim.runId,
          type: 'tool-output-available',
          toolCallId: operation.id,
          operationId: operation.id,
          output: sanitizeDocumentToolOutputForClient(
            operation.toolName,
            operation.result ?? null,
          ),
        });
      if (
        operation.status === 'rejected' ||
        operation.status === 'dismissed' ||
        operation.status === 'expired'
      )
        replay.push({
          version: 1,
          runId: claim.runId,
          type: 'tool-output-denied',
          toolCallId: operation.id,
        });
    }
    const safeCode = RunErrorCodeSchema.safeParse(run.errorCode);
    if (!terminal && safeCode.success)
      lifecycle.push({
        version: 1,
        runId: claim.runId,
        type: 'error',
        code: safeCode.data,
      });
    const events = [...lifecycle, ...extraEvents, ...replay];
    for (
      let start = 0;
      start < events.length;
      start += MAX_COMMITTED_EVENTS_PER_PUBLICATION
    ) {
      const published = await this.options.streams.publishCommitted(
        reference,
        events.slice(start, start + MAX_COMMITTED_EVENTS_PER_PUBLICATION),
      );
      // A stale or deadline-bound chunk ends the batch: later chunks share the
      // same lineage and deadline, and the committed prefix is recoverable.
      if (published !== 'written') break;
    }
  }

  async #appendToolAudit(
    tx: TenantSession,
    claim: StepClaim,
    operationId: string,
    status: 'completed' | 'failed',
  ): Promise<void> {
    const run = await this.options.runs.find(tx, claim.runId);
    const provider =
      run?.resolvedConfig && typeof run.resolvedConfig === 'object'
        ? (run.resolvedConfig as Record<string, unknown>).provider
        : undefined;
    if (!run || typeof provider !== 'string')
      throw new Error('AI tool audit metadata unavailable');
    await this.#audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type: 'chat.tool_operation.v1',
      occurredAt: new Date().toISOString(),
      outcome: status === 'completed' ? 'success' : 'failure',
      orgId: claim.orgId,
      actorUserId: claim.userId,
      metadata: {
        runId: claim.runId,
        stepId: claim.stepId,
        operationId,
        model: run.modelId,
        provider,
        status,
      },
    });
  }

  async #finishIfTerminal(
    claim: StepClaim,
    resetToSnapshot = false,
  ): Promise<void> {
    const durableRun = await this.options.database.withTenant(
      { orgId: claim.orgId, userId: claim.userId },
      (tx) => this.options.runs.find(tx, claim.runId),
    );
    // durableRun===null is the F6 access-loss shape: the definer-side
    // terminal proof inside authorizeTerminal decides whether the finish
    // may write, so the attempt is a safe no-op for a genuinely absent or
    // still-live run.
    if (
      durableRun === null ||
      durableRun.status === 'completed' ||
      durableRun.status === 'failed' ||
      durableRun.status === 'cancelled'
    )
      await this.options.streams?.finish(
        claim,
        {
          version: 1,
          runId: claim.runId,
          type: 'finish',
        },
        resetToSnapshot ? { resetToSnapshot: true } : undefined,
      );
  }
}

/** A proposal refused by the pause rules; it still persists as a `failed`
 * op carrying the safe result so no tool call is dropped. */
export interface RefusedOperationProposal {
  readonly operation: OperationProposal;
  readonly result: JsonValue;
}

export interface PreparedOperationProposals {
  readonly operations: OperationProposal[];
  readonly refusals: RefusedOperationProposal[];
}

/**
 * Builds operation proposals for a generation's tool calls. Returns null
 * when any proposal fails the closed-world checks (unknown tool, missing
 * capability, oversized input, schema-invalid input) — the caller maps that
 * to AI_INVALID_TOOL. Validated proposals can still be refused by the pause
 * rules: at most one pause-required op may enter `awaiting_approval` per
 * generation (one-pause fires first for same-generation extras), and a
 * tool's `maxPerRun` counts every proposal by tool name — prior ops plus
 * same-generation calls. Refusals keep their `failed` stored result.
 */
export function prepareOperationProposals(
  proposals: readonly Extract<ModelEvent, { type: 'tool-proposal' }>[],
  registry: RunRegistry,
  capabilities: readonly string[],
  priorOperations: readonly Pick<OperationRecord, 'toolName'>[] = [],
): PreparedOperationProposals | null {
  const operations: OperationProposal[] = [];
  const refusals: RefusedOperationProposal[] = [];
  const proposalCounts = new Map<string, number>();
  for (const prior of priorOperations)
    proposalCounts.set(
      prior.toolName,
      (proposalCounts.get(prior.toolName) ?? 0) + 1,
    );
  let pauseConsumed = false;
  for (const [callOccurrence, proposal] of proposals.entries()) {
    const tool = registry.tool(proposal.toolName);
    if (
      !tool ||
      (tool.kind === 'write' && tool.idempotency.mode !== 'transactional') ||
      tool.capabilities.some((capability) => !capabilities.includes(capability))
    )
      return null;
    let inputBytes: number;
    try {
      inputBytes = jsonbTextBytes(proposal.input);
    } catch {
      return null;
    }
    if (inputBytes > (tool.maxInputBytes ?? 16_384)) return null;
    const parsed = tool.inputSchema.safeParse(proposal.input);
    if (!parsed.success) return null;
    let operation: OperationProposal;
    try {
      operation = {
        callOccurrence,
        toolName: tool.id,
        toolVersion: tool.version,
        mode: tool.kind === 'read' ? 'read' : 'transactional',
        args: parsed.data,
        argsHash: hashOperationArgs(parsed.data),
        snapshotHash: canonicalOperationHash({
          toolId: tool.id,
          toolVersion: tool.version,
          args: parsed.data,
        }),
        approvalRequired: tool.pauseKind !== null,
        kind: tool.pauseKind ?? 'approval',
      };
    } catch {
      return null;
    }
    const priorCount = proposalCounts.get(tool.id) ?? 0;
    proposalCounts.set(tool.id, priorCount + 1);
    if (tool.pauseKind !== null && pauseConsumed) {
      refusals.push({
        operation: { ...operation, approvalRequired: false },
        result: { refused: 'one_decision_at_a_time' },
      });
      continue;
    }
    if (tool.maxPerRun !== undefined && priorCount >= tool.maxPerRun) {
      refusals.push({
        operation: { ...operation, approvalRequired: false },
        result: {
          refused: tool.maxPerRunRefusal?.refused ?? 'question_limit',
          maxPerRun: tool.maxPerRun,
          ...(tool.maxPerRunRefusal?.message !== undefined
            ? { message: tool.maxPerRunRefusal.message }
            : {}),
        },
      });
      continue;
    }
    if (tool.pauseKind !== null) pauseConsumed = true;
    operations.push(operation);
  }
  return { operations, refusals };
}

function compactAdvertisedSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactAdvertisedSchema);
  if (value === null || typeof value !== 'object') return value;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(input)) {
    if (key === '$schema') continue;
    if (key === 'pattern' && input.format === 'uuid') continue;
    output[key] = compactAdvertisedSchema(item);
  }
  return output;
}

export function permittedToolSchemas(
  registry: RunRegistry,
  capabilities: readonly string[],
): Record<string, import('../../infrastructure/ai/index.js').JsonValue> {
  const allowed = new Set(capabilities);
  const schemas: Record<
    string,
    import('../../infrastructure/ai/index.js').JsonValue
  > = {};
  for (const tool of registry.tools()) {
    if (
      tool.capabilities.some((capability) => !allowed.has(capability)) ||
      (tool.kind === 'write' && tool.idempotency.mode !== 'transactional')
    )
      continue;
    schemas[tool.id] = z.toJSONSchema(tool.inputSchema, {
      io: 'input',
    }) as import('../../infrastructure/ai/index.js').JsonValue;
  }
  if (!('edit_document' in schemas)) return schemas;
  for (const [id, schema] of Object.entries(schemas))
    schemas[id] = compactAdvertisedSchema(
      schema,
    ) as import('../../infrastructure/ai/index.js').JsonValue;
  return schemas;
}

function partialBriefProfile(profile: RunProfile): RunProfile {
  const instruction =
    'You are at the run budget limit. Do not call tools. Return exactly one final structured brief now, explicitly marked incomplete, naming what was not finished and using only evidence already gathered.';
  const instructions = profile.instructions
    ? {
        ...profile.instructions,
        text: `${profile.instructions.text}\n\n${instruction}`,
      }
    : undefined;
  return {
    ...profile,
    maxOutputTokens: Math.min(profile.maxOutputTokens, 1024),
    ...(instructions ? { instructions } : {}),
    ...(profile.reasoning
      ? {
          reasoning: {
            ...profile.reasoning,
            outputLimits: Object.fromEntries(
              Object.entries(profile.reasoning.outputLimits).map(
                ([effort, limit]) => [effort, Math.min(limit, 1024)],
              ),
            ),
          },
        }
      : {}),
  };
}

function validateContextPieces(
  pieces: unknown,
  budget: number,
): asserts pieces is ContextPiece[] {
  if (!Array.isArray(pieces)) throw new Error('Invalid AI context result');
  let bytes = 0;
  for (const piece of pieces) {
    if (
      !piece ||
      typeof piece !== 'object' ||
      typeof piece.label !== 'string' ||
      typeof piece.text !== 'string'
    )
      throw new Error('Invalid AI context result');
    bytes +=
      Buffer.byteLength(piece.label, 'utf8') +
      Buffer.byteLength(piece.text, 'utf8');
  }
  if (bytes > budget) throw new Error('AI context budget exceeded');
}

function skillKeysInput(resolvedConfig: unknown): readonly string[] {
  if (
    resolvedConfig === null ||
    typeof resolvedConfig !== 'object' ||
    Array.isArray(resolvedConfig)
  )
    return Object.freeze([]);
  const value = (resolvedConfig as Record<string, unknown>).skillKeys;
  if (!Array.isArray(value)) return Object.freeze([]);
  return Object.freeze(
    value.filter(
      (key): key is string =>
        typeof key === 'string' && SKILL_KEY_PATTERN.test(key),
    ),
  );
}

function wordContextInput(resolvedConfig: unknown): unknown {
  if (
    resolvedConfig === null ||
    typeof resolvedConfig !== 'object' ||
    Array.isArray(resolvedConfig)
  )
    return undefined;
  return (resolvedConfig as Record<string, unknown>).wordContext;
}

function workflowInput(resolvedConfig: unknown): string | undefined {
  if (
    resolvedConfig === null ||
    typeof resolvedConfig !== 'object' ||
    Array.isArray(resolvedConfig)
  )
    return undefined;
  const value = (resolvedConfig as Record<string, unknown>).workflowId;
  return typeof value === 'string' && z.uuid().safeParse(value).success
    ? value
    : undefined;
}

function composerDocumentUploadInputs(
  resolvedConfig: unknown,
): readonly ComposerDocumentUploadReference[] {
  if (
    resolvedConfig === null ||
    typeof resolvedConfig !== 'object' ||
    Array.isArray(resolvedConfig)
  )
    return Object.freeze([]);
  const value = (resolvedConfig as Record<string, unknown>).documentUploads;
  if (!Array.isArray(value)) return Object.freeze([]);
  const parsed = ComposerDocumentUploadsSchema.safeParse(value);
  return parsed.success ? Object.freeze(parsed.data) : Object.freeze([]);
}

function documentVersionInputs(resolvedConfig: unknown): readonly string[] {
  if (
    resolvedConfig === null ||
    typeof resolvedConfig !== 'object' ||
    Array.isArray(resolvedConfig)
  )
    return Object.freeze([]);
  const value = (resolvedConfig as Record<string, unknown>).documentVersionIds;
  if (!Array.isArray(value)) return Object.freeze([]);
  return Object.freeze(
    value.filter(
      (id): id is string =>
        typeof id === 'string' && z.uuid().safeParse(id).success,
    ),
  );
}

function validateSnapshot(profile: RunProfile, modelId: string): void {
  if (
    !profile ||
    typeof profile !== 'object' ||
    !Array.isArray(profile.allowedModels) ||
    !profile.allowedModels.includes(modelId) ||
    !Number.isSafeInteger(profile.maxAttemptsPerStep) ||
    !Number.isSafeInteger(profile.maxIterations) ||
    !Number.isSafeInteger(profile.tokenBudget) ||
    !Number.isSafeInteger(profile.maxOutputTokens) ||
    (profile.maxToolProposalsPerGeneration !== undefined &&
      (!Number.isSafeInteger(profile.maxToolProposalsPerGeneration) ||
        profile.maxToolProposalsPerGeneration < 1 ||
        profile.maxToolProposalsPerGeneration >
          MAX_TOOL_PROPOSALS_PER_GENERATION)) ||
    !profile.contextBudgets ||
    typeof profile.contextBudgets !== 'object' ||
    !Array.isArray(profile.capabilities)
  )
    throw new Error('AI profile snapshot invalid');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('AI run snapshot invalid');
  return value as Record<string, unknown>;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

function claimHeartbeat(
  coordinator: StepCoordinator,
  claim: StepClaim,
  parentSignal: AbortSignal,
): {
  signal: AbortSignal;
  abort: (reason: unknown) => void;
  throwIfAborted: () => void;
  stop: () => Promise<void>;
} {
  const controller = new AbortController();
  const relayAbort = () => controller.abort(parentSignal.reason);
  if (parentSignal.aborted) relayAbort();
  else parentSignal.addEventListener('abort', relayAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let renewal: Promise<void> | undefined;
  let stopped = false;
  let stopTask: Promise<void> | undefined;
  const interval = Math.max(
    1,
    Math.min(5000, Math.floor(coordinator.leaseDurationMs / 3)),
  );
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      renewal = (async () => {
        try {
          if (!(await coordinator.renew(claim)))
            controller.abort(new Error('AI step claim lost'));
        } catch (error) {
          controller.abort(error);
        }
        if (!controller.signal.aborted) schedule();
      })();
    }, interval);
  };
  schedule();
  return {
    signal: controller.signal,
    abort: (reason: unknown) => controller.abort(reason),
    throwIfAborted() {
      if (controller.signal.aborted) throw controller.signal.reason;
    },
    stop() {
      if (!stopTask) {
        stopped = true;
        if (timer) clearTimeout(timer);
        parentSignal.removeEventListener('abort', relayAbort);
        stopTask = Promise.resolve(renewal);
      }
      return stopTask;
    },
  };
}

class ModelCallTimeoutError extends Error {
  constructor() {
    super('Model call timed out');
    this.name = 'ModelCallTimeoutError';
  }
}

class StaleStreamOwnershipError extends Error {
  constructor(eventType: string) {
    super(`AI step claim lost during ${eventType}`);
    this.name = 'StaleStreamOwnershipError';
  }
}

function modelCallDeadline(
  parentSignal: AbortSignal,
  timeoutMs: number,
): {
  signal: AbortSignal;
  readonly timedOut: boolean;
  abort: (reason: unknown) => void;
  stop: () => void;
} {
  const controller = new AbortController();
  let didTimeOut = false;
  const forwardAbort = () => controller.abort(parentSignal.reason);
  if (parentSignal.aborted) forwardAbort();
  else parentSignal.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => {
    didTimeOut = true;
    controller.abort(new ModelCallTimeoutError());
  }, timeoutMs);
  return {
    signal: controller.signal,
    get timedOut() {
      return didTimeOut;
    },
    abort: (reason) => controller.abort(reason),
    stop() {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', forwardAbort);
    },
  };
}
