import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EditorWorkerPool } from '../../src/modules/editor/editor-worker-pool.js';
import { EditorError } from '../../src/modules/editor/editor.errors.js';

const fixtureWorker = fileURLToPath(
  new URL('./fixtures/f14-blocking-worker.ts', import.meta.url),
);
const makePool = (
  overrides?: Partial<
    ConstructorParameters<typeof EditorWorkerPool>[0] & { workerData?: unknown }
  >,
) =>
  new EditorWorkerPool({
    size: 1,
    queueLimit: 1,
    timeoutMs: 80,
    workerScript: fixtureWorker,
    ...overrides,
  });

describe('F14 editor worker pool', () => {
  it('times out a hung job without exposing content', async () => {
    const pool = makePool();
    try {
      await expect(
        pool.run({ operation: 'block', secret: 'document text' }),
      ).rejects.toMatchObject({ code: 'editor_timeout' });
    } finally {
      await pool.close();
    }
  });

  it('rejects queue overflow with a typed bounded-queue error', async () => {
    const pool = makePool({ timeoutMs: 1000 });
    try {
      const first = pool.run({ operation: 'block' });
      const second = pool.run({ operation: 'crash' });
      await expect(pool.run({ operation: 'echo' })).rejects.toMatchObject({
        code: 'editor_queue_full',
      });
      first.catch(() => undefined);
      second.catch(() => undefined);
    } finally {
      await pool.close();
    }
  });

  it('sanitizes worker errors rather than exposing document content', async () => {
    const pool = makePool({ timeoutMs: 5000 });
    try {
      const failure = await pool
        .run({ operation: 'contentError' })
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(EditorError);
      expect((failure as EditorError).code).toBe('editor_operation_failed');
      expect(String((failure as EditorError).message)).not.toContain(
        'secret document text',
      );
    } finally {
      await pool.close();
    }
  });

  it('removes an idle crashed worker instead of respawning without work', async () => {
    const pool = makePool({ timeoutMs: 5000 });
    const slots = (
      pool as unknown as { slots: { worker: { threadId: number } }[] }
    ).slots;
    try {
      await expect(pool.run({ operation: 'exitAfterEcho' })).resolves.toEqual({
        echoed: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(slots).toHaveLength(0);
      await expect(pool.run({ operation: 'echo' })).resolves.toEqual({
        echoed: true,
      });
      expect(slots).toHaveLength(1);
    } finally {
      await pool.close();
    }
  });

  it('does not respawn workers while closing', async () => {
    const pool = makePool({ timeoutMs: 5000 });
    await expect(pool.run({ operation: 'echo' })).resolves.toEqual({
      echoed: true,
    });
    const slots = (
      pool as unknown as {
        slots: { worker: { threadId: number } }[];
      }
    ).slots;
    expect(slots).toHaveLength(1);
    const original = slots[0]!.worker;
    await pool.close();
    expect(slots[0]!.worker).toBe(original);
    expect(slots[0]!.worker.threadId).toBe(-1);
  });

  it('isolates a worker crash and serves a later job on a replacement worker', async () => {
    const pool = makePool({ timeoutMs: 5000 });
    try {
      await expect(pool.run({ operation: 'crash' })).rejects.toMatchObject({
        code: 'editor_worker_failed',
      });
      await expect(pool.run({ operation: 'echo' })).resolves.toEqual({
        echoed: true,
      });
    } finally {
      await pool.close();
    }
  });
});
