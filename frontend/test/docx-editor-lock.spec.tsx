import { describe, expect, it, vi } from 'vitest';
import { EditorLockController } from '../src/modules/docx-editor/lock-controller';

const lock = {
  leaseToken: '11111111-1111-4111-8111-111111111111',
  holderUserId: '22222222-2222-4222-8222-222222222222',
  acquiredAt: '2026-12-16T00:00:00.000Z',
  heartbeatAt: '2026-12-16T00:00:00.000Z',
  expiresAt: '2026-12-16T00:01:30.000Z',
};

describe('EditorLockController', () => {
  it('acquires once, heartbeats with the lease token, and releases best-effort', async () => {
    vi.useFakeTimers();
    const api = {
      acquireLock: vi.fn(async () => lock),
      heartbeatLock: vi.fn(async () => lock),
      releaseLock: vi.fn(async () => ({ ok: true as const })),
    };
    const controller = new EditorLockController(api, { intervalMs: 30_000 });
    await controller.acquire();
    expect(api.acquireLock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.heartbeatLock).toHaveBeenCalledWith(lock.leaseToken);
    await controller.release();
    expect(api.releaseLock).toHaveBeenCalledWith(lock.leaseToken);
    vi.useRealTimers();
  });

  it('reports heartbeat failure and stops the interval', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const api = {
      acquireLock: vi.fn(async () => lock),
      heartbeatLock: vi.fn(async () => {
        throw Object.assign(new Error('conflict'), { status: 409 });
      }),
      releaseLock: vi.fn(async () => ({ ok: true as const })),
    };
    const controller = new EditorLockController(api, {
      intervalMs: 30_000,
      onError: (error) => errors.push(error),
    });
    await controller.acquire();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.heartbeatLock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
