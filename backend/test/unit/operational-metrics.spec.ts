// F20 task 5 (spec S6): unit proofs for operational metrics instruments,
// telemetry configuration, and the bounded Valkey memory sampler.
import { describe, expect, it } from 'vitest';
import { OperationalMetrics } from '../../src/infrastructure/telemetry/operational-metrics.js';
import { ValkeyMemorySampler } from '../../src/infrastructure/telemetry/valkey-memory-sampler.js';
import {
  parseSentryTunnelDsns,
  readTelemetryConfig,
} from '../../src/config/telemetry-config.js';

interface Recorded {
  name: string;
  value: number;
  attributes: Record<string, unknown>;
}

function fakeMeter() {
  const recorded: Recorded[] = [];
  const instrument = (name: string) => ({
    record(value: number, attributes: Record<string, unknown> = {}) {
      recorded.push({ name, value, attributes });
    },
    add(value: number, attributes: Record<string, unknown> = {}) {
      recorded.push({ name, value, attributes });
    },
  });
  const meter = {
    createHistogram: (name: string) => instrument(name),
    createCounter: (name: string) => instrument(name),
    createGauge: (name: string) => instrument(name),
    createUpDownCounter: (name: string) => instrument(name),
  };
  return { recorded, meter };
}

function harness() {
  const { recorded, meter } = fakeMeter();
  const metrics = new OperationalMetrics(meter as never);
  return { recorded, metrics };
}

describe('OperationalMetrics', () => {
  it('records queue latency with only the queue.name attribute', () => {
    const { recorded, metrics } = harness();
    metrics.recordQueueLatency('ai-interactive', 42);
    expect(recorded).toEqual([
      {
        name: 'lexon.queue.latency_ms',
        value: 42,
        attributes: { 'queue.name': 'ai-interactive' },
      },
    ]);
  });

  it('records document stage duration and failures with safe reasons', () => {
    const { recorded, metrics } = harness();
    metrics.recordDocumentStageDuration('ocr', 900);
    metrics.recordDocumentFailure('ocr', 'ocr_failed');
    expect(recorded[0]).toMatchObject({
      name: 'lexon.document.stage.duration_ms',
      attributes: { 'pipeline.stage': 'ocr' },
    });
    expect(recorded[1]).toMatchObject({
      name: 'lexon.document.failure_total',
      attributes: { 'pipeline.stage': 'ocr', reason: 'ocr_failed' },
    });
  });

  it('collapses unsafe failure reasons to unknown', () => {
    const { recorded, metrics } = harness();
    metrics.recordDocumentFailure('scanning', 'Secret K1 clause text!');
    expect((recorded[0]?.attributes as { reason: string }).reason).toBe(
      'unknown',
    );
  });

  it('memory alarm is 0 below the 70% threshold and 1 at it', () => {
    const { recorded, metrics } = harness();
    metrics.recordValkeyMemorySample({
      prefixBytes: {},
      usedMemoryBytes: 69,
      maxMemoryBytes: 100,
    });
    metrics.recordValkeyMemorySample({
      prefixBytes: {},
      usedMemoryBytes: 70,
      maxMemoryBytes: 100,
    });
    const alarms = recorded
      .filter((entry) => entry.name === 'lexon.valkey.memory_alarm')
      .map((entry) => entry.value);
    expect(alarms).toEqual([0, 1]);
  });

  it('memory alarm is 0 when maxmemory is unconfigured', () => {
    const { recorded, metrics } = harness();
    metrics.recordValkeyMemorySample({
      prefixBytes: {},
      usedMemoryBytes: 9999,
      maxMemoryBytes: 0,
    });
    const alarm = recorded.find(
      (entry) => entry.name === 'lexon.valkey.memory_alarm',
    );
    expect(alarm?.value).toBe(0);
  });

  it('records prefix memory, sse deltas, and outbox age', () => {
    const { recorded, metrics } = harness();
    metrics.recordValkeyMemorySample({
      prefixBytes: { 'bull:': 1000, 'run:': 2000 },
      usedMemoryBytes: 1,
      maxMemoryBytes: 100,
    });
    metrics.recordSseConnectionDelta(1);
    metrics.recordSseConnectionDelta(-1);
    metrics.recordOutboxOldestPendingAge(5000);
    const names = recorded.map((entry) => entry.name);
    expect(names).toContain('lexon.valkey.prefix_memory_bytes');
    expect(names.filter((n) => n === 'lexon.sse.active_connections')).toEqual([
      'lexon.sse.active_connections',
      'lexon.sse.active_connections',
    ]);
    expect(names).toContain('lexon.outbox.oldest_pending_age_ms');
    const prefix = recorded.find(
      (entry) => entry.name === 'lexon.valkey.prefix_memory_bytes',
    );
    expect(prefix?.attributes).toEqual({ 'valkey.prefix': 'bull:' });
  });
});

