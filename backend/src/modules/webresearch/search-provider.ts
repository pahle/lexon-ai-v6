// The SearchProvider port (F11 spec S1): exactly one implementation ships in
// v1 (Tavily), but the interface is the stable seam — a Brave adapter can be
// added later without touching tool contracts. Implementations must never
// log, and must surface typed errors only: queries are K1-adjacent
// operational data that never enter logs/traces/metrics/error reports.

export interface WebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

export type SearchProviderErrorKind =
  'not_configured' | 'rejected' | 'rate_limited' | 'failed';

export type SearchProviderOutcome =
  | { readonly ok: true; readonly results: readonly WebSearchResult[] }
  | {
      readonly ok: false;
      readonly kind: SearchProviderErrorKind;
      readonly upstreamStatus?: number;
    };

export interface SearchProvider {
  readonly id: string;
  search(
    query: string,
    options: { readonly maxResults: number; readonly signal?: AbortSignal },
  ): Promise<SearchProviderOutcome>;
}
