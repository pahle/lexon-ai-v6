import { Module, type DynamicModule } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RuntimeConfig } from '../../config/runtime-config.js';
import { RuntimeConfigModule } from '../../config/config.module.js';
import {
  DbModule,
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { TelemetryModule } from '../../infrastructure/telemetry/index.js';
import { PlatformModule } from '../../modules/platform/index.js';
import {
  FeatureSettingsController,
  FeatureSettingsService,
} from '../../modules/webresearch/index.js';
import { runtimeProviders } from '../../bootstrap/runtime-providers.js';
import {
  StorageModule,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import { QueueModule } from '../../infrastructure/queue/index.js';
import { HealthController } from '../../modules/platform/health.controller.js';
import { DiagnosticController } from '../../modules/platform/diagnostic.controller.js';
import { chatRuntimeProviders } from '../../modules/chat/chat-runtime.providers.js';
import {
  chatApiProviders,
  EDITOR_PORT,
} from '../../modules/chat/chat-runtime.providers.js';
import { ChatController } from '../../modules/chat/chat.controller.js';
import { ChatSharesController } from '../../modules/chat/chat-shares.controller.js';
import { ChatSharesService } from '../../modules/chat/chat-shares.service.js';
import { OperationsController } from '../../modules/chat/operations.controller.js';
import { RunEventsController } from '../../modules/chat/run-events.controller.js';
import {
  AUTH_INTEGRATION,
  OrganizationAuthPort,
  RunAuthorizationModule,
} from '../../modules/identity-access/index.js';
import { ProjectsController } from '../../modules/projects/projects.controller.js';
import { OrgMembersController } from '../../modules/projects/org-members.controller.js';
import { OrgProjectsController } from '../../modules/projects/org-projects.controller.js';
import { projectsApiProviders } from '../../modules/projects/projects.providers.js';
import {
  MatterMemoryController,
  PersonalMemoryController,
  memoryApiProviders,
} from '../../modules/memory/index.js';
import {
  QuickActionsController,
  WorkflowSharesController,
  WorkflowsController,
  workflowsApiProviders,
} from '../../modules/workflows/index.js';
import {
  SkillPinsController,
  SkillSharesController,
  SkillsController,
  skillsApiProviders,
} from '../../modules/skills/index.js';
import { AuditExportService } from '../../modules/audit/audit-export.service.js';
import { AuditReadService } from '../../modules/audit/audit-read.service.js';
import {
  AuditController,
  OrganizationAuditController,
} from '../../modules/audit/audit.controller.js';
import {
  UsageQuotaController,
  UsageQuotaService,
} from '../../modules/usage/index.js';
import {
  UploadSessionsController,
  LibraryUploadSessionsController,
  UploadSessionsService,
  DocumentLimiter,
  DocumentsController,
  LibraryDocumentsController,
  DocumentsService,
  DocumentRepository,
  FolderDeleteService,
  ProjectFolderDeleteController,
  ProjectDocumentsBulkDeleteController,
  LibraryFolderDeleteController,
  LibraryDocumentsBulkDeleteController,
  LibraryCopyController,
  LibraryCopyService,
  MoveRepository,
  MoveService,
  ProjectMoveController,
  LibraryMoveController,
  FolderRepository,
  FoldersService,
  ProjectFoldersController,
  LibraryFoldersController,
} from '../../modules/documents/index.js';
import { EditorController } from '../../modules/editor/editor.controller.js';
import { AddinHandoffController } from '../../modules/word-addin/addin-handoff.controller.js';
import { AddinHandoffService } from '../../modules/word-addin/addin-handoff.service.js';
import { AddinSessionController } from '../../modules/word-addin/addin-session.controller.js';
import { AddinSessionService } from '../../modules/word-addin/addin-session.service.js';
import { AddinInsertionService } from '../../modules/word-addin/addin-insertion.service.js';
import { AddinInsertionController } from '../../modules/word-addin/addin-insertion.controller.js';
import { AddinChatController } from '../../modules/word-addin/addin-chat.controller.js';
import { AddinQuickActionsController } from '../../modules/word-addin/addin-quick-actions.controller.js';
import { AddinInsertionOutcomeController } from '../../modules/word-addin/addin-outcome.controller.js';
import { AddinInsertionOutcomeService } from '../../modules/word-addin/addin-outcome.service.js';
import { createOutcomeOperationsAdapter } from '../../modules/word-addin/addin-outcome-operations.adapter.js';
import { createInsertionOperationsAdapter } from '../../modules/word-addin/addin-insertion-operations.adapter.js';
import { AuditService } from '../../modules/audit/index.js';
import { createInsertionDocumentsAdapter } from '../../modules/word-addin/addin-insertion-documents.adapter.js';
import { LibraryEditorController } from '../../modules/editor/library-editor.controller.js';
import { EditorDraftsService } from '../../modules/editor/editor-drafts.service.js';
import { EditorLocksService } from '../../modules/editor/editor-locks.service.js';
import { EditorVersionsService } from '../../modules/editor/editor-versions.service.js';
import { EditorExportService } from '../../modules/editor/editor-export.service.js';
import { EditorContentService } from '../../modules/editor/editor-content.service.js';
import { EditorEditsService } from '../../modules/editor/editor-edits.service.js';
import { EigenpalEditorPort } from '../../modules/editor/editor-port.js';
import {
  TabularReviewController,
  tabularReviewApiProviders,
} from '../../modules/tabular-review/index.js';
import {
  LegalHoldController,
  LegalHoldService,
  RetentionPolicyController,
  RetentionPolicyService,
  PersonalExportController,
  PersonalExportService,
  OrganizationDeletionController,
  OrganizationDeletionService,
  AccountDeletionController,
  AccountDeletionService,
} from '../../modules/lifecycle/index.js';
import {
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
@Module({})
export class ApiRootModule {
  static forConfig(
    config: Extract<RuntimeConfig, { runtime: 'api' }>,
    identityModules: DynamicModule[] = [],
    auth?: { check(): Promise<'up' | 'down'>; port?: OrganizationAuthPort },
  ): DynamicModule {
    return {
      module: ApiRootModule,
      imports: [
        ...identityModules,
        RuntimeConfigModule.forConfig(config),
        TelemetryModule.forRuntime('api'),
        DbModule.forOptions(config.database),
        PlatformModule,
        StorageModule.forOptions({
          endpoint: config.storage.endpoint,
          publicEndpoint: config.storage.publicEndpoint,
          bucket: config.storage.bucket,
          region: config.storage.region,
          credentials: {
            accessKeyId: config.storage.accessKey,
            secretAccessKey: config.storage.secretKey,
          },
          healthTimeoutMs: config.health.dependencyTimeoutMs,
        }),
        QueueModule.forProducer({
          url: config.valkey.queueUrl,
          prefix: config.queuePrefix,
        }),
        RunAuthorizationModule,
      ],
      providers: [
        ...runtimeProviders(config, auth),
        ...chatRuntimeProviders(),
        ...chatApiProviders(config),
        ...(auth?.port
          ? [
              { provide: OrganizationAuthPort, useValue: auth.port },
              ...projectsApiProviders(config),
              ...memoryApiProviders(),
              {
                provide: FeatureSettingsService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new FeatureSettingsService(
                    database,
                    config.runtime === 'api' || config.runtime === 'ai-worker'
                      ? config.webresearch.tavilyApiKey !== undefined
                      : false,
                  ),
              },
              {
                provide: AddinHandoffService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new AddinHandoffService(database, {
                    targetOrigin: config.auth.addinTargetOrigin,
                  }),
              },
              {
                provide: AddinSessionService,
                inject: [TenantDatabase, AUTH_INTEGRATION],
                useFactory: (database: TenantDatabase, integration: never) =>
                  new AddinSessionService(database, integration, {
                    targetOrigin: config.auth.addinTargetOrigin,
                    minimumVersion: config.auth.addinMinimumVersion,
                    currentVersion: config.auth.addinCurrentVersion,
                  }),
              },
              {
                provide: AddinInsertionService,
                inject: [TenantDatabase, StoragePort, EDITOR_PORT],
                useFactory: (
                  database: TenantDatabase,
                  storage: StoragePort,
                  editor: EigenpalEditorPort,
                ) =>
                  new AddinInsertionService({
                    editor,
                    operations: createInsertionOperationsAdapter({ database }),
                    documents: createInsertionDocumentsAdapter({
                      database,
                      encrypted: new EncryptedObjectStorage(storage),
                      keys: createOrganizationKeyProvider({
                        activeKekKid: config.documentObjectKeys.kekKid,
                        resolveKek: () => config.documentObjectKeys.kek,
                      }),
                    }),
                    // Attribution identifies the acting user by display
                    // name — the exact adjudicated provenance semantics —
                    // resolved per caller inside the tenant scope.
                    audit: {
                      async retrieved(caller, event) {
                        await database.withTenant(caller, async (tx) => {
                          await new AuditService().append(tx, {
                            version: 1,
                            eventId: randomUUID(),
                            occurredAt: new Date().toISOString(),
                            type: 'word_addin.insertion_package_retrieved.v1',
                            outcome: 'success',
                            actorUserId: caller.userId,
                            subjectUserId: caller.userId,
                            sessionId: caller.sessionId as string,
                            orgId: caller.orgId,
                            metadata: {
                              operationId: event.operationId,
                              runId: event.runId,
                              fragmentBytes: event.fragmentBytes,
                            },
                          });
                        });
                      },
                      async denied(caller, event) {
                        await database.withTenant(caller, async (tx) => {
                          await new AuditService().append(tx, {
                            version: 1,
                            eventId: randomUUID(),
                            occurredAt: new Date().toISOString(),
                            type: 'word_addin.insertion_package_denied.v1',
                            outcome: 'failure',
                            orgId: caller.orgId,
                            metadata: { reason: event.reason },
                          });
                        });
                      },
                    },
                    authorFor: async (caller: {
                      orgId: string;
                      userId: string;
                    }) => {
                      const name = await database.withTenant(
                        { orgId: caller.orgId, userId: caller.userId },
                        async (tx) => {
                          const row = await requireSession(tx).client.query<{
                            name: string | null;
                          }>(
                            'SELECT auth.lexon_current_user_display_name($1,$2) AS name',
                            [caller.orgId, caller.userId],
                          );
                          return row.rows[0]?.name?.slice(0, 240) ?? null;
                        },
                      );
                      return `Lexon AI (on behalf of ${name ?? 'Lexon user'})`;
                    },
                  }),
              },
              {
                provide: AddinInsertionOutcomeService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new AddinInsertionOutcomeService({
                    operations: createOutcomeOperationsAdapter({ database }),
                    audit: {
                      async append(event) {
                        await database.withTenant(
                          {
                            orgId: event['orgId'] as string,
                            userId: event['actorUserId'] as string,
                          },
                          async (tx) => {
                            await new AuditService().append(tx, {
                              version: 1,
                              eventId: randomUUID(),
                              occurredAt: new Date().toISOString(),
                              ...event,
                            } as never);
                          },
                        );
                      },
                    },
                  }),
              },
              ...workflowsApiProviders(),
              ...skillsApiProviders(),
              ...tabularReviewApiProviders(config),
              {
                provide: ChatSharesService,
                inject: [TenantDatabase, OrganizationAuthPort],
                useFactory: (
                  database: TenantDatabase,
                  port: OrganizationAuthPort,
                ) => new ChatSharesService(database, port),
              },
              {
                provide: AuditReadService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new AuditReadService(database),
              },
              {
                provide: AuditExportService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new AuditExportService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    storage,
                  ),
              },
              {
                provide: PersonalExportService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new PersonalExportService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    storage,
                  ),
              },
              {
                provide: AccountDeletionService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new AccountDeletionService(
                    database,
                    config.queuePrefix,
                    storage,
                  ),
              },
              {
                provide: OrganizationDeletionService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new OrganizationDeletionService(
                    database,
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    config.queuePrefix,
                  ),
              },
              {
                provide: UsageQuotaService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new UsageQuotaService(database),
              },
              {
                provide: DocumentLimiter,
                useFactory: () =>
                  DocumentLimiter.create({ url: config.valkey.limiterUrl }),
              },
              {
                provide: UploadSessionsService,
                inject: [TenantDatabase, StoragePort, DocumentLimiter],
                useFactory: (
                  database: TenantDatabase,
                  storage: StoragePort,
                  limiter: DocumentLimiter,
                ) => new UploadSessionsService(database, storage, limiter),
              },
              {
                provide: LibraryCopyService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new LibraryCopyService(
                    database,
                    storage,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                  ),
              },
              {
                provide: MoveService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new MoveService(database, new MoveRepository()),
              },
              {
                provide: FoldersService,
                inject: [
                  TenantDatabase,
                  ...(auth?.port ? [OrganizationAuthPort] : []),
                ],
                useFactory: (
                  database: TenantDatabase,
                  port?: OrganizationAuthPort,
                ) => new FoldersService(database, new FolderRepository(), port),
              },
              {
                provide: EditorLocksService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new EditorLocksService(database),
              },
              {
                provide: EditorDraftsService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new EditorDraftsService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    storage,
                  ),
              },
              {
                provide: EditorVersionsService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new EditorVersionsService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    storage,
                  ),
              },
              {
                provide: EditorExportService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new EditorExportService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                  ),
              },
              {
                provide: EditorContentService,
                inject: [TenantDatabase, StoragePort],
                useFactory: (database: TenantDatabase, storage: StoragePort) =>
                  new EditorContentService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                  ),
              },
              {
                provide: EditorEditsService,
                inject: [TenantDatabase, StoragePort, EDITOR_PORT],
                useFactory: (
                  database: TenantDatabase,
                  storage: StoragePort,
                  editor: EigenpalEditorPort,
                ) =>
                  new EditorEditsService(
                    database,
                    new EncryptedObjectStorage(storage),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    storage,
                    editor,
                  ),
              },
              {
                provide: DocumentsService,
                inject: [
                  TenantDatabase,
                  StoragePort,
                  ...(auth?.port ? [OrganizationAuthPort] : []),
                ],
                useFactory: (
                  database: TenantDatabase,
                  storage: StoragePort,
                  port?: OrganizationAuthPort,
                ) =>
                  new DocumentsService(
                    database,
                    new DocumentRepository(),
                    createOrganizationKeyProvider({
                      activeKekKid: config.documentObjectKeys.kekKid,
                      resolveKek: () => config.documentObjectKeys.kek,
                    }),
                    new EncryptedObjectStorage(storage),
                    port,
                    config.queuePrefix,
                  ),
              },
              {
                provide: RetentionPolicyService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new RetentionPolicyService(database, config.queuePrefix),
              },
              {
                provide: LegalHoldService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new LegalHoldService(database),
              },
              {
                provide: FolderDeleteService,
                inject: [TenantDatabase],
                useFactory: (database: TenantDatabase) =>
                  new FolderDeleteService(database, config.queuePrefix),
              },
            ]
          : []),
      ],
      controllers: [
        HealthController,
        DiagnosticController,
        ChatController,
        OperationsController,
        RunEventsController,
        ...(auth?.port
          ? [
              AuditController,
              LegalHoldController,
              RetentionPolicyController,
              PersonalExportController,
              OrganizationDeletionController,
              AccountDeletionController,
              OrganizationAuditController,
              UsageQuotaController,
              ProjectsController,
              OrgMembersController,
              OrgProjectsController,
              AddinHandoffController,
              AddinSessionController,
              AddinInsertionController,
              AddinInsertionOutcomeController,
              AddinChatController,
              AddinQuickActionsController,
              PersonalMemoryController,
              FeatureSettingsController,
              MatterMemoryController,
              WorkflowsController,
              TabularReviewController,
              SkillsController,
              SkillPinsController,
              SkillSharesController,
              WorkflowSharesController,
              QuickActionsController,
              ChatSharesController,
              UploadSessionsController,
              LibraryUploadSessionsController,
              EditorController,
              LibraryEditorController,
              DocumentsController,
              ProjectFolderDeleteController,
              ProjectDocumentsBulkDeleteController,
              LibraryFolderDeleteController,
              LibraryDocumentsBulkDeleteController,
              LibraryCopyController,
              ProjectMoveController,
              LibraryMoveController,
              ProjectFoldersController,
              LibraryFoldersController,
              LibraryDocumentsController,
            ]
          : []),
      ],
    };
  }
}
