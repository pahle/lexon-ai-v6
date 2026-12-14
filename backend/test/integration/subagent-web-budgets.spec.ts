import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  SubagentWebBudgets,
  subagentWebBudgetKeys,
} from '../../src/modules/subagents/web-budgets.js';

const rootRunId = () => randomUUID();
const childRunId = () => randomUUID();

test('subagent web budgets enforce exact child and aggregate caps atomically under concurrency', async ({
  services,
}) => {
  const budgets = new SubagentWebBudgets({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  const redis = new Redis(services.valkey.queueUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  try {
    const root = rootRunId();
    const children = Array.from({ length: 4 }, () => childRunId());
    const attempts = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        budgets.consumeSearch({
          rootRunId: root,
          childRunId: children[index % children.length]!,
          childLimit: 16,
        }),
      ),
    );
    expect(attempts.filter((outcome) => outcome === 'consumed')).toHaveLength(
      24,
    );
    expect(
      attempts.filter((outcome) => outcome === 'aggregate_limit'),
    ).toHaveLength(16);
    expect(attempts).not.toContain('child_limit');
    expect(attempts).not.toContain('unavailable');

    const readAttempts = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        budgets.consumeRead({
          rootRunId: root,
          childRunId: children[index % children.length]!,
          childLimit: 24,
        }),
      ),
    );
    expect(
      readAttempts.filter((outcome) => outcome === 'consumed'),
    ).toHaveLength(36);
    expect(
      readAttempts.filter((outcome) => outcome === 'aggregate_limit'),
    ).toHaveLength(14);

    const quickRoot = rootRunId();
    const quickChild = childRunId();
    for (let index = 0; index < 4; index += 1)
      expect(
        await budgets.consumeSearch({
          rootRunId: quickRoot,
          childRunId: quickChild,
          childLimit: 4,
        }),
      ).toBe('consumed');
    expect(
      await budgets.consumeSearch({
        rootRunId: quickRoot,
        childRunId: quickChild,
        childLimit: 4,
      }),
    ).toBe('child_limit');
    // Child-local exhaustion does not consume any of the aggregate budget.
    expect(
      await budgets.consumeSearch({
        rootRunId: quickRoot,
        childRunId: childRunId(),
        childLimit: 4,
      }),
    ).toBe('consumed');

    const keys = subagentWebBudgetKeys(services.queuePrefix, root);
    expect(keys).toHaveLength(2);
    expect(
      keys.every((key) => key.startsWith(`${services.queuePrefix}:`)),
    ).toBe(true);
    for (const key of keys) {
      expect(await redis.exists(key)).toBe(1);
      const ttl = await redis.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(2 * 60 * 60 * 1000);
    }
    const scan: string[] = [];
    for await (const batch of redis.scanStream({
      match: `${services.queuePrefix}:subagent-web:*`,
      count: 100,
    }))
      scan.push(...batch);
    expect(scan.length).toBeGreaterThan(0);
    expect(JSON.stringify(scan)).not.toContain('query');
    expect(JSON.stringify(scan)).not.toContain('http');
  } finally {
    redis.disconnect();
    budgets.close();
  }
});

test('subagent web budgets fail closed when Valkey is unavailable', async ({
  services,
}) => {
  const unavailable = new SubagentWebBudgets({
    url: 'redis://127.0.0.1:1',
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      unavailable.consumeSearch({
        rootRunId: rootRunId(),
        childRunId: childRunId(),
        childLimit: 4,
      }),
    ).resolves.toBe('unavailable');
    await expect(
      unavailable.consumeRead({
        rootRunId: rootRunId(),
        childRunId: childRunId(),
        childLimit: 6,
      }),
    ).resolves.toBe('unavailable');
  } finally {
    unavailable.close();
  }
});
