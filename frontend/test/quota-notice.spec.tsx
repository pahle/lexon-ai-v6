import { describe, expect, it } from 'vitest';
import { QuotaNotice } from '../src/lib/quota-events';
import { render } from './render';

const admission = {
  state: 'warning' as const,
  usageCredits: '0.84',
  monthlyCreditLimit: '1.00',
  ratioBasisPoints: 8400,
  thresholdBasisPoints: 8000 as const,
};

describe('F17 quota admission notice', () => {
  it('warning is non-blocking and links to Usage settings', async () => {
    const view = await render(
      <QuotaNotice
        state={{ kind: 'warning', admission }}
        organizationName="Kantor Hukum Adil"
      />,
    );
    expect(view.container.textContent).toContain('Usage warning');
    expect(view.container.textContent).toContain('84%');
    expect(view.container.textContent).toContain(
      'Kantor Hukum Adil has used 84% of its monthly credit budget. This run can start; owners and admins may want to review the budget in Settings → Usage.',
    );
    const link = view.container.querySelector(
      'a[href*="settings=usage"]',
    ) as HTMLAnchorElement | null;
    expect(link?.textContent).toBe('Open Usage settings');
    await view.unmount();
  });

  it('blocked state carries the approved title, action, and in-flight invariant', async () => {
    const view = await render(
      <QuotaNotice
        state={{
          kind: 'blocked',
          summary: {
            version: 1,
            orgId: '00000000-0000-4000-8000-000000000002',
            periodStart: '2026-12-01T00:00:00.000Z',
            usedCredits: '10.100000',
            monthlyCreditLimit: '10.000000',
            ratioBasisPoints: 10100,
            thresholdState: 'exceeded',
            canManage: true,
          },
        }}
        organizationName="Kantor Hukum Adil"
      />,
    );
    expect(view.container.getAttribute('data-testid')).toBeNull();
    expect(view.container.textContent).toContain(
      'Monthly credit limit reached',
    );
    expect(view.container.textContent).toContain(
      'Runs already in progress will finish',
    );
    expect(view.container.textContent).toContain(
      'Kantor Hukum Adil has used 101% of its monthly credit budget. New AI runs are blocked until an owner or admin raises the budget, or the next UTC month starts.',
    );
    const link = view.container.querySelector(
      'a[href*="settings=usage"]',
    ) as HTMLAnchorElement | null;
    expect(link?.textContent).toBe('Open Usage settings');
    const members = view.container.querySelector(
      'a[href*="settings=members"]',
    ) as HTMLAnchorElement | null;
    expect(members?.textContent).toBe('Ask an admin to raise the budget');
    await view.unmount();
  });
});
