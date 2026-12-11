// F20 task 6 (spec S7, Review Focus #2/#3): the Sentry envelope tunnel.
// Fail-closed pipeline: configuration, origin, content type, rate limit,
// streaming byte cap, strict envelope-header allowlist, then a raw-bytes
// forward to the configured relay — never the request's DSN host, and never
// with browser credentials. Logs are K3-only events with zero envelope bytes.
import {
  Inject,
  Injectable,
  Optional,
  type NestMiddleware,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { isIP } from 'node:net';
import { Redis } from 'ioredis';
import {
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
} from 'rate-limiter-flexible';
import { RUNTIME_CONFIG } from '../../config/config.module.js';
import type { ApiConfig } from '../../config/runtime-config.js';
import {
  envelopeUpstreamUrl,
  validateEnvelopeHeader,
} from './sentry-tunnel.service.js';

// Mirrors modules/identity-access/client-address.ts semantics without
// crossing the infrastructure boundary: X-Forwarded-For is honored only
// when the immediate peer is a configured trusted proxy.
function resolveClientIp(
  peer: string | undefined,
  xff: string | undefined,
  trustedProxies: readonly string[],
): string {
  const fallback = peer && isIP(peer) ? peer : '0.0.0.0';
  if (!peer || !isIP(peer)) return fallback;
  if (!trustedProxies.length) return peer;
  const peerTrusted = trustedProxies.some((proxy) => {
    if (proxy === peer) return true;
    const [address, prefix] = proxy.split('/');
    if (prefix === undefined || isIP(peer) !== isIP(address ?? ''))
      return false;
    // Cheap subnet approximation: exact octet-prefix match for v4.
    if (isIP(peer) === 4) {
      const bits = Number(prefix);
      if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
      const toInt = (ip: string) =>
        ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0);
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return (toInt(peer) & mask) === (toInt(address!) & mask);
    }
    return false;
  });
  if (!peerTrusted) return peer;
  if (!xff) return peer;
  const chain = xff
    .split(',')
    .map((value) => value.trim())
    .filter((value) => isIP(value));
  return chain[0] ?? peer;
}

@Injectable()
export class SentryTunnelMiddleware implements NestMiddleware {
  readonly #limiter?: RateLimiterRedis;
  readonly #limiterClient?: Redis;

