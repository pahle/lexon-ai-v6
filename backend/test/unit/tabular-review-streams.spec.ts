import { describe, expect, it, vi } from 'vitest';
import { TabularReviewEventsService } from '../../src/modules/tabular-review/tabular-review-streams.js';

describe('tabular review stream admission', () => {
  it('rejects saturation and close releases the admission slot and subscription', async () => {
    const database = {
      withTenant: async (_ctx: unknown, work: (tx: unknown) => unknown) =>
        await work({}),
    };
    const access = {
      requireReadInSession: vi.fn(async () => undefined),
    };
    const reader = {
      contains: vi.fn(async () => false),
      latest: vi.fn(async () => null),
      range: vi.fn(async () => []),
      add: vi.fn(),
      remove: vi.fn(),
    };
    const service = new TabularReviewEventsService(
      database as never,
      access as never,
      reader as never,
      'test-prefix',
      1,
      60_000,
    );
    const ctx = { orgId: crypto.randomUUID(), userId: crypto.randomUUID() };
    const sink = { write: vi.fn(() => true) };

    const first = await service.connect(ctx as never, 'review-id', undefined, {
      write: sink.write,
    } as never);
    expect(reader.add).toHaveBeenCalledTimes(1);
    await expect(
      service.connect(ctx as never, 'review-id', undefined, {
        write: sink.write,
      } as never),
    ).rejects.toMatchObject({ status: 503, code: 'STREAM_UNAVAILABLE' });

    await first.close();
    expect(reader.remove).toHaveBeenCalledTimes(1);
    const second = await service.connect(ctx as never, 'review-id', undefined, {
      write: sink.write,
    } as never);
    expect(reader.add).toHaveBeenCalledTimes(2);
    await second.close();
    expect(reader.remove).toHaveBeenCalledTimes(2);
  });
});
