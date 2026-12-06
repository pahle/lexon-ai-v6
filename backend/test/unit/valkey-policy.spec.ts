import { expect, it, vi } from 'vitest';
import { checkValkeyPolicy } from '../../src/infrastructure/queue/index.js';
const urls = {
  queueUrl: 'redis://localhost:6379/0',
  streamsUrl: 'redis://localhost:6379/1',
  limiterUrl: 'redis://localhost:6380/0',
};
const valid = [
  'appendfsync',
  'everysec',
  'appendonly',
  'yes',
  'maxmemory-policy',
  'noeviction',
];
it.each([
  ['maxmemory-policy', 'allkeys-lru'],
  ['appendonly', 'no'],
  ['appendfsync', 'always'],
])('rejects invalid %s without exposing details', async (key, value) => {
  const values = [...valid];
  values[values.indexOf(key) + 1] = value!;
  const factory = vi.fn(() => ({
    ping: async () => 'PONG',
    config: async () => values,
    disconnect: vi.fn(),
  }));
  expect(await checkValkeyPolicy(urls, factory)).toEqual({
    queue: 'down',
    streams: 'down',
    limiter: 'down',
  });
});
it('checks distinct targets through shared clients that survive the probe', async () => {
  const { closeValkeyPolicyClients } =
    await import('../../src/infrastructure/queue/valkey-policy.js');
  const disconnect = vi.fn();
  const factory = vi.fn(() => ({
    ping: async () => 'PONG',
    config: async () => valid,
    disconnect,
  }));
  expect(
    await checkValkeyPolicy({ ...urls, streamsUrl: urls.queueUrl }, factory),
  ).toEqual({ queue: 'up', streams: 'up', limiter: 'up' });
  expect(factory).toHaveBeenCalledTimes(2);
  // Health clients are shared across probes: the probe itself must not tear
  // them down. Closing is lifecycle-owned.
  expect(disconnect).not.toHaveBeenCalled();
  await closeValkeyPolicyClients();
  expect(disconnect).toHaveBeenCalledTimes(2);
});
it('returns down on unavailable connections', async () => {
  const factory = () => ({
    ping: async () => {
      throw new Error('secret connection detail');
    },
    config: async () => valid,
    disconnect: vi.fn(),
  });
  expect(await checkValkeyPolicy(urls, factory)).toEqual({
    queue: 'down',
    streams: 'down',
    limiter: 'down',
  });
});

it.each(['0', '734003200', '805306367'])(
  'rejects Streams maxmemory %s against the declared 768 MiB target',
  async (maxmemory) => {
    const factory = (url: string) => ({
      ping: async () => 'PONG',
      config: async (_command: 'GET', ...keys: string[]) => {
        const settings = new Map<string, string>();
        for (let i = 0; i < valid.length; i += 2)
          settings.set(valid[i]!, valid[i + 1]!);
        settings.set(
          'maxmemory',
          url === urls.streamsUrl ? maxmemory : '805306368',
        );
        return keys.flatMap((key) => [key, settings.get(key)!]);
      },
      disconnect: vi.fn(),
    });
    expect(await checkValkeyPolicy(urls, factory, 805_306_368)).toMatchObject({
      queue: 'up',
      streams: 'down',
      limiter: 'up',
    });
  },
);

it('reuses memoized health clients across repeated probes for the same target', async () => {
  const factory = vi.fn(() => ({
    ping: async () => 'PONG',
    config: async () => valid,
    disconnect: vi.fn(),
  }));
  await checkValkeyPolicy(urls, factory);
  const afterFirst = factory.mock.calls.length;
  expect(afterFirst).toBe(3);
  await checkValkeyPolicy(urls, factory);
  await checkValkeyPolicy(urls, factory);
  expect(factory.mock.calls.length).toBe(afterFirst);
});

it('closes every memoized client exactly once on lifecycle close and reconstructs after', async () => {
  const { closeValkeyPolicyClients } =
    await import('../../src/infrastructure/queue/valkey-policy.js');
  const disconnects: ReturnType<typeof vi.fn>[] = [];
  const factory = vi.fn(() => {
    const disconnect = vi.fn();
    disconnects.push(disconnect);
    return {
      ping: async () => 'PONG',
      config: async () => valid,
      disconnect,
    };
  });
  await checkValkeyPolicy(urls, factory);
  expect(disconnects.length).toBe(3);
  await closeValkeyPolicyClients();
  for (const disconnect of disconnects)
    expect(disconnect).toHaveBeenCalledTimes(1);
  await closeValkeyPolicyClients();
  for (const disconnect of disconnects)
    expect(disconnect).toHaveBeenCalledTimes(1);
  await checkValkeyPolicy(urls, factory);
  expect(factory.mock.calls.length).toBe(6);
  await closeValkeyPolicyClients();
});

it('replaces a memoized client whose probe failed instead of caching failure forever', async () => {
  const { closeValkeyPolicyClients } =
    await import('../../src/infrastructure/queue/valkey-policy.js');
  let failFirst = true;
  const factory = vi.fn(() => ({
    ping: async () => {
      if (failFirst) throw new Error('connection reset');
      return 'PONG';
    },
    config: async () => valid,
    disconnect: vi.fn(),
  }));
  expect(await checkValkeyPolicy(urls, factory)).toEqual({
    queue: 'down',
    streams: 'down',
    limiter: 'down',
  });
  failFirst = false;
  // Failed entries must not be memoized: the next probe constructs fresh
  // clients and can observe recovery.
  expect(await checkValkeyPolicy(urls, factory)).toEqual({
    queue: 'up',
    streams: 'up',
    limiter: 'up',
  });
  expect(factory.mock.calls.length).toBe(6);
  await closeValkeyPolicyClients();
});
