import type { Provider } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { RuntimeConfig } from '../config/runtime-config.js';
import {
  AiOperationRepository,
  AiRunRepository,
  AiStepRepository,
  OutboxRepository,
  RunActorFactsRepository,
  TenantDatabase,
} from '../infrastructure/db/index.js';
import {
  MODEL_GATEWAY,
  OpenRouterGenerationClient,
  type ModelGateway,
  TABULAR_STRUCTURED_MODEL_CALLER,
  type StructuredObjectModelCaller,
} from '../infrastructure/ai/index.js';
import { CancelSignals, RunStreams } from '../infrastructure/queue/index.js';
import { JobExecutor } from '../modules/platform/index.js';
import {
  cancelRunWithin,
  RunContinuationService,
  RunRegistry,
  StepCoordinator,
  StepExecutor,
} from '../modules/chat/index.js';
import {
  createDelegateSubagentTerminalHook,
  projectSubagentRunStreams,
} from '../modules/subagents/index.js';
import { RunAuthorizationService } from '../modules/identity-access/index.js';
import {
  AttemptService,
  UsageOpsWorker,
  UsageReconciliationService,
} from '../modules/usage/index.js';
import { ChatCleanupWorker } from '../modules/chat/chat-cleanup.worker.js';
import {
  RetentionSweepService,
  RetentionSweepWorker,
} from '../modules/lifecycle/index.js';
import { ChatTitleService } from '../modules/chat/chat-title.service.js';
import { AddinPurgeSweep } from '../modules/word-addin/addin-purge-sweep.js';
import {
  TabularExtractionWorker,
  TabularStructuredRowExtractor,
} from '../modules/tabular-review/index.js';
import { ReviewStreamPublisher } from '../modules/tabular-review/tabular-review-streams.js';
import { OperationExpirySweep } from '../modules/chat/expiry-sweep.js';
import { RunService } from '../modules/chat/run.service.js';
import {
  chatRunServiceProvider,
  editorPortProvider,
  subagentWebBudgetsProvider,
} from '../modules/chat/chat-runtime.providers.js';
import {
  createWebresearchAvailability,
  FeatureSettingsRepository,
} from '../modules/webresearch/index.js';
import {
  composeFeatureAvailability,
  createSkillsAvailability,
} from '../modules/skills/index.js';
import { createEditorAvailability } from '../modules/editor/index.js';
import { StepPermitManager } from '../infrastructure/queue/step-permits.js';
import { queueStepPermitPrefix } from '../infrastructure/queue/queue-producer.js';