  constructor(
    @Optional() @Inject(RUNTIME_CONFIG) private readonly config: ApiConfig,
    private readonly logger: PinoLogger,
  ) {
    if (config.telemetry.sentryRelayUrl) {
      this.#limiterClient = new Redis(config.valkey.limiterUrl, {
        lazyConnect: true,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        connectTimeout: 1000,
        commandTimeout: 1000,
      });
      this.#limiterClient.on('error', () => undefined);
      void this.#limiterClient.connect().catch(() => undefined);
      const points = config.telemetry.sentryTunnelRateLimitPoints;
      const duration = config.telemetry.sentryTunnelRateLimitDurationS;
      this.#limiter = new RateLimiterRedis({
        storeClient: this.#limiterClient,
        keyPrefix: `${config.queuePrefix}:rl:sentry-tunnel:`,
        points,
        duration,
        // LEX-ARC-001 §5.4: when Valkey is down the tunnel degrades to a
        // bounded per-process limiter instead of failing open entirely.
        insuranceLimiter: new RateLimiterMemory({ points, duration }),
      });
    }
  }

  onModuleDestroy(): void {
    this.#limiterClient?.disconnect();
  }

  #reject(response: Response, status: number, body: object, reason: string) {
    this.logger.info({ event: 'sentry_tunnel_rejected', status, reason });
    response.status(status).json(body);
  }

  async use(
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> {
    void next;
    const telemetry = this.config.telemetry;
    // 1. Tunnel configured at all?
    if (
      !telemetry.sentryRelayUrl ||
      telemetry.sentryTunnelAllowedDsns.length === 0 ||
      !this.#limiter
    ) {
      this.#reject(
        response,
        503,
        { code: 'TUNNEL_UNAVAILABLE' },
        'unconfigured',
      );
      return;
    }
    // 2. Same-origin discipline.
    const origin = request.headers.origin;
    if (
      (typeof origin === 'string' && origin !== this.config.auth.origin) ||
      request.headers['sec-fetch-site'] === 'cross-site'
    ) {
      this.#reject(response, 403, { code: 'TUNNEL_FORBIDDEN' }, 'origin');
      return;
    }
    // 3. Content-Type must be a sentry envelope media type.
    const contentType = String(request.headers['content-type'] ?? '')
      .split(';')[0]
      ?.trim()
      .toLowerCase();
    if (
      contentType !== 'application/x-sentry-envelope' &&
      contentType !== 'text/plain'
    ) {
      this.#reject(
        response,
        400,
        { code: 'TUNNEL_BAD_CONTENT_TYPE' },
        'content_type',
      );
      return;
    }
    // 4. Rate limit by trusted client IP.
    const clientIp = resolveClientIp(
      request.socket.remoteAddress,
      typeof request.headers['x-forwarded-for'] === 'string'
        ? request.headers['x-forwarded-for']
        : undefined,
      this.config.auth.trustedProxies,
    );
    try {
      await this.#limiter.consume(clientIp);
    } catch (error) {
      if (error instanceof RateLimiterRes) {
        response.setHeader(
          'Retry-After',
          Math.max(1, Math.ceil(error.msBeforeNext / 1000)),
        );
        this.#reject(
          response,
          429,
          { code: 'TUNNEL_RATE_LIMITED' },
          'rate_limited',
        );
        return;
      }
      this.#reject(
        response,
        503,
        { code: 'TUNNEL_UNAVAILABLE' },
        'limiter_error',
      );
      return;
    }
    // 5. Stream the raw body with a hard byte cap — chunked or not, the
    //    instant the cap is exceeded the stream is destroyed with a 413.
    const raw = await new Promise<Buffer | 'too_large' | 'empty'>((resolve) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let settled = false;
      const finish = (value: Buffer | 'too_large' | 'empty') => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      request.on('data', (chunk: Buffer) => {
        if (settled) return;
        bytes += chunk.length;
        if (bytes > telemetry.sentryTunnelMaxBodyBytes) {
          // Pause rather than destroy: the socket must stay alive long
          // enough to deliver the 413, then it is torn down so unread
          // bytes can never corrupt a reused connection.
          request.pause();
          finish('too_large');
          return;
        }
        chunks.push(chunk);
      });
      request.on('end', () => {
        if (bytes === 0) finish('empty');
        else finish(Buffer.concat(chunks));
      });
      request.on('error', () =>
        finish(bytes === 0 ? 'empty' : Buffer.concat(chunks)),
      );
      request.on('close', () => {
        if (!settled && bytes === 0) finish('empty');
      });
    });
    if (raw === 'too_large') {
      if (!response.headersSent) {
        response.on('finish', () => request.socket?.destroy());
        this.#reject(response, 413, { code: 'TUNNEL_TOO_LARGE' }, 'too_large');
      }
      return;
    }
    if (raw === 'empty') {
      this.#reject(response, 400, { code: 'TUNNEL_EMPTY' }, 'empty');
      return;
    }
    // 6. Envelope header line strict validation.
    const newline = raw.indexOf(0x0a);
    const headerLine = (newline >= 0 ? raw.subarray(0, newline) : raw).toString(
      'utf8',
    );
    const verdict = validateEnvelopeHeader(
      headerLine,
      telemetry.sentryTunnelAllowedDsns,
    );
    if (!verdict.ok) {
      this.#reject(
        response,
        verdict.status,
        {
          code:
            verdict.status === 400 ? 'TUNNEL_BAD_ENVELOPE' : 'TUNNEL_FORBIDDEN',
        },
        verdict.reason,
      );
      return;
    }
    // 7. Forward raw bytes only — zero browser headers ever leave here.
    const upstreamUrl = envelopeUpstreamUrl(
      telemetry.sentryRelayUrl,
      verdict.matched.projectId,
    );
    try {
      const upstream = await fetch(upstreamUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: new Uint8Array(raw),
        signal: AbortSignal.timeout(telemetry.sentryTunnelTimeoutMs),
      });
      if (upstream.status >= 200 && upstream.status < 300) {
        this.logger.info({ event: 'sentry_tunnel_forwarded' });
        response.status(202).json({ accepted: true });
        return;
      }
      this.#reject(
        response,
        503,
        { code: 'TUNNEL_UPSTREAM_UNAVAILABLE' },
        'upstream_status',
      );
    } catch {
      this.#reject(
        response,
        503,
        { code: 'TUNNEL_UPSTREAM_UNAVAILABLE' },
        'upstream_error',
      );
    }
  }
}
