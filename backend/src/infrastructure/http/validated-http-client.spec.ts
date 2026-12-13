import { describe, expect, it } from 'vitest';
import type { RequestOptions } from 'node:https';
import {
  parseTarget,
  validatedFetch,
  type ValidatedHttpDeps,
} from './validated-http-client.js';

// Test harness: a scripted transport records every connection attempt and
// returns scripted responses; a scripted resolver controls DNS answers.
// Validation logic runs for real on every test — only transport is injected.

type ScriptStep = {
  status: number;
  headers?: Record<string, string | string[] | undefined>;
  body?: string;
  bodyChunked?: string[];
};

function harness(
  steps: ScriptStep[],
  dnsAnswers: Record<string, string[]> = {},
) {
  const connections: {
    hostname: string;
    path: string;
    headers: Record<string, string>;
  }[] = [];
  let stepIndex = 0;
  const deps: ValidatedHttpDeps = {
    resolveAll: async (hostname: string) => {
      const answer = dnsAnswers[hostname];
      if (!answer) throw new Error('ENOTFOUND');
      return answer;
    },
    transport: async (options: RequestOptions) => {
      connections.push({
        hostname: String(options.hostname),
        path: String(options.path),
        headers: (options.headers ?? {}) as Record<string, string>,
      });
      const step = steps[Math.min(stepIndex++, steps.length - 1)]!;
      const chunks =
        step.bodyChunked ?? (step.body !== undefined ? [step.body] : []);
      return {
        status: step.status,
        headers: step.headers ?? {},
        stream: (async function* () {
          for (const chunk of chunks) yield new TextEncoder().encode(chunk);
        })(),
      };
    },
  };
  return { deps, connections };
}

const PUBLIC = '93.184.216.34'; // example.com's classic public answer

describe('parseTarget', () => {
  it('accepts plain http(s) URLs', () => {
    expect(parseTarget('https://example.com/x?y=1')).toMatchObject({
      hostname: 'example.com',
      path: '/x?y=1',
      literalIp: false,
    });
    expect(parseTarget('http://example.com/')).toMatchObject({ port: 80 });
  });
  it('rejects non-http schemes, userinfo, non-default ports', () => {
    for (const url of [
      'ftp://example.com/',
      'file:///etc/passwd',
      'https://user:pw@example.com/',
      'https://user@example.com/',
      'https://example.com:8443/',
      'http://example.com:8080/',
      'gopher://example.com/',
    ])
      expect(parseTarget(url), url).toBeNull();
  });
  it('flags literal IP hosts', () => {
    expect(parseTarget('https://127.0.0.1/')?.literalIp).toBe(true);
    expect(parseTarget('https://[::1]/')?.literalIp).toBe(true);
    expect(parseTarget('https://example.com/')?.literalIp).toBe(false);
  });
});

