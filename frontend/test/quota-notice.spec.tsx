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
      <QuotaNotice state={{ kind: 'warning', admission }} />,
    );
    expect(view.container.textContent).toContain('Usage warning');
    expect(view.container.textContent).toContain('84%');
    expect(view.container.textContent).toContain('This run can start');
    const link = view.container.querySelector(
      'a[href*="settings=usage"]',
    ) as HTMLAnchorElement | null;
    expect(link?.textContent).toBe('Open Usage settings');
    await view.unmount();
  });

  it('blocked state carries the approved title, action, and in-flight invariant', async () => {
    const view = await render(<QuotaNotice state={{ kind: 'blocked' }} />);
    expect(view.container.getAttribute('data-testid')).toBeNull();
    expect(view.container.textContent).toContain(
      'Monthly credit limit reached',
    );
    expect(view.container.textContent).toContain(
      'Runs already in progress will finish',
    );
    expect(view.container.textContent).toContain('next UTC month');
    const link = view.container.querySelector(
      'a[href*="settings=usage"]',
    ) as HTMLAnchorElement | null;
    expect(link?.textContent).toBe('Open Usage settings');
    await view.unmount();
  });
});
