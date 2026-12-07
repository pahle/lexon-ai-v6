// F7.1 task 10 steps 4-5 — the per-org rolling 24h OCR token bucket. The
// semantics under test: a job consumes only its FULL remaining page count
// atomically or NOTHING; entries age out of a rolling window (no fixed-window
// boundary effects); concurrent consumers can never double-spend capacity.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { Redis } from 'ioredis';
import { test } from '../setup/file-services.js';
import { OcrAllowance } from '../../src/modules/documents/ocr-allowance.js';

function options(
  services: { valkey: { limiterUrl: string } },
  overrides: Partial<{
    capacityPages: number;
    windowSeconds: number;
    prefix: string;
  }> = {},
) {
  return {
    url: services.valkey.limiterUrl,
    prefix: overrides.prefix ?? `rl:test-ocr:${randomUUID()}:`,
    capacityPages: overrides.capacityPages ?? 100,
    windowSeconds: overrides.windowSeconds ?? 3600,
  };
}

test('consumption within capacity succeeds and exact-capacity consumption succeeds', async ({
  services,
}) => {
  const allowance = await OcrAllowance.create(options(services));
  try {
    const org = randomUUID();
    const first = await allowance.consumePages(org, 60);
    expect(first).toEqual({ consumed: true });
    const second = await allowance.consumePages(org, 40);
    expect(second).toEqual({ consumed: true });
  } finally {
    await allowance.close();
  }
});

test('an over-capacity consume rejects and consumes NOTHING — the full remaining budget survives', async ({
  services,
}) => {
  const allowance = await OcrAllowance.create(options(services));
  try {
    const org = randomUUID();
    expect(await allowance.consumePages(org, 60)).toEqual({ consumed: true });
    const rejected = await allowance.consumePages(org, 41);
    expect(rejected.consumed).toBe(false);
    if (!rejected.consumed)
      expect(rejected.retryAfterMs).toBeGreaterThanOrEqual(1);
    // Nothing was consumed by the rejection: exactly the remaining 40 pages
    // are still available, no more and no less.
    expect(await allowance.consumePages(org, 41)).toMatchObject({
      consumed: false,
    });
    expect(await allowance.consumePages(org, 40)).toEqual({ consumed: true });
    expect(await allowance.consumePages(org, 1)).toMatchObject({
      consumed: false,
    });
  } finally {
    await allowance.close();
  }
});

test('allowances are per-org — one org exhausting its budget never affects another', async ({
  services,
}) => {
  const allowance = await OcrAllowance.create(options(services));
  try {
    const orgA = randomUUID();
    const orgB = randomUUID();
    expect(await allowance.consumePages(orgA, 100)).toEqual({
      consumed: true,
    });
    expect(await allowance.consumePages(orgA, 1)).toMatchObject({
      consumed: false,
    });
    expect(await allowance.consumePages(orgB, 100)).toEqual({
      consumed: true,
    });
  } finally {
    await allowance.close();
  }
});

test('entries older than the rolling window free their capacity (time-controlled keys)', async ({
  services,
}) => {
  const prefix = `rl:test-ocr:${randomUUID()}:`;
  const windowSeconds = 3600;
  const allowance = await OcrAllowance.create(
    options(services, { prefix, windowSeconds }),
  );
  const redis = new Redis(services.valkey.limiterUrl, {
    maxRetriesPerRequest: 1,
  });
  try {
    const org = randomUUID();
    // Time control: write consumption entries directly into the bucket key,
    // backdated beyond the window — a rolling window must ignore them.
    const key = `${prefix}pages:${org}`;
    const agedOut = Date.now() - (windowSeconds + 60) * 1000;
    for (let index = 0; index < 80; index++)
      await redis.zadd(key, agedOut, `${agedOut}:aged:${index}`);
    // 80 of 100 pages were "consumed" more than a window ago. A fixed window
    // would still count them until a boundary reset; a rolling window frees
    // them continuously — a 100-page consume must fit NOW.
    expect(await allowance.consumePages(org, 100)).toEqual({ consumed: true });
    // …and the aged entries genuinely contribute nothing afterwards either.
    expect(await allowance.consumePages(org, 1)).toMatchObject({
      consumed: false,
    });
  } finally {
    redis.disconnect();
    await allowance.close();
  }
});

test('aging is continuous, not boundary-aligned — half-window-old entries still count', async ({
  services,
}) => {
  const prefix = `rl:test-ocr:${randomUUID()}:`;
  const windowSeconds = 3600;
  const allowance = await OcrAllowance.create(
    options(services, { prefix, windowSeconds }),
  );
  const redis = new Redis(services.valkey.limiterUrl, {
    maxRetriesPerRequest: 1,
  });
  try {
    const org = randomUUID();
    const key = `${prefix}pages:${org}`;
    const halfWindowAgo = Date.now() - (windowSeconds / 2) * 1000;
    for (let index = 0; index < 60; index++)
      await redis.zadd(key, halfWindowAgo, `${halfWindowAgo}:half:${index}`);
    // 60 pages consumed half a window ago still occupy the bucket: only 40
    // fit now.
    expect(await allowance.consumePages(org, 41)).toMatchObject({
      consumed: false,
    });
    expect(await allowance.consumePages(org, 40)).toEqual({ consumed: true });
  } finally {
    redis.disconnect();
    await allowance.close();
  }
});

test('concurrent consumers never double-spend — total consumption is bounded by capacity', async ({
  services,
}) => {
  const allowance = await OcrAllowance.create(options(services));
  try {
    const org = randomUUID();
    // 20 consumers race for 10 pages each against a capacity of 100: exactly
    // 10 may win, never more — whatever the interleaving.
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () => allowance.consumePages(org, 10)),
    );
    const winners = outcomes.filter((outcome) => outcome.consumed).length;
    expect(winners).toBe(10);
    // One further page must not fit.
    expect(await allowance.consumePages(org, 1)).toMatchObject({
      consumed: false,
    });
  } finally {
    await allowance.close();
  }
});

test('the rejection retry hint is bounded by the window', async ({
  services,
}) => {
  const windowSeconds = 3600;
  const allowance = await OcrAllowance.create(
    options(services, { windowSeconds }),
  );
  try {
    const org = randomUUID();
    expect(await allowance.consumePages(org, 100)).toEqual({ consumed: true });
    const rejected = await allowance.consumePages(org, 1);
    expect(rejected.consumed).toBe(false);
    if (!rejected.consumed) {
      expect(rejected.retryAfterMs).toBeGreaterThanOrEqual(1);
      expect(rejected.retryAfterMs).toBeLessThanOrEqual(windowSeconds * 1000);
    }
  } finally {
    await allowance.close();
  }
});

test('fails closed — an unreachable store refuses creation', async () => {
  await expect(
    OcrAllowance.create({
      url: 'redis://127.0.0.1:1/0',
      prefix: `rl:test-ocr:${randomUUID()}:`,
      capacityPages: 100,
      windowSeconds: 60,
    }),
  ).rejects.toThrow('OCR allowance unavailable');
});
