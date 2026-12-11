import { describe, expect, it, vi } from 'vitest';
import { createQuickActionsClient } from '../src/lib/quick-actions-api';

const workflowId = '44444444-4444-4444-8444-444444444444';
const actionId = '55555555-5555-4555-8555-555555555555';
const action = {
  id: actionId,
  workflowId,
  workflowTitle: 'Contract Risk Review',
  name: 'Review a contract',
  prompt: 'Review this contract for risks: [paste or attach]',
  requiresDocument: true,
  enabled: true,
  sortOrder: 0,
  isDefault: true,
};

const fetchReturning = (body: unknown, init?: ResponseInit) =>
  vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, ...init }),
    ),
  );

describe('quick actions API client', () => {
  it('rejects non-same-origin base URLs', () => {
    expect(() =>
      createQuickActionsClient({ baseUrl: 'https://evil.example/api' }),
    ).toThrow('same-origin');
  });

  it('lists quick actions', async () => {
    const fetchMock = fetchReturning({ items: [action], customized: false });
    const client = createQuickActionsClient({
      baseUrl: '/api',
      fetch: fetchMock,
    });
    const page = await client.list();
    expect(page.items[0]?.name).toBe('Review a contract');
    expect(page.customized).toBe(false);
  });

  it('creates, updates, deletes, and resets quick actions', async () => {
    const fetchMock = fetchReturning(action);
    const client = createQuickActionsClient({
      baseUrl: '/api',
      fetch: fetchMock,
    });
    await client.create({
      workflowId,
      name: 'Review a contract',
      requiresDocument: true,
      enabled: true,
      sortOrder: 0,
    });
    await client.update(actionId, { enabled: false });
    await client.remove(actionId);
    await client.reset();
    const methods = fetchMock.mock.calls.map(
      (call) => (call[1] as RequestInit).method,
    );
    expect(methods).toEqual(['POST', 'PATCH', 'DELETE', 'POST']);
    expect(fetchMock.mock.calls[3]![0]).toBe('/api/quick-actions/reset');
  });
});
