// Tavily SearchProvider adapter (F11 spec S1/S17). All egress passes through
// the validated HTTP client — provider traffic is SSRF-validated like every
// other outbound connection. Typed errors keyed off upstream status classes;
// bounded single retry on 429 only when Retry-After is small enough to fit
// the search budget; ZERO logging of queries, URLs, or response content.

import {
  validatedFetch,
  type ValidatedHttpDeps,
} from '../../infrastructure/http/index.js';
import type {
  SearchProvider,
  SearchProviderOutcome,
  WebSearchResult,
} from './search-provider.js';

const ENDPOINT = 'https://api.tavily.com/search';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const RETRY_AFTER_CAP_MS = 2_000;
const QUERY_CAP_CHARS = 400;
const RESULT_CAP = 10;
// Deployment-shared key spacing: the free plan allows 100 requests/minute —
// serialization at 700ms keeps even concurrent turns inside the envelope
// without measurable latency cost.
const SPACING_MS = 700;
const SPACING_QUEUE_CAP_MS = 10_000;

interface TavilyWireResult {
  readonly title?: unknown;
  readonly url?: unknown;
  readonly content?: unknown;
}

interface TavilyWireResponse {
  readonly results?: unknown;
}

function normalizeResults(wire: TavilyWireResponse): WebSearchResult[] {
  if (!Array.isArray(wire.results)) return [];
  const results: WebSearchResult[] = [];
  for (const entry of wire.results as TavilyWireResult[]) {
    if (typeof entry?.url !== 'string' || typeof entry?.title !== 'string')
      continue;
    // Non-http(s) result URLs are dropped per the brief.
    if (!/^https?:\/\//i.test(entry.url)) continue;
    results.push({
      title: entry.title,
      url: entry.url,
      snippet: typeof entry.content === 'string' ? entry.content : '',
    });
    if (results.length >= RESULT_CAP) break;
  }
  return results;
}

function kindForStatus(status: number): 'rejected' | 'rate_limited' | 'failed' {
  if (status === 401 || status === 403) return 'rejected';
  if (status === 429) return 'rate_limited';
  return 'failed';
}

export class TavilySearchProvider implements SearchProvider {
  readonly id = 'tavily';
  #lastRequestAt = 0;

  constructor(
    private readonly apiKey: string,
    private readonly deps: ValidatedHttpDeps = {},
    private readonly now: () => number = () => Date.now(),
  ) {}

  // Serialized minimum-interval spacing across the deployment-shared key.
  // Waiting longer than the queue cap fails instead of stalling the turn.
  async #spaced(signal?: AbortSignal): Promise<boolean> {
    const start = this.now();
    for (;;) {
      const wait = this.#lastRequestAt + SPACING_MS - this.now();
      if (wait <= 0) {
        this.#lastRequestAt = this.now();
        return true;
      }
      if (this.now() - start + wait > SPACING_QUEUE_CAP_MS) return false;
      if (signal?.aborted) return false;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, wait));
    }
  }

  async search(
    query: string,
    options: { readonly maxResults: number; readonly signal?: AbortSignal },
  ): Promise<SearchProviderOutcome> {
    const trimmed = query.slice(0, QUERY_CAP_CHARS);
    if (!(await this.#spaced(options.signal)))
      return { ok: false, kind: 'rate_limited' };
    return this.#request(trimmed, options, true);
  }

  async #request(
    query: string,
    options: { readonly maxResults: number; readonly signal?: AbortSignal },
    allowRetry: boolean,
  ): Promise<SearchProviderOutcome> {
    const result = await validatedFetch(
      {
        url: ENDPOINT,
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          query,
          search_depth: 'basic',
          max_results: Math.min(options.maxResults, RESULT_CAP),
        }),
        timeoutMs: REQUEST_TIMEOUT_MS,
        maxBodyBytes: MAX_RESPONSE_BYTES,
      },
      this.deps,
    );
    if (!result.ok) return { ok: false, kind: 'failed' };
    const { status, body, headers } = result.response;
    if (status === 429 && allowRetry) {
      const retryAfter = Number(headers['retry-after']);
      if (
        Number.isFinite(retryAfter) &&
        retryAfter * 1000 <= RETRY_AFTER_CAP_MS
      ) {
        await new Promise((resolvePromise) =>
          setTimeout(resolvePromise, retryAfter * 1000),
        );
        return this.#request(query, options, false);
      }
    }
    if (status !== 200) {
      return {
        ok: false,
        kind: kindForStatus(status),
        upstreamStatus: status,
      };
    }
    let wire: TavilyWireResponse;
    try {
      wire = JSON.parse(new TextDecoder().decode(body)) as TavilyWireResponse;
    } catch {
      return { ok: false, kind: 'failed', upstreamStatus: status };
    }
    return { ok: true, results: normalizeResults(wire) };
  }
}
