// F20 task 5 (spec S6): one telemetry bootstrap for every backend runtime —
// K3-sanitized spans plus operational metrics. Unset collector URL is a
// strict zero-network no-op.
import { context, type TextMapPropagator } from '@opentelemetry/api';
import { SafeSpanExporter } from './ai-telemetry.js';

const noPropagation: TextMapPropagator = {
  inject() {},
  extract: () => context.active(),
  fields: () => [],
};

// Both the bare collector base URL (http://otel-collector:4318) and the
// legacy full traces path (http://otel-collector:4318/v1/traces, used by the
// original startAiTelemetry callers) must keep working.
export function telemetrySignalUrl(base: string, signal: 'traces' | 'metrics') {
  const url = new URL(base);
  if (url.pathname.endsWith(`/v1/${signal}`)) return url.toString();
  if (url.pathname.startsWith('/v1/'))
    return new URL(`/v1/${signal}`, url).toString();
  return new URL(`/v1/${signal}`, url).toString();
}

export async function startRuntimeTelemetry(options: {
  readonly collectorUrl?: string;
  readonly serviceName: string;
  readonly metricExportIntervalMs?: number;
}): Promise<{ close(): Promise<void> }> {
  if (!options.collectorUrl) return { close: async () => undefined };
  const collector = new URL(options.collectorUrl);
  if (!['http:', 'https:'].includes(collector.protocol))
    throw new Error('Invalid telemetry collector URL');

  const [
    { NodeSDK },
    { OTLPTraceExporter },
    { PeriodicExportingMetricReader },
    { OTLPMetricExporter },
  ] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
    import('@opentelemetry/sdk-metrics'),
    import('@opentelemetry/exporter-metrics-otlp-http'),
  ]);
  const exporter = new SafeSpanExporter(
    new OTLPTraceExporter({
      url: telemetrySignalUrl(options.collectorUrl, 'traces'),
    }),
    options.serviceName,
  );
  const metricReader = new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter({
      url: telemetrySignalUrl(options.collectorUrl, 'metrics'),
    }),
    exportIntervalMillis: options.metricExportIntervalMs ?? 15000,
  });
  const sdk = new NodeSDK({
    autoDetectResources: false,
    serviceName: options.serviceName,
    traceExporter: exporter,
    logRecordProcessors: [],
    metricReaders: [metricReader],
    instrumentations: [],
    textMapPropagator: noPropagation,
  });
  sdk.start();
  return { close: () => sdk.shutdown() };
}
