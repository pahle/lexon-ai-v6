import { describe, expect, it } from 'vitest';
import {
  extractHttpUrls,
  hostOf,
  normalizeUrl,
  WebRunStateStore,
  RUN_STATE_CAP,
  RUN_STATE_TTL_MS,
  SEARCH_BUDGET,
  READ_BUDGET,
} from '../../src/modules/webresearch/web-run-state.js';

describe('normalizeUrl', () => {
  it('lowercases host, strips fragment and default ports', () => {
    expect(normalizeUrl('HTTPS://Peraturan.GO.ID:443/uu/1#pasal-5')).toBe(
      'https://peraturan.go.id/uu/1',
    );
    expect(normalizeUrl('http://EXAMPLE.com:80/a')).toBe(
      'http://example.com/a',
    );
  });
  it('keeps non-default ports', () => {
    expect(normalizeUrl('https://example.com:8443/x')).toBe(
      'https://example.com:8443/x',
    );
  });
  it('strips trailing slashes and sentence punctuation from the path', () => {
    expect(normalizeUrl('https://example.com/a/')).toBe(
      'https://example.com/a',
    );
    expect(normalizeUrl('https://example.com/a.')).toBe(
      'https://example.com/a',
    );
  });
  it('rejects non-http(s) and garbage', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('ftp://x.example/a')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
  it('preserves query strings', () => {
    expect(normalizeUrl('https://x.example/s?q=uu')).toBe(
      'https://x.example/s?q=uu',
    );
  });
});

describe('extractHttpUrls', () => {
  it('finds and deduplicates URLs in free text', () => {
    const text =
      'see https://a.example/1 and https://b.example/2 plus https://a.example/1 again';
    expect(extractHttpUrls(text)).toEqual([
      'https://a.example/1',
      'https://b.example/2',
    ]);
  });
  it('strips trailing punctuation the sentence adds', () => {
    expect(extractHttpUrls('read https://a.example/doc. Thanks!')[0]).toBe(
      'https://a.example/doc',
    );
  });
});

describe('WebRunStateStore allowlist', () => {
  it('seeds once from the initiating message with scan caps', () => {
    const store = new WebRunStateStore();
    store.seedFromMessage('r1', 'analyze https://peraturan.go.id/uu1 please');
    expect(store.isAllowed('r1', 'https://peraturan.go.id/uu1')).toBe(true);
    store.seedFromMessage('r1', 'also https://other.example/x');
    expect(store.isAllowed('r1', 'https://other.example/x')).toBe(false);
  });
  it('normalized variants of the same URL match', () => {
    const store = new WebRunStateStore();
    store.allow('r1', 'https://peraturan.go.id/uu1#x');
    expect(store.isAllowed('r1', 'HTTPS://PERATURAN.GO.ID:443/uu1')).toBe(true);
  });
  it('cross-host links are not absorbed from pages', () => {
    const store = new WebRunStateStore();
    store.absorbPageLinks(
      'r1',
      'https://a.example/page',
      'see https://a.example/more and https://evil.example/x',
    );
    expect(store.isAllowed('r1', 'https://a.example/more')).toBe(true);
    expect(store.isAllowed('r1', 'https://evil.example/x')).toBe(false);
  });
});

describe('WebRunStateStore budgets', () => {
  it('search budget exhausts at 8 and read budget at 12', () => {
    const store = new WebRunStateStore();
    for (let index = 0; index < SEARCH_BUDGET; index += 1)
      expect(store.consumeSearchBudget('r1')).toBe(true);
    expect(store.consumeSearchBudget('r1')).toBe(false);
    for (let index = 0; index < READ_BUDGET; index += 1)
      expect(store.consumeReadBudget('r1')).toBe(true);
    expect(store.consumeReadBudget('r1')).toBe(false);
    expect(store.budgetSnapshot('r1')).toEqual({ searches: 8, reads: 12 });
  });
  it('budgets are independent per run', () => {
    const store = new WebRunStateStore();
    store.consumeSearchBudget('r1');
    expect(store.budgetSnapshot('r2').searches).toBe(0);
  });
});

describe('WebRunStateStore cache', () => {
  it('caches pages by normalized url', () => {
    const store = new WebRunStateStore();
    store.cachePage('r1', 'https://a.example/x#frag', {
      text: 't',
      finalUrl: 'https://a.example/x',
      title: null,
      fetchedAt: 1,
    });
    expect(store.cachedPage('r1', 'HTTPS://A.EXAMPLE/x')?.text).toBe('t');
    expect(store.cachedPage('r1', 'https://a.example/other')).toBeNull();
  });
});

describe('WebRunStateStore reaping', () => {
  it('TTL-reaps entries untouched past the cutoff', () => {
    let now = 1_000;
    const store = new WebRunStateStore(() => now);
    store.allow('old', 'https://a.example/x');
    now += RUN_STATE_TTL_MS + 1;
    store.allow('new', 'https://b.example/y');
    expect(store.isAllowed('old', 'https://a.example/x')).toBe(false);
  });
  it('evicts oldest beyond the size cap', () => {
    let now = 1_000;
    const store = new WebRunStateStore(() => now);
    for (let index = 0; index < RUN_STATE_CAP + 5; index += 1) {
      now += 1;
      store.allow(`run-${index}`, 'https://a.example/x');
    }
    expect(store.size).toBeLessThanOrEqual(RUN_STATE_CAP);
  });
});

describe('hostOf', () => {
  it('extracts lowercased hosts', () => {
    expect(hostOf('https://A.Example.COM/x')).toBe('a.example.com');
    expect(hostOf('garbage')).toBeNull();
  });
});
