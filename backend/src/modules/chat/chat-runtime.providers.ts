import type { OnModuleDestroy, Provider } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import type { RuntimeConfig } from '../../config/runtime-config.js';
import {
  AiCapacityRepository,
  AiOperationRepository,
  AiRunRepository,
  AiStepRepository,
  OutboxRepository,
  TenantDatabase,
  RunActorFactsRepository,
} from '../../infrastructure/db/index.js';
import { ModelAllowlistSchema } from '../../infrastructure/ai/index.js';
import {
  OrganizationAuthPort,
  RunAuthorizationService,
  RUN_SSE_REVALIDATION,
} from '../identity-access/index.js';
import { createProductionRunRegistry, RunRegistry } from './run-registry.js';
import { ChatHistoryContextProvider } from './chat-history-context.js';
import { ProjectContextProvider } from './project-context.js';
import { DocumentsContextProvider } from './documents-context.js';
import { createWordSelectionContextProvider } from './word-selection-context.js';
import { WorkflowContextProvider } from './workflow-context.js';
import { SkillsContextProvider } from '../skills/index.js';
import { createEditorAvailability } from '../editor/index.js';
import { EigenpalEditorPort } from '../editor/index.js';

export const EDITOR_PORT = Symbol('EDITOR_PORT');
import { configureEditDocumentTool } from './edit-document-tool.js';
import { configureWordInsertionTool } from './word-insertion-tool.js';
import {
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
  S3Storage,
} from '../../infrastructure/storage/index.js';
import {
  TabularContextProvider,
  createTabularAvailability,
  TabularReviewAccessService,
} from '../tabular-review/index.js';
import {
  composeFeatureAvailability,
  createSkillsAvailability,
} from '../skills/index.js';
import {
  MemoryMatterContextProvider,
  MemoryPersonalContextProvider,
} from '../memory/index.js';
import { RunService } from './run.service.js';
import {
  configureDelegateSubagentTool,
  createDelegateSubagentTerminalHook,
  SubagentWebBudgets,
} from '../subagents/index.js';
import {
  configureWebresearch,
  TavilySearchProvider,
  createWebresearchAvailability,
  FeatureSettingsRepository,
} from '../webresearch/index.js';
import { ChatService } from './chat.service.js';
import { ChatSearchService } from './chat-search.service.js';
import { ChatFeedbackService } from './chat-feedback.service.js';
import { ChatBranchService } from './chat-branch.service.js';
import { RunEventsService } from './run-events.service.js';
import { SseStreamReader } from '../../infrastructure/queue/sse-stream-reader.js';
import { StreamHub } from '../../infrastructure/queue/stream-hub.js';
import { SseConnectionRegistry } from '../../infrastructure/queue/sse-connection-registry.js';
import { CancelSignals, RunStreams } from '../../infrastructure/queue/index.js';
import { CancelService } from './cancel.service.js';
import { cancelRunWithin } from './run-cancellation.js';
import { RunContinuationService } from './run-continuation.service.js';
import { ApprovalService } from './approval.service.js';
import { ChatDeletionService } from './chat-deletion.service.js';

