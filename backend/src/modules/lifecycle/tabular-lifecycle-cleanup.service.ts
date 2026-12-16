import type { Redis } from 'ioredis';
import { TabularLifecycleLane } from '../../infrastructure/db/index.js';
import type { StoragePort } from '../../infrastructure/storage/index.js';

/** Service-lane tabular deletion converger. Admission rows are written in
 * the same transaction as the review/document/matter mutation; this worker
 * only deletes already-captured bytes and Valkey keys, then marks the row
 * complete. Re-entry is stable because storage/Redis deletes are idempotent
 * and completion is a convergent SQL transition. */
export class TabularLifecycleCleanupService {
  readonly #lane: TabularLifecycleLane;

  constructor(
    appUrl: string,
    private readonly storage: Pick<StoragePort, 'delete'>,
    private readonly redis: Pick<Redis, 'del'>,
  ) {
    this.#lane = new TabularLifecycleLane(appUrl);
  }

  async processDue(limit = 100): Promise<number> {
    const rows = await this.#lane.cleanupPending(limit);
    let completed = 0;
    for (const row of rows) {
      let removed = true;
      for (const key of row.object_keys ?? []) {
        try {
          await this.storage.delete(key);
        } catch {
          removed = false;
        }
      }
      const streamKeys = row.stream_keys ?? [];
      if (streamKeys.length) {
        try {
          await this.redis.del(...streamKeys);
        } catch {
          removed = false;
        }
      }
      if (!removed) continue;
      if (await this.#lane.cleanupFinish(row.org_id, row.id)) completed += 1;
    }
    return completed;
  }

  async close(): Promise<void> {
    await this.#lane.close();
  }
}
