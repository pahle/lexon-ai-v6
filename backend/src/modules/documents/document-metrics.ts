/** F7.1 task 14 — OTel instruments for document enrichment. Labels are
 * fixed low-cardinality enums only; tenant/user/document ids, object keys,
 * file names, checksums, and free text can never be represented by this API. */
import { metrics, type Meter } from '@opentelemetry/api';
import { getOperationalMetrics } from '../../infrastructure/telemetry/index.js';

export type ConversionMetricKind = 'doc' | 'image' | 'preview';
export type ConversionFailureReason =
  | 'conversion_failed'
  | 'conversion_timeout'
  | 'conversion_unavailable'
  | 'password_protected'
  | 'image_decode_failed';

// LEX-ARC-001 §7.1: forward the same measurements into the operational
// pipeline-stage instruments. Telemetry forwarding never breaks processing.
function forwardStage(
  stage: 'ocr' | 'converting' | 'preview',
  durationMs: number,
) {
  try {
    getOperationalMetrics().recordDocumentStageDuration(stage, durationMs);
  } catch {
    // Telemetry must never break document processing.
  }
}

function forwardFailure(stage: 'converting' | 'preview', reason: string) {
  try {
    getOperationalMetrics().recordDocumentFailure(stage, reason);
  } catch {
    // Telemetry must never break document processing.
  }
}

export class DocumentMetrics {
  readonly #ocrQueueWaitMs;
  readonly #ocrPagesPerMinute;
  readonly #ocrPageDurationMs;
  readonly #ocrConfidence;
  readonly #conversionDurationMs;
  readonly #conversionFailures;

  constructor(meter: Meter = metrics.getMeter('lexon.documents')) {
    this.#ocrQueueWaitMs = meter.createHistogram('document.ocr.queue_wait_ms');
    this.#ocrPagesPerMinute = meter.createHistogram(
      'document.ocr.pages_per_minute',
    );
    this.#ocrPageDurationMs = meter.createHistogram(
      'document.ocr.page_duration_ms',
    );
    this.#ocrConfidence = meter.createHistogram('document.ocr.confidence');
    this.#conversionDurationMs = meter.createHistogram(
      'document.conversion.duration_ms',
    );
    this.#conversionFailures = meter.createCounter(
      'document.conversion.failures_total',
    );
  }

  recordOcrQueueWait(waitMs: number): void {
    if (Number.isFinite(waitMs) && waitMs >= 0)
      this.#ocrQueueWaitMs.record(waitMs);
  }

  recordOcrRun(input: {
    pages: number;
    durationMs: number;
    confidences: readonly number[];
  }): void {
    if (
      !Number.isFinite(input.pages) ||
      input.pages <= 0 ||
      !Number.isFinite(input.durationMs) ||
      input.durationMs <= 0
    )
      return;
    this.#ocrPagesPerMinute.record((input.pages / input.durationMs) * 60_000);
    this.#ocrPageDurationMs.record(input.durationMs / input.pages);
    forwardStage('ocr', input.durationMs);
    for (const confidence of input.confidences)
      if (Number.isFinite(confidence) && confidence >= 0 && confidence <= 100)
        this.#ocrConfidence.record(confidence);
  }

  recordConversion(input: {
    kind: ConversionMetricKind;
    durationMs: number;
  }): void {
    if (!Number.isFinite(input.durationMs) || input.durationMs < 0) return;
    this.#conversionDurationMs.record(input.durationMs, {
      kind: input.kind,
    });
    forwardStage(
      input.kind === 'preview' ? 'preview' : 'converting',
      input.durationMs,
    );
  }

  recordConversionFailure(input: {
    kind: ConversionMetricKind;
    reason: ConversionFailureReason;
  }): void {
    this.#conversionFailures.add(1, {
      kind: input.kind,
      reason: input.reason,
    });
    forwardFailure(
      input.kind === 'preview' ? 'preview' : 'converting',
      input.reason,
    );
  }
}

let sharedDocumentMetrics: DocumentMetrics | undefined;

/** Production workers share one instrument set; constructing several
 * DocumentMetrics instances against the same OTel meter would recreate the
 * same instruments in every processor. Tests still inject a fake meter
 * through the constructor. */
export function getDocumentMetrics(): DocumentMetrics {
  sharedDocumentMetrics ??= new DocumentMetrics();
  return sharedDocumentMetrics;
}
