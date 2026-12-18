import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TabularApi } from '../src/lib/tabular-api';
import { TabularReviewsPage } from '../src/components/tabular/tabular-reviews-page';
import { render, settleUntil } from './render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/reviews',
  useSearchParams: () => new URLSearchParams(''),
}));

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
  expect(text(container)).toContain('50 × 20');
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
