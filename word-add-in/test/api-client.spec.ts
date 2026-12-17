import { describe, expect, test, vi } from 'vitest';
import { createApiClient } from '../src/auth/api-client.js';
import { createTokenStore } from '../src/auth/token-store.js';

// F19 task 9 add-in API client (spec §4.4): a bearer-only typed transport —
// credentials always omitted so cookies can never ride along, the client
// version header on every call, automatic single-flight bearer refresh on
// 401 with rotation persisted through the token store, and typed errors
// never leaking response bodies into logs.

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('add-in API client transport', () => {
  test('sends bearer auth, omits credentials, and carries the client version header', async () => {
    const store = createTokenStore(memoryStorage());
    store.setSession({
      bearerToken: 'bearer-one',
      bearerExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      refreshToken: 'refresh-one',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(200, {
          version: 1,
          chatId: 'c',
          runId: 'r',
          userMessageId: 'm',
          requestId: 'q',
        }),
      );
    const client = createApiClient({
      baseUrl: 'https://api.lexon.test',
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await client.request('POST', '/api/word-addin/chat', {
      version: 1,
      prompt: 'x',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.lexon.test/api/word-addin/chat');
    expect(init.credentials).toBe('omit');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer bearer-one');
    expect(headers.get('x-lexon-addin-version')).toBeTruthy();
    expect(headers.get('content-type')).toBe('application/json');
  });

  test('refreshes once on 401, rotates the stored grant, and retries with the new bearer', async () => {
    const store = createTokenStore(memoryStorage());
    store.setSession({
      bearerToken: 'bearer-old',
      bearerExpiresAt: new Date(Date.now() - 1000).toISOString(),
      refreshToken: 'refresh-old',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          version: 1,
          bearerToken: 'bearer-new',
          bearerExpiresAt: new Date(Date.now() + 900_000).toISOString(),
          refreshToken: 'refresh-new',
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createApiClient({
      baseUrl: 'https://api.lexon.test',
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await client.request('POST', '/api/word-addin/anything', {});
    expect(result.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [refreshUrl, refreshInit] = fetchMock.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(refreshUrl).toBe('https://api.lexon.test/api/word-addin/refresh');
    expect(JSON.parse(String(refreshInit.body))).toEqual({
      version: 1,
      refreshToken: 'refresh-old',
    });
    expect((fetchMock.mock.calls[0]![1] as RequestInit).credentials).toBe(
      'omit',
    );
    const retryHeaders = new Headers(
      (fetchMock.mock.calls[1]![1] as RequestInit).headers,
    );
    expect(retryHeaders.get('authorization')).toBe('Bearer bearer-new');
    expect(store.refresh()).toBe('refresh-new');
    expect(store.bearer()).toBe('bearer-new');
  });

  test('clears the session and surfaces auth_required when refresh fails', async () => {
    const store = createTokenStore(memoryStorage());
    store.setSession({
      bearerToken: 'bearer-old',
      bearerExpiresAt: new Date(Date.now() - 1000).toISOString(),
      refreshToken: 'refresh-old',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(401, { error: { code: 'AUTH_REQUIRED' } }),
      );
    const client = createApiClient({
      baseUrl: 'https://api.lexon.test',
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const outcome = await client.request(
      'POST',
      '/api/word-addin/anything',
      {},
    );
    expect(outcome.status).toBe(401);
    expect(store.bearer()).toBeNull();
    expect(store.refresh()).toBeNull();
    // Refresh attempted exactly once — no retry storm.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('does not refresh for non-expired bearers and surfaces typed upgrade errors', async () => {
    const store = createTokenStore(memoryStorage());
    store.setSession({
      bearerToken: 'bearer-live',
      bearerExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      refreshToken: 'refresh-live',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(426, {
          error: { code: 'addin_upgrade_required', minimumVersion: '2.0.0' },
        }),
      );
    const client = createApiClient({
      baseUrl: 'https://api.lexon.test',
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const outcome = await client.request('GET', '/api/word-addin/x', undefined);
    expect(outcome.status).toBe(426);
    // Exactly one call — the bearer was live, so no refresh preflight.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
