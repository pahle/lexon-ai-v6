import { Redis } from 'ioredis';
import {
  TabularReviewStreamEventSchema,
  type TabularReviewStreamEvent,
} from '@lexon/contracts';
import type { SseSink } from '../../infrastructure/queue/stream-hub.js';
import type {
  SseStreamReader,
  StreamSubscription as ReaderSubscription,
} from '../../infrastructure/queue/sse-stream-reader.js';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import type { TenantRequestContext } from '../identity-access/index.js';
import { IdentityError } from '../identity-access/index.js';
import { TabularReviewAccessService } from './tabular-review-access.service.js';

/** Stream keys carry opaque review IDs only; event payloads carry statuses,
 * counters, and versions — never values, questions, or document content. */
export function reviewStreamKey(prefix: string, reviewId: string): string {
  return `${prefix}:tabular-review:${reviewId}:events`;
}

const deletionSentinelKey = (streamKey: string) => `${streamKey}:deletion`;
const PUBLISH_WITHOUT_DELETION_SCRIPT = `
if redis.call('exists', KEYS[2]) == 1 then
  return 0
end
return redis.call('xadd', KEYS[1], 'MAXLEN', '~', '512', '*', 'event', ARGV[1])
`;

export class ReviewStreamPublisher {
  readonly #client: Redis;
  readonly #prefix: string;

  constructor(url: string, prefix: string) {
    this.#prefix = prefix;
    this.#client = new Redis(url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      connectTimeout: 500,
      commandTimeout: 1000,
    });
    this.#client.on('error', () => undefined);
  }

  async publish(
    reviewId: string,
    event: TabularReviewStreamEvent,
  ): Promise<void> {
    const parsed = TabularReviewStreamEventSchema.parse(event);
    try {
      if (this.#client.status === 'wait') await this.#client.connect();
      const key = reviewStreamKey(this.#prefix, reviewId);
      await this.#client.eval(
        PUBLISH_WITHOUT_DELETION_SCRIPT,
        2,
        key,
        deletionSentinelKey(key),
        JSON.stringify(parsed),
      );
    } catch {
      // Publication is best-effort: subscribers reconcile from the
      // PostgreSQL snapshot whenever the stream has a gap.
    }
  }

  async close(): Promise<void> {
    this.#client.disconnect();
  }
}

class BoundedSemaphore {
  #active = 0;
  constructor(
    private readonly limit: number,
    private readonly releaseHook?: () => void,
  ) {}
  tryAcquire(): (() => void) | null {
    if (this.#active >= this.limit) return null;
    this.#active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active -= 1;
    };
  }
  get active(): number {
    return this.#active;
  }
}

export interface ReviewEventsConnectResult {
  close(): Promise<void>;
}

/** Thin review-scoped SSE service over the shared multi-key stream reader:
 * admission semaphore, snapshot-then-live ordering, XRANGE replay for known
 * cursors, snapshot recovery after gaps, and heartbeat frames. */
export class TabularReviewEventsService {
  readonly #admission: BoundedSemaphore;
  constructor(
    private readonly database: TenantDatabase,
    private readonly access: TabularReviewAccessService,
    private readonly reader: SseStreamReader,
    private readonly publisherPrefix: string,
    admissionLimit = 100,
    private readonly heartbeatMs = 15_000,
  ) {
    this.#admission = new BoundedSemaphore(admissionLimit);
  }

  async connect(
    ctx: TenantRequestContext,
    reviewId: string,
    lastEventId: string | undefined,
    sink: SseSink,
  ): Promise<ReviewEventsConnectResult> {
    const release = this.#admission.tryAcquire();
    if (!release) throw new IdentityError('STREAM_UNAVAILABLE', 503);
    try {
      await this.database.withTenant(ctx, (tx) =>
        this.access.requireReadInSession(tx, reviewId),
      );
      const key = reviewStreamKey(this.publisherPrefix, reviewId);
      let closed = false;
      const writeEvent = (id: string | undefined, data: string): boolean =>
        sink.write(id === undefined ? { data } : { id, data });
      // Replay only when the caller's cursor still exists in the bounded
      // stream. A stale cursor means the client missed events, so the server
      // signals snapshot invalidation and the client re-reads the
      // authoritative PostgreSQL snapshot through the REST API.
      if (lastEventId) {
        if (await this.reader.contains(key, lastEventId)) {
          const latest = await this.reader.latest(key);
          const entries = await this.reader.range(
            key,
            lastEventId,
            latest ?? '+',
          );
          if (entries)
            for (const entry of entries) writeEvent(entry.id, entry.event);
        } else {
          writeEvent(
            undefined,
            JSON.stringify({
              type: 'snapshot_invalidated',
              reviewId,
              reasonCode: 'cursor-gap',
              occurredAt: new Date().toISOString(),
            } satisfies TabularReviewStreamEvent),
          );
        }
      }
      const subscription: ReaderSubscription = {
        key,
        cursor: lastEventId ?? '0-0',
        receive: (entry) => {
          if (!closed) writeEvent(entry.id, entry.event);
        },
      };
      this.reader.add(subscription);
      const heartbeat = setInterval(() => {
        if (!closed) sink.write({ data: ':heartbeat' });
      }, this.heartbeatMs);
      heartbeat.unref?.();
      return {
        close: async () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          this.reader.remove(subscription);
          release();
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  }
}
