import type { JobEnvelope } from '../../infrastructure/db/index.js';
import type { StoragePort } from '../../infrastructure/storage/index.js';
import { DocumentReconcileLane } from '../../infrastructure/db/index.js';

export interface DocumentCleanupOptions {
  readonly graceMs: number;
}

/** Fast-path consumer of `document.cleanup.v1`: purges the object keys
 * captured in the deletion work row once the grace window has passed, then
 * converges rows through the 0060 definer. Within grace the job stays
 * pending; after convergence re-entry is a stable complete. The reconcile
 * sweep drains the same lane as backstop — both paths are idempotent, and
 * a discovery-path sweep plus a work-lane drain can never resurrect or
 * double-count because the finish definer's DELETEs converge to no-ops. */
export class DocumentCleanupWorker {
  readonly #lane: DocumentReconcileLane;

  constructor(
    appUrl: string,
    private readonly storage: StoragePort,
    private readonly options: DocumentCleanupOptions,
  ) {
    if (!Number.isSafeInteger(options.graceMs) || options.graceMs < 1)
      throw new Error('Invalid cleanup configuration');
    this.#lane = new DocumentReconcileLane(appUrl);
  }

  async close(): Promise<void> {
    await this.#lane.close();
  }

  async advance(job: JobEnvelope): Promise<'pending' | 'complete'> {
    if (job.type !== 'document.cleanup.v1')
      throw new Error('Invalid document cleanup job');
    const documentId = (job.payload as { documentId?: string }).documentId;
    if (!documentId) throw new Error('Invalid document cleanup payload');
    const orgId = job.ctx.orgId;
    const now = Date.now();
    const graceBefore = new Date(now - this.options.graceMs);
    const due = await this.#lane.cleanupPending(graceBefore);
    const mine = due.find((row) => row.document_id === documentId);
    if (!mine) {
      // Not yet due — or already converged. The far-future probe sees every
      // row regardless of age: presence there means the work exists but the
      // grace window has not elapsed; absence means convergence already
      // happened (or the row never existed — equally terminal for this job).
      const everything = await this.#lane.cleanupPending(
        new Date('2100-01-01T00:00:00Z'),
      );
      return everything.some((row) => row.document_id === documentId)
        ? 'pending'
        : 'complete';
    }
    let bytesGone = true;
    for (const key of mine.object_keys) {
      try {
        await this.storage.delete(key);
      } catch {
        bytesGone = false;
      }
    }
    try {
      const objects = await this.storage.list(`active/${orgId}/${documentId}/`);
      for (const object of objects) await this.storage.delete(object.key);
    } catch {
      bytesGone = false;
    }
    if (!bytesGone) return 'pending';
    if (!(await this.#lane.cleanupFinish(orgId, documentId)))
      throw new Error('Document cleanup finish failed');
    return 'complete';
  }
}
