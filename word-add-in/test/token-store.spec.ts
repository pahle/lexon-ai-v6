import { describe, expect, it, vi } from 'vitest';
import { createTokenStore } from '../src/auth/token-store.js';

// F19 task 6 client token store proofs (adjudicated storage decision):
// bearer tokens live in memory only; refresh grants live in per-instance
// sessionStorage with memory-only degradation — never profile-level shared
// localStorage, so concurrent task panes can never race one rotating grant
// into a false reuse revocation.

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => map.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void map.set(key, value)),
    removeItem: vi.fn((key: string) => void map.delete(key)),
    clear: vi.fn(() => map.clear()),
    dump: () => Object.fromEntries(map),
  };
}

const session = {
  bearerToken: 'bearer-secret-value',
  bearerExpiresAt: '2026-12-24T20:00:00.000Z',
  refreshToken: 'refresh-secret-value',
};

describe('add-in token store', () => {
  it('keeps the bearer in memory only and the refresh in instance storage', () => {
    const storage = fakeStorage();
    const store = createTokenStore(storage);
    store.setSession(session);
    expect(store.bearer()).toBe(session.bearerToken);
    expect(store.refresh()).toBe(session.refreshToken);
    // Bearer never touches storage at all.
    expect(JSON.stringify(storage.dump())).not.toContain(session.bearerToken);
    expect(JSON.stringify(storage.dump())).toContain(session.refreshToken);
  });

  it('loses the bearer but keeps the refresh across a simulated reload', () => {
    const storage = fakeStorage();
    const first = createTokenStore(storage);
    first.setSession(session);
    // Reload: a fresh store instance over the same instance storage.
    const reloaded = createTokenStore(storage);
    expect(reloaded.bearer()).toBeNull();
    expect(reloaded.refresh()).toBe(session.refreshToken);
  });

  it('never shares refresh grants across independent instance storage contexts', () => {
    const paneA = fakeStorage();
    const paneB = fakeStorage();
    const storeA = createTokenStore(paneA);
    const storeB = createTokenStore(paneB);
    storeA.setSession(session);
    expect(storeA.refresh()).toBe(session.refreshToken);
    // The second pane has no access to the first pane's rotating grant.
    expect(storeB.refresh()).toBeNull();
  });

  it('rotates the stored refresh secret without touching the bearer memory contract', () => {
    const storage = fakeStorage();
    const store = createTokenStore(storage);
    store.setSession(session);
    store.setSession({
      bearerToken: 'new-bearer',
      bearerExpiresAt: session.bearerExpiresAt,
      refreshToken: 'rotated-refresh',
    });
    expect(store.bearer()).toBe('new-bearer');
    expect(store.refresh()).toBe('rotated-refresh');
    expect(JSON.stringify(storage.dump())).not.toContain(
      'refresh-secret-value',
    );
    expect(JSON.stringify(storage.dump())).not.toContain('new-bearer');
  });

  it('degrades to memory-only when instance storage is unavailable or throws', () => {
    const throwing = {
      getItem: vi.fn(() => {
        throw new Error('denied');
      }),
      setItem: vi.fn(() => {
        throw new Error('denied');
      }),
      removeItem: vi.fn(),
      clear: vi.fn(),
    };
    const store = createTokenStore(throwing);
    store.setSession(session);
    expect(store.bearer()).toBe(session.bearerToken);
    expect(store.refresh()).toBe(session.refreshToken);
    // Null storage works identically.
    const memoryOnly = createTokenStore(null);
    memoryOnly.setSession(session);
    expect(memoryOnly.refresh()).toBe(session.refreshToken);
  });

  it('clear wipes both channels and repeated clear is a no-op', () => {
    const storage = fakeStorage();
    const store = createTokenStore(storage);
    store.setSession(session);
    store.clear();
    expect(store.bearer()).toBeNull();
    expect(store.refresh()).toBeNull();
    expect(JSON.stringify(storage.dump())).not.toContain(session.refreshToken);
    expect(() => store.clear()).not.toThrow();
  });
});
