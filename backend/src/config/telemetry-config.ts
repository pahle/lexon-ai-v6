// F20 task 5 (spec S6/S7): telemetry runtime configuration. All telemetry
// env vars are read exclusively here so the no-raw-env boundary holds.
import { z } from 'zod';
import { RuntimeConfigurationError } from './configuration-error.js';

const blankMeansUnset = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    schema.optional(),
  );

const httpUrl = z
  .url()
  .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), {
    message: 'telemetry urls must be http or https',
  });

function boundedInt(
  fallback: number,
  minimum: number,
  maximum: number,
): z.ZodType<number> {
  return z.coerce
    .number()
    .int()
    .min(minimum)
    .max(maximum)
    .default(fallback) as unknown as z.ZodType<number>;
}

export interface SentryTunnelDsn {
  host: string;
  projectId: string;
  publicKey: string;
}

export interface TelemetryConfig {
  metricExportIntervalMs: number;
  valkeyMemorySampleIntervalMs: number;
  sentryRelayUrl?: string;
  sentryDsn?: string;
  sentryTunnelAllowedDsns: SentryTunnelDsn[];
  sentryTunnelMaxBodyBytes: number;
  sentryTunnelTimeoutMs: number;
  sentryTunnelRateLimitPoints: number;
  sentryTunnelRateLimitDurationS: number;
}

export function parseSentryTunnelDsns(
  raw: string | undefined,
): SentryTunnelDsn[] {
  if (!raw || raw.trim() === '') return [];
  return raw.split(',').map((entry) => {
    try {
      const url = new URL(entry.trim());
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('');
      const publicKey = decodeURIComponent(url.username);
      const projectId = url.pathname.replace(/^\//, '');
      if (!publicKey || !/^\d+$/.test(projectId)) throw new Error('');
      if (url.search || url.hash || url.password) throw new Error('');
      return { host: url.host, projectId, publicKey };
    } catch {
      throw new RuntimeConfigurationError(['SENTRY_TUNNEL_ALLOWED_DSNS']);
    }
  });
}

export function readTelemetryConfig(
  env: Record<string, string | undefined>,
): TelemetryConfig {
  const schema = z.object({
    LEXON_OTEL_METRIC_EXPORT_INTERVAL_MS: boundedInt(15000, 500, 300000),
    VALKEY_MEMORY_SAMPLE_INTERVAL_MS: boundedInt(30000, 1000, 300000),
    SENTRY_RELAY_URL: blankMeansUnset(httpUrl),
    SENTRY_DSN: blankMeansUnset(httpUrl),
    SENTRY_TUNNEL_MAX_BODY_BYTES: boundedInt(262144, 1, 262144),
    SENTRY_TUNNEL_TIMEOUT_MS: boundedInt(5000, 1, 30000),
    SENTRY_TUNNEL_RATE_LIMIT_POINTS: boundedInt(60, 1, 100000),
    SENTRY_TUNNEL_RATE_LIMIT_DURATION_S: boundedInt(60, 1, 86400),
  });
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
    ];
    throw new RuntimeConfigurationError(fields);
  }
  const values = result.data;
  return {
    metricExportIntervalMs: values.LEXON_OTEL_METRIC_EXPORT_INTERVAL_MS,
    valkeyMemorySampleIntervalMs: values.VALKEY_MEMORY_SAMPLE_INTERVAL_MS,
    ...(values.SENTRY_RELAY_URL
      ? { sentryRelayUrl: values.SENTRY_RELAY_URL }
      : {}),
    ...(values.SENTRY_DSN ? { sentryDsn: values.SENTRY_DSN } : {}),
    sentryTunnelAllowedDsns: parseSentryTunnelDsns(
      env.SENTRY_TUNNEL_ALLOWED_DSNS,
    ),
    sentryTunnelMaxBodyBytes: values.SENTRY_TUNNEL_MAX_BODY_BYTES,
    sentryTunnelTimeoutMs: values.SENTRY_TUNNEL_TIMEOUT_MS,
    sentryTunnelRateLimitPoints: values.SENTRY_TUNNEL_RATE_LIMIT_POINTS,
    sentryTunnelRateLimitDurationS: values.SENTRY_TUNNEL_RATE_LIMIT_DURATION_S,
  };
}
