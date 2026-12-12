// F20 task 5 (spec S6, LEX-ARC-001 §7.1): operational metrics with strict
// low-cardinality K3 enum attributes. Every instrument name, attribute key,
// and attribute value domain is fixed here — there is no caller-controlled
// free-form dimension anywhere.
import { metrics, type Meter } from '@opentelemetry/api';

export type QueueName =
  | 'ai-interactive'
  | 'ai-batch'
  | 'document'
  | 'doc-scan'
  | 'doc-ocr'
  | 'doc-chunk'
  | 'doc-convert';
export type PipelineStage =
  | 'scanning'
  | 'validating'
  | 'converting'
  | 'extracting'
  | 'chunking'
  | 'ocr'
  | 'preview';
export type ValkeyPrefix = 'bull:' | 'run:' | 'rl:';

const REASON_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export class OperationalMetrics {
  private readonly queueLatency;
  private readonly stageDuration;
  private readonly documentFailure;
  private readonly prefixMemory;
  private readonly memoryUtilization;
  private readonly memoryAlarm;
  private readonly sseConnections;
  private readonly outboxAge;

  constructor(meter: Meter) {
    this.queueLatency = meter.createHistogram('lexon.queue.latency_ms', {
      unit: 'ms',
    });
    this.stageDuration = meter.createHistogram(
      'lexon.document.stage.duration_ms',
      { unit: 'ms' },
    );
    this.documentFailure = meter.createCounter('lexon.document.failure_total');
    this.prefixMemory = meter.createGauge('lexon.valkey.prefix_memory_bytes', {
      unit: 'By',
    });
    this.memoryUtilization = meter.createGauge(
      'lexon.valkey.memory_utilization_ratio',
    );
    this.memoryAlarm = meter.createGauge('lexon.valkey.memory_alarm');
    this.sseConnections = meter.createUpDownCounter(
      'lexon.sse.active_connections',
    );
    this.outboxAge = meter.createGauge('lexon.outbox.oldest_pending_age_ms', {
      unit: 'ms',
    });
  }

  recordQueueLatency(queue: QueueName, waitMs: number): void {
    if (!Number.isFinite(waitMs) || waitMs < 0) return;
    this.queueLatency.record(waitMs, { 'queue.name': queue });
  }

  recordDocumentStageDuration(stage: PipelineStage, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    this.stageDuration.record(durationMs, { 'pipeline.stage': stage });
  }

  recordDocumentFailure(stage: PipelineStage, reason: string): void {
    // Fail-closed: a reason outside the safe enum-ish shape is collapsed to
    // 'unknown' rather than dropped, so failures stay countable without ever
    // smuggling message text into a label.
    const safeReason = REASON_PATTERN.test(reason) ? reason : 'unknown';
    this.documentFailure.add(1, {
      'pipeline.stage': stage,
      reason: safeReason,
    });
  }

  recordValkeyMemorySample(sample: {
    prefixBytes: Partial<Record<ValkeyPrefix, number>>;
    usedMemoryBytes: number;
    maxMemoryBytes: number;
  }): void {
    for (const [prefix, bytes] of Object.entries(sample.prefixBytes))
      if (Number.isFinite(bytes) && bytes >= 0)
        this.prefixMemory.record(bytes, { 'valkey.prefix': prefix });
    const ratio =
      sample.maxMemoryBytes > 0
        ? sample.usedMemoryBytes / sample.maxMemoryBytes
        : 0;
    if (Number.isFinite(ratio) && ratio >= 0)
      this.memoryUtilization.record(ratio);
    this.memoryAlarm.record(
      sample.maxMemoryBytes > 0 &&
        sample.usedMemoryBytes / sample.maxMemoryBytes >= 0.7
        ? 1
        : 0,
    );
  }

  recordSseConnectionDelta(delta: 1 | -1): void {
    this.sseConnections.add(delta);
  }

  recordOutboxOldestPendingAge(ageMs: number): void {
    if (!Number.isFinite(ageMs) || ageMs < 0) return;
    this.outboxAge.record(ageMs);
  }
}

let singleton: OperationalMetrics | undefined;

export function getOperationalMetrics(): OperationalMetrics {
  singleton ??= new OperationalMetrics(metrics.getMeter('lexon.operations'));
  return singleton;
}
