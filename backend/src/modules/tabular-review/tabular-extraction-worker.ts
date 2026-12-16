import type { JobEnvelope } from '../../infrastructure/db/index.js';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import type {
  DurableJobContext,
  DurableJobResult,
} from '../../infrastructure/queue/job-contracts.js';
import { TabularReviewRepository } from './tabular-review.repository.js';

/** F13 row extraction worker. Cancellation and generation fencing are decided
 * before any document content or model work is touched; a superseded delivery
 * is idempotently complete because BullMQ is at-least-once. */
export class TabularExtractionWorker {
  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new TabularReviewRepository(),
  ) {}

  async execute(
    job: Extract<JobEnvelope, { type: 'tabular.extract.v1' }>,
    _context: DurableJobContext,
  ): Promise<DurableJobResult> {
    void _context;
    return this.database.withTenant(job.ctx, async (tx) => {
      const run = await this.repository.lockRun(
        tx,
        job.payload.reviewId,
        job.payload.runId,
      );
      if (
        !run ||
        run.generation !== job.payload.generation ||
        run.status === 'cancelled' ||
        run.status === 'completed' ||
        run.status === 'completed_with_errors' ||
        run.status === 'failed'
      )
        return { kind: 'done' };
      throw new Error('Tabular extraction unavailable');
    });
  }
}
