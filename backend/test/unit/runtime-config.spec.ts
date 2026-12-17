import { expect, it } from 'vitest';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { authConfigEnvironment } from '../setup/auth-environment.js';

const base = {
  DATABASE_APP_URL: 'postgresql://app:secret@localhost/test',
  VALKEY_QUEUE_URL: 'redis://:secret@localhost:6379/0',
  VALKEY_STREAMS_URL: 'redis://:secret@localhost:6379/1',
  VALKEY_LIMITER_URL: 'redis://:secret@localhost:6379/2',
};
const storage = {
  S3_ENDPOINT: 'http://localhost:8333',
  S3_BUCKET: 'test',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret',
  S3_REGION: 'us-east-1',
  // Storage runtimes own document objects, so the key-encryption key is
  // part of the shared fixture rather than each test.
  DOCUMENT_OBJECT_KEK: Buffer.alloc(32, 3).toString('base64'),
  DOCUMENT_OBJECT_KEK_KID: 'test-v1',
};
const aiWorkerBase = { ...base, ...storage };

it('names invalid configuration fields without printing their supplied values', () => {
  const secret = 'PRIVATE_SENTINEL';
  try {
    loadRuntimeConfig('dispatcher', { ...base, DATABASE_APP_URL: secret });
    expect.unreachable('must reject invalid URL');
  } catch (error) {
    expect(String(error)).toContain('DATABASE_APP_URL');
    expect(String(error)).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain(secret);
  }
});

it('requires the application database URL', () => {
  expect(() =>
    loadRuntimeConfig('dispatcher', { ...base, DATABASE_APP_URL: undefined }),
  ).toThrow('DATABASE_APP_URL');
});

it.each(['api', 'document-worker', 'ai-worker'] as const)(
  'requires storage for %s',
  (runtime) => {
    expect(() => loadRuntimeConfig(runtime, base)).toThrow('S3_ENDPOINT');
    expect(
      loadRuntimeConfig(runtime, {
        ...base,
        ...storage,
        ...(runtime === 'api' ? authConfigEnvironment() : {}),
      }).storage.bucket,
    ).toBe('test');
  },
);

it('boots dispatcher without storage or model credentials', () => {
  const config = loadRuntimeConfig('dispatcher', base);
  expect(config.runtime).toBe('dispatcher');
  expect(config.valkey).toEqual({
    queueUrl: base.VALKEY_QUEUE_URL,
    streamsUrl: base.VALKEY_STREAMS_URL,
    limiterUrl: base.VALKEY_LIMITER_URL,
  });
  expect(config).not.toHaveProperty('storage');
});

it('boots ai-worker with object-storage configuration for approved editor writes', () => {
  const config = loadRuntimeConfig('ai-worker', {
    ...aiWorkerBase,
    ...storage,
  });
  expect(config.runtime).toBe('ai-worker');
  expect(config.storage.bucket).toBe('test');
});

it.each(['0', '-1', 'NaN', 'Infinity', '', '1.5'])(
  'rejects invalid integer timing %j',
  (value) => {
    expect(() =>
      loadRuntimeConfig('dispatcher', {
        ...base,
        HEALTH_WRITE_INTERVAL_MS: value,
      }),
    ).toThrow('HEALTH_WRITE_INTERVAL_MS');
  },
);

it('rejects a staleness budget shorter than the health cycle', () => {
  expect(() =>
    loadRuntimeConfig('dispatcher', { ...base, HEALTH_STALE_MS: '6000' }),
  ).toThrow('HEALTH_STALE_MS');
});

it('sets explicit bounded defaults and a tmpfs-ready health path', () => {
  const config = loadRuntimeConfig('dispatcher', base);
  expect(config.health).toEqual({
    path: '/run/lexon/health/status.json',
    writeIntervalMs: 5000,
    staleMs: 20000,
    dependencyTimeoutMs: 2000,
  });
  expect(config.database).toEqual({
    appUrl: base.DATABASE_APP_URL,
    poolMax: 5,
    statementTimeoutMs: 10000,
  });
  expect(config.dispatcher).toEqual({
    pollMs: 1000,
    retryBaseMs: 250,
    retryCapMs: 30000,
    batchSize: 20,
    leaseMs: 15000,
    enqueueTimeoutMs: 2000,
  });
});

