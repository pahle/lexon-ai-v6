import { Redis } from 'ioredis';
import { RateLimiterRedis } from 'rate-limiter-flexible';

/** Document-specific fixed-window limiter (spec §5: 30 upload sessions per
 * user per hour by default). Deliberately separate from the auth action
 * limiter — document pressure must never consume authentication budget.
 * Fail-closed like the auth limiter: when the store is unavailable the
 * consume rejects, because an unbounded upload pipe is worse than a refused
 * one. */
export interface DocumentLimiterOptions {
  url: string;
  prefix?: string;
  points?: number;
  windowSeconds?: number;
}

export class DocumentLimiter {
  readonly #client: Redis;
  readonly #sessions: RateLimiterRedis;
  private constructor(options: DocumentLimiterOptions) {
    this.#client = new Redis(options.url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      connectTimeout: 1000,
      commandTimeout: 1000,
    });
    this.#client.on('error', () => undefined);
    this.#sessions = new RateLimiterRedis({
      storeClient: this.#client,
      keyPrefix: `${options.prefix ?? 'rl:document:'}upload-session`,
      points: options.points ?? 30,
      duration: options.windowSeconds ?? 3600,
      rejectIfRedisNotReady: true,
    });
  }

  static async create(
    options: DocumentLimiterOptions,
  ): Promise<DocumentLimiter> {
    const limiter = new DocumentLimiter(options);
    try {
      await limiter.#client.connect();
      return limiter;
    } catch {
      limiter.#client.disconnect();
      throw new Error('Document limiter unavailable');
    }
  }

  /** Resolves when the user is within budget; rejects otherwise. The caller
   * maps the rejection to the 429 contract — this class never decides HTTP. */
  async consumeSession(userId: string): Promise<boolean> {
    try {
      await this.#sessions.consume(userId, 1);
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.#client.disconnect();
  }

  /** Nest lifecycle hook — without it the ioredis connection keeps the event
   * loop alive when boot fails after module construction (the API startup-
   * failure contract requires the process to exit). */
  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
