import { expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import {
  runBrandAxe,
  runBrandAxeOnHeldClock,
  runHeldClockFor,
} from '../e2e/brand-visual-support.js';

// Records every AxeBuilder construction in call order: withTags, the
// optional setLegacyMode, and analyze. The legacy opt-in is the whole
// protection against the finishRun/clock-stepper race, so the wiring —
// which scans set it, and that it is set before analyze — is behavior worth
// pinning beyond the static source checks.
const axeBuilders = vi.hoisted(() => ({
  instances: [] as { calls: string[] }[],
}));

vi.mock('@axe-core/playwright', () => ({
  default: class MockAxeBuilder {
    calls: string[] = [];
    constructor() {
      axeBuilders.instances.push(this);
    }
    withTags() {
      this.calls.push('withTags');
      return this;
    }
    setLegacyMode(mode: boolean) {
      this.calls.push(`setLegacyMode:${String(mode)}`);
      return this;
    }
    exclude(selector: string) {
      this.calls.push(`exclude:${selector}`);
      return this;
    }
    analyze() {
      this.calls.push('analyze');
      return Promise.resolve({ violations: [] });
    }
  },
}));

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

it('scans without legacy mode when the option is absent', async () => {
  axeBuilders.instances.length = 0;
  const { page } = mockPage(async () => {});
  await runBrandAxe(page, 'some-view');
  expect(axeBuilders.instances).toHaveLength(1);
  expect(axeBuilders.instances[0]!.calls).toEqual(['withTags', 'analyze']);
});

it('applies legacy mode before analyzing when the scan opts in', async () => {
  axeBuilders.instances.length = 0;
  const { page } = mockPage(async () => {});
  await runBrandAxe(page, 'some-view', { legacy: true });
  expect(axeBuilders.instances).toHaveLength(1);
  expect(axeBuilders.instances[0]!.calls).toEqual([
    'withTags',
    'setLegacyMode:true',
    'analyze',
  ]);
});

it('scans in legacy mode on a held clock, where its own stepper steps', async () => {
  axeBuilders.instances.length = 0;
  const { page } = mockPage(async () => {});
  await runBrandAxeOnHeldClock(page, 'some-view');
  expect(axeBuilders.instances).toHaveLength(1);
  expect(axeBuilders.instances[0]!.calls).toEqual([
    'withTags',
    'setLegacyMode:true',
    'analyze',
  ]);
});
it('excludes exactly the named transient subtree before analyzing', async () => {
  axeBuilders.instances.length = 0;
  const { page } = mockPage(async () => {});
  await runBrandAxe(page, 'some-view', {
    exclude: '[data-base-ui-focus-guard]',
  });
  expect(axeBuilders.instances[0]!.calls).toEqual([
    'withTags',
    'exclude:[data-base-ui-focus-guard]',
    'analyze',
  ]);
});
