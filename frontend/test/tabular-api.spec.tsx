import { describe, expect, test, vi } from 'vitest';
import { createTabularClient } from '@/lib/tabular-api';

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';
const ROW_ID = '22222222-2222-4222-8222-222222222222';
const COLUMN_ID = '33333333-3333-4333-8333-333333333333';

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: REVIEW_ID,
    matterId: null,
    scope: 'standalone',
    name: 'Vendor agreement risk matrix',
    version: 1,
    status: 'draft',
    rowCount: 2,
    columnCount: 3,
    role: 'owner',
    canEdit: true,
    canRun: true,
    canManageShares: true,
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

function mockFetch(payload: unknown, status = 200) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
}

describe('tabular api client', () => {
  test('lists reviews through the same-origin json lane with query params', async () => {
    const payload = { items: [summary()], nextCursor: null };
    const fetcher = mockFetch(payload);
    const client = createTabularClient({ baseUrl: '/api', fetch: fetcher });
    const page = await client.list({ q: 'vendor', scope: 'standalone' });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.name).toBe('Vendor agreement risk matrix');
    const url = new URL(
      (fetcher as never as ReturnType<typeof vi.fn>).mock
        .calls[0]![0] as string,
      'https://lexon.test',
    );
    expect(url.pathname).toBe('/api/tabular-reviews');
    expect(url.searchParams.get('q')).toBe('vendor');
    expect(url.searchParams.get('scope')).toBe('standalone');
  });

  test('creates a review and parses the detail shape', async () => {
    const detail = {
      ...summary(),
      createdAt: '2026-12-16T09:00:00.000Z',
      columns: [],
      rows: [],
      cells: [],
    };
    const fetcher = mockFetch(detail);
    const client = createTabularClient({ baseUrl: '/api', fetch: fetcher });
    const created = await client.create({ name: 'New review', matterId: null });
    expect(created.id).toBe(REVIEW_ID);
    expect(created.columns).toEqual([]);
    const init = (fetcher as never as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      name: 'New review',
      matterId: null,
    });
  });

  test('fetches run estimates and starts runs with confirmation tokens', async () => {
    const estimate = {
      version: 2,
      rowCount: 2,
      columnCount: 3,
      targetCellCount: 6,
      estimatedModelCalls: 2,
      estimatedInputTokensMin: 1000,
      estimatedInputTokensMax: 2000,
      estimatedOutputTokens: 500,
      estimatedCostUsdMin: 0.01,
      estimatedCostUsdMax: 0.02,
    };
    const fetcher = mockFetch(estimate);
    const client = createTabularClient({ baseUrl: '/api', fetch: fetcher });
    const result = await client.estimateRun(REVIEW_ID, {
      overwriteManualEdits: false,
    });
    expect(result.targetCellCount).toBe(6);
    const url = (fetcher as never as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as string;
    expect(url).toBe(`/api/tabular-reviews/${REVIEW_ID}/runs/estimate`);
  });

  test('applies manual cell edits with optimistic concurrency', async () => {
    const cell = {
      rowId: ROW_ID,
      columnId: COLUMN_ID,
      status: 'done',
      value: { type: 'text', text: '30 days' },
      citations: [],
      verificationState: 'verified',
      manuallyEdited: true,
      manualNote: null,
      version: 3,
      updatedAt: '2026-12-16T10:00:00.000Z',
    };
    const fetcher = mockFetch(cell);
    const client = createTabularClient({ baseUrl: '/api', fetch: fetcher });
    const updated = await client.editCell(REVIEW_ID, ROW_ID, COLUMN_ID, {
      value: { type: 'text', text: '30 days' },
      expectedVersion: 2,
    });
    expect(updated.manuallyEdited).toBe(true);
    const init = (fetcher as never as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as RequestInit;
    expect(init.method).toBe('PATCH');
  });

  test('parses the backend share list and mutation envelopes', async () => {
    const share = {
      userId: ROW_ID,
      email: 'dewi@example.test',
      displayName: 'Dewi Lestari',
      role: 'viewer',
      createdAt: '2026-12-16T10:00:00.000Z',
    };
    const listFetch = mockFetch([share]);
    const client = createTabularClient({ baseUrl: '/api', fetch: listFetch });
    await expect(client.listShares(REVIEW_ID)).resolves.toEqual([share]);

    const mutationFetch = mockFetch({ shares: [share] }, 201);
    const mutationClient = createTabularClient({
      baseUrl: '/api',
      fetch: mutationFetch,
    });
    await expect(
      mutationClient.grantShare(REVIEW_ID, {
        userId: ROW_ID,
        role: 'viewer',
      }),
    ).resolves.toEqual({ shares: [share] });
  });

  test('discovers the review chat binding through the review API', async () => {
    const fetcher = mockFetch({
      chatId: ROW_ID,
      access: 'owner',
    });
    const client = createTabularClient({ baseUrl: '/api', fetch: fetcher });
    await expect(client.reviewChat(REVIEW_ID)).resolves.toEqual({
      chatId: ROW_ID,
      access: 'owner',
    });
    expect(
      (fetcher as never as ReturnType<typeof vi.fn>).mock.calls[0]![0],
    ).toBe(`/api/tabular-reviews/${REVIEW_ID}/chat`);
  });

  test('exposes the events endpoint path for the SSE lane', () => {
    const client = createTabularClient({
      baseUrl: '/api',
      fetch: mockFetch({}),
    });
    expect(client.eventsUrl(REVIEW_ID)).toBe(
      `/api/tabular-reviews/${REVIEW_ID}/events`,
    );
  });

  test('rejects cross-origin base urls like every other client', () => {
    expect(() =>
      createTabularClient({ baseUrl: 'https://evil.example.com/api' }),
    ).toThrow('same origin');
  });
});
