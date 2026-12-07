import type { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  OutboxRepository,
  documentOcrJobId,
  DocumentOcrBackfillLane,
} from '../../infrastructure/db/index.js';
import { requireSession } from '../../infrastructure/db/index.js';

export interface DocumentOcrBackfillResult {
  scanned: number;
  enqueued: number;
  completed: boolean;
  /** True when the durable completion marker was already set — the sweep is
   * a one-time boot task and every later start is a no-op. */
  alreadyComplete: boolean;
}

/** F7.1 task 10 step 8 (spec §4.3 decision 15) — the one-time backfill sweep
 * for pre-orchestration versions. Resumable by construction: the scan
 * criterion is self-resuming (a version leaves the candidate set the moment
 * it is marked queued, so a crashed sweep simply re-scans the oldest
 * remaining first), per-version work is atomic (the state transition and
 * the outbox row commit in one transaction), the deterministic job ids make
 * any overlap harmless, and the durable ops-table marker makes completion
 * permanent across worker restarts. Observable through the same states as
 * the live pipeline — each version walks queued → running → done exactly
 * like a fresh upload. */
export class DocumentOcrBackfillService {
  readonly #outbox: OutboxRepository;
  readonly #lane: DocumentOcrBackfillLane;

  constructor(
    private readonly database: TenantDatabase,
    appUrl: string,
    private readonly pageCap: number,
    private readonly batchSize: number = 100,
  ) {
    if (
      !Number.isSafeInteger(pageCap) ||
      pageCap < 1 ||
      !Number.isSafeInteger(this.batchSize) ||
      this.batchSize < 1 ||
      !appUrl
    )
      throw new Error('Invalid OCR backfill configuration');
    this.#outbox = new OutboxRepository(database);
    this.#lane = new DocumentOcrBackfillLane(appUrl);
  }

  async close(): Promise<void> {
    await this.#lane.close();
  }

  /** Runs the sweep to completion. Oldest-first: the scan is ordered
   * (created_at, id) ascending and every batch re-scans the remaining
   * candidates, so the oldest never-yet-queued version is always next. */
  async sweep(): Promise<DocumentOcrBackfillResult> {
    const before = await this.#lane.status();
    if (before.completed)
      return {
        scanned: before.scanned,
        enqueued: before.enqueued,
        completed: true,
        alreadyComplete: true,
      };
    let enqueued = 0;
    for (;;) {
      const rows = await this.#lane.scan(this.batchSize);
      if (rows.length === 0) {
        await this.#lane.complete();
        const after = await this.#lane.status();
        return {
          scanned: after.scanned,
          enqueued: after.enqueued,
          completed: true,
          alreadyComplete: false,
        };
      }
      for (const row of rows) {
        const total = Math.min(row.low_text_count, this.pageCap);
        const limitTotal = Math.max(0, row.low_text_count - this.pageCap);
        const queued = await this.database.withTenant(
          { orgId: row.org_id },
          async (tx) => {
            const { client } = requireSession(tx);
            const marked = await client.query(
              'SELECT ops.document_ocr_mark_queued($1,$2,$3,$4) AS r',
              [row.org_id, row.id, total, limitTotal],
            );
            const outcome = (
              marked.rows[0] as { r: { marked: boolean } } | undefined
            )?.r;
            if (!outcome?.marked) return false;
            await this.#outbox.append(
              tx,
              {
                type: 'document.ocr.v1',
                ctx: { orgId: row.org_id },
                payload: { documentVersionId: row.id },
              },
              { id: documentOcrJobId(row.id), queue: 'doc-ocr' },
            );
            return true;
          },
        );
        if (queued) enqueued += 1;
      }
      // Durable progress after every batch — a crash here loses at most one
      // batch of scan work, and the enqueueing itself is idempotent.
      await this.#lane.record(rows.length, enqueued);
      enqueued = 0;
    }
  }
}
