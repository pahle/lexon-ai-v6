import { describe, expect, it, vi } from 'vitest';
import { createWorkflowsClient } from '../src/lib/workflows-api';

const workflowId = '44444444-4444-4444-8444-444444444444';
const userId = '55555555-5555-4555-8555-555555555555';
const now = '2026-12-11T10:00:00.000Z';

const summary = {
  id: workflowId,
  slug: 'pkwt-review',
  scope: 'organization',
  visibility: 'organization',
  title: 'PKWT Review — firm positions',
  description: 'Employment clause review.',
  practiceArea: 'employment',
  jurisdictions: ['Indonesia'],
  language: 'English',
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  updatedAt: now,
};

const detail = {
  ...summary,
  instructions: '# PKWT Review\n\nReview the agreement.',
  createdAt: now,
};

const fetchReturning = (body: unknown, init?: ResponseInit) =>
  vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, ...init }),
    ),
  );

describe('workflows API client', () => {
  it('rejects non-same-origin base URLs', () => {
    expect(() =>
      createWorkflowsClient({ baseUrl: 'https://evil.example/api' }),
    ).toThrow('same-origin');
    expect(() =>
      createWorkflowsClient({ baseUrl: '//evil.example/api' }),
    ).toThrow('same-origin');
  });

  it('lists workflows with scope, query, and filter params', async () => {
    const fetchMock = fetchReturning({ items: [summary], nextCursor: null });
    const client = createWorkflowsClient({
      baseUrl: '/api',
      fetch: fetchMock,
    });
    const page = await client.list({
      scope: 'organization',
      q: 'pkwt',
      practiceArea: 'employment',
      jurisdiction: 'Indonesia',
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.title).toBe('PKWT Review — firm positions');
    const url = new URL(
      fetchMock.mock.calls[0]![0] as string,
      'https://lexon.local',
    );
    expect(url.pathname).toBe('/api/workflows');
    expect(url.searchParams.get('scope')).toBe('organization');
    expect(url.searchParams.get('q')).toBe('pkwt');
    expect(url.searchParams.get('practiceArea')).toBe('employment');
    expect(url.searchParams.get('jurisdiction')).toBe('Indonesia');
  });

  it('reads a workflow detail', async () => {
    const client = createWorkflowsClient({
      baseUrl: '/api',
      fetch: fetchReturning(detail),
    });
    const read = await client.read(workflowId);
    expect(read.instructions).toContain('PKWT Review');
    expect(read.role).toBe('owner');
  });

  it('creates a workflow with normalized input', async () => {
    const fetchMock = fetchReturning(detail);
    const client = createWorkflowsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.create({
      scope: 'personal',
      visibility: 'private',
      title: 'My workflow',
      instructions: '# Steps\n\nDo the thing.',
    });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body.scope).toBe('personal');
    expect(body.title).toBe('My workflow');
  });

  it('updates, duplicates, and deletes workflows', async () => {
    const fetchMock = fetchReturning(detail);
    const client = createWorkflowsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.update(workflowId, { title: 'Renamed' });
    await client.duplicate(workflowId, { scope: 'personal' });
    await client.remove(workflowId);
    const methods = fetchMock.mock.calls.map(
      (call) => (call[1] as RequestInit).method,
    );
    expect(methods).toEqual(['PATCH', 'POST', 'DELETE']);
    const dupUrl = fetchMock.mock.calls[1]![0] as string;
    expect(dupUrl).toBe(`/api/workflows/${workflowId}/duplicate`);
  });

  it('reads and replaces shares', async () => {
    const share = {
      userId,
      email: 'member@example.com',
      displayName: 'Member',
      role: 'viewer',
      createdAt: now,
    };
    const fetchMock = fetchReturning({
      visibility: 'organization',
      shares: [share],
    });
    const client = createWorkflowsClient({ baseUrl: '/api', fetch: fetchMock });
    const shares = await client.listShares(workflowId);
    expect(shares.shares[0]?.role).toBe('viewer');
    await client.upsertShare(workflowId, userId, { role: 'editor' });
    const init = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(`/shares/${userId}`);
  });

  it('rejects malformed responses', async () => {
    const client = createWorkflowsClient({
      baseUrl: '/api',
      fetch: fetchReturning({ items: [{ broken: true }], nextCursor: null }),
    });
    await expect(client.list({})).rejects.toThrow();
  });
});
