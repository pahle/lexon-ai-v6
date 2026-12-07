import { Redis } from 'ioredis';
import { RateLimiterRedis } from 'rate-limiter-flexible';

/**
 * F7.1 §4.2 — the per-org rolling-window OCR page allowance.
 *
 * Mechanism choice (ledger-documented): rate-limiter-flexible 11.2.3's stock
 * `RateLimiterRedis` is a fixed-window counter — its Lua increments the
 * counter BEFORE the capacity check, so a rejected consume still inflates
 * consumption, and the window resets at fixed boundaries rather than rolling.
 * Both properties violate the spec: a job must consume only its FULL
 * remaining page count atomically or NOTHING, and the 24h allowance must
 * free continuously as entries age. The library's documented
 * `customIncrTtlLuaScript` hook (the script receives KEYS[1]=key,
 * ARGV[1]=points, ARGV[2]=window seconds, ARGV[3]=capacity, ARGV[4]=duration
 * and returns {consumed, ttl_ms}; consume rejects when consumed > capacity)
 * is the supported mechanism, so the rolling semantics live in one Lua
 * script executed atomically by Valkey:
 *
 * - the bucket is a sorted set of per-page consumption events scored by
 *   their millisecond timestamp (redis TIME, single-node — no client clock);
 * - expired events are pruned inside the same script invocation;
 * - when the full count fits, all events are added in the same atomic step
 *   (member names carry the pre-consume cardinality, so same-millisecond
 *   scripts can never collide and undercount);
 * - when it does not fit, NOTHING is added and the script returns
 *   capacity+1 — forcing the library rejection — with ttl set to the
 *   milliseconds until the oldest-blocking events age out, which surfaces
 *   as `msBeforeNext` and drives the OCR worker's delayed re-check.
 *
 * Fail-closed like the document limiter: when the store is unavailable the
 * consume rejects, because an unbounded OCR pipe is worse than a refused
 * one.
 */
const rollingWindowLuaScript = `
local now = redis.call('TIME')
local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)
local windowMs = tonumber(ARGV[2]) * 1000
local capacity = tonumber(ARGV[3])
local n = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs - windowMs)
local count = redis.call('ZCARD', KEYS[1])
if count + n <= capacity then
  for i = 1, n do
    redis.call('ZADD', KEYS[1], nowMs, tostring(nowMs) .. ':' .. tostring(count) .. ':' .. tostring(i))
  end
  redis.call('PEXPIRE', KEYS[1], windowMs)
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  local ttl = windowMs
  if oldest[2] then
    ttl = math.max(1, tonumber(oldest[2]) + windowMs - nowMs)
  end
  return { count + n, ttl }
else
  local need = count + n - capacity
  local blocking = redis.call('ZRANGE', KEYS[1], need - 1, need - 1, 'WITHSCORES')
  local waitMs = windowMs
  if blocking[2] then
    waitMs = math.max(1, tonumber(blocking[2]) + windowMs - nowMs)
  end
  redis.call('PEXPIRE', KEYS[1], windowMs)
  return { capacity + 1, waitMs }
end
`;

export interface OcrAllowanceOptions {
  url: string;
  prefix?: string;
  capacityPages: number;
  windowSeconds: number;
}

export type OcrAllowanceConsume =
  | Readonly<{ consumed: true }>
  | Readonly<{ consumed: false; retryAfterMs: number }>;

export class OcrAllowance {
  readonly #client: Redis;
  readonly #pages: RateLimiterRedis;
  readonly #prefix: string;
  private constructor(options: OcrAllowanceOptions) {
    this.#client = new Redis(options.url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      connectTimeout: 1000,
      commandTimeout: 1000,
    });
    this.#client.on('error', () => undefined);
    // Key layout: `<prefix>pages:<orgId>` — the library prepends keyPrefix
    // to the org id passed to consume.
    this.#prefix = `${options.prefix ?? 'rl:ocr:'}pages`;
    this.#pages = new RateLimiterRedis({
      storeClient: this.#client,
      keyPrefix: this.#prefix,
      points: options.capacityPages,
      duration: options.windowSeconds,
      customIncrTtlLuaScript: rollingWindowLuaScript,
      rejectIfRedisNotReady: true,
    });
  }

  static async create(options: OcrAllowanceOptions): Promise<OcrAllowance> {
    if (
      !Number.isSafeInteger(options.capacityPages) ||
      options.capacityPages < 1 ||
      !Number.isSafeInteger(options.windowSeconds) ||
      options.windowSeconds < 1
    )
      throw new Error('OCR allowance unavailable');
    const allowance = new OcrAllowance(options);
    try {
      await allowance.#client.connect();
      return allowance;
    } catch {
      allowance.#client.disconnect();
      throw new Error('OCR allowance unavailable');
    }
  }

  /** Atomically consumes `pages` from the org's rolling allowance or NOTHING.
   * The rejection carries the milliseconds until enough capacity ages out —
   * the OCR worker uses it as the delayed re-check hint. A store failure is
   * indistinguishable from exhaustion on purpose (fail-closed): the job waits
   * in `waiting_capacity` and resumes when the store answers again. */
  async consumePages(
    orgId: string,
    pages: number,
  ): Promise<OcrAllowanceConsume> {
    try {
      await this.#pages.consume(orgId, pages);
      return { consumed: true };
    } catch (rejection) {
      const ms =
        rejection !== null &&
        typeof rejection === 'object' &&
        'msBeforeNext' in rejection &&
        typeof rejection.msBeforeNext === 'number' &&
        Number.isSafeInteger(rejection.msBeforeNext) &&
        rejection.msBeforeNext >= 1
          ? rejection.msBeforeNext
          : 1000;
      return { consumed: false, retryAfterMs: ms };
    }
  }

  async close(): Promise<void> {
    this.#client.disconnect();
  }

  /** Nest lifecycle hook — without it the ioredis connection keeps the event
   * loop alive when boot fails after module construction. */
  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
