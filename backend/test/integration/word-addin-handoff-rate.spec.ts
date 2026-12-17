import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthLimiter } from '../../src/infrastructure/queue/index.js';
import {
  AUTH_LIMIT_ACTIONS,
  DEFAULT_AUTH_RATE_RULES,
} from '../../src/config/auth-rate-config.js';
import { readAuthConfig } from '../../src/config/auth-config.js';
import { authConfigEnvironment } from '../setup/auth-environment.js';

// F19 task 4: handoff ticket issuance is rate-limited through the shared
// limiter with its own action, and the add-in host configuration derives the
// exact HTTPS target origin server-side.

test('word-addin-handoff is a configured limit action with bounded windows', () => {
  expect(AUTH_LIMIT_ACTIONS).toContain('word-addin-handoff');
  const rule = DEFAULT_AUTH_RATE_RULES['word-addin-handoff'];
  expect(rule.account).toBeGreaterThan(0);
  expect(rule.ip).toBeGreaterThan(0);
  expect(rule.windowSeconds).toBeGreaterThan(0);
  expect(rule.windowSeconds).toBeLessThanOrEqual(600);
});

test('the handoff limit exhausts and fails closed without emitting tickets', async ({
  services,
}) => {
  const prefix = `${services.queuePrefix}:rl:addin:`;
  const limiter = await createAuthLimiter({
    url: services.valkey.limiterUrl,
    prefix,
    rules: {
      ...DEFAULT_AUTH_RATE_RULES,
      'word-addin-handoff': { account: 2, ip: 2, windowSeconds: 60 },
    },
  });
  try {
    const accountKey = createHash('sha256')
      .update(randomUUID())
      .digest('hex');
    for (let attempt = 0; attempt < 2; attempt += 1)
      await limiter.consume({
        action: 'word-addin-handoff',
        clientAddress: '192.0.2.10',
        accountKey,
      });
    await expect(
      limiter.consume({
        action: 'word-addin-handoff',
        clientAddress: '192.0.2.10',
        accountKey,
      }),
    ).rejects.toMatchObject({ status: 429, code: 'AUTH_RATE_LIMITED' });
  } finally {
    await limiter.close();
  }
});

test('LEXON_ADDIN_HOST parses as a bare host and derives the exact HTTPS origin', () => {
  const base = authConfigEnvironment();
  const configured = readAuthConfig({
    ...base,
    LEXON_ADDIN_HOST: 'addin.lexon.example',
  });
  expect(configured.addinTargetOrigin).toBe('https://addin.lexon.example');
  const absent = readAuthConfig(base);
  expect(absent.addinTargetOrigin).toBeNull();
});

test('LEXON_ADDIN_HOST rejects protocol-bearing or path-bearing values', () => {
  const base = authConfigEnvironment();
  for (const bad of [
    'https://addin.lexon.example',
    'addin.lexon.example/path',
    'addin.lexon.example space',
  ]) {
    expect(() =>
      readAuthConfig({ ...base, LEXON_ADDIN_HOST: bad }),
    ).toThrow();
  }
});