it('does not validate settings unused by a runtime', () => {
  expect(
    loadRuntimeConfig('ai-worker', {
      ...aiWorkerBase,
      ...storage,
      DISPATCHER_POLL_MS: 'NaN',
    }).runtime,
  ).toBe('ai-worker');
});

it('records retention metadata without enabling receipt cleanup', () => {
  expect(
    loadRuntimeConfig('ai-worker', aiWorkerBase).jobs.receiptRetentionSeconds,
  ).toBe(2592000);
  for (const value of ['0', '-1', 'NaN', '1.5'])
    expect(() =>
      loadRuntimeConfig('ai-worker', {
        ...base,
        JOB_RECEIPT_RETENTION_SECONDS: value,
      }),
    ).toThrow('JOB_RECEIPT_RETENTION_SECONDS');
});

it('validates an optional caller-reachable S3 endpoint separately from its internal endpoint', () => {
  expect(
    loadRuntimeConfig('api', {
      ...base,
      ...storage,
      ...authConfigEnvironment(),
      S3_PUBLIC_ENDPOINT: 'http://localhost:8334',
    }).storage.publicEndpoint,
  ).toBe('http://localhost:8334');
  expect(() =>
    loadRuntimeConfig('api', {
      ...base,
      ...storage,
      ...authConfigEnvironment(),
      S3_PUBLIC_ENDPOINT: 'redis://secret-host',
    }),
  ).toThrow('S3_PUBLIC_ENDPOINT');
});

it('rejects a malformed telemetry collector URL naming the field, not the value', () => {
  const secret = 'PRIVATE_OTEL_SENTINEL';
  try {
    loadRuntimeConfig('ai-worker', {
      ...aiWorkerBase,
      LEXON_OTEL_COLLECTOR_URL: secret,
    });
    expect.unreachable('must reject invalid URL');
  } catch (error) {
    expect(String(error)).toContain('LEXON_OTEL_COLLECTOR_URL');
    expect(String(error)).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain(secret);
  }
});

it('reads the optional telemetry collector URL, blank meaning unset', () => {
  expect(
    loadRuntimeConfig('ai-worker', aiWorkerBase).otelCollectorUrl,
  ).toBeUndefined();
  expect(
    loadRuntimeConfig('ai-worker', {
      ...aiWorkerBase,
      LEXON_OTEL_COLLECTOR_URL: '',
    }).otelCollectorUrl,
  ).toBeUndefined();
  expect(
    loadRuntimeConfig('ai-worker', {
      ...aiWorkerBase,
      LEXON_OTEL_COLLECTOR_URL: 'http://collector:4318',
    }).otelCollectorUrl,
  ).toBe('http://collector:4318');
});

it('exposes validated provider credentials on the ai-worker ai config', () => {
  const config = loadRuntimeConfig('ai-worker', {
    ...aiWorkerBase,
    OPENROUTER_API_KEY: 'test-only-key',
    LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: '2026-11-20',
  });
  expect(config.ai.openRouterApiKey).toBe('test-only-key');
  expect(config.ai.openRouterZdrOnlyVerified).toBe('2026-11-20');
});

it('configures a queue namespace shared by producers and workers', () => {
  expect(
    loadRuntimeConfig('ai-worker', {
      ...aiWorkerBase,
      QUEUE_PREFIX: 'lexon_test',
    }).queuePrefix,
  ).toBe('lexon_test');
  expect(() =>
    loadRuntimeConfig('ai-worker', { ...aiWorkerBase, QUEUE_PREFIX: '' }),
  ).toThrow('QUEUE_PREFIX');
});