describe('SSRF matrix', () => {
  it('never connects to literal private IPs', async () => {
    const { deps, connections } = harness([{ status: 200, body: 'ok' }]);
    for (const url of [
      'http://127.0.0.1/',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.1/',
      'http://192.168.1.1/',
      'http://[::1]/',
      'http://[fc00::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[64:ff9b::127.0.0.1]/',
    ]) {
      const result = await validatedFetch(
        { url, timeoutMs: 5_000, maxBodyBytes: 1024 },
        deps,
      );
      expect(result.ok, url).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('blocked_host');
    }
    expect(connections).toHaveLength(0);
  });

  it('rejects literal-IP bypass notations as invalid', async () => {
    const { deps, connections } = harness([{ status: 200, body: 'ok' }]);
    for (const url of [
      'http://2130706433/', // decimal 127.0.0.1
      'http://0x7f000001/', // hex
      'http://127.1/', // shortened
      'http://010.0.0.1/', // octal-ish leading zero
    ]) {
      const result = await validatedFetch(
        { url, timeoutMs: 5_000, maxBodyBytes: 1024 },
        deps,
      );
      expect(result.ok, url).toBe(false);
    }
    expect(connections).toHaveLength(0);
  });

  it('fails closed when ANY resolved address is private', async () => {
    const { deps, connections } = harness([{ status: 200, body: 'ok' }], {
      'evil.example': [PUBLIC, '10.0.0.1'],
    });
    const result = await validatedFetch(
      { url: 'https://evil.example/', timeoutMs: 5_000, maxBodyBytes: 1024 },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('blocked_host');
    expect(connections).toHaveLength(0);
  });

  it('fails closed when resolution yields only private addresses', async () => {
    const { deps, connections } = harness([{ status: 200, body: 'ok' }], {
      'internal.example': ['172.16.0.5'],
    });
    const result = await validatedFetch(
      {
        url: 'https://internal.example/',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
      },
      deps,
    );
    expect(result.ok).toBe(false);
    expect(connections).toHaveLength(0);
  });

  it('rejects redirect to a private destination without connecting to it', async () => {
    const { deps, connections } = harness(
      [
        { status: 302, headers: { location: 'http://169.254.169.254/meta' } },
        { status: 200, body: 'metadata' },
      ],
      { 'example.com': [PUBLIC] },
    );
    const result = await validatedFetch(
      {
        url: 'https://example.com/start',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
      },
      deps,
    );
    expect(result.ok).toBe(false);
    // The metadata endpoint connection must never happen.
    expect(connections).toHaveLength(1);
    expect(connections[0]!.hostname).toBe('example.com');
  });

  it('rejects redirect to a host resolving private', async () => {
    const { deps, connections } = harness(
      [
        { status: 301, headers: { location: 'https://rebind.example/' } },
        { status: 200, body: 'x' },
      ],
      {
        'example.com': [PUBLIC],
        'rebind.example': ['192.168.0.1'],
      },
    );
    const result = await validatedFetch(
      { url: 'https://example.com/', timeoutMs: 5_000, maxBodyBytes: 1024 },
      deps,
    );
    expect(result.ok).toBe(false);
    expect(connections).toHaveLength(1);
  });
});

describe('redirect behavior', () => {
  it('follows valid redirects and reports finalUrl', async () => {
    const { deps, connections } = harness(
      [
        { status: 301, headers: { location: '/next' } },
        { status: 200, body: 'done' },
      ],
      { 'example.com': [PUBLIC] },
    );
    const result = await validatedFetch(
      {
        url: 'https://example.com/start',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
      },
      deps,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.finalUrl).toBe('https://example.com/next');
      expect(result.response.redirects).toBe(1);
      expect(new TextDecoder().decode(result.response.body)).toBe('done');
    }
    expect(connections).toHaveLength(2);
  });

  it('strips credential headers on cross-origin redirect', async () => {
    const { deps, connections } = harness(
      [
        { status: 302, headers: { location: 'https://other.example/collect' } },
        { status: 200, body: 'ok' },
      ],
      { 'example.com': [PUBLIC], 'other.example': ['8.8.8.8'] },
    );
    const result = await validatedFetch(
      {
        url: 'https://example.com/',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
        headers: {
          authorization: 'Bearer secret',
          'x-api-key': 'k',
          'user-agent': 'ua',
        },
      },
      deps,
    );
    expect(result.ok).toBe(true);
    expect(connections).toHaveLength(2);
    expect(connections[0]!.headers.authorization).toBe('Bearer secret');
    expect(connections[1]!.headers.authorization).toBeUndefined();
    expect(connections[1]!.headers['x-api-key']).toBeUndefined();
    expect(connections[1]!.headers['user-agent']).toBe('ua');
  });

  it('bounds the redirect chain', async () => {
    const { deps } = harness(
      [
        { status: 302, headers: { location: '/1' } },
        { status: 302, headers: { location: '/2' } },
        { status: 302, headers: { location: '/3' } },
        { status: 302, headers: { location: '/4' } },
        { status: 200, body: 'never' },
      ],
      { 'example.com': [PUBLIC] },
    );
    const result = await validatedFetch(
      { url: 'https://example.com/0', timeoutMs: 5_000, maxBodyBytes: 1024 },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('too_many_redirects');
  });
});

describe('size and error handling', () => {
  it('aborts mid-stream when the body exceeds the cap', async () => {
    const { deps } = harness(
      [
        {
          status: 200,
          bodyChunked: ['x'.repeat(500), 'y'.repeat(500), 'z'.repeat(500)],
        },
      ],
      { 'example.com': [PUBLIC] },
    );
    const result = await validatedFetch(
      { url: 'https://example.com/big', timeoutMs: 5_000, maxBodyBytes: 1_000 },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('too_large');
  });

  it('passes through upstream status without treating 4xx/5xx as transport failure', async () => {
    const { deps } = harness([{ status: 404, body: 'nope' }], {
      'example.com': [PUBLIC],
    });
    const result = await validatedFetch(
      {
        url: 'https://example.com/missing',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
      },
      deps,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.status).toBe(404);
  });

  it('reports dns failure without connecting', async () => {
    const { deps, connections } = harness([{ status: 200, body: 'x' }], {});
    const result = await validatedFetch(
      {
        url: 'https://nonexistent.invalid/',
        timeoutMs: 5_000,
        maxBodyBytes: 1024,
      },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('dns_failure');
    expect(connections).toHaveLength(0);
  });
});

describe('deadline enforcement', () => {
  it('times out a hung connect with connect_timeout', async () => {
    const deps: ValidatedHttpDeps = {
      resolveAll: async () => ['93.184.216.34'],
      transport: () => new Promise(() => {}), // never resolves
    };
    const result = await validatedFetch(
      { url: 'https://example.com/', timeoutMs: 50, maxBodyBytes: 1024 },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('connect_timeout');
  });

  it('times out a stalled body read with read_timeout', async () => {
    const deps: ValidatedHttpDeps = {
      resolveAll: async () => ['93.184.216.34'],
      transport: async () => ({
        status: 200,
        headers: {},
        stream: (async function* () {
          yield new TextEncoder().encode('partial');
          await new Promise(() => {}); // stalls forever
        })(),
      }),
    };
    const result = await validatedFetch(
      { url: 'https://example.com/', timeoutMs: 50, maxBodyBytes: 1024 },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('read_timeout');
  });
});
