import { beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TabularApi } from '../src/lib/tabular-api';
import { TabularReviewsPage } from '../src/components/tabular/tabular-reviews-page';
import { render, settleUntil } from './render';

const navigation = vi.hoisted(() => ({
  search: new URLSearchParams(''),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/reviews',
  useSearchParams: () => navigation.search,
}));

beforeEach(() => {
  navigation.search = new URLSearchParams('');
});

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: REVIEW_ID,
    matterId: null,
    scope: 'standalone' as const,
    name: 'Vendor agreement risk matrix',
    version: 1,
    status: 'complete' as const,
    rowCount: 50,
    columnCount: 20,
    role: 'owner' as const,
    canEdit: true,
    canRun: true,
    canManageShares: true,
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

function clientWith(items: ReturnType<typeof summary>[]): TabularApi {
  return {
    list: vi.fn(async () => ({ items, nextCursor: null })),
  } as unknown as TabularApi;
}

function renderPage(client: TabularApi) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TabularReviewsPage client={client} />
    </QueryClientProvider>,
  );
}

const text = (container: HTMLElement) => container.textContent ?? '';

it('renders review rows with matrix dimensions and role', async () => {
  const { container } = await renderPage(clientWith([summary()]));
  await settleUntil(() =>
    text(container).includes('Vendor agreement risk matrix'),
  );
  expect(text(container)).toContain('50 documents · 20 questions');
  expect(text(container)).toContain('Complete');
  expect(text(container)).toContain('Owner');
});

it('keeps the full re-run needed label visible with a non-color cue', async () => {
  const { container } = await renderPage(
    clientWith([summary({ status: 'rerun_needed' })]),
  );
  await settleUntil(() => text(container).includes('Re-run needed'));
  const badge = Array.from(container.querySelectorAll('span')).find((el) =>
    el.textContent?.includes('Re-run needed'),
  );
  expect(badge).toBeTruthy();
  // Non-color cue: the warning icon ships inside the badge.
  expect(badge!.querySelector('svg')).not.toBeNull();
  // Owner requirement: the status column is wide enough that the exact
  // label never clips and the badge never truncates.
  const header = Array.from(container.querySelectorAll('th')).find((el) =>
    el.textContent?.includes('Status'),
  );
  expect(header?.style.minWidth).toBe('150px');
  expect(badge!.className).not.toContain('truncate');
});

it('shows the empty state when there are no reviews', async () => {
  const { container } = await renderPage(clientWith([]));
  await settleUntil(() => text(container).includes('No tabular reviews yet'));
  expect(text(container)).toContain('No tabular reviews yet');
});

it('renders the prototype tab set', async () => {
  const { container } = await renderPage(clientWith([summary()]));
  await settleUntil(() =>
    text(container).includes('Vendor agreement risk matrix'),
  );
  const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(
    (tab) => tab.textContent,
  );
  expect(tabs).toEqual(['All', 'Matter reviews', 'Shared with me']);
});

it('loads later cursor pages explicitly instead of displaying fake pagination', async () => {
  const client = {
    list: vi.fn(async (input: { cursor?: string }) =>
      input.cursor === 'cursor-2'
        ? {
            items: [
              summary({
                id: '99999999-9999-4999-8999-999999999999',
                name: 'Second page review',
              }),
            ],
            nextCursor: null,
          }
        : { items: [summary()], nextCursor: 'cursor-2' },
    ),
  } as unknown as TabularApi;
  const { container } = await renderPage(client);
  await settleUntil(() =>
    text(container).includes('Vendor agreement risk matrix'),
  );
  expect(text(container)).not.toContain('Page 1 of');
  const loadMore = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Load more reviews'),
  ) as HTMLButtonElement | undefined;
  expect(loadMore).toBeTruthy();
  loadMore!.click();
  await settleUntil(() => text(container).includes('Second page review'));
  const calls = (client.list as never as ReturnType<typeof vi.fn>).mock.calls;
  expect(calls.at(-1)?.[0]).toEqual(
    expect.objectContaining({ cursor: 'cursor-2' }),
  );
});

it('labels same-day updates as Today and exposes the full date', async () => {
  const now = new Date();
  const { container } = await renderPage(
    clientWith([summary({ updatedAt: now.toISOString() })]),
  );
  await settleUntil(() => text(container).includes('Today'));
  const updated = Array.from(container.querySelectorAll('td')).find((cell) =>
    cell.textContent?.includes('Today'),
  );
  expect(updated?.textContent).toContain('Today');
  expect(updated?.querySelector('[title]')?.getAttribute('title')).toContain(
    String(now.getFullYear()),
  );
});

it('keeps loading cursor pages when a status filter excludes the first page', async () => {
  navigation.search = new URLSearchParams('status=draft');
  const client = {
    list: vi.fn(async (input: { cursor?: string }) =>
      input.cursor === 'cursor-2'
        ? {
            items: [
              summary({
                id: '99999999-9999-4999-8999-999999999999',
                name: 'Draft matrix on later page',
                status: 'draft',
              }),
            ],
            nextCursor: null,
          }
        : { items: [summary()], nextCursor: 'cursor-2' },
    ),
  } as unknown as TabularApi;
  const { container } = await renderPage(client);
  await settleUntil(() =>
    text(container).includes('Draft matrix on later page'),
  );
  expect(
    (client.list as never as ReturnType<typeof vi.fn>).mock.calls,
  ).toHaveLength(2);
  expect(text(container)).not.toContain('No reviews match');
});

it('surfaces a failure while scanning filtered cursor pages', async () => {
  navigation.search = new URLSearchParams('status=draft');
  const client = {
    list: vi.fn(async (input: { cursor?: string }) => {
      if (input.cursor === 'cursor-2') throw new Error('network failed');
      return { items: [summary()], nextCursor: 'cursor-2' };
    }),
  } as unknown as TabularApi;
  const { container } = await renderPage(client);
  await settleUntil(() =>
    text(container).includes('We could not load reviews'),
  );
  expect(text(container)).not.toContain('No reviews match');
});
