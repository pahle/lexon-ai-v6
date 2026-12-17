/**
 * F19 task 6 client token store (spec §4.4, adjudicated storage decision):
 * the bearer token lives in module memory only — it is never written to any
 * web storage — while the rotating refresh grant lives in per-instance
 * `sessionStorage`. Browser runtimes treat separate add-in runtime processes
 * as separate sessions, so concurrent task panes can never share — and
// falsely race — one rotating grant. When instance storage is unavailable or
 * throws (legacy or locked-down runtimes), the store degrades to memory-only
 * for the refresh as well; it never falls back to profile-level shared
 * `localStorage`.
 */
export interface AddinSessionSecrets {
  readonly bearerToken: string;
  readonly bearerExpiresAt: string;
  readonly refreshToken: string;
}

export interface TokenStoreStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

export interface AddinTokenStore {
  setSession(session: AddinSessionSecrets): void;
  bearer(): string | null;
  bearerExpiresAt(): string | null;
  refresh(): string | null;
  clear(): void;
}

const REFRESH_KEY = 'lexon.addin.refresh';
const BEARER_EXPIRY_KEY = 'lexon.addin.bearer-expires';

export function createTokenStore(
  storage: TokenStoreStorage | null,
): AddinTokenStore {
  let memoryBearer: string | null = null;
  let memoryBearerExpiry: string | null = null;
  let memoryRefresh: string | null = null;

  const readStored = (key: string): string | null => {
    if (!storage) return null;
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };
  const writeStored = (key: string, value: string): void => {
    if (!storage) return;
    try {
      storage.setItem(key, value);
    } catch {
      // Degrade to memory-only; never fall back to shared localStorage.
    }
  };
  const removeStored = (key: string): void => {
    if (!storage) return;
    try {
      storage.removeItem(key);
    } catch {
      // Clearing is best-effort under storage denial.
    }
  };

  return {
    setSession(session) {
      memoryBearer = session.bearerToken;
      memoryBearerExpiry = session.bearerExpiresAt;
      memoryRefresh = session.refreshToken;
      writeStored(REFRESH_KEY, session.refreshToken);
      writeStored(BEARER_EXPIRY_KEY, session.bearerExpiresAt);
    },
    bearer() {
      return memoryBearer;
    },
    bearerExpiresAt() {
      return memoryBearerExpiry ?? readStored(BEARER_EXPIRY_KEY);
    },
    refresh() {
      return readStored(REFRESH_KEY) ?? memoryRefresh;
    },
    clear() {
      memoryBearer = null;
      memoryBearerExpiry = null;
      memoryRefresh = null;
      removeStored(REFRESH_KEY);
      removeStored(BEARER_EXPIRY_KEY);
    },
  };
}
