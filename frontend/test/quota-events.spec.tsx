import { describe, expect, it, vi } from 'vitest';
import { useQuotaUxState } from '../src/lib/quota-events';
import { render } from './render';

vi.mock('../src/lib/usage-audit-api', () => ({
  usageAuditApi: {
    usage: vi.fn(async () => ({
      version: 1,
      orgId: '00000000-0000-4000-8000-000000000002',
      periodStart: '2026-12-01T00:00:00.000Z',
      usedCredits: '1.000000',
      monthlyCreditLimit: '10.000000',
      ratioBasisPoints: 1000,
      thresholdState: 'normal',
      canManage: false,
    })),
  },
}));

function Probe() {
  useQuotaUxState();
  return null;
}

describe('quota admission listener hydration', () => {
  it('marks the document only while a listener is hydrated', async () => {
    delete document.documentElement.dataset.lexonQuotaListenerReady;
    const view = await render(<Probe />);
    expect(document.documentElement.dataset.lexonQuotaListenerReady).toBe(
      'true',
    );
    await view.unmount();
    expect(
      document.documentElement.dataset.lexonQuotaListenerReady,
    ).toBeUndefined();
  });
});
