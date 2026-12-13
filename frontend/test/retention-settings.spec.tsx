import { act, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, settle, settleUntil } from './render';
import { RetentionSettings } from '../src/components/settings/retention-settings';

const api = vi.hoisted(() => ({
  retentionPolicy: vi.fn(),
  updateRetentionPolicy: vi.fn(),
  retentionWarnings: vi.fn(),
  retryRetentionFailures: vi.fn(async () => ({ retriedCount: 1 })),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: api }));
function wrap(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}
const orgId = '00000000-0000-4000-8000-000000000002';
afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('retention settings save opt-in periods and render itemized warnings', async () => {
  api.retentionPolicy.mockResolvedValue({
    conversationsRetentionDays: null,
    documentsRetentionDays: 730,
    aiResultsRetentionDays: 365,
  });
  api.updateRetentionPolicy.mockResolvedValue({
    conversationsRetentionDays: 180,
    documentsRetentionDays: 730,
    aiResultsRetentionDays: 365,
  });
  api.retentionWarnings.mockResolvedValue({
    batches: [
      {
        id: '00000000-0000-4000-8000-000000000301',
        status: 'open',
        warnedAt: '2026-12-12T00:00:00.000Z',
        deleteAfter: '2026-12-19T00:00:00.000Z',
        itemCount: 2,
        heldCount: 1,
        failedCount: 0,
        items: [
          {
            id: '00000000-0000-4000-8000-000000000302',
            batchId: '00000000-0000-4000-8000-000000000301',
            resourceType: 'document',
            resourceId: '00000000-0000-4000-8000-000000000303',
            status: 'held',
            deleteAfter: '2026-12-19T00:00:00.000Z',
            title: 'PKS distribution template',
            heldLegalHoldId: '00000000-0000-4000-8000-000000000304',
            failureCode: null,
            documentProjectId: '00000000-0000-4000-8000-000000000305',
            documentVersionCount: 3,
          },
          {
            id: '00000000-0000-4000-8000-000000000306',
            batchId: '00000000-0000-4000-8000-000000000301',
            resourceType: 'document',
            resourceId: '00000000-0000-4000-8000-000000000307',
            status: 'pending',
            deleteAfter: '2026-12-19T00:00:00.000Z',
            title: 'Vendor onboarding notes',
            heldLegalHoldId: null,
            failureCode: null,
            documentProjectId: '00000000-0000-4000-8000-000000000305',
            documentVersionCount: 3,
          },
        ],
      },
    ],
  });
  const view = await render(
    wrap(<RetentionSettings organizationId={orgId} canManage />),
  );
  await settleUntil(() =>
    Boolean(view.container.textContent?.includes('Deletion warning sent')),
  );
  expect(view.container.textContent).toContain('Unlimited by default');
  expect(view.container.textContent).toContain('Legal hold always wins');
  expect(view.container.textContent).toContain('PKS distribution template');
  expect(view.container.textContent).toContain('Skipped while held');
  expect(view.container.textContent).toContain('Document 0000…07');
  expect(view.container.textContent).toContain('3 versions');
  const open = view.container.querySelector(
    'a[href="/matters/00000000-0000-4000-8000-000000000305/documents/00000000-0000-4000-8000-000000000307"]',
  );
  expect(open?.textContent).toBe('Open');
  const viewHold = view.container.querySelector(
    'a[href="/matters/00000000-0000-4000-8000-000000000305"]',
  );
  expect(viewHold?.textContent).toBe('View hold');
  const conversations = view.container.querySelector(
    'input[aria-label="Conversations retention days"]',
  ) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(conversations, '180');
    conversations.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = [...view.container.querySelectorAll('button')].find(
    (x) => x.textContent === 'Save retention',
  )!;
  await act(async () => save.click());
  await settle();
  expect(api.updateRetentionPolicy).toHaveBeenCalledWith(orgId, {
    conversationsRetentionDays: 180,
    documentsRetentionDays: 730,
    aiResultsRetentionDays: 365,
  });
});

test('retention execution failures are honestly visible and retryable', async () => {
  api.retentionPolicy.mockResolvedValue({
    conversationsRetentionDays: 180,
    documentsRetentionDays: 730,
    aiResultsRetentionDays: 365,
  });
  api.retentionWarnings.mockResolvedValue({
    batches: [
      {
        id: '00000000-0000-4000-8000-000000000301',
        status: 'open',
        warnedAt: '2026-12-12T00:00:00.000Z',
        deleteAfter: '2026-12-19T00:00:00.000Z',
        itemCount: 1,
        heldCount: 0,
        failedCount: 1,
        items: [
          {
            id: '00000000-0000-4000-8000-000000000302',
            batchId: '00000000-0000-4000-8000-000000000301',
            resourceType: 'chat',
            resourceId: '00000000-0000-4000-8000-000000000303',
            status: 'failed',
            deleteAfter: '2026-12-19T00:00:00.000Z',
            title: 'Vendor onboarding notes',
            heldLegalHoldId: null,
            failureCode: 'execution_failed',
            documentProjectId: null,
            documentVersionCount: null,
          },
        ],
      },
    ],
  });
  const view = await render(
    wrap(<RetentionSettings organizationId={orgId} canManage />),
  );
  await settleUntil(() =>
    Boolean(view.container.textContent?.includes('could not be deleted')),
  );
  expect(view.container.textContent).toContain(
    'Completed cleanup is not repeated; retries are idempotent and only the failed items remain pending.',
  );
  expect(view.container.textContent).toContain('execution_failed');
  const retry = [...view.container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Retry now',
  )!;
  await act(async () => retry.click());
  await settleUntil(() => api.retryRetentionFailures.mock.calls.length === 1);
  expect(api.retryRetentionFailures).toHaveBeenCalledWith(orgId);
});

test('retention load failure is visible on the first load', async () => {
  api.retentionPolicy.mockRejectedValue(new Error('failed'));
  api.retentionWarnings.mockResolvedValue({ batches: [] });
  const view = await render(
    wrap(<RetentionSettings organizationId={orgId} canManage />),
  );
  await settleUntil(() =>
    Boolean(
      view.container.textContent?.includes(
        'We could not load retention settings',
      ),
    ),
  );
  expect(view.container.textContent).not.toContain(
    'Loading retention settings',
  );
});
