import { describe, expect, it } from 'vitest';
import type { RequestOptions } from 'node:https';
import type { ValidatedHttpDeps } from '../../src/infrastructure/http/index.js';
import { TavilySearchProvider } from '../../src/modules/webresearch/tavily-provider.js';

function harness(
  responses: {
    status: number;
    body?: unknown;
    headers?: Record<string, string>;
  }[],
) {
  const requests: { headers: Record<string, string>; body: string }[] = [];
  let index = 0;
  const deps: ValidatedHttpDeps = {
    resolveAll: async () => ['93.184.216.34'],
    transport: async (options: RequestOptions, body) => {
      requests.push({
        headers: (options.headers ?? {}) as Record<string, string>,
        body: new TextDecoder().decode(body ?? new Uint8Array()),
      });
      const step = responses[Math.min(index++, responses.length - 1)]!;
      return {
        status: step.status,
        headers: step.headers ?? {},
        stream: (async function* () {
          yield new TextEncoder().encode(JSON.stringify(step.body ?? {}));
        })(),
      };
    },
  };
  return { deps, requests };
}

const VALID_BODY = {
  results: [
    {
      title: 'PP 71/2019',
      url: 'https://peraturan.bpk.go.id/x',
      content: 'snippet one',
    },
    { title: 'non-http dropped', url: 'javascript:alert(1)', content: 'x' },
    {
      title: 'Second',
      url: 'https://peraturan.go.id/y',
      content: 'snippet two',
    },
  ],
};

describe('TavilySearchProvider', () => {
  it('maps clean results and drops non-http(s) URLs', async () => {
    const { deps } = harness([{ status: 200, body: VALID_BODY }]);
    const provider = new TavilySearchProvider('key', deps);
    const outcome = await provider.search('uu pdp sanksi', { maxResults: 10 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.results).toHaveLength(2);
      expect(outcome.results[0]).toEqual({
        title: 'PP 71/2019',
        url: 'https://peraturan.bpk.go.id/x',
        snippet: 'snippet one',
      });
    }
  });

  it('sends the bearer key and query contract', async () => {
    const { deps, requests } = harness([
      { status: 200, body: { results: [] } },
    ]);
    const provider = new TavilySearchProvider('secret-key', deps);
    await provider.search('test query', { maxResults: 10 });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.authorization).toBe('Bearer secret-key');
    const payload = JSON.parse(requests[0]!.body);
    expect(payload).toMatchObject({
      query: 'test query',
      search_depth: 'basic',
      max_results: 10,
    });
  });

  it('caps results at 10 and query at 400 chars', async () => {
    const many = {
      results: Array.from({ length: 15 }, (_, index) => ({
        title: `t${index}`,
        url: `https://x.example/${index}`,
        content: '',
      })),
    };
    const { deps, requests } = harness([{ status: 200, body: many }]);
    const provider = new TavilySearchProvider('k', deps);
    const outcome = await provider.search('q'.repeat(500), { maxResults: 20 });
    if (outcome.ok) expect(outcome.results.length).toBeLessThanOrEqual(10);
    expect(JSON.parse(requests[0]!.body).query).toHaveLength(400);
    expect(JSON.parse(requests[0]!.body).max_results).toBeLessThanOrEqual(10);
  });

  it('maps 401/403 to rejected with the upstream status', async () => {
    for (const status of [401, 403]) {
      const { deps } = harness([{ status }]);
      const provider = new TavilySearchProvider('k', deps);
      const outcome = await provider.search('q', { maxResults: 5 });
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.kind).toBe('rejected');
        expect(outcome.upstreamStatus).toBe(status);
      }
    }
  });

  it('maps 5xx to failed', async () => {
    const { deps } = harness([{ status: 502 }]);
    const provider = new TavilySearchProvider('k', deps);
    const outcome = await provider.search('q', { maxResults: 5 });
    if (!outcome.ok) expect(outcome.kind).toBe('failed');
  });

  it('retries 429 once when Retry-After fits the cap', async () => {
    const { deps, requests } = harness([
      { status: 429, headers: { 'retry-after': '1' } },
      { status: 200, body: VALID_BODY },
    ]);
    const provider = new TavilySearchProvider('k', deps);
    const outcome = await provider.search('q', { maxResults: 5 });
    expect(outcome.ok).toBe(true);
    expect(requests).toHaveLength(2);
  });

  it('surfaces rate_limited without retry when Retry-After is large', async () => {
    const { deps, requests } = harness([
      { status: 429, headers: { 'retry-after': '60' } },
    ]);
    const provider = new TavilySearchProvider('k', deps);
    const outcome = await provider.search('q', { maxResults: 5 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.kind).toBe('rate_limited');
    expect(requests).toHaveLength(1);
  });

  it('malformed JSON maps to failed without throwing', async () => {
    const deps: ValidatedHttpDeps = {
      resolveAll: async () => ['93.184.216.34'],
      transport: async () => ({
        status: 200,
        headers: {},
        stream: (async function* () {
          yield new TextEncoder().encode('not json');
        })(),
      }),
    };
    const provider = new TavilySearchProvider('k', deps);
    const outcome = await provider.search('q', { maxResults: 5 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.kind).toBe('failed');
  });
});
