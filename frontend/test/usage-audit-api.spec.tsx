import { afterEach, expect, test, vi } from 'vitest';
import { IDENTITY_FALLBACK_HINT_EVENT } from '../src/lib/identity-client';
import { usageAuditApi } from '../src/lib/usage-audit-api';

const usageSummary = {
  version: 1,
  orgId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  periodStart: '2026-12-01T00:00:00.000Z',
  usedCredits: '840.000000',
  monthlyCreditLimit: '1000.000000',
  ratioBasisPoints: 8400,
  thresholdState: 'warning',
  canManage: true,
} as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

test('usage audit API publishes and rejects verified identity fallback responses', async () => {
  const hints: CustomEvent[] = [];
  const onHint = (event: Event) => hints.push(event as CustomEvent);
  window.addEventListener(IDENTITY_FALLBACK_HINT_EVENT, onHint);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json(usageSummary, {
        headers: { 'x-lexon-fallback-reason': 'membership_removed' },
      }),
    ),
  );
  try {
    await expect(usageAuditApi.usage()).rejects.toMatchObject({
      code: 'AI_ACCESS_REVOKED',
    });
    expect(hints.map((hint) => hint.detail)).toEqual([
      { reason: 'membership_removed' },
    ]);
  } finally {
    window.removeEventListener(IDENTITY_FALLBACK_HINT_EVENT, onHint);
  }
});
