import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDockerRegistryThrottle,
  retryDockerRegistryThrottle,
} from '../docker-registry-retry.mjs';

test('classifies only Docker Hub token throttling or auth instability', () => {
  assert.equal(
    isDockerRegistryThrottle(
      'failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: 429 Too Many Requests',
    ),
    true,
  );
  assert.equal(
    isDockerRegistryThrottle(
      'https://auth.docker.io/token?scope=repository%3Alibrary%2Fnode%3Apull: 401 Unauthorized: incorrect username or password',
    ),
    true,
  );
  assert.equal(isDockerRegistryThrottle('docker failed (1)'), false);
  assert.equal(
    isDockerRegistryThrottle(
      'https://auth.docker.io/token: 500 Internal Server Error',
    ),
    false,
  );
});

test('retries throttling with bounded delays and rethrows other failures immediately', async () => {
  const delays = [];
  let attempts = 0;
  const value = await retryDockerRegistryThrottle(
    async () => {
      attempts += 1;
      if (attempts < 3)
        throw new Error('https://auth.docker.io/token: 429 Too Many Requests');
      return 'ok';
    },
    {
      delayMs: [10, 20],
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );
  assert.equal(value, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);

  attempts = 0;
  await assert.rejects(
    retryDockerRegistryThrottle(
      async () => {
        attempts += 1;
        throw new Error('compile failed');
      },
      { delayMs: [1], sleep: async () => undefined },
    ),
    /compile failed/,
  );
  assert.equal(attempts, 1);
});

test('stops after the configured retry budget', async () => {
  let attempts = 0;
  await assert.rejects(
    retryDockerRegistryThrottle(
      async () => {
        attempts += 1;
        throw new Error('https://auth.docker.io/token: 401 Unauthorized');
      },
      { delayMs: [1, 1], sleep: async () => undefined },
    ),
    /401 Unauthorized/,
  );
  assert.equal(attempts, 3);
});
