/**
 * F19 task 9 add-in API client (spec §4.4): the machine-endpoint transport.
 *
 * Security invariants enforced here, not by convention at call sites:
 * - every request goes out with `credentials: 'omit'` — no cookie can ever
 *   ride along, so the add-in surface stays bearer-only end to end;
 * - the compiled-in client version header rides on every call so the
 *   server can enforce its minimum supported version;
 * - bearer refresh is single-flight and happens at most once per request:
 *   a 401 after refresh is terminal, never a retry storm;
 * - refresh rotation is persisted through the token store before the
 *   retried request leaves, so a crash mid-flight loses at most the new
 *   bearer, never the continuity of the rotating grant;
 * - a failed refresh clears the session: the grant is either rotated or
 *   dead, and keeping a stale bearer would only produce noise;
 * - response bodies are never logged here — callers receive status and the
 *   parsed body for typed handling, nothing writes to any console.
 */
import { ADDIN_BUILD_VERSION, ADDIN_VERSION_HEADER } from '../version.js';
import type { AddinTokenStore } from './token-store.js';

export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly store: AddinTokenStore;
  readonly fetchImpl?: typeof fetch;
}

export interface ApiClientResult {
  readonly status: number;
  readonly body: unknown;
}

export interface AddinApiClient {
  request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<ApiClientResult>;
}

const REFRESH_PATH = '/api/word-addin/refresh';

function isExpired(iso: string | null): boolean {
  if (!iso) return true;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return true;
  // Refresh 30s early — a bearer that dies mid-flight would cost a retry.
  return at - 30_000 <= Date.now();
}

export function createApiClient(options: ApiClientOptions): AddinApiClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  // Single-flight refresh: concurrent 401s share one rotation, since the
  // grant rotates on use and parallel refreshes would burn the family.
  let inflight: Promise<boolean> | null = null;

  const parse = async (response: Response): Promise<ApiClientResult> => {
    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body };
  };

  const refreshOnce = async (): Promise<boolean> => {
    const refreshToken = options.store.refresh();
    if (!refreshToken) return false;
    const response = await fetchImpl(`${options.baseUrl}${REFRESH_PATH}`, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'content-type': 'application/json',
        [ADDIN_VERSION_HEADER]: ADDIN_BUILD_VERSION,
      },
      body: JSON.stringify({ version: 1, refreshToken }),
    });
    if (!response.ok) {
      options.store.clear();
      return false;
    }
    const body = (await response.json()) as {
      bearerToken?: string;
      bearerExpiresAt?: string;
      refreshToken?: string;
    };
    if (!body.bearerToken || !body.bearerExpiresAt || !body.refreshToken) {
      options.store.clear();
      return false;
    }
    options.store.setSession({
      bearerToken: body.bearerToken,
      bearerExpiresAt: body.bearerExpiresAt,
      refreshToken: body.refreshToken,
    });
    return true;
  };

  const ensureFreshBearer = (): Promise<boolean> => {
    if (!isExpired(options.store.bearerExpiresAt()) && options.store.bearer())
      return Promise.resolve(true);
    inflight ??= refreshOnce().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  const send = (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      [ADDIN_VERSION_HEADER]: ADDIN_BUILD_VERSION,
    };
    const bearer = options.store.bearer();
    if (bearer) headers['authorization'] = `Bearer ${bearer}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetchImpl(`${options.baseUrl}${path}`, {
      method,
      credentials: 'omit',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  return {
    async request(method, path, body) {
      if (!(await ensureFreshBearer()))
        return { status: 401, body: { error: { code: 'AUTH_REQUIRED' } } };
      let response = await send(method, path, body);
      if (response.status === 401 && options.store.refresh()) {
        inflight ??= refreshOnce().finally(() => {
          inflight = null;
        });
        if (await inflight) response = await send(method, path, body);
      }
      return parse(response);
    },
  };
}
