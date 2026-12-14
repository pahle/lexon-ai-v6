// F20 task 6 (spec S7, Review Focus #2/#3): live negative tests for the
// Sentry envelope tunnel — real Nest API over loopback HTTP, real Valkey
// rate limiting, and a capture server playing the relay upstream.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import { PinoLogger } from 'nestjs-pino';
import { test } from '../setup/file-services.js';
import { createTestApi as createApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';

const PUBLIC_KEY = 'a'.repeat(32);
const PROJECT_ID = '42';
const DSN_HOST = 'sentry.example.test';
const VALID_DSN = `https://${PUBLIC_KEY}@${DSN_HOST}/${PROJECT_ID}`;

interface Capture {
  method: string | undefined;
  path: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}
interface CaptureServer {
  server: Server;
  url: string;
  requests: Capture[];
  respond(status: number): void;
  close(): Promise<void>;
}
async function startCaptureServer(): Promise<CaptureServer> {
  const requests: Capture[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      res.writeHead(status).end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    requests,
    respond(next: number) {
      status = next;
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

function envelopeBody(dsn: string, extra = ''): string {
  return `${JSON.stringify({ dsn, event_id: 'a'.repeat(32) })}\n{"type":"event"}\n{"k3":"safe"}${extra}\n`;
}

function baseHeaders(): Record<string, string> {
  return { 'content-type': 'application/x-sentry-envelope' };
}

async function bootApi(
  services: Parameters<typeof createAuthEnvironment>[0],
  overrides: Record<string, string>,
) {
  const directory = await mkdtemp(join(tmpdir(), 'lexon-tunnel-'));
  const config = loadRuntimeConfig('api', {
    ...createAuthEnvironment(services, join(directory, 'health.json')),
    SENTRY_TUNNEL_RATE_LIMIT_POINTS: '5',
    SENTRY_TUNNEL_RATE_LIMIT_DURATION_S: '60',
    ...overrides,
  });
  const app = await createApi(config);
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  return {
    app,
    origin,
    directory,
    async close() {
      await app.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('sentry tunnel: unconfigured -> 503', async ({ services }) => {
  const api = await bootApi(services, {});
  try {
    const response = await fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: baseHeaders(),
      body: envelopeBody(VALID_DSN),
    });
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('TUNNEL_UNAVAILABLE');
  } finally {
    await api.close();
  }
});

test('sentry tunnel: full negative + positive matrix', async ({ services }) => {
  const capture = await startCaptureServer();
  const api = await bootApi(services, {
    SENTRY_RELAY_URL: capture.url,
    SENTRY_TUNNEL_ALLOWED_DSNS: VALID_DSN,
    SENTRY_TUNNEL_RATE_LIMIT_POINTS: '30',
  });
  // Spy the exact injected PinoLogger singleton: pino's sonic-boom writes
  // straight to fd 1, so stdout spying never observes these events.
  // PinoLogger is request-scoped in nestjs-pino — spy the prototype so
  // every scoped instance is observed regardless of resolution context.
  const records: unknown[] = [];
  const spy = vi
    .spyOn(PinoLogger.prototype, 'info')
    .mockImplementation((...args: unknown[]) => {
      records.push(args);
    });
  const post = (body: string | Buffer, headers: Record<string, string> = {}) =>
    fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: { ...baseHeaders(), ...headers },
      body: body as string,
    });
  try {
    // Same-origin violations.
    expect(
      (await post(envelopeBody(VALID_DSN), { origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect(
      (await post(envelopeBody(VALID_DSN), { 'sec-fetch-site': 'cross-site' }))
        .status,
    ).toBe(403);
    // Same-origin origin header (the configured origin) is fine.
    expect(
      (
        await post(envelopeBody(VALID_DSN), {
          origin: 'http://localhost:3000',
        })
      ).status,
    ).toBe(202);
    // Bad content type.
    const badType = await fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: envelopeBody(VALID_DSN),
    });
    expect(badType.status).toBe(400);
    // Empty body.
    expect((await post('')).status).toBe(400);
    // Malformed header / missing dsn.
    expect((await post('{not json}\nx\ny\n')).status).toBe(400);
    expect((await post('{"no_dsn":1}\nx\ny\n')).status).toBe(400);
    // Review Focus #3 — foreign / spoofed / traversal / key mismatch.
    expect((await post(envelopeBody('https://k@evil.example/1'))).status).toBe(
      403,
    );
    expect(
      (await post(envelopeBody(`https://k@${DSN_HOST}.evil.com/${PROJECT_ID}`)))
        .status,
    ).toBe(403);
    expect(
      (await post(envelopeBody(`https://k@${DSN_HOST}/1/../2`))).status,
    ).toBe(400);
    expect(
      (await post(envelopeBody(`https://wrongkey@${DSN_HOST}/${PROJECT_ID}`)))
        .status,
    ).toBe(403);
    // None of the rejected requests may ever reach upstream: count only the
    // one accepted forward so far.
    expect(capture.requests.length).toBe(1);
    // Review Focus #2 — cookies/authorization never forwarded.
    // F11 S16: the payload also carries web research canaries — query strings
    // and page URLs are conversation content. The envelope bytes forward
    // verbatim (asserted below), but the tunnel's log output must never
    // serialize them.
    const webCanaryBody = envelopeBody(VALID_DSN).replace(
      '{"k3":"safe"}',
      '{"k3":"safe","webSearchQuery":"WEBQUERY_CANARY uu pdp pasal 26","webPageUrl":"https://peraturan.go.id/WEBURL_CANARY/uu-27-2022","subagentTask":"SUBAGENT_TASK_CANARY compare hidden termination clauses","subagentBrief":"SUBAGENT_BRIEF_CANARY confidential partial finding"}',
    );
    const accepted = await post(webCanaryBody, {
      cookie: 'session=supersecretcookie',
      authorization: 'Bearer sk-live-secret-1234',
    });
    expect(accepted.status).toBe(202);
    expect(capture.requests.length).toBe(2);
    const forwarded = capture.requests.at(-1)!;
    expect(forwarded.path).toBe(`/api/${PROJECT_ID}/envelope/`);
    expect(forwarded.headers.cookie).toBeUndefined();
    expect(forwarded.headers.authorization).toBeUndefined();
    expect(forwarded.body.toString('utf8')).toBe(webCanaryBody);
    expect(forwarded.headers['content-type']).toBe(
      'application/x-sentry-envelope',
    );
    // text/plain is also accepted.
    const plain = await fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: envelopeBody(VALID_DSN),
    });
    expect(plain.status).toBe(202);
    // Review Focus #2 — chunked oversized payload with NO content-length
    // is cut off mid-stream with a 413.
    const tooLarge = await fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: baseHeaders(),
      body: envelopeBody(VALID_DSN, 'x'.repeat(400 * 1024)),
      // undici streams bodies without content-length by default.
      duplex: 'half',
    } as RequestInit);
    expect(tooLarge.status).toBe(413);
    // Upstream outage -> 503.
    capture.respond(500);
    expect((await post(envelopeBody(VALID_DSN))).status).toBe(503);
    capture.respond(200);
    // Log hygiene: events recorded, zero canary bytes anywhere.
    const output = JSON.stringify(records);
    expect(output).toContain('sentry_tunnel_forwarded');
    expect(output).toContain('sentry_tunnel_rejected');
    expect(output).not.toContain('supersecretcookie');
    expect(output).not.toContain('sk-live-secret-1234');
    expect(output).not.toContain(VALID_DSN);
    // F11 S16: zero web research canary bytes in tunnel logs.
    expect(output).not.toContain('WEBQUERY_CANARY');
    expect(output).not.toContain('WEBURL_CANARY');
    // F12 S16: zero delegated task/brief bytes in tunnel logs.
    expect(output).not.toContain('SUBAGENT_TASK_CANARY');
    expect(output).not.toContain('SUBAGENT_BRIEF_CANARY');
  } finally {
    spy.mockRestore();
    await api.close();
    await capture.close();
  }
}, 60000);

test('sentry tunnel: rate limit enforced with Retry-After', async ({
  services,
}) => {
  const capture = await startCaptureServer();
  const api = await bootApi(services, {
    SENTRY_RELAY_URL: capture.url,
    SENTRY_TUNNEL_ALLOWED_DSNS: VALID_DSN,
    SENTRY_TUNNEL_RATE_LIMIT_POINTS: '2',
    SENTRY_TUNNEL_RATE_LIMIT_DURATION_S: '60',
    // Isolate the limiter keyspace from the matrix test sharing Valkey.
    QUEUE_PREFIX: `lexon-test-rl-${process.pid}-${Date.now()}`,
  });
  const post = () =>
    fetch(`${api.origin}/api/telemetry/sentry-tunnel`, {
      method: 'POST',
      headers: baseHeaders(),
      body: envelopeBody(VALID_DSN),
    });
  try {
    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(202);
    const limited = await post();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    // Rejected requests never reach upstream.
    expect(capture.requests.length).toBe(2);
  } finally {
    await api.close();
    await capture.close();
  }
}, 60000);
