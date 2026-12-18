import type { InjectionToken, Provider } from '@nestjs/common';
import { AddinPurgeSweep } from '../modules/word-addin/addin-purge-sweep.js';
import { PinoLogger } from 'nestjs-pino';
import type { RuntimeConfig } from '../config/runtime-config.js';
import {
  TenantDatabase,
  OutboxRepository,
  DispatcherSession,
  AiCapacityRepository,
} from '../infrastructure/db/index.js';
import {
  QueueProducer,
  QueueConsumer,
  CancelSignals,
  checkValkeyPolicy,
} from '../infrastructure/queue/index.js';
import { StoragePort } from '../infrastructure/storage/index.js';
import { HealthIndicators } from '../infrastructure/telemetry/index.js';
import { JobExecutor, OutboxDispatcher } from '../modules/platform/index.js';
import { OperationExpirySweep, StepExecutor } from '../modules/chat/index.js';
import { RunStreams } from '../infrastructure/queue/index.js';
import { RuntimeLifecycle } from './runtime-lifecycle.js';
import { ChatCleanupWorker } from '../modules/chat/chat-cleanup.worker.js';
import { ChatTitleService } from '../modules/chat/chat-title.service.js';
import {
  DocumentCleanupWorker,
  DocumentReconcileService,
  OcrProcessor,
  OcrAllowance,
  DocumentOcrBackfillService,
  PreviewProcessor,
} from '../modules/documents/index.js';
import { getDocumentMetrics } from '../modules/documents/index.js';
import { OcrRunner } from '../modules/documents/pipeline/ocr-runner.js';
import { tmpdir } from 'node:os';
import { DocumentProcessor } from '../modules/documents/pipeline/document-processor.js';
import {
  Img2pdfImageConverter,
  SandboxDocConverter,
} from '../modules/documents/pipeline/convert-stage.js';
import { LibreOfficeClient } from '../modules/documents/pipeline/libreoffice-client.js';
import { ClamdClient } from '../modules/documents/pipeline/clamd-client.js';
import {
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../infrastructure/storage/index.js';
import { StreamHub } from '../infrastructure/queue/stream-hub.js';
import { AuditExportService } from '../modules/audit/audit-export.service.js';
import { AuditExportWorker } from '../modules/audit/audit-export.worker.js';
import { PersonalExportService } from '../modules/lifecycle/personal-export.service.js';
import { PersonalExportWorker } from '../modules/lifecycle/personal-export.worker.js';
import { OrganizationDeletionService } from '../modules/lifecycle/organization-deletion.service.js';
import { OrganizationDeletionWorker } from '../modules/lifecycle/organization-deletion.worker.js';
import { AccountDeletionService } from '../modules/lifecycle/account-deletion.service.js';
import { AccountDeletionWorker } from '../modules/lifecycle/account-deletion.worker.js';
import { TabularExtractionWorker } from '../modules/tabular-review/tabular-extraction-worker.js';
export function runtimeProviders(
  config: RuntimeConfig,
  auth?: { check(): Promise<'up' | 'down'> },
): Provider[] {
  const providers: Provider[] = [
    {
      provide: HealthIndicators,
      inject: [
        TenantDatabase,
        ...(config.runtime === 'api' || config.runtime === 'document-worker'
          ? [StoragePort]
          : []),
      ],
      useFactory: (db: TenantDatabase, storage?: StoragePort) =>
        new HealthIndicators(
          {
            database: db,
            ...(auth ? { auth } : {}),
            valkey: () =>
              checkValkeyPolicy(
                config.valkey,
                undefined,
                config.runtime === 'api' || config.runtime === 'ai-worker'
                  ? config.ai.streamsValkeyMaxMemoryBytes
                  : undefined,
              ),
            ...(storage ? { storage } : {}),
          },
          config.health.dependencyTimeoutMs,
        ),
    },
  ];
  if (config.runtime === 'ai-worker')
    providers.push({
      provide: QueueConsumer,
      inject: [TenantDatabase],
      useFactory: (db: TenantDatabase) =>
        new QueueConsumer(
          {
            url: config.valkey.queueUrl,
            limiterUrl: config.valkey.limiterUrl,
            prefix: config.queuePrefix,
          },
          new JobExecutor(db),
          { stepPermitSlots: config.ai.batchOrgPermitSlots },
          db,
        ),
    });
  if (config.runtime === 'document-worker') {
    providers.push({
      provide: QueueConsumer,
      inject: [TenantDatabase],
      useFactory: (db: TenantDatabase) => {
        const documentMetrics = getDocumentMetrics();
        return new QueueConsumer(
          {
            url: config.valkey.queueUrl,
            limiterUrl: config.valkey.limiterUrl,
            prefix: config.queuePrefix,
          },
          new JobExecutor(db),
          {
            // F7.1: the lane concurrency caps are configuration-driven so
            // heavy child-process work stays bounded off the chat/search
            // capacity gates (§4.9); the document lane keeps its default.
            ocrConcurrency: config.documents.ocrConcurrency,
            convertConcurrency: config.documents.convertConcurrency,
          },
          db,
          // F7.1 task 11: the worker subscribes to all three document-family
          // lanes — pipeline on document, OCR on doc-ocr, preview conversion
          // on doc-convert. Before this the lane split routed jobs the
          // worker never consumed.
          { queues: ['document', 'doc-ocr', 'doc-convert'] },
          (_jobType, waitMs) => documentMetrics.recordOcrQueueWait(waitMs),
        );
      },
    });
    providers.push({
      provide: DocumentReconcileService,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) =>
        new DocumentReconcileService(
          db,
          storage,
          // §7.7: quarantine lifecycle/record grace is 24h; the processing
          // lease matches the worker claim lease.
          { graceMs: 24 * 60 * 60 * 1000, leaseMs: 30 * 1000 },
          config.database.appUrl,
          config.valkey.streamsUrl,
        ),
    });
    if (config.runtime === 'document-worker')
      providers.push({
        provide: DocumentCleanupWorker,
        inject: [StoragePort],
        useFactory: (storage: StoragePort) =>
          new DocumentCleanupWorker(config.database.appUrl, storage, {
            // Same 24h sweep grace as the reconcile tombstone path — the
            // two lanes converge the same deletions.
            graceMs: 24 * 60 * 60 * 1000,
          }),
      });
    if (config.runtime === 'document-worker')
      providers.push({
        provide: DocumentProcessor,
        inject: [TenantDatabase, StoragePort, OutboxRepository],
        useFactory: (
          db: TenantDatabase,
          storage: StoragePort,
          outbox: OutboxRepository,
        ) => {
          if (config.runtime !== 'document-worker')
            throw new Error('Invalid runtime');
          return new DocumentProcessor({
            database: db,
            storage,
            encrypted: new EncryptedObjectStorage(storage),
            scanPort: new ClamdClient({
              host: config.documents.clamdHost,
              port: config.documents.clamdPort,
            }),
            keys: createOrganizationKeyProvider({
              activeKekKid: config.documentObjectKeys.kekKid,
              resolveKek: () => config.documentObjectKeys.kek,
            }),
            imageConverter: new Img2pdfImageConverter({
              pythonPath: config.documents.img2pdfPython,
              runnerPath: config.documents.img2pdfRunner,
              timeoutMs: config.documents.imageConversionTimeoutMs,
            }),
            docConverter: new SandboxDocConverter(
              new LibreOfficeClient({
                host: config.documents.libreofficeHost,
                port: config.documents.libreofficePort,
                killTimeoutMs: config.documents.libreofficeKillTimeoutMs,
                clientTimeoutMs: config.documents.libreofficeClientTimeoutMs,
              }),
            ),
            imageLimits: config.documents.imageLimits,
            imageDefaultDpi: config.documents.imageDefaultDpi,
            outbox,
            ocrPageCap: config.documents.ocrPageCap,
          });
        },
      });
    providers.push({
      provide: OcrAllowance,
      useFactory: async () => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return OcrAllowance.create({
          url: config.valkey.limiterUrl,
          prefix: `${config.queuePrefix}:ocr:`,
          capacityPages: config.documents.ocrOrgAllowancePages,
          windowSeconds: config.documents.ocrAllowanceWindowSeconds,
        });
      },
    });
    providers.push({
      provide: OcrProcessor,
      inject: [TenantDatabase, StoragePort, OcrAllowance],
      useFactory: (
        db: TenantDatabase,
        storage: StoragePort,
        allowance: OcrAllowance,
      ) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new OcrProcessor({
          database: db,
          storage,
          encrypted: new EncryptedObjectStorage(storage),
          keys: createOrganizationKeyProvider({
            activeKekKid: config.documentObjectKeys.kekKid,
            resolveKek: () => config.documentObjectKeys.kek,
          }),
          allowance,
          runner: new OcrRunner({
            pythonPath: config.documents.ocrPython,
            driverPath: config.documents.ocrDriver,
            workdirRoot: tmpdir(),
            timeoutMs: config.documents.ocrJobTimeoutMs,
            ...(config.documents.ocrMemoryLimitBytes === undefined
              ? {}
              : { memoryLimitBytes: config.documents.ocrMemoryLimitBytes }),
            jobs: config.documents.ocrJobs,
            tesseractTimeoutSec: config.documents.ocrTesseractTimeoutSec,
            skipBigMp: config.documents.ocrSkipBigMp,
            confidenceThreshold: config.documents.ocrConfidenceThreshold,
            env: {
              PATH: process.env.PATH ?? '',
              ...(process.env.PYTHONPATH === undefined
                ? {}
                : { PYTHONPATH: process.env.PYTHONPATH }),
              ...(process.env.TESSDATA_PREFIX === undefined
                ? {}
                : { TESSDATA_PREFIX: process.env.TESSDATA_PREFIX }),
            },
          }),
          pageCap: config.documents.ocrPageCap,
          batchPages: config.documents.ocrBatchPages,
          progressIntervalMs: config.documents.ocrProgressIntervalMs,
        });
      },
    });
    providers.push({
      provide: PreviewProcessor,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new PreviewProcessor({
          database: db,
          storage,
          encrypted: new EncryptedObjectStorage(storage),
          keys: createOrganizationKeyProvider({
            activeKekKid: config.documentObjectKeys.kekKid,
            resolveKek: () => config.documentObjectKeys.kek,
          }),
          conversion: new LibreOfficeClient({
            host: config.documents.libreofficeHost,
            port: config.documents.libreofficePort,
            killTimeoutMs: config.documents.libreofficeKillTimeoutMs,
            clientTimeoutMs: config.documents.libreofficeClientTimeoutMs,
          }),
        });
      },
    });
    providers.push({
      provide: AuditExportService,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new AuditExportService(
          db,
          new EncryptedObjectStorage(storage),
          createOrganizationKeyProvider({
            activeKekKid: config.documentObjectKeys.kekKid,
            resolveKek: () => config.documentObjectKeys.kek,
          }),
          storage,
        );
      },
    });
    providers.push({
      provide: AuditExportWorker,
      inject: [AuditExportService, PinoLogger],
      useFactory: (service: AuditExportService, logger: PinoLogger) =>
        new AuditExportWorker(service, logger),
    });
    providers.push({
      provide: PersonalExportService,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new PersonalExportService(
          db,
          new EncryptedObjectStorage(storage),
          createOrganizationKeyProvider({
            activeKekKid: config.documentObjectKeys.kekKid,
            resolveKek: () => config.documentObjectKeys.kek,
          }),
          storage,
        );
      },
    });
    providers.push({
      provide: PersonalExportWorker,
      inject: [PersonalExportService, PinoLogger],
      useFactory: (service: PersonalExportService, logger: PinoLogger) =>
        new PersonalExportWorker(service, logger),
    });
    providers.push({
      provide: OrganizationDeletionService,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new OrganizationDeletionService(
          db,
          createOrganizationKeyProvider({
            activeKekKid: config.documentObjectKeys.kekKid,
            resolveKek: () => config.documentObjectKeys.kek,
          }),
          config.queuePrefix,
          storage,
        );
      },
    });
    providers.push({
      provide: OrganizationDeletionWorker,
      inject: [OrganizationDeletionService, PinoLogger],
      useFactory: (service: OrganizationDeletionService, logger: PinoLogger) =>
        new OrganizationDeletionWorker(service, logger),
    });
    providers.push({
      provide: AccountDeletionService,
      inject: [TenantDatabase, StoragePort],
      useFactory: (db: TenantDatabase, storage: StoragePort) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new AccountDeletionService(db, config.queuePrefix, storage);
      },
    });
    providers.push({
      provide: AccountDeletionWorker,
      inject: [AccountDeletionService, PinoLogger],
      useFactory: (service: AccountDeletionService, logger: PinoLogger) =>
        new AccountDeletionWorker(service, logger),
    });
    providers.push({
      provide: DocumentOcrBackfillService,
      inject: [TenantDatabase],
      useFactory: (db: TenantDatabase) => {
        if (config.runtime !== 'document-worker')
          throw new Error('Invalid runtime');
        return new DocumentOcrBackfillService(
          db,
          config.database.appUrl,
          config.documents.ocrPageCap,
        );
      },
    });
  }
  if (config.runtime === 'dispatcher')
    providers.push({
      provide: OutboxDispatcher,
      inject: [OutboxRepository, QueueProducer],
      useFactory: (repository: OutboxRepository, producer: QueueProducer) =>
        new OutboxDispatcher(
          repository,
          new DispatcherSession(config.database.appUrl),
          producer,
          config.dispatcher,
        ),
    });
  const capacity = config.runtime === 'api' || config.runtime === 'ai-worker';
  const tokens: InjectionToken[] =
    config.runtime === 'api'
      ? [QueueProducer, StoragePort, StreamHub]
      : config.runtime === 'document-worker'
        ? [
            StoragePort,
            QueueConsumer,
            DocumentReconcileService,
            DocumentProcessor,
            DocumentCleanupWorker,
            OcrProcessor,
            PreviewProcessor,
            DocumentOcrBackfillService,
            AuditExportWorker,
            PersonalExportWorker,
            OrganizationDeletionWorker,
            AccountDeletionWorker,
          ]
        : config.runtime === 'ai-worker'
          ? [
              QueueConsumer,
              StepExecutor,
              RunStreams,
              CancelSignals,
              ChatTitleService,
              OperationExpirySweep,
              TabularExtractionWorker,
            ]
          : [QueueProducer, OutboxDispatcher];
  if (capacity) tokens.push(AiCapacityRepository);
  if (config.runtime === 'ai-worker') tokens.push(ChatCleanupWorker);
  providers.push({
    provide: RuntimeLifecycle,
    inject: [TenantDatabase, HealthIndicators, PinoLogger, ...tokens],
    useFactory: (
      db: TenantDatabase,
      indicators: HealthIndicators,
      logger: PinoLogger,
      ...dependencies: (
        | QueueProducer
        | QueueConsumer
        | StoragePort
        | OutboxDispatcher
        | AiCapacityRepository
        | StepExecutor
        | RunStreams
        | CancelSignals
        | StreamHub
        | ChatCleanupWorker
        | ChatTitleService
        | OperationExpirySweep
        | AddinPurgeSweep
        | DocumentReconcileService
        | DocumentProcessor
        | DocumentCleanupWorker
        | OcrProcessor
        | PreviewProcessor
        | DocumentOcrBackfillService
        | AuditExportWorker
        | PersonalExportWorker
        | OrganizationDeletionWorker
        | AccountDeletionWorker
        | TabularExtractionWorker
      )[]
    ) =>
      new RuntimeLifecycle(
        config,
        db,
        indicators,
        logger,
        dependencies.find(
          (x): x is QueueProducer => x instanceof QueueProducer,
        ),
        dependencies.find((x): x is StoragePort => x instanceof StoragePort),
        dependencies.find(
          (x): x is QueueConsumer => x instanceof QueueConsumer,
        ),
        dependencies.find(
          (x): x is OutboxDispatcher => x instanceof OutboxDispatcher,
        ),
        dependencies.find(
          (x): x is AiCapacityRepository => x instanceof AiCapacityRepository,
        ),
        dependencies.find((x): x is StepExecutor => x instanceof StepExecutor),
        dependencies.find((x): x is RunStreams => x instanceof RunStreams),
        dependencies.find(
          (x): x is CancelSignals => x instanceof CancelSignals,
        ),
        dependencies.find((x): x is StreamHub => x instanceof StreamHub),
        dependencies.find(
          (x): x is ChatCleanupWorker => x instanceof ChatCleanupWorker,
        ),
        dependencies.find(
          (x): x is ChatTitleService => x instanceof ChatTitleService,
        ),
        dependencies.find(
          (x): x is OperationExpirySweep => x instanceof OperationExpirySweep,
        ),
        dependencies.find(
          (x): x is AddinPurgeSweep => x instanceof AddinPurgeSweep,
        ),
        dependencies.find(
          (x): x is DocumentReconcileService =>
            x instanceof DocumentReconcileService,
        ),
        dependencies.find(
          (x): x is DocumentProcessor => x instanceof DocumentProcessor,
        ),
        dependencies.find(
          (x): x is DocumentCleanupWorker => x instanceof DocumentCleanupWorker,
        ),
        dependencies.find((x): x is OcrProcessor => x instanceof OcrProcessor),
        dependencies.find(
          (x): x is PreviewProcessor => x instanceof PreviewProcessor,
        ),
        dependencies.find(
          (x): x is DocumentOcrBackfillService =>
            x instanceof DocumentOcrBackfillService,
        ),
        dependencies.find(
          (x): x is AuditExportWorker => x instanceof AuditExportWorker,
        ),
        dependencies.find(
          (x): x is PersonalExportWorker => x instanceof PersonalExportWorker,
        ),
        dependencies.find(
          (x): x is OrganizationDeletionWorker =>
            x instanceof OrganizationDeletionWorker,
        ),
        dependencies.find(
          (x): x is AccountDeletionWorker => x instanceof AccountDeletionWorker,
        ),
        dependencies.find(
          (x): x is TabularExtractionWorker =>
            x instanceof TabularExtractionWorker,
        ),
      ),
  });
  return providers;
}
