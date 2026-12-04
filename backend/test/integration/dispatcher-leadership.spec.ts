// F7 task 0e — dispatcher leadership re-acquisition after connection loss.
// The hop-latency 30s "never claimed" signature is bimodal (14ms or never):
// a dispatcher that loses its database connection must re-acquire the
// advisory leader lock fast or every outbox row stalls for the duration.
// Session-scoped advisory locks release only when the server reaps the
// session; an unclean teardown can leave a zombie holding the lock far
// beyond the dispatch budget. This spec measures the reacquisition window
// for both teardown styles — the RED proof of the mechanism.
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  DISPATCHER_LOCK_KEY as DISPATCHER_LOCK,
  openBackendClient,
} from '../../src/infrastructure/db/testing/provision.js';

async function tryAcquireOnce(url: string): Promise<boolean> {
  const client = await openBackendClient(url);
  try {
    const result = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1,$2) AS acquired',
      [...DISPATCHER_LOCK],
    );
    return result.rows[0]!.acquired;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function measureRefusalWindow(
  url: string,
  teardown: (
    client: Awaited<ReturnType<typeof openBackendClient>>,
  ) => Promise<void>,
  holderError?: (error: Error & { code?: string }) => void,
): Promise<{ refusedMs: number; reacquired: boolean }> {
  const holder = await openBackendClient(url, holderError);
  const acquired = await holder.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock($1,$2) AS acquired',
    [...DISPATCHER_LOCK],
  );
  expect(acquired.rows[0]!.acquired).toBe(true);
  const started = performance.now();
  await teardown(holder);
  // Poll for reacquisition the way the dispatcher's standby loop would —
  // one attempt per second, bounded at 15s.
  const deadline = started + 15_000;
  for (;;) {
    if (await tryAcquireOnce(url))
      return { refusedMs: performance.now() - started, reacquired: true };
    if (performance.now() >= deadline)
      return { refusedMs: performance.now() - started, reacquired: false };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test('clean client.end() releases the leader lock for fast re-acquisition', async ({
  services,
}) => {
  const result = await measureRefusalWindow(services.appUrl, async (client) => {
    await client.end().catch(() => undefined);
  });
  console.log(JSON.stringify({ event: 'leader_reacquire_clean', ...result }));
  // A clean close must release within the poll fallback budget (~1-2s);
  // anything worse stalls dispatch across multiple polls.
  expect(result.reacquired).toBe(true);
  expect(result.refusedMs).toBeLessThan(3000);
});

test('abrupt socket destroy releases the leader lock within the dispatch budget', async ({
  services,
}) => {
  const result = await measureRefusalWindow(
    services.appUrl,
    async (client) => {
      // Simulate the network/partition path: the socket dies without a
      // protocol-level termination, so the server only learns of the death
      // through TCP state, not a clean close message.
      const socket = (
        client as unknown as { connection?: { stream?: { destroy(): void } } }
      ).connection?.stream;
      socket?.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Deterministic teardown: end the corpse client so no resource
      // outlives the measurement — end on a destroyed client rejects.
      await client.end().catch(() => undefined);
    },
    // The deliberate kill makes the pg client surface 'Connection terminated
    // unexpectedly' as an error event; this handler is scoped to exactly
    // this deliberately-killed client and replaces the helper's default
    // re-throw. It documents intent — the error is expected by design here
    // and must not escape as an uncaught process exception.
    () => undefined,
  );
  console.log(JSON.stringify({ event: 'leader_reacquire_abrupt', ...result }));
  expect(result.reacquired).toBe(true);
  expect(result.refusedMs).toBeLessThan(3000);
});