export function chatRuntimeProviders(): Provider[] {
  return [
    {
      provide: ChatHistoryContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new ChatHistoryContextProvider(database),
    },
    {
      provide: ProjectContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new ProjectContextProvider(database),
    },
    {
      provide: DocumentsContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new DocumentsContextProvider(database),
    },
    {
      provide: WorkflowContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new WorkflowContextProvider(database),
    },
    {
      provide: SkillsContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new SkillsContextProvider(database),
    },
    {
      provide: TabularReviewAccessService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new TabularReviewAccessService(database),
    },
    {
      provide: TabularContextProvider,
      inject: [TenantDatabase],
      // The access service is a stateless database-backed authorizer shared
      // by every tabular surface; constructing it here keeps one
      // implementation without cross-entrypoint DI ordering constraints
      // (ai-worker does not register the API composition root).
      useFactory: (database: TenantDatabase) =>
        new TabularContextProvider(
          database,
          new TabularReviewAccessService(database),
        ),
    },
    {
      provide: MemoryPersonalContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new MemoryPersonalContextProvider(database),
    },
    {
      provide: MemoryMatterContextProvider,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new MemoryMatterContextProvider(database),
    },
    {
      provide: RunRegistry,
      inject: [
        ChatHistoryContextProvider,
        ProjectContextProvider,
        DocumentsContextProvider,
        MemoryPersonalContextProvider,
        MemoryMatterContextProvider,
        WorkflowContextProvider,
        SkillsContextProvider,
        TabularContextProvider,
      ],
      useFactory: (
        history: ChatHistoryContextProvider,
        project: ProjectContextProvider,
        documents: DocumentsContextProvider,
        personalMemory: MemoryPersonalContextProvider,
        matterMemory: MemoryMatterContextProvider,
        workflow: WorkflowContextProvider,
        skills: SkillsContextProvider,
        tabular: TabularContextProvider,
      ) =>
        createProductionRunRegistry([
          history,
          project,
          documents,
          personalMemory,
          matterMemory,
          workflow,
          skills,
          // F19: stateless untrusted-selection provider — validation only;
          // canonical nonce fencing happens centrally at render time.
          createWordSelectionContextProvider(),
          tabular,
        ]),
    },
  ];
}

export function editorPortProvider(
  config: Extract<RuntimeConfig, { runtime: 'api' | 'ai-worker' }>,
): Provider {
  return {
    provide: EDITOR_PORT,
    useFactory: () =>
      new EigenpalEditorPort({
        size: config.editor.workerPoolSize,
        queueLimit: config.editor.workerQueueLimit,
        timeoutMs: config.editor.workerTimeoutMs,
      }),
  };
}

export function subagentWebBudgetsProvider(
  config: Extract<RuntimeConfig, { runtime: 'api' | 'ai-worker' }>,
): Provider {
  return {
    provide: SubagentWebBudgets,
    useFactory: () =>
      new SubagentWebBudgets({
        url: config.valkey.queueUrl,
        prefix: config.queuePrefix,
      }),
  };
}

export function chatRunServiceProvider(
  config: Extract<RuntimeConfig, { runtime: 'api' | 'ai-worker' }>,
): Provider {
  return {
    provide: RunService,
    inject: [
      TenantDatabase,
      AiRunRepository,
      AiStepRepository,
      OutboxRepository,
      RunAuthorizationService,
      RunRegistry,
      AiCapacityRepository,
      EDITOR_PORT,
      SubagentWebBudgets,
    ],
    useFactory: (
      database: TenantDatabase,
      runs: AiRunRepository,
      steps: AiStepRepository,
      outbox: OutboxRepository,
      authorization: RunAuthorizationService,
      registry: RunRegistry,
      capacity: AiCapacityRepository,
      editor: EigenpalEditorPort,
      subagentBudgets: SubagentWebBudgets,
    ) => {
      const editStorage = new S3Storage({
        endpoint: config.storage.endpoint,
        publicEndpoint: config.storage.publicEndpoint,
        bucket: config.storage.bucket,
        region: config.storage.region,
        credentials: {
          accessKeyId: config.storage.accessKey,
          secretAccessKey: config.storage.secretKey,
        },
      });
      configureEditDocumentTool({
        storage: editStorage,
        encrypted: new EncryptedObjectStorage(editStorage),
        keys: createOrganizationKeyProvider({
          activeKekKid: config.documentObjectKeys.kekKid,
          resolveKek: () => config.documentObjectKeys.kek,
        }),
        editor,
      });
      configureWordInsertionTool({
        storage: editStorage,
        encrypted: new EncryptedObjectStorage(editStorage),
        keys: createOrganizationKeyProvider({
          activeKekKid: config.documentObjectKeys.kekKid,
          resolveKek: () => config.documentObjectKeys.kek,
        }),
      });
      const service = new RunService(
        database,
        runs,
        steps,
        outbox,
        new RunActorFactsRepository(),
        authorization,
        registry,
        capacity,
        config.ai,
        ModelAllowlistSchema.parse(
          JSON.parse(
            readFileSync(
              new URL('../../../config/model-allowlist.json', import.meta.url),
              'utf8',
            ),
          ),
        ),
      );
      // F11: wire the webresearch feature-availability provider and the
      // tool-runtime dependencies once per process. The user-setting reader
      // arrives with T7's repository; absent it the feature stays off.
      configureWebresearch({
        provider:
          config.webresearch.tavilyApiKey === undefined
            ? null
            : new TavilySearchProvider(config.webresearch.tavilyApiKey),
        subagentBudgets,
      });
      configureDelegateSubagentTool({
        startWithin: service.startWithin.bind(service),
      });
      const featureSettings = new FeatureSettingsRepository();
      service.featureAvailability = composeFeatureAvailability([
        createWebresearchAvailability({
          deploymentConfigured: config.webresearch.tavilyApiKey !== undefined,
          userFeatureEnabled: async (_userId, feature, tx) => {
            if (tx === undefined) return false;
            return (await featureSettings.enabled(tx, feature)) === true;
          },
        }),
        createSkillsAvailability(),
        createTabularAvailability(),
        createEditorAvailability(),
      ]);
      return service;
    },
  };
}

