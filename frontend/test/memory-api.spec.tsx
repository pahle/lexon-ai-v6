// F9 task 6 — the memory REST client: same-origin guard, Zod-validated
// reads, contract-validated writes, and the matter/personal path shapes of
// spec §5 (`/api/memory/personal/*`, `/api/projects/:projectId/memory/*`).
import { expect, it, vi } from 'vitest';
import { MEMORY_ITEM_LIMIT } from '@lexon/contracts';
import { createMemoryClient } from '../src/lib/memory-api';
import { ChatClientError } from '../src/lib/chat-errors';

const projectId = '11111111-1111-4111-8111-111111111111';
const itemId = '22222222-2222-4222-8222-222222222222';

const item = {
  id: itemId,
  scope: 'project' as const,
  projectId,
  content: 'Exposure analysis must separate liability, evidence, and recovery.',
  source: 'manual' as const,
  sourceChatId: null,
  createdAt: '2026-11-10T04:00:00.000Z',
  updatedAt: '2026-11-13T04:00:00.000Z',
};

const state = {
  enabled: true,
  items: [item],
  count: 1,
  limit: MEMORY_ITEM_LIMIT,
  canEdit: true,
};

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
  return createMemoryClient({ baseUrl: '/api', fetch: fetchImpl });
}

it('memory api: refuses a cross-origin base url', () => {
  expect(() => createMemoryClient({ baseUrl: 'https://evil.example' })).toThrow(
    /same origin/,
  );
  expect(() => createMemoryClient({ baseUrl: '//evil.example' })).toThrow(
    /same origin/,
  );
});

it('memory api: matterState reads and validates the scope state', async () => {
  const fetchImpl = fetchReturning(200, state);
  const client = clientWith(fetchImpl);
  const result = await client.matterState(projectId);
  expect(result.count).toBe(1);
  expect(result.canEdit).toBe(true);
  expect(result.items[0]?.content).toBe(item.content);
  const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(String(url)).toBe(`/api/projects/${projectId}/memory`);
  expect((init as RequestInit | undefined)?.method ?? 'GET').toBe('GET');
});

it('memory api: personalState reads the personal scope', async () => {
  const fetchImpl = fetchReturning(200, { ...state, canEdit: undefined });
  const client = clientWith(fetchImpl);
  const result = await client.personalState();
  expect(result.enabled).toBe(true);
  const [url] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(String(url)).toBe('/api/memory/personal');
});

it('memory api: create/update/delete and settings hit the matter paths', async () => {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/items') && !url.includes(itemId))
      return new Response(JSON.stringify(item), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    if (url.includes(`/items/${itemId}`))
      return new Response(JSON.stringify(item), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    if (url.endsWith('/settings'))
      return new Response(JSON.stringify({ enabled: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const client = clientWith(fetchImpl);
  const created = await client.createMatterItem(projectId, {
    content: 'Use HIR procedural posture when discussing deadlines.',
  });
  expect(created.id).toBe(itemId);
  await client.updateMatterItem(projectId, itemId, { content: 'Updated text' });
  await client.deleteMatterItem(projectId, itemId);
  const settings = await client.updateMatterSettings(projectId, {
    enabled: false,
  });
  expect(settings.enabled).toBe(false);
  const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls.map(
    (call) => [String(call[0]), (call[1] as RequestInit)?.method ?? 'GET'],
  );
  expect(calls).toEqual([
    [`/api/projects/${projectId}/memory/items`, 'POST'],
    [`/api/projects/${projectId}/memory/items/${itemId}`, 'PATCH'],
    [`/api/projects/${projectId}/memory/items/${itemId}`, 'DELETE'],
    [`/api/projects/${projectId}/memory/settings`, 'PATCH'],
  ]);
});

it('memory api: clear sends the expected count in the body', async () => {
  const fetchImpl = vi.fn(
    async () => new Response(null, { status: 204 }),
  ) as unknown as typeof fetch;
  const client = clientWith(fetchImpl);
  await client.clearMatterItems(projectId, { expectedCount: 3 });
  const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(String(url)).toBe(`/api/projects/${projectId}/memory/items`);
  expect((init as RequestInit)?.method).toBe('DELETE');
  expect(JSON.parse(String((init as RequestInit)?.body))).toEqual({
    expectedCount: 3,
  });
});

it('memory api: personal paths mirror the matter surface', async () => {
  const fetchImpl = vi.fn(
    async () =>
      new Response(JSON.stringify(item), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
  const client = clientWith(fetchImpl);
  await client.createPersonalItem({ content: 'Prefer concise answers.' });
  const [url] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(String(url)).toBe('/api/memory/personal/items');
});

it('memory api: non-ok responses raise ChatClientError with the status', async () => {
  const fetchImpl = fetchReturning(404, {
    error: { code: 'CHAT_NOT_FOUND', message: 'Not found' },
  });
  const client = clientWith(fetchImpl);
  const failure = await client.matterState(projectId).catch((error) => error);
  expect(failure).toBeInstanceOf(ChatClientError);
  expect((failure as ChatClientError).status).toBe(404);
});

it('memory api: invalid payloads raise rather than passing bad data along', async () => {
  const fetchImpl = fetchReturning(200, { enabled: true, items: [], count: 5 });
  const client = clientWith(fetchImpl);
  await expect(client.matterState(projectId)).rejects.toBeInstanceOf(
    ChatClientError,
  );
});

it('memory api: invalid project ids are rejected before the request', () => {
  const fetchImpl = fetchReturning(200, state);
  const client = clientWith(fetchImpl);
  expect(() => client.matterState('not-a-uuid')).toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('memory api: personal writes hit their exact REST endpoints and bodies', async () => {
  const personalItem = {
    ...item,
    scope: 'user' as const,
    projectId: null,
  };
  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings'))
        return new Response(JSON.stringify({ enabled: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if ((init?.method ?? 'GET') === 'DELETE')
        return new Response(null, { status: 204 });
      return new Response(JSON.stringify(personalItem), {
        status: (init?.method ?? 'GET') === 'POST' ? 201 : 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  ) as unknown as typeof fetch;
  const client = clientWith(fetchImpl);

  await expect(
    client.updatePersonalSettings({ enabled: false }),
  ).resolves.toEqual({ enabled: false });
  await client.createPersonalItem({ content: 'synthetic add' });
  await client.updatePersonalItem(itemId, { content: 'synthetic edit' });
  await client.deletePersonalItem(itemId);
  await client.clearPersonalItems({ expectedCount: 3 });

  const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls.map(
    ([url, init]) => [
      String(url),
      (init as RequestInit | undefined)?.method ?? 'GET',
      (init as RequestInit | undefined)?.body
        ? JSON.parse(String((init as RequestInit).body))
        : undefined,
    ],
  );
  expect(calls).toEqual([
    ['/api/memory/personal/settings', 'PATCH', { enabled: false }],
    ['/api/memory/personal/items', 'POST', { content: 'synthetic add' }],
    [
      `/api/memory/personal/items/${itemId}`,
      'PATCH',
      { content: 'synthetic edit' },
    ],
    [`/api/memory/personal/items/${itemId}`, 'DELETE', undefined],
    ['/api/memory/personal/items', 'DELETE', { expectedCount: 3 }],
  ]);
});

it('memory api: a personal state count/items mismatch is rejected', async () => {
  const fetchImpl = fetchReturning(200, {
    enabled: true,
    items: [],
    count: 2,
    limit: MEMORY_ITEM_LIMIT,
  });
  const client = clientWith(fetchImpl);
  await expect(client.personalState()).rejects.toBeInstanceOf(ChatClientError);
});
