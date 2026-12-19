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
  metadata: Record<string, unknown> = {},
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
  metadata,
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
      Boolean(view.container.textContent?.includes('AI run started')),
    );
    expect(api.personalAudit).toHaveBeenCalledTimes(1);

    const loadMore = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Load more',
    )!;
    await click(loadMore);
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Document viewed')),
    );
    expect(api.personalAudit.mock.calls[1]?.[0]).toContain('cursor=cursor-1');
    expect(view.container.textContent).toContain('AI run started');
    expect(view.container.textContent).toContain('Document viewed');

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

  it('renders human-readable audit rows with concise content-free metadata', async () => {
    api.personalAudit.mockResolvedValue(
      page(
        [
          row(
            '00000000-0000-4000-8000-000000000301',
            'chat.run_started.v1',
            actorId,
            {
              runId: '12345678-1234-4234-8234-123456789abc',
              modelId: 'openai/gpt-5.2',
            },
          ),
          row(
            '00000000-0000-4000-8000-000000000302',
            'organization.quota_changed.v1',
            actorId,
            { previousLimit: '8.000000', newLimit: '10.000000' },
          ),
        ],
        null,
      ),
    );
    api.exports.mockResolvedValue(page([], null));
    const view = await render(
      <ActivitySettings currentUser={{ id: actorId, name: 'Ayu Wardani' }} />,
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('AI run started')),
    );
    expect(view.container.textContent).toContain('Ayu Wardani');
    expect(view.container.textContent).not.toContain('0000…01');
    expect(view.container.textContent).toContain('run 1234…bc');
    expect(view.container.textContent).toContain('model openai/gpt-5.2');
    expect(view.container.textContent).toContain('Quota budget changed');
    expect(view.container.textContent).toContain(
      'monthly limit 8.000000 → 10.000000 credits',
    );
    expect(view.container.textContent).not.toContain('{"runId"');
    expect(view.container.textContent).toContain(
      'Your audit events across every organization you belong to. Entries contain ids and operational metadata only.',
    );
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
      Boolean(view.container.textContent?.includes('AI run started')),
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

  it('presents a completed personal export as download-ready with its expiry', async () => {
    api.personalAudit.mockResolvedValue(page([], null));
    api.exports.mockResolvedValue(
      page(
        [
          {
            ...exportJob('completed'),
            rowCount: 1248,
            completedAt: '2026-12-12T10:10:00.000Z',
            expiresAt: '2026-12-12T10:25:00.000Z',
          },
        ],
        null,
      ),
    );
    const view = await render(<ActivitySettings />);
    await settleUntil(() =>
      Boolean(
        view.container.textContent?.includes(
          'Personal activity export is ready',
        ),
      ),
    );
    expect(view.container.textContent).toContain('1,248 rows');
    expect(view.container.textContent).toContain('expires');
    expect(
      view.container.querySelector(
        'a[href="/api/audit/exports/00000000-0000-4000-8000-000000000201/download"]',
      )?.textContent,
    ).toBe('Download CSV');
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
      Boolean(view.container.textContent?.includes('Document viewed')),
    );
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Dewi Lestari')),
    );
    expect(api.actors).toHaveBeenCalledWith(orgId, '');
    expect(view.container.textContent).toContain(
      'Organization activity visible to owners and admins. The log is append-only and never stores document text, prompts, or message content.',
    );
    await view.unmount();
  });

  it('uses the approved button-and-menu actor picker', async () => {
    api.organizationAudit.mockResolvedValue(
      page(
        [row('00000000-0000-4000-8000-000000000301', 'document.viewed.v1')],
        null,
      ),
    );
    api.actors.mockResolvedValueOnce(page([], null)).mockResolvedValue(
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
      Boolean(view.container.textContent?.includes('Document viewed')),
    );
    const trigger = view.container.querySelector(
      'button[aria-haspopup="listbox"]',
    ) as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    await click(trigger!);
    const search = view.container.querySelector(
      'input[aria-label="Search actors"]',
    ) as HTMLInputElement | null;
    expect(search).toBeTruthy();
    await inputValue(search!, 'Dewi');
    await settleUntil(() =>
      api.actors.mock.calls.some(
        (call) => call[0] === orgId && call[1] === 'Dewi',
      ),
    );
    const option = view.container.querySelector(
      '[role="option"][aria-selected="false"]',
    )!;
    expect(option.textContent).toContain('Dewi Lestari');
    await click(option);
    await settleUntil(() =>
      String(lastCall(api.organizationAudit)[1]).includes(
        `actorUserId=${secondActorId}`,
      ),
    );
    expect(trigger!.textContent).toContain('Dewi Lestari');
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
      Boolean(view.container.textContent?.includes('Document viewed')),
    );
    await click(
      view.container.querySelector('button[aria-haspopup="listbox"]')!,
    );
    await inputValue(
      view.container.querySelector('input[aria-label="Search actors"]')!,
      'Dewi',
    );
    await settleUntil(() =>
      api.actors.mock.calls.some(
        (call) => call[0] === orgId && call[1] === 'Dewi',
      ),
    );
    const option = [...view.container.querySelectorAll('[role="option"]')].find(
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
    expect(view.container.textContent).toContain('100% block');
    expect(view.container.textContent).toContain('Warning threshold reached');
    expect(view.container.textContent).toContain('80% used');
    expect(view.container.textContent).not.toContain('OpenRouter');
    expect(
      view.container.querySelector('[data-slot="usage-state"]')?.className,
    ).toContain('text-lexon-verification-review');
    expect(
      view.container.querySelector('[data-slot="usage-progress"]')?.className,
    ).toContain('bg-lexon-status-warning');
    expect(view.container.textContent).toContain(
      'New runs still start. Organization owners and admins are warned before admission once usage reaches 80%.',
    );
    expect(
      view.container.querySelector('label[for="monthly-credit-limit"]')
        ?.textContent,
    ).toBe('Monthly credit limit');
    expect(view.container.textContent).toContain('Exact provider cost');
    expect(view.container.textContent).toContain(
      'Missing usage rows are reconciled hourly from generation metadata.',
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
    expect(view.container.textContent).toContain('Unlimited');
    expect(view.container.textContent).toContain(
      'Clear the limit to disable quota blocking for this organization.',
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
      Boolean(view.container.textContent?.includes('Unlimited budget')),
    );
    expect(view.container.textContent).toContain('with no monthly limit');
    expect(view.container.querySelector('form')).toBeNull();
    expect(view.container.textContent).toContain(
      'Only organization owners and admins can change the monthly budget.',
    );
    await view.unmount();
  });
});
