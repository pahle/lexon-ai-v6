import type { JobEnvelope } from '../../infrastructure/db/index.js';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import type {
  DurableJobContext,
  DurableJobResult,
} from '../../infrastructure/queue/job-contracts.js';
import { TabularReviewRepository } from './tabular-review.repository.js';
import type { ReviewStreamPublisher } from './tabular-review-streams.js';

export interface TabularRowExtractionInput {
  readonly orgId: string;
  readonly userId: string;
  readonly reviewId: string;
  readonly runId: string;
  readonly rowId: string;
  readonly generation: number;
  readonly signal: AbortSignal;
}

export interface TabularRowExtractor {
  extractRow(input: TabularRowExtractionInput): Promise<unknown>;
}

const CANCELLATION_POLL_MS = 100;

/** F13 row extraction worker. Cancellation and generation fencing are decided
 * before any document content or model work is touched; a superseded delivery
 * is idempotently complete because BullMQ is at-least-once. */
export class TabularExtractionWorker {
  constructor(
    private readonly database: TenantDatabase,
    private readonly extractor?: TabularRowExtractor,
    private readonly publisher?: ReviewStreamPublisher,
    private readonly repository = new TabularReviewRepository(),
  ) {}

  /** Run reconciliation is committed inside the extraction transaction; the
   * stream frame is post-commit observability of that authoritative state. */
  private async publishTerminalRunStatus(
    job: Extract<JobEnvelope, { type: 'tabular.extract.v1' }>,
  ): Promise<void> {
    if (!this.publisher) return;
    const run = await this.database.withTenant(job.ctx, (tx) =>
      this.repository.lockRun(tx, job.payload.reviewId, job.payload.runId),
    );
    if (
      !run ||
      run.generation !== job.payload.generation ||
      !['completed', 'completed_with_errors', 'failed', 'cancelled'].includes(
        run.status,
      )
    )
      return;
    await this.publisher.publish(job.payload.reviewId, {
      type: 'run_status',
      reviewId: job.payload.reviewId,
      runId: job.payload.runId,
      status: run.status,
      generation: run.generation,
      completedCellCount: run.completedCellCount,
      errorCellCount: run.errorCellCount,
      occurredAt: new Date().toISOString(),
    });
  }

  private async fencedRun(
    job: Extract<JobEnvelope, { type: 'tabular.extract.v1' }>,
  ) {
    return this.database.withTenant(job.ctx, async (tx) =>
      this.repository.lockRun(tx, job.payload.reviewId, job.payload.runId),
    );
  }

  private static superseded(
    run: Awaited<ReturnType<TabularReviewRepository['lockRun']>> | null,
    generation: number,
  ): boolean {
    return (
      !run ||
      run.generation !== generation ||
      run.status === 'cancelled' ||
      run.status === 'completed' ||
      run.status === 'completed_with_errors' ||
      run.status === 'failed'
    );
  }

  async exhausted(
    job: Extract<JobEnvelope, { type: 'tabular.extract.v1' }>,
  ): Promise<'done' | 'retry'> {
    const run = await this.fencedRun(job);
    if (TabularExtractionWorker.superseded(run, job.payload.generation))
      return 'done';
    const snapshot = await this.database.withTenant(job.ctx, (tx) =>
      this.repository.executionSnapshot(
        tx,
        job.payload.reviewId,
        job.payload.rowId,
      ),
    );
    const targeted = snapshot.cells.filter(
      (cell) =>
        cell.runId === job.payload.runId &&
        (cell.status === 'pending' || cell.status === 'running'),
    );
    if (targeted.length === 0) return 'done';
    await this.database.withTenant(job.ctx, (tx) =>
      this.repository.completeExtractionGroup(tx, {
        reviewId: job.payload.reviewId,
        runId: job.payload.runId,
        rowId: job.payload.rowId,
        generation: job.payload.generation,
        usage: {
          modelCalls: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          costUsd: '0',
        },
        cells: targeted.map((cell) => ({
          columnId: cell.columnId,
          outcome: 'error' as const,
          value: null,
          citations: [],
          verificationState: 'not_applicable' as const,
          errorCode: 'AI_PROVIDER_UNAVAILABLE',
          modelId: null,
          inputTokens: null,
          outputTokens: null,
          cachedInputTokens: null,
          costUsd: null,
        })),
      }),
    );
    await this.publishTerminalRunStatus(job);
    return 'done';
  }

  async execute(
    job: Extract<JobEnvelope, { type: 'tabular.extract.v1' }>,
    context: DurableJobContext,
  ): Promise<DurableJobResult> {
    const initial = await this.fencedRun(job);
    if (TabularExtractionWorker.superseded(initial, job.payload.generation))
      return { kind: 'done' };
    if (!this.extractor) throw new Error('Tabular extraction unavailable');

    const controller = new AbortController();
    const abortFromWorker = () => controller.abort(context.signal.reason);
    if (context.signal.aborted) abortFromWorker();
    else
      context.signal.addEventListener('abort', abortFromWorker, {
        once: true,
      });
    let cancellationObserved = false;
    let polling = Promise.resolve();
    const pollCancellation = () => {
      polling = polling.then(async () => {
        if (controller.signal.aborted || cancellationObserved) return;
        try {
          const run = await this.fencedRun(job);
          if (TabularExtractionWorker.superseded(run, job.payload.generation)) {
            cancellationObserved = true;
            controller.abort(new Error('Tabular run superseded'));
          }
        } catch {
          // A bounded poll retries on the next tick; it never mutates state.
        }
      });
    };
    const timer = setInterval(pollCancellation, CANCELLATION_POLL_MS);
    try {
      await this.extractor.extractRow({
        orgId: job.ctx.orgId,
        userId: job.ctx.userId,
        reviewId: job.payload.reviewId,
        runId: job.payload.runId,
        rowId: job.payload.rowId,
        generation: job.payload.generation,
        signal: controller.signal,
      });
      await this.publishTerminalRunStatus(job);
      return { kind: 'done' };
    } catch (error) {
      if (cancellationObserved) return { kind: 'done' };
      throw error;
    } finally {
      clearInterval(timer);
      context.signal.removeEventListener('abort', abortFromWorker);
      await polling;
    }
  }
}