describe('ValkeyMemorySampler', () => {
  function fakeRedis(options?: { fail?: boolean }) {
    const calls: string[] = [];
    return {
      calls,
      redis: {
        async info() {
          if (options?.fail) throw new Error('valkey down');
          return 'used_memory:2048\r\n';
        },
        async config(op: string, key: string) {
          void op;
          void key;
          return ['maxmemory', '4096'];
        },
        async scan(cursor: string, _match: string, pattern: string) {
          if (cursor !== '0') return ['0', []];
          const prefix = pattern.replace(/\*$/, '');
          return [
            '0',
            ['bull:q1', 'run:r1'].filter((key) => key.startsWith(prefix)),
          ];
        },
        async call(command: string, ...args: unknown[]) {
          calls.push([command, ...args].join(' '));
          if (String(args[1]).startsWith('bull:')) return 100;
          return 200;
        },
      },
    };
  }

  it('sums bounded memory usage per prefix and records the sample', async () => {
    const { recorded, meter } = fakeMeter();
    const { redis } = fakeRedis();
    const sampler = new ValkeyMemorySampler(
      redis as never,
      new OperationalMetrics(meter as never),
    );
    const sample = await sampler.sampleOnce();
    expect(sample).toMatchObject({
      usedMemoryBytes: 2048,
      maxMemoryBytes: 4096,
    });
    expect(sample?.prefixBytes['bull:']).toBe(100);
    expect(sample?.prefixBytes['run:']).toBe(200);
    expect(
      recorded.some(
        (entry) =>
          entry.name === 'lexon.valkey.memory_alarm' && entry.value === 0,
      ),
    ).toBe(true);
  });

  it('is fail-soft on valkey errors', async () => {
    const { meter } = fakeMeter();
    const { redis } = fakeRedis({ fail: true });
    const sampler = new ValkeyMemorySampler(
      redis as never,
      new OperationalMetrics(meter as never),
    );
    await expect(sampler.sampleOnce()).resolves.toBeUndefined();
  });

  it('start/stop lifecycle is idempotent', () => {
    const { meter } = fakeMeter();
    const { redis } = fakeRedis();
    const sampler = new ValkeyMemorySampler(
      redis as never,
      new OperationalMetrics(meter as never),
    );
    sampler.start(60000);
    sampler.start(60000);
    sampler.stop();
    sampler.stop();
  });
});

describe('readTelemetryConfig', () => {
  it('applies documented defaults when unset', () => {
    const config = readTelemetryConfig({});
    expect(config).toMatchObject({
      metricExportIntervalMs: 15000,
      valkeyMemorySampleIntervalMs: 30000,
      sentryTunnelAllowedDsns: [],
      sentryTunnelMaxBodyBytes: 262144,
      sentryTunnelTimeoutMs: 5000,
      sentryTunnelRateLimitPoints: 60,
      sentryTunnelRateLimitDurationS: 60,
    });
    expect(config.sentryRelayUrl).toBeUndefined();
    expect(config.sentryDsn).toBeUndefined();
  });

  it('treats blank optional urls as unset and parses valid values', () => {
    const config = readTelemetryConfig({
      SENTRY_RELAY_URL: '',
      SENTRY_DSN: 'https://abc@example.com/42',
      LEXON_OTEL_METRIC_EXPORT_INTERVAL_MS: '20000',
    });
    expect(config.sentryRelayUrl).toBeUndefined();
    expect(config.sentryDsn).toBe('https://abc@example.com/42');
    expect(config.metricExportIntervalMs).toBe(20000);
  });

  it('rejects out-of-range values fail-closed', () => {
    expect(() =>
      readTelemetryConfig({ LEXON_OTEL_METRIC_EXPORT_INTERVAL_MS: '100' }),
    ).toThrow();
    expect(() =>
      readTelemetryConfig({ SENTRY_TUNNEL_MAX_BODY_BYTES: '999999' }),
    ).toThrow();
  });

  it('parses valid tunnel dsns and rejects invalid ones at startup', () => {
    expect(
      parseSentryTunnelDsns(
        'https://key1@o1.ingest.sentry.io/123, http://key2@relay.local/456',
      ),
    ).toEqual([
      { host: 'o1.ingest.sentry.io', projectId: '123', publicKey: 'key1' },
      { host: 'relay.local', projectId: '456', publicKey: 'key2' },
    ]);
    expect(parseSentryTunnelDsns(undefined)).toEqual([]);
    expect(() => parseSentryTunnelDsns('not-a-url')).toThrow();
    expect(() =>
      parseSentryTunnelDsns('https://key@host/nonnumeric'),
    ).toThrow();
  });
});
