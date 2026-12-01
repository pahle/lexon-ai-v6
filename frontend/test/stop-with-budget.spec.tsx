import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopWithBudget } from '../src/components/chat/stop-with-budget.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('stopWithBudget', () => {
  it('resolves immediately when the SDK stop resolves fast', async () => {
    const stop = vi.fn(async () => undefined);
    const done = vi.fn();
    void stopWithBudget(stop, 2000).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('resolves at the budget when the SDK stop never settles', async () => {
    // CI evidence: chat-thread.spec.ts regenerate race, run 46571385772 —
    // the poll observed the terminal wire state, entered the stop path with
    // sdkRunIsActive:true, and produced no further trace in 10 s. The
    // canonical reconcile must not wait on a stop that never resolves.
    const stop = vi.fn(() => new Promise<void>(() => undefined));
    const done = vi.fn();
    void stopWithBudget(stop, 2000).then(done);
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('resolves even when the SDK stop rejects', async () => {
    const stop = vi.fn(async () => {
      throw new Error('abort raced');
    });
    const done = vi.fn();
    void stopWithBudget(stop, 2000).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('resolves when the SDK stop throws synchronously', async () => {
    const stop = vi.fn(() => {
      throw new Error('not a promise');
    });
    const done = vi.fn();
    void stopWithBudget(stop, 2000).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
