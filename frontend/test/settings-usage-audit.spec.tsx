import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AuditEventRow,
  AuditExportJob,
  UsageSummary,
} from '@lexon/contracts';
import { render, settle, settleUntil } from './render';
import {
  ActivitySettings,
  OrganizationAuditSettings,
} from '../src/components/settings/audit-settings';
import { UsageSettings } from '../src/components/settings/usage-settings';

const api = vi.hoisted(() => ({
  usage: vi.fn(),
  setLimit: vi.fn(),
  personalAudit: vi.fn(),
  organizationAudit: vi.fn(),
  actors: vi.fn(),
  requestExport: vi.fn(),
  exports: vi.fn(),
}));
vi.mock('@/lib/usage-audit-api', () => ({ usageAuditApi: api }));

const orgId = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000101';
const secondActorId = '00000000-0000-4000-8000-000000000102';
const row = (
  eventId: string,
  type: string,
  actorUserId = actorId,
): AuditEventRow => ({
  eventId,
  version: 1,
  type,
  occurredAt: '2026-12-12T10:00:00.000Z',
  outcome: 'success',
  actorUserId,
  subjectUserId: null,
  sessionId: null,
  orgId,
  invitationId: null,
  memberId: null,
  requestId: null,
  metadata: {},
});
const page = <T,>(items: T[], nextCursor: string | null) => ({
  items,
  pageInfo: { nextCursor },
});
const exportJob = (status: AuditExportJob['status']): AuditExportJob => ({
  exportId: '00000000-0000-4000-8000-000000000201',
  scope: 'personal',
  orgId: null,
  status,
  rowCount: null,
  byteCount: null,
  errorCode: null,
  createdAt: '2026-12-12T10:05:00.000Z',
  completedAt: null,
  expiresAt: null,
});
const usageSummary = (over: Partial<UsageSummary> = {}): UsageSummary => ({
  version: 1,
  orgId,
  periodStart: '2026-12-01T00:00:00.000Z',
  usedCredits: '8.000000',
  monthlyCreditLimit: '10.000000',
  ratioBasisPoints: 8000,
  thresholdState: 'warning',
  canManage: true,
  ...over,
});

async function inputValue(input: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}
async function selectValue(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}
async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  });
  await settle();
}
const lastCall = (mock: ReturnType<typeof vi.fn>) =>
  mock.mock.calls.at(-1) as unknown[];

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('F17 settings audit surfaces', () => {
  it('paginates personal audit rows and applies category, outcome, and date filters', async () => {
    api.personalAudit
      .mockResolvedValueOnce(
        page(
          [row('00000000-0000-4000-8000-000000000301', 'chat.run_started.v1')],
          'cursor-1',
        ),
      )
      .mockResolvedValueOnce(
        page(
          [row('00000000-0000-4000-8000-000000000302', 'document.viewed.v1')],
          null,
        ),
      )
      .mockResolvedValue(page([], null));
    api.exports.mockResolvedValue(page([], null));
    const view = await render(<ActivitySettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('chat.run_started.v1')),
    );
    expect(api.personalAudit).toHaveBeenCalledTimes(1);

    const loadMore = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Load more',
    )!;
    await click(loadMore);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('document.viewed.v1')),
    );
    expect(api.personalAudit.mock.calls[1]?.[0]).toContain('cursor=cursor-1');
    expect(view.container.textContent).toContain('chat.run_started.v1');
    expect(view.container.textContent).toContain('document.viewed.v1');

    await selectValue(
      view.container.querySelector('select[aria-label="Event type"]')!,
      'document',
    );
    await settleUntil(() => api.personalAudit.mock.calls.length >= 3);
    expect(lastCall(api.personalAudit)[0]).toContain('category=document');
    await selectValue(
      view.container.querySelector('select[aria-label="Outcome"]')!,
      'failure',
    );
    await settleUntil(() => api.personalAudit.mock.calls.length >= 4);
    expect(lastCall(api.personalAudit)[0]).toContain('outcome=failure');
    await inputValue(
      view.container.querySelector('input[aria-label="Exact event type"]')!,
      'document.viewed.v1',
    );
    await settleUntil(() => api.personalAudit.mock.calls.length >= 5);
    expect(lastCall(api.personalAudit)[0]).toContain('type=document.viewed.v1');
    await selectValue(
      view.container.querySelector('select[aria-label="Date range"]')!,
      'all',
    );
    await settleUntil(() => api.personalAudit.mock.calls.length >= 6);
    expect(lastCall(api.personalAudit)[0]).not.toContain('from=');
    await view.unmount();
  });

  it('requests a filtered personal export and refreshes the asynchronous job list', async () => {
    api.personalAudit.mockResolvedValue(
      page(
        [row('00000000-0000-4000-8000-000000000301', 'chat.run_started.v1')],
        null,
      ),
    );
    api.exports
      .mockResolvedValueOnce(page([], null))
      .mockResolvedValueOnce(page([exportJob('queued')], null));
    api.requestExport.mockResolvedValue(exportJob('queued'));
    const view = await render(<ActivitySettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('chat.run_started.v1')),
    );
    await selectValue(
      view.container.querySelector('select[aria-label="Outcome"]')!,
      'failure',
    );
    const button = [...view.container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent === 'Request CSV export',
    )!;
    await click(button);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('queued')),
    );
    expect(api.requestExport).toHaveBeenCalledWith({
      scope: 'personal',
      filters: expect.objectContaining({ outcome: 'failure' }),
    });
    expect(api.exports).toHaveBeenCalledTimes(2);
    await view.unmount();
  });

  it('shows organization actor names on audit rows', async () => {
    api.organizationAudit.mockResolvedValue(
      page(
        [
          row(
            '00000000-0000-4000-8000-000000000301',
            'document.viewed.v1',
            secondActorId,
          ),
        ],
        null,
      ),
    );
    api.actors.mockResolvedValue(
      page(
        [
          {
            userId: secondActorId,
            name: 'Dewi Lestari',
            email: 'dewi@example.test',
          },
        ],
        null,
      ),
    );
    api.exports.mockResolvedValue(page([], null));
    const view = await render(
      <OrganizationAuditSettings organizationId={orgId} />,
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('document.viewed.v1')),
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Dewi Lestari')),
    );
    expect(api.actors).toHaveBeenCalledWith(orgId, '');
    await view.unmount();
  });

  it('searches organization actors, selects one, and applies the actor filter', async () => {
    api.organizationAudit.mockResolvedValue(
      page(
        [row('00000000-0000-4000-8000-000000000301', 'document.viewed.v1')],
        null,
      ),
    );
    api.actors.mockResolvedValue(
      page(
        [
          {
            userId: secondActorId,
            name: 'Dewi Lestari',
            email: 'dewi@example.test',
          },
        ],
        null,
      ),
    );
    api.exports.mockResolvedValue(page([], null));
    const view = await render(
      <OrganizationAuditSettings organizationId={orgId} />,
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('document.viewed.v1')),
    );
    await inputValue(
      view.container.querySelector('input[aria-label="Actor filter"]')!,
      'Dewi',
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Dewi Lestari')),
    );
    expect(api.actors).toHaveBeenCalledWith(orgId, 'Dewi');
    const option = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent?.includes('Dewi Lestari'),
    )!;
    await click(option);
    await settleUntil(() =>
      String(lastCall(api.organizationAudit)[1]).includes(
        `actorUserId=${secondActorId}`,
      ),
    );
    await view.unmount();
  });
});

