// F7.1 task 14 step 4 — document enrichment metrics. The contract is a
// small OTel instrument family with fixed low-cardinality labels only:
// kind/reason. Organization, document, user, object key, file name, and free
// text are all forbidden label values by construction.
import { describe, expect, it } from 'vitest';

interface RecordedCall {
  value: number;
  attributes?: Record<string, string> | undefined;
}

function fakeMeter() {
  const instruments = new Map<
    string,
    { type: 'histogram' | 'counter'; calls: RecordedCall[] }
  >();
  const instrument = (type: 'histogram' | 'counter', name: string) => {
    if (!instruments.has(name)) instruments.set(name, { type, calls: [] });
    return {
      record(value: number, attributes?: Record<string, string>) {
        instruments.get(name)!.calls.push({ value, attributes });
      },
      add(value: number, attributes?: Record<string, string>) {
        instruments.get(name)!.calls.push({ value, attributes });
      },
    };
  };
  return {
    instruments,
    meter: {
      createHistogram(name: string) {
        return instrument('histogram', name);
      },
      createCounter(name: string) {
        return instrument('counter', name);
      },
    },
  };
}

describe('document enrichment metrics', () => {
  it('exposes OCR throughput, queue wait, per-page duration, confidence distribution, and conversion duration/failures without K1 labels', async () => {
    const loaded =
      await import('../../src/modules/documents/document-metrics.js').catch(
        () => null,
      );
    expect(loaded, 'document metrics module must exist').not.toBeNull();
    if (!loaded) return;
    const { instruments, meter } = fakeMeter();
    const metrics = new loaded.DocumentMetrics(meter as never);

    metrics.recordOcrQueueWait(1250);
    metrics.recordOcrRun({
      pages: 12,
      durationMs: 30_000,
      confidences: [92, 41],
    });
    metrics.recordConversion({ kind: 'doc', durationMs: 4200 });
    metrics.recordConversionFailure({
      kind: 'preview',
      reason: 'conversion_failed',
    });

    expect(instruments.get('document.ocr.queue_wait_ms')?.calls).toEqual([
      { value: 1250, attributes: undefined },
    ]);
    expect(
      instruments.get('document.ocr.pages_per_minute')?.calls[0]?.value,
    ).toBeCloseTo(24);
    expect(instruments.get('document.ocr.page_duration_ms')?.calls).toEqual([
      { value: 2500, attributes: undefined },
    ]);
    expect(
      instruments
        .get('document.ocr.confidence')
        ?.calls.map((call) => call.value),
    ).toEqual([92, 41]);
    expect(instruments.get('document.conversion.duration_ms')?.calls).toEqual([
      { value: 4200, attributes: { kind: 'doc' } },
    ]);
    expect(
      instruments.get('document.conversion.failures_total')?.calls,
    ).toEqual([
      {
        value: 1,
        attributes: { kind: 'preview', reason: 'conversion_failed' },
      },
    ]);

    for (const [name, instrument] of instruments) {
      expect(name).not.toMatch(/org|document_id|user|object|file|key/i);
      for (const call of instrument.calls) {
        for (const [key, value] of Object.entries(call.attributes ?? {})) {
          expect(['kind', 'reason']).toContain(key);
          expect(value).not.toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
          );
          expect(value).not.toContain('/');
          expect(value).not.toContain('.pdf');
        }
      }
    }
  });
});
