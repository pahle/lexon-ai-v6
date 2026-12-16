import { describe, expect, it, vi } from 'vitest';
import { EditorAutosave } from '../src/modules/docx-editor/autosave';

function manualScheduler() {
  const timers: Array<{ id: number; run: () => void; delay: number }> = [];
  let next = 1;
  return {
    timers,
    setTimeout: (run: () => void, delay: number) => {
      const id = next++;
      timers.push({ id, run, delay });
      return id;
    },
    clearTimeout: (id: number) => {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    runNext: () => timers.shift()?.run(),
    runAll: () => {
      while (timers.length > 0) timers.shift()?.run();
    },
  };
}

describe('EditorAutosave', () => {
  it('serializes saves and coalesces edits made while an upload is in flight', async () => {
    const scheduler = manualScheduler();
    const saves: number[][] = [];
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const save = vi
      .fn()
      .mockImplementationOnce(() => first)
      .mockImplementation(async () => undefined);
    const autosave = new EditorAutosave({
      save: async (bytes) => {
        saves.push([...bytes]);
        await save(bytes);
      },
      scheduler,
      debounceMs: 500,
    });

    autosave.enqueue(new Uint8Array([1]));
    scheduler.runNext();
    await Promise.resolve();
    autosave.enqueue(new Uint8Array([2]));
    autosave.enqueue(new Uint8Array([3]));
    releaseFirst();
    await Promise.resolve();
    await Promise.resolve();
    scheduler.runAll();
    await Promise.resolve();
    await Promise.resolve();

    expect(saves).toEqual([[1], [3]]);
  });

  it('retries transient failures with backoff and reports recovery', async () => {
    const scheduler = manualScheduler();
    const statuses: string[] = [];
    let attempts = 0;
    const autosave = new EditorAutosave({
      save: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('network unavailable');
      },
      onStatus: (status) => statuses.push(status.kind),
      scheduler,
      debounceMs: 100,
      retryBaseMs: 1000,
    });

    autosave.enqueue(new Uint8Array([1]));
    scheduler.runNext();
    await Promise.resolve();
    expect(statuses).toContain('retrying');
    expect(scheduler.timers[0]?.delay).toBe(1000);
    scheduler.runNext();
    await Promise.resolve();
    expect(attempts).toBe(2);
    expect(statuses.at(-1)).toBe('saved');
  });

  it('halts retry on terminal failure without discarding the latest bytes', async () => {
    const scheduler = manualScheduler();
    const statuses: string[] = [];
    let attempts = 0;
    const autosave = new EditorAutosave({
      save: async () => {
        attempts += 1;
        throw Object.assign(new Error('lock lost'), { status: 409 });
      },
      onStatus: (status) => statuses.push(status.kind),
      scheduler,
    });

    autosave.enqueue(new Uint8Array([9]));
    scheduler.runNext();
    await Promise.resolve();
    await Promise.resolve();

    expect(attempts).toBe(1);
    expect(scheduler.timers).toHaveLength(0);
    expect(statuses.at(-1)).toBe('terminal-error');
    expect(autosave.latestBytes()).toEqual(new Uint8Array([9]));
  });
});