describe('F17 usage settings surface', () => {
  it('shows exact warning usage to an admin and saves an immediate limit change', async () => {
    api.usage.mockResolvedValue(usageSummary());
    api.setLimit.mockResolvedValue(
      usageSummary({
        monthlyCreditLimit: '20.000000',
        ratioBasisPoints: 4000,
        thresholdState: 'normal',
      }),
    );
    const view = await render(<UsageSettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('8.000000')),
    );
    expect(view.container.textContent).toContain('80% warning');
    expect(view.container.textContent).toContain(
      'Runs already in progress always finish',
    );
    await inputValue(
      view.container.querySelector('input[aria-label="Monthly credit limit"]')!,
      '20',
    );
    await act(async () => {
      view.container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settle();
    expect(api.setLimit).toHaveBeenCalledWith('20');
    await view.unmount();
  });

  it('validates the decimal budget client-side before calling the API', async () => {
    api.usage.mockResolvedValue(usageSummary());
    const view = await render(<UsageSettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('8.000000')),
    );
    await inputValue(
      view.container.querySelector('input[aria-label="Monthly credit limit"]')!,
      'abc',
    );
    await act(async () => {
      view.container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settle();
    expect(api.setLimit).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(
      'Enter a non-negative decimal credit limit.',
    );
    await view.unmount();
  });

  it('offers the approved explicit clear-limit action', async () => {
    api.usage.mockResolvedValue(usageSummary());
    api.setLimit.mockResolvedValue(
      usageSummary({
        monthlyCreditLimit: null,
        ratioBasisPoints: null,
        thresholdState: 'unlimited',
      }),
    );
    const view = await render(<UsageSettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('8.000000')),
    );
    const clear = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Clear limit',
    );
    expect(clear).toBeTruthy();
    await click(clear!);
    expect(api.setLimit).toHaveBeenCalledWith(null);
    await view.unmount();
  });

  it('keeps the budget editor hidden from read-only members and renders unlimited state', async () => {
    api.usage.mockResolvedValue(
      usageSummary({
        monthlyCreditLimit: null,
        ratioBasisPoints: null,
        thresholdState: 'unlimited',
        canManage: false,
      }),
    );
    const view = await render(<UsageSettings />);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Unlimited monthly budget')),
    );
    expect(view.container.querySelector('form')).toBeNull();
    expect(view.container.textContent).toContain(
      'Only organization owners and admins can change the monthly budget.',
    );
    await view.unmount();
  });
});
