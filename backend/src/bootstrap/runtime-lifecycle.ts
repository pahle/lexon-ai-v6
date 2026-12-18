import type { OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { AddinPurgeSweep } from '../modules/word-addin/addin-purge-sweep.js';
import type { RuntimeConfig } from '../config/runtime-config.js';
import {
  AiCapacityRepository,
  TenantDatabase,
} from '../infrastructure/db/index.js';
import {
  QueueProducer,
  QueueConsumer,
  CancelSignals,
  checkValkeyPolicy,
  closeValkeyPolicyClients,
  RunStreams,
} from '../infrastructure/queue/index.js';
import { StoragePort } from '../infrastructure/storage/index.js';
import {
  HealthIndicators,
  HealthWriter,
  type HealthSnapshot,
} from '../infrastructure/telemetry/index.js';
import {
  JobRegistry,
  OutboxDispatcher,
  parseJobEnvelope,
} from '../modules/platform/index.js';
import { OperationExpirySweep, StepExecutor } from '../modules/chat/index.js';
import {
  DocumentJobRegistry,
  DocumentCleanupWorker,
  DocumentReconcileService,
  OcrProcessor,
  PreviewProcessor,
  DocumentOcrBackfillService,
} from '../modules/documents/index.js';
import { DocumentProcessor } from '../modules/documents/pipeline/document-processor.js';
import { ChatCleanupWorker } from '../modules/chat/chat-cleanup.worker.js';
import { ChatTitleService } from '../modules/chat/chat-title.service.js';
import { AuditExportWorker } from '../modules/audit/audit-export.worker.js';
import { PersonalExportWorker } from '../modules/lifecycle/personal-export.worker.js';
import { OrganizationDeletionWorker } from '../modules/lifecycle/organization-deletion.worker.js';
import {
  createOrganizationKeyProvider,
  EncryptedObjectStorage,
} from '../infrastructure/storage/index.js';
import { TabularExportWorker } from '../modules/tabular-review/export/tabular-export.worker.js';
import { TabularReviewRepository } from '../modules/tabular-review/tabular-review.repository.js';
import { ReviewStreamPublisher } from '../modules/tabular-review/tabular-review-streams.js';
import { AccountDeletionWorker } from '../modules/lifecycle/account-deletion.worker.js';
import { TabularExtractionWorker } from '../modules/tabular-review/tabular-extraction-worker.js';
import type { PinoLogger } from 'nestjs-pino';
import type { StreamHub } from '../infrastructure/queue/stream-hub.js';
export class RuntimeLifecycle implements OnModuleInit, OnModuleDestroy {
  #closed = false;
  #reconcileTimer: ReturnType<typeof setInterval> | undefined;
  #abort = new AbortController();
  #dispatchTask: Promise<void> | undefined;
  #writer: HealthWriter | undefined;
  #tabularExportPublisher: ReviewStreamPublisher | undefined;
  constructor(
    private readonly config: RuntimeConfig,
    private readonly db: TenantDatabase,
    private readonly indicators: HealthIndicators,
    private readonly logger: PinoLogger,
    private readonly producer?: QueueProducer,
    private readonly storage?: StoragePort,
    private readonly consumer?: QueueConsumer,
    private readonly dispatcher?: OutboxDispatcher,
    private readonly capacity?: AiCapacityRepository,
    private readonly stepExecutor?: StepExecutor,
    private readonly runStreams?: RunStreams,
    private readonly cancelSignals?: CancelSignals,
    private readonly streamHub?: StreamHub,
    private readonly chatCleanupWorker?: ChatCleanupWorker,
    private readonly chatTitleService?: ChatTitleService,
    private readonly expirySweep?: OperationExpirySweep,
    private readonly addinPurgeSweep?: AddinPurgeSweep,
    private readonly documentReconcile?: DocumentReconcileService,
    private readonly documentProcessor?: DocumentProcessor,
    private readonly documentCleanup?: DocumentCleanupWorker,
    private readonly ocrProcessor?: OcrProcessor,
    private readonly previewProcessor?: PreviewProcessor,
    private readonly ocrBackfill?: DocumentOcrBackfillService,
    private readonly auditExportWorker?: AuditExportWorker,
    private readonly personalExportWorker?: PersonalExportWorker,
    private readonly organizationDeletionWorker?: OrganizationDeletionWorker,
    private readonly accountDeletionWorker?: AccountDeletionWorker,
    private readonly tabularExtractionWorker?: TabularExtractionWorker,
  ) {}
  async onModuleInit(): Promise<void> {
    try {
      const policy = await checkValkeyPolicy(
        this.config.valkey,
        undefined,
        this.config.runtime === 'api' || this.config.runtime === 'ai-worker'
          ? this.config.ai.streamsValkeyMaxMemoryBytes
          : undefined,
      );
      if (Object.values(policy).some((status) => status !== 'up'))
        throw new Error('Valkey startup policy unavailable');
      if (
        this.config.runtime === 'api' ||
        this.config.runtime === 'ai-worker'
      ) {
        if (!this.capacity)
          throw new Error('AI capacity repository unavailable');
        await this.capacity.configure(this.config.ai);
      }
      if (this.consumer) {
        if (this.config.runtime === 'document-worker') {
          // The document worker's registry admits exactly one type, driven
          // as cleanup-work: the pipeline manages its own claim lease and
          // stage fencing through the service-lane definers, so it needs
          // neither step permits nor a wrapping transaction.
          if (!this.documentProcessor)
            throw new Error('Document processor unavailable');
          const processor = this.documentProcessor;
          const documents = new DocumentJobRegistry();
          documents.registerDocumentProcessor({
            strategy: 'cleanup-work',
            handle: (job) => processor.execute(job),
          });
          if (this.documentCleanup)
            documents.registerDocumentCleanup({
              strategy: 'cleanup-work',
              handle: (job) => this.documentCleanup!.advance(job),
            });
          // F13: tabular XLSX export — cleanup-work strategy, conditional
          // queued→running claim makes duplicate deliveries idempotent.
          if (this.storage) {
            const storage = this.storage;
            const db = this.db;
            const exportKeys = createOrganizationKeyProvider({
              activeKekKid:
                this.config.runtime === 'document-worker'
                  ? this.config.documentObjectKeys.kekKid
                  : 'unconfigured',
              resolveKek: () => {
                if (this.config.runtime !== 'document-worker')
                  throw new Error('Document object keys are not configured');
                return this.config.documentObjectKeys.kek;
              },
            });
            this.#tabularExportPublisher = new ReviewStreamPublisher(
              this.config.valkey.streamsUrl,
              this.config.queuePrefix,
            );
            const exporter = new TabularExportWorker(
              db,
              new EncryptedObjectStorage(storage),
              exportKeys,
              new TabularReviewRepository(),
              this.#tabularExportPublisher,
            );
            documents.registerTabularExport({
              strategy: 'cleanup-work',
              handle: async (job) => {
                await exporter.executeExport({
                  ctx: job.ctx,
                  payload: job.payload,
                });
                return 'complete' as const;
              },
            });
          }
          // F7.1: the OCR orchestrator runs as cleanup-work on the doc-ocr
          // lane — it manages its own capacity gate, state machine, and
          // bounded retry count, needing neither step permits nor a
          // wrapping transaction.
          if (this.ocrProcessor) {
            const ocr = this.ocrProcessor;
            documents.registerDocumentOcr({
              strategy: 'cleanup-work',
              handle: (job) => ocr.execute(job),
            });
          }
          // F7.1 task 11: the preview rendition job runs as cleanup-work on
          // the doc-convert lane — the sandbox conversion is the only work,
          // busy is a delayed re-entry, and every other outcome terminates
          // through the state machine in one execution.
          if (this.previewProcessor) {
            const preview = this.previewProcessor;
            documents.registerDocumentPreview({
              strategy: 'cleanup-work',
              handle: (job) => preview.execute(job),
            });
          }
          await this.consumer.start(documents);
          // F7.1 §4.3 decision 15: the one-time backfill sweep runs at boot
          // after the consumer is up, resumable and idempotent — its durable
          // completion marker makes every later boot a no-op. Fire-and-
          // forget with logging, exactly like the reconcile cadence.
          if (this.ocrBackfill) {
            const backfill = this.ocrBackfill;
            void backfill
              .sweep()
              .then((counts) =>
                this.logger.info({ event: 'ocr_backfill_done', ...counts }),
              )
              .catch(() => this.logger.error({ event: 'ocr_backfill_failed' }));
          }
        }
        const registry = new JobRegistry();
        registry.register('platform.noop.v1', {
          strategy: 'short-transaction',
          handle: async () => undefined,
        });
        if (this.stepExecutor) {
          for (const type of [
            'run.start.v1',
            'run.advance.v1',
            'run.resume.v1',
          ])
            registry.register(type, {
              strategy: 'durable-step',
              handle: (job, context) =>
                this.stepExecutor!.execute(job, context),
              exhausted: (job) => this.stepExecutor!.exhausted(job),
            });
        }
        if (this.tabularExtractionWorker)
          registry.register('tabular.extract.v1', {
            strategy: 'durable-step',
            handle: (job, context) => {
              const parsed = parseJobEnvelope(job);
              if (parsed.type !== 'tabular.extract.v1')
                throw new Error('Invalid tabular extraction job');
              return this.tabularExtractionWorker!.execute(parsed, context);
            },
            exhausted: (job) => {
              const parsed = parseJobEnvelope(job);
              if (parsed.type !== 'tabular.extract.v1')
                throw new Error('Invalid tabular extraction job');
              return this.tabularExtractionWorker!.exhausted(parsed);
            },
          });
        if (this.chatCleanupWorker)
          registry.register('chat.cleanup.v1', {
            strategy: 'cleanup-work',
            handle: (job) => this.chatCleanupWorker!.advance(job),
          });
        if (this.chatTitleService)
          registry.register('chat.title.v1', {
            strategy: 'short-transaction',
            handle: async (tx, job) =>
              this.chatTitleService!.startWithin(tx, job),
          });
        if (this.expirySweep)
          registry.register('ai.operation-expiry.v1', {
            strategy: 'expiry-sweep',
            handle: () => this.expirySweep!.sweep(),
          });
        if (this.addinPurgeSweep)
          registry.register('wordaddin.purge.v1', {
            strategy: 'expiry-sweep',
            handle: () => this.addinPurgeSweep!.sweep(),
          });
        if (this.config.runtime !== 'document-worker')
          await this.consumer.start(registry);
        // §7: every replica upserts the same scheduler id; BullMQ converges
        // to one 60-second `ai.operation-expiry.v1` iteration producer.
        if (this.expirySweep) await this.consumer.scheduleOperationExpiry();
        if (this.addinPurgeSweep) await this.consumer.scheduleAddinPurge();
      }
      if (this.documentReconcile) {
        // The sweep runs locally inside the document worker — deliberately
        // not a cross-tenant outbox type. Failures are logged safe (counts
        // only) and retried next pass; the first pass runs at boot.
        const sweep = () =>
          this.documentReconcile!.reconcile(new Date()).then(
            (counts) =>
              this.logger.info({ event: 'document_reconcile_pass', ...counts }),
            () => this.logger.error({ event: 'document_reconcile_failed' }),
          );
        void sweep();
        const intervalMs =
          this.config.runtime === 'document-worker'
            ? this.config.documents.reconcileIntervalMs
            : 60000;
        this.#reconcileTimer = setInterval(() => void sweep(), intervalMs);
      }
      if (this.dispatcher)
        this.#dispatchTask = this.dispatcher.start(this.#abort.signal);
      if (this.config.runtime !== 'api') {
        this.#writer = new HealthWriter(
          this.config.health,
          () => this.snapshot(),
          undefined,
          () => this.logger.error({ event: 'health_write_failed' }),
        );
        await this.#writer.cycle();
        this.#writer.start();
      }
      this.logger.info({ event: 'runtime_started' });
    } catch {
      await this.onModuleDestroy();
      throw new Error('Runtime startup failed');
    }
  }
  async snapshot(): Promise<HealthSnapshot> {
    const dependencies = await this.indicators.check(this.config.runtime);
    const state = this.dispatcher?.status() ?? 'active';
    const progressing =
      (!this.dispatcher ||
        this.dispatcher.isProgressing(this.config.health.staleMs)) &&
      (!this.consumer ||
        this.consumer.isProgressing(this.config.health.staleMs));
    const live = !this.#closed && progressing;
    return {
      status: live ? state : 'unhealthy',
      liveness: live ? 'up' : 'down',
      readiness:
        live &&
        state !== 'unhealthy' &&
        Object.values(dependencies).every((value) => value === 'up')
          ? 'up'
          : 'down',
      writtenAt: new Date().toISOString(),
      dependencies,
    };
  }
  async onModuleDestroy(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#abort.abort();
    if (this.#reconcileTimer) clearInterval(this.#reconcileTimer);
    await this.#writer?.stop();
    await this.#dispatchTask;
    await this.documentReconcile?.close();
    await this.documentCleanup?.close();
    await this.ocrBackfill?.close();
    await this.consumer?.close();
    await this.cancelSignals?.close();
    await this.chatCleanupWorker?.close();
    await this.runStreams?.close();
    await this.streamHub?.close();
    await this.#tabularExportPublisher?.close();
    await this.producer?.close();
    await this.storage?.close();
    await closeValkeyPolicyClients();
    await this.db.close();
    this.logger.info({ event: 'runtime_stopped' });
  }
}
