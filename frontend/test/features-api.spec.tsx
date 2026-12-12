// F11 T7 — the feature-settings REST client: same-origin guard, Zod-validated
// reads, the `/api/user-settings/features/web_research` path shape, and the
// error mapping of spec S10.
import { expect, it, vi } from 'vitest';
import { createFeaturesClient } from '../src/lib/features-api';
import { ChatClientError } from '../src/lib/chat-errors';

function fetchReturning(status: number, body?: unknown) {
  return vi.fn(async () => {
    const init = {
      status,
      headers: { 'content-type': 'application/json' },
    };
    const text = body === undefined ? '' : JSON.stringify(body);
    return new Response(text || null, init);
  }) as unknown as typeof fetch;
}
function clientWith(fetchImpl: typeof fetch) {
  return createFeaturesClient({ baseUrl: '/api', fetch: fetchImpl });
}

it('features api: refuses a cross-origin base url', () => {
  expect(() =>
    createFeaturesClient({ baseUrl: 'https://evil.example' }),
  ).toThrow(/same origin/);
});

it('features api: GET hits the web_research path and validates the shape', async () => {
  const fetchImpl = fetchReturning(200, { enabled: true, available: true });
  const state = await clientWith(fetchImpl).webResearch();
  expect(state).toEqual({ enabled: true, available: true });
  const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(url).toBe('/api/user-settings/features/web_research');
  expect((init as RequestInit | undefined)?.method ?? 'GET').toBe('GET');
});

it('features api: PUT sends the validated input and parses the response', async () => {
  const fetchImpl = fetchReturning(200, { enabled: true, available: true });
  const state = await clientWith(fetchImpl).setWebResearch(true);
  expect(state.enabled).toBe(true);
  const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect((init as RequestInit).method).toBe('PUT');
  expect(JSON.parse(String((init as RequestInit).body))).toEqual({
    enabled: true,
  });
});

it('features api: a malformed success payload is an internal error', async () => {
  const fetchImpl = fetchReturning(200, { enabled: 'yes' });
  await expect(clientWith(fetchImpl).webResearch()).rejects.toBeInstanceOf(
    ChatClientError,
  );
});

it('features api: the 409 enable-refusal surfaces as a client error', async () => {
  const fetchImpl = fetchReturning(409, {
    error: { code: 'CONFLICT', message: 'feature unavailable' },
  });
  await expect(
    clientWith(fetchImpl).setWebResearch(true),
  ).rejects.toBeInstanceOf(ChatClientError);
});
