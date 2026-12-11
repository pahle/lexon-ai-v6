// F20 task 6 (spec S7, Approach D1): browser K3-scrubbed Sentry client —
// no-op when unconfigured, strict scrubbing, credentials omitted, zero K1.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBrowserEnvelope,
  createBrowserSentryClient,
  scrubBrowserEvent,
} from '../src/lib/sentry-client';

const DSN = 'https://abcdef0123456789abcdef0123456789@sentry.example.test/42';

describe('scrubBrowserEvent', () => {
  it('keeps only K3 fields — never error messages or free text', () => {
    const event = scrubBrowserEvent({
      error: new TypeError('K1_SECRET_MESSAGE'),
      safeCode: 'render_failed',
      tags: { runtime: 'frontend', prompt: 'K1', release: 'v1' },
    });
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain('K1_SECRET_MESSAGE');
    expect(serialized).not.toContain('K1');
    expect(event.exception?.values[0]?.type).toBe('TypeError');
    expect(event.exception?.values[0]?.value).toBe('render_failed');
    expect(event.tags).toMatchObject({ runtime: 'frontend', release: 'v1' });
    expect(event).not.toHaveProperty('breadcrumbs');
    expect(event).not.toHaveProperty('request');
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('extra');
    expect(event).not.toHaveProperty('contexts');
  });

  it('drops tag values violating the safe enum pattern', () => {
    const event = scrubBrowserEvent({
      error: new Error('x'),
      tags: { safeCode: 'Has Spaces And CAPS K1' },
    });
    expect(event.tags.safeCode).toBeUndefined();
  });
});

describe('buildBrowserEnvelope', () => {
  it('produces envelope NDJSON with dsn header', () => {
    const event = scrubBrowserEvent({ error: new Error('x') });
    const lines = buildBrowserEnvelope(DSN, event).trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]!).dsn).toBe(DSN);
    expect(JSON.parse(lines[1]!).type).toBe('event');
  });
});

describe('createBrowserSentryClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a zero-network no-op without a dsn', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const client = createBrowserSentryClient({});
    expect(client.enabled).toBe(false);
    client.captureError(new Error('x'));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('posts scrubbed envelope to the tunnel with credentials omitted', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchSpy);
    const client = createBrowserSentryClient({ dsn: DSN });
    expect(client.enabled).toBe(true);
    client.captureError(new Error('K1_SECRET_MESSAGE'), {
      safeCode: 'render_failed',
    });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('/api/telemetry/sentry-tunnel');
    expect(init.credentials).toBe('omit');
    expect(init.method).toBe('POST');
    const body = String(init.body);
    expect(body).not.toContain('K1_SECRET_MESSAGE');
    expect(body).toContain(DSN);
    expect(body).toContain('render_failed');
  });

  it('honors beforeSend dropping events', () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const client = createBrowserSentryClient({
      dsn: DSN,
      beforeSend: () => null,
    });
    client.captureError(new Error('x'));
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        expect(fetchSpy).not.toHaveBeenCalled();
        resolve();
      }, 20),
    );
  });

  it('never throws when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network down')),
    );
    const client = createBrowserSentryClient({ dsn: DSN });
    expect(() => client.captureError(new Error('x'))).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
});
