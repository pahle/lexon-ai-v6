import { describe, expect, it } from 'vitest';
import {
  assertRunAdmission,
  OrgQuotaExceededError,
} from '../../src/modules/usage/quota-admission.js';

const tx = {} as never;
const database = {
  withTenant: async (_ctx: unknown, work: () => Promise<void>) => work(),
} as never;
const audit = { append: async () => undefined } as never;

function repository(ratio: number) {
  return {
    lockOrgAdmission: async () => undefined,
    accounting: async () => ({
      usedCredits:
        ratio === 101
          ? '1.01'
          : ratio === 100
            ? '1.00'
            : ratio === 80
              ? '0.80'
              : '0.79',
      monthlyCreditLimit: '1.00',
      ratioBasisPoints: ratio * 100,
      warningThresholdBasisPoints: 8000,
    }),
  } as never;
}

describe('F17 quota admission boundary matrix', () => {
  it.each([
    [79, 'normal'],
    [80, 'warning'],
  ])('admits exactly at %i%% as %s', async (ratio, state) => {
    const result = await assertRunAdmission(
      tx,
      database,
      {
        orgId: '00000000-0000-4000-8000-000000000001',
        userId: '00000000-0000-4000-8000-000000000002',
      },
      repository(ratio),
      audit,
    );
    expect(result?.state).toBe(state);
    expect(result?.ratioBasisPoints).toBe(ratio * 100);
  });

  it.each([100, 101])(
    'blocks exactly at %i%% with typed error',
    async (ratio) => {
      await expect(
        assertRunAdmission(
          tx,
          database,
          {
            orgId: '00000000-0000-4000-8000-000000000001',
            userId: '00000000-0000-4000-8000-000000000002',
          },
          repository(ratio),
          audit,
        ),
      ).rejects.toBeInstanceOf(OrgQuotaExceededError);
    },
  );
});
