import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  stopStuckStream,
  stopWithBudget,
} from '../src/components/chat/stop-with-budget.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Mirrors `ai` 7.0.159 `AbstractChat#stop` (dist/index.js ~20703): abort the
 * in-flight controllers, then await the active response's completionPromise
 * and the job executor's idle. A stalled stream leaves completionPromise
 * pending — the real never-settling path this helper exists for.
 */
function sdkStop(opts: { completionSettles: boolean }) {
  const activeResponse = {
    abortController: new AbortController(),
    completionPromise: new Promise<void>((resolve) => {
      if (opts.completionSettles) resolve();
    }),
  };
  const state = { activeStopCount: 0, waitedForIdle: false };
  const jobExecutor = {
    waitForIdle: () => {
      state.waitedForIdle = true;
      return Promise.resolve();
    },
  };
  const stop = async () => {
    state.activeStopCount++;
    try {
      activeResponse.abortController.abort();
      await Promise.all([activeResponse.completionPromise]);
      await jobExecutor.waitForIdle();
    } finally {
      state.activeStopCount--;
    }
  };
  return { stop, state, activeResponse };
}

describe('stopWithBudget', () => {
  it('resolves when the SDK stop resolves fast', async () => {
    const { stop, state } = sdkStop({ completionSettles: true });
    expect(await stopWithBudget(stop, 2000)).toBe('resolved');
    expect(state.waitedForIdle).toBe(true);
    expect(state.activeStopCount).toBe(0);
  });

  it('budget-expires when the SDK completionPromise never settles (stalled stream)', async () => {
    // Real SDK behaviour: the abort lands immediately but the await on
    // completionPromise never returns — the reconcile must not wait on it.
    const { stop, state, activeResponse } = sdkStop({
      completionSettles: false,
    });
    let outcome: string | undefined;
    void stopWithBudget(stop, 2000).then((o) => {
      outcome = o;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe('budget-expired');
    // The SDK's abort ran; only the completion await was bounded, so the
    // stop stays in-flight (activeStopCount still 1).
    expect(activeResponse.abortController.signal.aborted).toBe(true);
    expect(state.activeStopCount).toBe(1);
  });

  it('reports rejection instead of hiding it', async () => {
    const stop = vi.fn(async () => {
      throw new Error('abort raced');
    });
    expect(await stopWithBudget(stop, 2000)).toBe('rejected');
  });

  it('reports a synchronous throw', async () => {
    const stop = vi.fn(() => {
      throw new Error('not a promise');
    });
    expect(await stopWithBudget(stop, 2000)).toBe('thrown');
  });
});

describe('stopStuckStream', () => {
  // `stop()` aborts the active response, dropping a finish frame the SDK has
  // not yet consumed. When the wire already says terminal, a healthy stream
  // settles on its own inside a short grace — the abort must wait for that.
  it('reports settled and never calls stop when the stream settles inside the grace', async () => {
    const { stop } = sdkStop({ completionSettles: true });
    const stopSpy = vi.fn(stop);
    let active = true;
    const outcome = stopStuckStream({
      stop: stopSpy,
      isActive: () => active,
      settleGraceMs: 1000,
      budgetMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(400);
    active = false;
    await vi.advanceTimersByTimeAsync(25);
    expect(await outcome).toBe('settled');
    expect(stopSpy).not.toHaveBeenCalled();
  });

  it('runs the bounded stop when the stream stays active through the grace (stuck)', async () => {
    const { stop } = sdkStop({ completionSettles: true });
    const stopSpy = vi.fn(stop);
    const outcome = stopStuckStream({
      stop: stopSpy,
      isActive: () => true,
      settleGraceMs: 1000,
      budgetMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await outcome).toBe('resolved');
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it('propagates budget-expired when both the stream and the stop never settle', async () => {
    const { stop } = sdkStop({ completionSettles: false });
    let resolved: string | undefined;
    void stopStuckStream({
      stop,
      isActive: () => true,
      settleGraceMs: 500,
      budgetMs: 2000,
    }).then((o) => {
      resolved = o;
    });
    await vi.advanceTimersByTimeAsync(500 + 2000 - 1);
    expect(resolved).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe('budget-expired');
  });
});
