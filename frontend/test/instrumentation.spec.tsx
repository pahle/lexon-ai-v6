// F20 task 5: frontend server instrumentation is K3-only by construction —
// no query strings, headers, cookies, or error text ever leave the process.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildK3TracePayload,
  onRequestError,
  postK3Trace,
  register,
} from '../src/instrumentation.js';

describe('frontend instrumentation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('register is a no-op outside the nodejs runtime', () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    expect(() => register()).not.toThrow();
  });

  it('onRequestError is a strict no-op when the collector is unset', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    delete process.env.LEXON_OTEL_COLLECTOR_URL;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await onRequestError(
      new Error('K1 secret error text'),
      { method: 'POST', path: '/chat/abc?token=secret' },
      { routePath: '/chat/[id]' },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a K3-only OTLP payload when configured, with zero K1 bytes', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('LEXON_OTEL_COLLECTOR_URL', 'http://otel-collector:4318');
    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        bodies.push(init.body);
        return { ok: true };
      }),
    );
    await onRequestError(
      new Error('K1_CONTRACT_SECRET_CLAUSE in message'),
      { method: 'POST', path: '/chat/real-id?token=secretcookie' },
      { routePath: '/chat/[id]' },
    );
    expect(bodies).toHaveLength(1);
    const body = bodies[0]!;
    expect(body).toContain('lexon-frontend');
    expect(body).toContain('http.request.method');
    expect(body).toContain('/chat/[id]');
    expect(body).not.toContain('K1_CONTRACT_SECRET_CLAUSE');
    expect(body).not.toContain('real-id');
    expect(body).not.toContain('secretcookie');
    expect(body).not.toContain('token');
  });

  it('builds payloads with empty status message and no events', () => {
    const payload = buildK3TracePayload({
      method: 'GET',
      route: '/library/[documentId]',
      statusCode: 200,
      startedAtUnixNano: 1n,
      endedAtUnixNano: 2n,
    });
    const json = JSON.stringify(payload);
    expect(json).not.toContain('secret');
    const span = (
      payload as {
        resourceSpans: {
          scopeSpans: {
            spans: { status: { message: string }; events: unknown[] }[];
          }[];
        }[];
      }
    ).resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
    expect(span.status.message).toBe('');
    expect(span.events).toEqual([]);
  });

  it('postK3Trace swallows collector failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connection refused');
      }),
    );
    await expect(
      postK3Trace({ collectorUrl: 'http://otel:4318' }, { x: 1 }),
    ).resolves.toBeUndefined();
  });
});
