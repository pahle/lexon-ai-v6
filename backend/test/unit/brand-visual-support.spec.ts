import { expect, it } from 'vitest';
import type { Page } from '@playwright/test';
import { runHeldClockFor } from '../e2e/brand-visual-support.js';

// Task 0c: a stepping loop that keeps advancing the held clock after the
// target died lets the clock fault replace the measurement's own error —
// the compose-e2e `clock.runFor: Target page, context or browser has been
// closed` signature. runHeldClockFor must skip the fault once the page is
// closed and rethrow it only while the target is live.

function mockPage(runFor: (ms: number) => Promise<void>): {
  page: Page;
  close: () => void;
} {
  const state = { closed: false };
  const page = {
    clock: { runFor },
    isClosed: () => state.closed,
  } as unknown as Page;
  return {
    page,
    close: () => {
      state.closed = true;
    },
  };
}

it('passes a live step through without throwing', async () => {
  const stepped: number[] = [];
  const { page } = mockPage(async (ms) => {
    stepped.push(ms);
  });
  await runHeldClockFor(page, 50);
  expect(stepped).toEqual([50]);
});

it('rethrows a clock fault while the target is live', async () => {
  const { page } = mockPage(async () => {
    throw new Error('real clock fault');
  });
  await expect(runHeldClockFor(page, 50)).rejects.toThrow('real clock fault');
});

it('swallows the target-closed fault when the page closed mid-step', async () => {
  const { page, close } = mockPage(async () => {
    // The target dies while the step is in flight — exactly the runner
    // contention teardown ordering.
    close();
    throw new Error('Target page, context or browser has been closed');
  });
  await expect(runHeldClockFor(page, 50)).resolves.toBeUndefined();
});

it('swallows the target-closed fault when the page was already closed', async () => {
  const { page, close } = mockPage(async () => {
    throw new Error('Target page, context or browser has been closed');
  });
  close();
  await expect(runHeldClockFor(page, 50)).resolves.toBeUndefined();
});
