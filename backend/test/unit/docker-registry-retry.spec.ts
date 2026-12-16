import { describe, expect, test } from 'vitest';
import { isDockerRegistryThrottle } from '../../src/infrastructure/db/testing/test-infrastructure.js';

describe('docker registry throttle classification', () => {
  test('accepts only Docker Hub token 429 or 401 instability', () => {
    expect(
      isDockerRegistryThrottle(
        'https://auth.docker.io/token: 429 Too Many Requests',
      ),
    ).toBe(true);
    expect(
      isDockerRegistryThrottle(
        'https://auth.docker.io/token?scope=x: 401 Unauthorized: incorrect username or password',
      ),
    ).toBe(true);
    expect(isDockerRegistryThrottle('docker failed (1)')).toBe(false);
    expect(
      isDockerRegistryThrottle(
        'https://auth.docker.io/token: 500 Internal Server Error',
      ),
    ).toBe(false);
  });
});