export function aiWorkerProviders(
  config: Extract<RuntimeConfig, { runtime: 'ai-worker' }>,
): Provider[] {
  return [
    {
      provide: TabularExtractionWorker,
      inject: [TenantDatabase, TABULAR_STRUCTURED_MODEL_CALLER],
      useFactory: (db: TenantDatabase, caller: StructuredObjectModelCaller) => {
        const publisher = new ReviewStreamPublisher(
          config.valkey.streamsUrl,
          config.queuePrefix,
        );
        return new TabularExtractionWorker(
          db,
          new TabularStructuredRowExtractor(
            db,
            caller,
            undefined,
            undefined,
            publisher,
          ),
          publisher,
        );
      },
    },
    {
      provide: UsageReconciliationService,
      inject: [TenantDatabase],
      useFactory: (db: TenantDatabase) =>
        new UsageReconciliationService(
          db,
          config.ai.openRouterApiKey
            ? new OpenRouterGenerationClient(config.ai.openRouterApiKey)
            : null,
        ),
    },
    {
      provide: UsageOpsWorker,
      inject: [UsageReconciliationService, PinoLogger],
      useFactory: (
        reconciliation: UsageReconciliationService,
        logger: PinoLogger,
      ) => new UsageOpsWorker(reconciliation, logger),
    },
    {
      provide: RetentionSweepService,
      inject: [TenantDatabase, RunStreams],
      useFactory: (db: TenantDatabase, streams: RunStreams) =>
        new RetentionSweepService(db, config.queuePrefix, streams),
    },
    {
      provide: RetentionSweepWorker,
      inject: [RetentionSweepService, PinoLogger],
      useFactory: (sweep: RetentionSweepService, logger: PinoLogger) =>
        new RetentionSweepWorker(sweep, logger),
    },
    editorPortProvider(config),
    subagentWebBudgetsProvider(config),
    chatRunServiceProvider(config),
    {
      provide: ChatTitleService,
      inject: [TenantDatabase, RunService],
      useFactory: (db: TenantDatabase, runs: RunService) =>
        new ChatTitleService(db, runs),
    },
    {
      provide: CancelSignals,
      inject: [TenantDatabase, AiRunRepository],
      useFactory: (db: TenantDatabase, runs: AiRunRepository) =>
        new CancelSignals({
          url: config.valkey.streamsUrl,
          prefix: config.queuePrefix,
          databaseUrl: config.database.appUrl,
          database: db,
          runs,
        }),
    },
    {
      provide: RunStreams,
      inject: [TenantDatabase, AiRunRepository, AiStepRepository],
      useFactory: (
        db: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
      ) =>
        new RunStreams({
          url: config.valkey.streamsUrl,
          prefix: config.queuePrefix,
          authority: {
            authorizeActive: (claim) =>
              db.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamActiveProof(tx, claim),
              ),
            advanceStreamGeneration: (claim, observed) =>
              db.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.advanceStreamGeneration(tx, claim, observed),
                { timeoutMs: 500 },
              ),
            authorizeTerminal: (claim) =>
              db.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamTerminalProof(tx, claim),
              ),
            advanceTerminalStreamGeneration: (claim, observed) =>
              db.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) =>
                  steps.advanceTerminalStreamGeneration(tx, claim, observed),
                { timeoutMs: 500 },
              ),
            authorizeCommitted: (claim, events) =>
              db.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamCommittedProof(tx, claim, events),
              ),
            reconcile: (entries) =>
              Promise.all(
                entries.map(async (entry) => {
                  const result = await db.withTenant(
                    { orgId: entry.orgId, userId: entry.userId },
                    (tx) =>
                      runs.streamRegistryState(tx, entry.runId, entry.userId),
                  );
                  return result.state === 'terminal'
                    ? {
                        runId: entry.runId,
                        state: 'terminal' as const,
                        claim: result.claim,
                      }
                    : { runId: entry.runId, state: result.state };
                }),
              ),
          },
        }),
    },
    {
      provide: ChatCleanupWorker,
      inject: [TenantDatabase, RunStreams, PinoLogger],
      useFactory: async (
        db: TenantDatabase,
        streams: RunStreams,
        logger: PinoLogger,
      ) =>
        new ChatCleanupWorker(
          db,
          streams,
          await StepPermitManager.create({
            url: config.valkey.limiterUrl,
            prefix: queueStepPermitPrefix(config.queuePrefix),
          }),
          undefined,
          {
            targetMs: config.chat.deleteTargetMs,
            observer: {
              record: (metric) =>
                logger.info({
                  event: 'chat_cleanup_metric',
                  result: metric.event,
                  phase: metric.phase,
                  elapsedMs: metric.elapsedMs,
                  overdueMs: metric.overdueMs,
                }),
            },
          },
        ),
    },
    {
      provide: OperationExpirySweep,
      inject: [
        TenantDatabase,
        AiRunRepository,
        AiStepRepository,
        OutboxRepository,
        RunRegistry,
        RunAuthorizationService,
        RunStreams,
        PinoLogger,
      ],
      useFactory: (
        db: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
        outbox: OutboxRepository,
        registry: RunRegistry,
        authorization: RunAuthorizationService,
        streams: RunStreams,
        logger: PinoLogger,
      ) =>
        new OperationExpirySweep({
          database: db,
          runs,
          steps,
          operations: new AiOperationRepository(db),
          facts: new RunActorFactsRepository(),
          authorization,
          outbox,
          registry,
          streams,
          logger,
        }),
    },
    {
      provide: AddinPurgeSweep,
      inject: [TenantDatabase, PinoLogger],
      useFactory: (db: TenantDatabase, logger: PinoLogger) =>
        new AddinPurgeSweep(db, logger),
    },
    {
      provide: StepExecutor,
      inject: [
        TenantDatabase,
        AiRunRepository,
        AiStepRepository,
        OutboxRepository,
        RunRegistry,
        RunAuthorizationService,
        MODEL_GATEWAY,
        RunStreams,
        CancelSignals,
        ChatTitleService,
        RunService,
      ],
      useFactory: (
        db: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
        outbox: OutboxRepository,
        registry: RunRegistry,
        authorization: RunAuthorizationService,
        gateway: ModelGateway,
        streams: RunStreams,
        cancelSignals: CancelSignals,
        chatTitles: ChatTitleService,
        runService: RunService,
      ) => {
        const operations = new AiOperationRepository();
        const coordinator = new StepCoordinator(
          db,
          runs,
          steps,
          new AttemptService(),
          outbox,
          new JobExecutor(db),
          undefined,
          operations,
        );
        const facts = new RunActorFactsRepository();
        coordinator.cancelSignalPublisher = cancelSignals;
        coordinator.terminalHook = createDelegateSubagentTerminalHook(
          new RunContinuationService(),
          {
            startWithin: runService.startWithin.bind(runService),
            facts,
            authorization,
            cancelWithin: (tx, input) =>
              cancelRunWithin(tx, { runs, steps, facts, authorization }, input),
            database: db,
            streams,
          },
        );
        // F11 S5: the executor re-derives capabilities on every step, so the
        // feature gate must be wired here exactly as run.service wires it at
        // run start — otherwise a stripped capability is regained on the first
        // step execution. The availability closure is stateless; constructing
        // it here mirrors chat-runtime.providers.ts.
        const featureSettings = new FeatureSettingsRepository();
        const featureAvailability = composeFeatureAvailability([
          createWebresearchAvailability({
            deploymentConfigured: config.webresearch.tavilyApiKey !== undefined,
            userFeatureEnabled: async (_userId, feature, tx) => {
              if (tx === undefined) return false;
              return (await featureSettings.enabled(tx, feature)) === true;
            },
          }),
          createSkillsAvailability(),
          createEditorAvailability(),
        ]);
        return new StepExecutor({
          database: db,
          runs,
          steps,
          operations,
          facts: new RunActorFactsRepository(),
          authorization,
          featureAvailability,
          coordinator,
          attempts: new AttemptService(),
          registry,
          gateway,
          streams: projectSubagentRunStreams(db, streams),
          cancelSignals,
          chatTitles,
          // Unset outside the load harness, so the StepExecutor default
          // applies; see ChatConfig.modelCallTimeoutMs.
          ...(config.chat.modelCallTimeoutMs !== undefined
            ? { modelCallTimeoutMs: config.chat.modelCallTimeoutMs }
            : {}),
        });
      },
    },
  ];
}
