import { act, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, settle, settleUntil } from './render';
import { RetentionSettings } from '../src/components/settings/retention-settings';

const api = vi.hoisted(() => ({
  retentionPolicy: vi.fn(),
  updateRetentionPolicy: vi.fn(),
  retentionWarnings: vi.fn(),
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
