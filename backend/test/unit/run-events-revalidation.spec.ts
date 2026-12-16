import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type {
  RunActor,
  VerifiedIdentity,
} from '../../src/modules/identity-access/index.js';
import { IdentityError } from '../../src/modules/identity-access/identity-error.js';
import { RunEventsService } from '../../src/modules/chat/run-events.service.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(
  assert: (identity: VerifiedIdentity, orgId: string) => Promise<void>,
) {
  const userId = randomUUID();
  const orgId = randomUUID();
  const actor = { userId, orgId } as RunActor;
  const identity = {
    userId,
    sessionId: randomUUID(),
    activeOrganizationId: orgId,
  } as VerifiedIdentity;
  const registry = {
    admit: vi.fn(
      async (_u: string, connectionId: string, processId: string) => ({
        lease: {
          userId,
          connectionId,
          processId,
          ownerToken: randomUUID(),
          admittedAt: 1,
          expiresAt: Date.now() + 3000,
        },
      }),
    ),
    renew: vi.fn(async (lease: unknown) => lease),
    release: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
  };
  let notify: ((n: unknown) => void) | undefined;
  const signals = {
    subscribeChatTitleInvalidations: vi.fn(
      async (
        _scope: { orgId: string; userId: string },
        next: (n: unknown) => void,
      ) => {
        notify = next;
        return async () => undefined;
      },
    ),
    callback: () => notify!,
  };
  const service = new RunEventsService(
    {} as never,
    {} as never,
    { assertLiveActor: vi.fn() } as never,
    {} as never,
    registry as never,
    signals as never,
    'test',
    50,
    { assert },
  );
  const connect = async () => {
    const close = vi.fn(async () => undefined);
    const sink = {
      write: () => true,
      drain: async () => true,
      close,
    };
    await service.connectChatInvalidations(actor, sink, identity);
    return close;
  };
  return { connect, registry, service, actor, identity, signals };
}
const unavailable = () => new IdentityError('AUTH_UNAVAILABLE', 503);
const revoked = () => new IdentityError('AUTH_REQUIRED', 401);

test('N invalidation streams on one session -> at most one assert per 5 s', async () => {
  const assert = vi.fn(async () => undefined);
  const { connect } = setup(assert);
  for (let i = 0; i < 20; i++) await connect();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(assert.mock.calls.length).toBeLessThanOrEqual(4);
  expect(assert.mock.calls.length).toBeGreaterThanOrEqual(3);
});

test('lease renewal stays at 1 s while revalidation runs every 5 s', async () => {
  const assert = vi.fn(async () => undefined);
  const { connect, registry } = setup(assert);
  await connect();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(registry.renew.mock.calls.length).toBeGreaterThanOrEqual(9);
  expect(assert.mock.calls.length).toBeLessThanOrEqual(2);
});

test('a slow session revalidation does not starve lease renewal', async () => {
  let resolveAssert: (() => void) | undefined;
  const assert = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveAssert = resolve;
      }),
  );
  const { connect, registry } = setup(assert);
  const close = await connect();
  await vi.advanceTimersByTimeAsync(6_000);
  const renewsBeforeBlock = registry.renew.mock.calls.length;
  expect(assert).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(registry.renew.mock.calls.length).toBeGreaterThan(
    renewsBeforeBlock + 2,
  );
  expect(close).not.toHaveBeenCalledWith('evicted');
  resolveAssert?.();
});

test('revoked -> closed within 5 s + 1 tick', async () => {
  const assert = vi.fn(async () => {
    throw revoked();
  });
  const { connect } = setup(assert);
  const close = await connect();
  await vi.advanceTimersByTimeAsync(6000);
  expect(close).toHaveBeenCalledWith('revoked');
});

test('AUTH_UNAVAILABLE x3 then ok -> stream stays open', async () => {
  let calls = 0;
  const assert = vi.fn(async () => {
    if (++calls <= 3) throw unavailable();
  });
  const { connect } = setup(assert);
  const close = await connect();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls).toBeGreaterThan(3);
  expect(close).not.toHaveBeenCalled();
});

test('AUTH_UNAVAILABLE for 2 intervals then revoked -> closed within one interval after recovery', async () => {
  let phase: 'down' | 'revoked' = 'down';
  const assert = vi.fn(async () => {
    throw phase === 'down' ? unavailable() : revoked();
  });
  const { connect } = setup(assert);
  const close = await connect();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(close).not.toHaveBeenCalled();
  phase = 'revoked';
  await vi.advanceTimersByTimeAsync(5_000);
  expect(close).toHaveBeenCalledWith('revoked');
});

