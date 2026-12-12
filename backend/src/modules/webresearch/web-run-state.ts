// Per-run web research state (F11 spec S6/S7/S13): lazy per-run entries on a
// module-level map, TTL reaping plus a size cap so leaks cannot grow
// unboundedly. Carries the allowlist, the per-turn budget counters, and the
// page cache. Pure logic — I/O-free so the policy is testable in isolation.

export const RUN_STATE_TTL_MS = 2 * 60 * 60 * 1000;
export const RUN_STATE_CAP = 1_000;
export const SEARCH_BUDGET = 8;
export const READ_BUDGET = 12;
export const SEED_SCAN_BYTES = 64 * 1024;
export const SEED_URL_CAP = 20;
export const PAGE_LINK_CAP = 200;

// Normalization per the brief: lowercased scheme+host, fragment stripped,
// default ports stripped, trailing slashes and trivial punctuation removed.
export function normalizeUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  parsed.hash = '';
  const host = parsed.hostname.toLowerCase();
  const defaultPort =
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443') ||
    parsed.port === '';
  const port = defaultPort ? '' : `:${parsed.port}`;
  let path = parsed.pathname;
  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  path = path.replace(/[.,;:!?]+$/, '');
  return `${parsed.protocol}//${host}${port}${path}${parsed.search}`;
}

// Extracts http(s) URLs from free text — used for both the initiating-message
// seed scan and same-host link extraction from page markdown.
export function extractHttpUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  const urls: string[] = [];
  for (const match of matches) {
    const normalized = normalizeUrl(match);
    if (normalized !== null && !urls.includes(normalized))
      urls.push(normalized);
  }
  return urls;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export interface CachedPage {
  readonly text: string;
  readonly finalUrl: string;
  readonly title: string | null;
  readonly fetchedAt: number;
}

interface RunStateEntry {
  readonly allowlist: Set<string>;
  searches: number;
  reads: number;
  readonly cache: Map<string, CachedPage>;
  readonly createdAt: number;
  touchedAt: number;
  seeded: boolean;
}

export class WebRunStateStore {
  readonly #entries = new Map<string, RunStateEntry>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  #entry(runId: string): RunStateEntry {
    this.#reap();
    let entry = this.#entries.get(runId);
    if (entry === undefined) {
      entry = {
        allowlist: new Set(),
        searches: 0,
        reads: 0,
        cache: new Map(),
        createdAt: this.now(),
        touchedAt: this.now(),
        seeded: false,
      };
      this.#entries.set(runId, entry);
    }
    entry.touchedAt = this.now();
    // Enforce the cap after insertion — reaping beforehand would leave the
    // store at cap+1 in steady state.
    while (this.#entries.size > RUN_STATE_CAP) {
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [key, candidate] of this.#entries)
        if (key !== runId && candidate.touchedAt < oldestAt) {
          oldestAt = candidate.touchedAt;
          oldestKey = key;
        }
      if (oldestKey === null) break;
      this.#entries.delete(oldestKey);
    }
    return entry;
  }

  #reap(): void {
    const cutoff = this.now() - RUN_STATE_TTL_MS;
    for (const [key, entry] of this.#entries)
      if (entry.touchedAt < cutoff) this.#entries.delete(key);
  }

  // --- allowlist (S7) ---

  seedFromMessage(runId: string, messageText: string): void {
    const entry = this.#entry(runId);
    if (entry.seeded) return;
    entry.seeded = true;
    const scan = messageText.slice(0, SEED_SCAN_BYTES);
    for (const url of extractHttpUrls(scan).slice(0, SEED_URL_CAP))
      entry.allowlist.add(url);
  }

  markSeeded(runId: string): void {
    this.#entry(runId).seeded = true;
  }

  isSeeded(runId: string): boolean {
    return this.#entries.get(runId)?.seeded ?? false;
  }

  allow(runId: string, url: string): void {
    const normalized = normalizeUrl(url);
    if (normalized !== null) this.#entry(runId).allowlist.add(normalized);
  }

  isAllowed(runId: string, url: string): boolean {
    const normalized = normalizeUrl(url);
    if (normalized === null) return false;
    return this.#entries.get(runId)?.allowlist.has(normalized) ?? false;
  }

  // Adds the final URL plus same-host links from page markdown (S7).
  absorbPageLinks(runId: string, finalUrl: string, markdown: string): void {
    this.allow(runId, finalUrl);
    const host = hostOf(normalizeUrl(finalUrl) ?? finalUrl);
    if (host === null) return;
    let added = 0;
    for (const url of extractHttpUrls(markdown)) {
      if (added >= PAGE_LINK_CAP) break;
      if (hostOf(url) !== host) continue;
      this.#entry(runId).allowlist.add(url);
      added += 1;
    }
  }

  // --- budgets (S13) ---

  consumeSearchBudget(runId: string): boolean {
    const entry = this.#entry(runId);
    if (entry.searches >= SEARCH_BUDGET) return false;
    entry.searches += 1;
    return true;
  }

  consumeReadBudget(runId: string): boolean {
    const entry = this.#entry(runId);
    if (entry.reads >= READ_BUDGET) return false;
    entry.reads += 1;
    return true;
  }

  budgetSnapshot(runId: string): { searches: number; reads: number } {
    const entry = this.#entries.get(runId);
    return { searches: entry?.searches ?? 0, reads: entry?.reads ?? 0 };
  }

  // --- page cache (S6/S12) ---

  cachePage(runId: string, url: string, page: CachedPage): void {
    const normalized = normalizeUrl(url);
    if (normalized !== null) this.#entry(runId).cache.set(normalized, page);
  }

  cachedPage(runId: string, url: string): CachedPage | null {
    const normalized = normalizeUrl(url);
    if (normalized === null) return null;
    return this.#entries.get(runId)?.cache.get(normalized) ?? null;
  }

  get size(): number {
    return this.#entries.size;
  }
}

// Module singleton — runs share one store process-wide.
export const webRunStates = new WebRunStateStore();
