import { Redis } from 'ioredis';
interface PolicyClient {
  ping(): Promise<string>;
  config(command: 'GET', ...keys: string[]): Promise<unknown>;
  disconnect(): void;
}
interface Targets {
  queueUrl: string;
  streamsUrl: string;
  limiterUrl: string;
}
const connect = (url: string): PolicyClient => {
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    commandTimeout: 2000,
    retryStrategy: () => null,
  });
  client.on('error', () => undefined);
  return client;
};

type Factory = (url: string) => PolicyClient;
// Health probes run on every health-write cycle (default 5s) in every
// runtime. Clients are memoized per factory and target so a steady-state
// probe reuses one connection instead of opening and tearing down a TCP
// connection per target per cycle. Production only ever uses the default
// factory, so the strong factory key pins exactly one memo space there.
// A client whose probe throws is evicted and disconnected — never memoized
// failure — while a healthy client behind a policy-mismatched server is
// reused (reconnecting cannot change the server's config).
const memos = new Map<Factory, Map<string, PolicyClient>>();

function clientFor(
  factory: Factory,
  memoKey: string,
  url: string,
): { client: PolicyClient; memo: Map<string, PolicyClient> } {
  let memo = memos.get(factory);
  if (!memo) {
    memo = new Map();
    memos.set(factory, memo);
  }
  let client = memo.get(memoKey);
  if (!client) {
    client = factory(url);
    memo.set(memoKey, client);
  }
  return { client, memo };
}

/** Runtime shutdown: disconnect every memoized probe client exactly once. */
export async function closeValkeyPolicyClients(): Promise<void> {
  const clients = new Set<PolicyClient>();
  for (const memo of memos.values())
    for (const client of memo.values()) clients.add(client);
  memos.clear();
  for (const client of clients) {
    try {
      client.disconnect();
    } catch {
      // Disconnect is best-effort shutdown hygiene only.
    }
  }
}

export async function checkValkeyPolicy(
  targets: Targets,
  factory: Factory = connect,
  streamsMaxMemoryBytes?: number,
): Promise<{
  queue: 'up' | 'down';
  streams: 'up' | 'down';
  limiter: 'up' | 'down';
}> {
  const results = new Map<string, Promise<'up' | 'down'>>();
  const check = (url: string, streamsTarget = false) => {
    const key = `${url}|${streamsTarget && streamsMaxMemoryBytes !== undefined}`;
    let pending = results.get(key);
    if (!pending) {
      pending = (async () => {
        const { client, memo } = clientFor(factory, key, url);
        try {
          if ((await client.ping()) !== 'PONG') return 'down';
          const values = await client.config(
            'GET',
            'maxmemory-policy',
            'appendonly',
            'appendfsync',
            ...(streamsTarget && streamsMaxMemoryBytes !== undefined
              ? ['maxmemory']
              : []),
          );
          if (!Array.isArray(values)) return 'down';
          const settings = new Map<string, string>();
          for (let i = 0; i < values.length; i += 2)
            settings.set(String(values[i]), String(values[i + 1]));
          return settings.get('maxmemory-policy') === 'noeviction' &&
            settings.get('appendonly') === 'yes' &&
            settings.get('appendfsync') === 'everysec' &&
            (!streamsTarget ||
              streamsMaxMemoryBytes === undefined ||
              (Number.isSafeInteger(streamsMaxMemoryBytes) &&
                streamsMaxMemoryBytes > 0 &&
                settings.get('maxmemory') === String(streamsMaxMemoryBytes)))
            ? 'up'
            : 'down';
        } catch {
          // A thrown probe means the connection cannot be trusted: evict it
          // so the next probe reconstructs instead of caching failure.
          if (memo.get(key) === client) memo.delete(key);
          try {
            client.disconnect();
          } catch {
            // eviction hygiene only
          }
          return 'down';
        }
      })();
      results.set(key, pending);
    }
    return pending;
  };
  const [queue, streams, limiter] = await Promise.all([
    check(targets.queueUrl),
    check(targets.streamsUrl, true),
    check(targets.limiterUrl),
  ]);
  return { queue, streams, limiter };
}