export function chatApiProviders(
  config: Extract<RuntimeConfig, { runtime: 'api' }>,
): Provider[] {
  return [
    {
      provide: CancelSignals,
      inject: [TenantDatabase, AiRunRepository],
      useFactory: (database: TenantDatabase, runs: AiRunRepository) =>
        new CancelSignals({
          url: config.valkey.streamsUrl,
          prefix: config.queuePrefix,
          databaseUrl: config.database.appUrl,
          database,
          runs,
        }),
    },
    {
      provide: RunStreams,
      inject: [TenantDatabase, AiRunRepository, AiStepRepository],
      useFactory: (
        database: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
      ) =>
        new RunStreams({
          url: config.valkey.streamsUrl,
          prefix: config.queuePrefix,
          authority: {
            authorizeActive: (claim) =>
              database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamActiveProof(tx, claim),
              ),
            advanceStreamGeneration: (claim, observed) =>
              database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.advanceStreamGeneration(tx, claim, observed),
                { timeoutMs: 500 },
              ),
            authorizeTerminal: (claim) =>
              database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamTerminalProof(tx, claim),
              ),
            advanceTerminalStreamGeneration: (claim, observed) =>
              database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) =>
                  steps.advanceTerminalStreamGeneration(tx, claim, observed),
                { timeoutMs: 500 },
              ),
            authorizeCommitted: (claim, events) =>
              database.withTenant(
                { orgId: claim.orgId, userId: claim.userId },
                (tx) => steps.streamCommittedProof(tx, claim, events),
              ),
            reconcile: (entries) =>
              Promise.all(
                entries.map(async (entry) => {
                  const result = await database.withTenant(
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
      provide: CancelService,
      inject: [
        TenantDatabase,
        AiRunRepository,
        AiStepRepository,
        RunAuthorizationService,
        RunStreams,
        CancelSignals,
        RunService,
      ],
      useFactory: (
        database: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
        authorization: RunAuthorizationService,
        streams: RunStreams,
        signals: CancelSignals,
        runService: RunService,
      ) => {
        const facts = new RunActorFactsRepository();
        const service = new CancelService(
          database,
          runs,
          steps,
          facts,
          authorization,
          streams,
          signals,
        );
        service.terminalHook = createDelegateSubagentTerminalHook(
          new RunContinuationService(),
          {
            startWithin: runService.startWithin.bind(runService),
            facts,
            authorization,
            cancelWithin: (tx, input) =>
              cancelRunWithin(tx, { runs, steps, facts, authorization }, input),
            database,
            streams,
          },
        );
        return service;
      },
    },
    {
      provide: ChatDeletionService,
      inject: [
        TenantDatabase,
        RunAuthorizationService,
        CancelSignals,
        RunEventsService,
      ],
      useFactory: (
        database: TenantDatabase,
        authorization: RunAuthorizationService,
        signals: CancelSignals,
        events: RunEventsService,
      ) =>
        new ChatDeletionService(
          database,
          authorization,
          signals,
          config.chat.deleteGraceMs,
          config.queuePrefix,
          events,
        ),
    },
    {
      provide: ChatApiCancelLifecycle,
      inject: [RunStreams, CancelSignals],
      useFactory: (streams: RunStreams, signals: CancelSignals) =>
        new ChatApiCancelLifecycle(streams, signals),
    },
    {
      provide: SseStreamReader,
      useFactory: () => new SseStreamReader(config.valkey.streamsUrl),
    },
    {
      provide: StreamHub,
      inject: [SseStreamReader],
      useFactory: (reader: SseStreamReader) =>
        new StreamHub(
          reader,
          config.chat.heartbeatMs,
          config.chat.drainTimeoutMs,
        ),
    },
    {
      provide: SseConnectionRegistry,
      useFactory: () =>
        new SseConnectionRegistry(config.valkey.streamsUrl, config.queuePrefix),
    },
    editorPortProvider(config),
    subagentWebBudgetsProvider(config),
    chatRunServiceProvider(config),
    {
      provide: ChatService,
      inject: [
        TenantDatabase,
        RunService,
        RunAuthorizationService,
        RunStreams,
        // F6 §10: reader labels resolve names through the auth directory —
        // optional so the ai-worker entrypoint (no auth.port) still builds.
        { token: OrganizationAuthPort, optional: true },
        TabularReviewAccessService,
      ],
      useFactory: (
        database: TenantDatabase,
        runs: RunService,
        authorization: RunAuthorizationService,
        streams: RunStreams,
        port: OrganizationAuthPort | undefined,
        tabularAccess: TabularReviewAccessService,
      ) =>
        new ChatService(
          database,
          runs,
          authorization,
          streams,
          port,
          tabularAccess,
        ),
    },
    {
      provide: ApprovalService,
      inject: [
        TenantDatabase,
        AiRunRepository,
        AiStepRepository,
        AiOperationRepository,
        RunAuthorizationService,
        OutboxRepository,
        RunRegistry,
        RunStreams,
      ],
      useFactory: (
        database: TenantDatabase,
        runs: AiRunRepository,
        steps: AiStepRepository,
        operations: AiOperationRepository,
        authorization: RunAuthorizationService,
        outbox: OutboxRepository,
        registry: RunRegistry,
        streams: RunStreams,
      ) =>
        new ApprovalService(
          database,
          runs,
          steps,
          operations,
          new RunActorFactsRepository(),
          authorization,
          outbox,
          registry,
          streams,
        ),
    },
    {
      provide: ChatSearchService,
      inject: [TenantDatabase, RunAuthorizationService],
      useFactory: (
        database: TenantDatabase,
        authorization: RunAuthorizationService,
      ) => new ChatSearchService(database, authorization),
    },
    {
      provide: ChatFeedbackService,
      inject: [TenantDatabase, RunAuthorizationService],
      useFactory: (
        database: TenantDatabase,
        authorization: RunAuthorizationService,
      ) => new ChatFeedbackService(database, authorization),
    },
    {
      provide: ChatBranchService,
      inject: [TenantDatabase, RunService, RunAuthorizationService],
      useFactory: (
        database: TenantDatabase,
        runs: RunService,
        authorization: RunAuthorizationService,
      ) => new ChatBranchService(database, runs, authorization),
    },
    {
      provide: RunEventsService,
      inject: [
        TenantDatabase,
        AiRunRepository,
        RunAuthorizationService,
        StreamHub,
        SseConnectionRegistry,
        CancelSignals,
        RUN_SSE_REVALIDATION,
      ],
      useFactory: (
        database: TenantDatabase,
        runs: AiRunRepository,
        authorization: RunAuthorizationService,
        hub: StreamHub,
        registry: SseConnectionRegistry,
        signals: CancelSignals,
        revalidation: ConstructorParameters<typeof RunEventsService>[8],
      ) =>
        new RunEventsService(
          database,
          runs,
          authorization,
          hub,
          registry,
          signals,
          config.queuePrefix,
          config.chat.maxConnectionsPerUser,
          revalidation,
          Math.max(1, config.database.poolMax - 1),
        ),
    },
  ];
}

class ChatApiCancelLifecycle implements OnModuleDestroy {
  constructor(
    private readonly streams: RunStreams,
    private readonly signals: CancelSignals,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.streams.close(), this.signals.close()]);
  }
}