test('AUTH_UNAVAILABLE while delivering an invalidation keeps the stream open', async () => {
  const assert = vi.fn(async () => {
    throw unavailable();
  });
  const { service, actor, identity, signals } = setup(assert);
  const close = vi.fn(async () => undefined);
  const writes: string[] = [];
  await service.connectChatInvalidations(
    actor,
    {
      write: (frame: { data: string }) => (writes.push(frame.data), true),
      drain: async () => true,
      close,
    } as never,
    identity,
  );
  signals.callback()({
    orgId: actor.orgId,
    chatId: randomUUID(),
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(close).not.toHaveBeenCalled();
  assert.mockImplementation(async () => {
    throw revoked();
  });
  signals.callback()({
    orgId: actor.orgId,
    chatId: randomUUID(),
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(close).toHaveBeenCalledWith('revoked');
});

function runStream(
  assert: (i: VerifiedIdentity, o: string) => Promise<void>,
  owned: boolean,
) {
  const userId = randomUUID();
  const orgId = randomUUID();
  const actor = { userId, orgId } as RunActor;
  const identity = {
    userId,
    sessionId: randomUUID(),
    channel: 'cookie',
  } as VerifiedIdentity;
  const registry = {
    admit: vi.fn(
      async (_u: string, connectionId: string, processId: string) => ({
        lease: {
          userId,
          connectionId,
          processId,
          ownerToken: 'x',
          admittedAt: 1,
          expiresAt: Date.now() + 3000,
        },
      }),
    ),
    renew: vi.fn(async (lease: unknown) => lease),
    release: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
  };
  let onDeleted: (() => void) | undefined;
  const signals = {
    bind: () => () => undefined,
    subscribeDeletion: vi.fn(async (_runId: string, callback: () => void) => {
      onDeleted = callback;
      return async () => undefined;
    }),
  };
  const snapshot = { snapshot: {}, streamGeneration: 1, resumable: true };
  const authorizedChatSnapshot = vi.fn(async () => snapshot);
  const existsForAccessibleChat = vi
    .fn()
    .mockImplementationOnce(async () => true)
    .mockImplementation(async () => owned);
  const service = new RunEventsService(
    {
      withTenant: async (_s: unknown, work: (tx: never) => unknown) =>
        work({} as never),
    } as never,
    {
      authorizedChatSnapshot,
      existsForAccessibleChat,
    } as never,
    { assertLiveActor: vi.fn() } as never,
    {
      subscribe: vi.fn(async () => ({ close: async () => undefined })),
    } as never,
    registry as never,
    signals as never,
    'test',
    50,
    { assert },
    2,
  );
  const close = vi.fn(async () => undefined);
  const connect = (runId = randomUUID()) =>
    service.connect(
      actor,
      runId,
      undefined,
      { write: () => true, drain: async () => true, close } as never,
      identity,
    );
  return {
    connect,
    close,
    authorizedChatSnapshot,
    existsForAccessibleChat,
    registry,
    signals,
    deleteSignal: () => onDeleted?.(),
  };
}

test('20 concurrent identical connects share the in-flight initial precheck only', async () => {
  const { connect, authorizedChatSnapshot } = runStream(
    async () => undefined,
    true,
  );
  const runId = randomUUID();
  await Promise.all(Array.from({ length: 20 }, () => connect(runId)));
  expect(authorizedChatSnapshot.mock.calls.length).toBe(1);
});

test('run-stream admission snapshot reads stay bounded across concurrent connects', async () => {
  const { connect, authorizedChatSnapshot } = runStream(
    async () => undefined,
    true,
  );
  const original = authorizedChatSnapshot.getMockImplementation()!;
  let active = 0;
  let maxActive = 0;
  authorizedChatSnapshot.mockImplementation(async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    try {
      return await original();
    } finally {
      active -= 1;
    }
  });
  await Promise.all(Array.from({ length: 20 }, () => connect()));
  expect(maxActive).toBeLessThanOrEqual(2);
});

test('AUTH_UNAVAILABLE during a run-stream authorization check keeps the stream open', async () => {
  const { connect, close } = runStream(async () => {
    throw unavailable();
  }, true);
  await connect();
  await vi.advanceTimersByTimeAsync(5000);
  expect(close).not.toHaveBeenCalled();
});

test('a revoked session or a lost ownership check still closes the run stream', async () => {
  const revokedStream = runStream(async () => {
    throw revoked();
  }, true);
  await revokedStream.connect();
  await vi.advanceTimersByTimeAsync(5000);
  expect(revokedStream.close).toHaveBeenCalledWith('revoked');
  const foreign = runStream(async () => undefined, false);
  await foreign.connect();
  await vi.advanceTimersByTimeAsync(5000);
  expect(foreign.close).toHaveBeenCalledWith('revoked');
});

test('run stream: over 10 s, at most 2 session checks and 2 ownership checks', async () => {
  const assert = vi.fn(async () => undefined);
  const { connect, existsForAccessibleChat } = runStream(assert, true);
  await connect();
  existsForAccessibleChat.mockClear();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(assert.mock.calls.length).toBeLessThanOrEqual(2);
  expect(existsForAccessibleChat.mock.calls.length).toBeLessThanOrEqual(2);
});

test('run stream: a revoked session closes at the next 5 s revalidation tick', async () => {
  const { connect, close } = runStream(async () => {
    throw revoked();
  }, true);
  await connect();
  await vi.advanceTimersByTimeAsync(4999);
  expect(close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(close).toHaveBeenCalledWith('revoked');
});

test('run stream: a deletion signal closes the stream at once, not at the next interval', async () => {
  const { connect, close, deleteSignal } = runStream(
    async () => undefined,
    true,
  );
  await connect();
  await vi.advanceTimersByTimeAsync(2000);
  deleteSignal();
  await vi.advanceTimersByTimeAsync(0);
  expect(close).toHaveBeenCalledWith('revoked');
});

test('run stream: a lost lease renewal still closes the stream at once', async () => {
  const { connect, close, registry } = runStream(async () => undefined, true);
  await connect();
  registry.renew.mockImplementation(async () => null);
  await vi.advanceTimersByTimeAsync(1000);
  expect(close).toHaveBeenCalledWith('evicted');
});

test('run stream: concurrent connects to one run share the snapshot transaction', async () => {
  const { connect, authorizedChatSnapshot, existsForAccessibleChat } =
    runStream(async () => undefined, true);
  const runId = randomUUID();
  await Promise.all(Array.from({ length: 20 }, () => connect(runId)));
  expect(authorizedChatSnapshot).toHaveBeenCalledTimes(1);
  // The shared read is only the expensive snapshot assembly. Every socket
  // still performs its own fresh post-subscription access check, preserving
  // the deletion/access race fence without multiplying the heavy query.
  expect(existsForAccessibleChat).toHaveBeenCalledTimes(20);
});
