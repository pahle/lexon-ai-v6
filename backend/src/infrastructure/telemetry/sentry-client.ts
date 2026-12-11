// F20 task 6 (spec S7, Approach D1): minimal K3-scrubbed Sentry Envelope v7
// client. Zero-network no-op unless both dsn and relayUrl are configured;
// every captured error is scrubbed to a strict allowlist BEFORE it can
// leave the process — no messages, locals, breadcrumbs, request, or user
// data ever survive scrubbing.
import { randomUUID } from 'node:crypto';

const SAFE_TAG_KEYS = [
  'runtime',
  'service',
  'safeCode',
  'queue',
  'stage',
] as const;
const SAFE_TAG_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/;

export interface ScrubbedSentryEvent {
  event_id: string;
  timestamp: number;
  level: 'error' | 'warning' | 'info';
  platform: string;
  environment?: string;
  release?: string;
  tags: Record<string, string>;
  exception?: {
    values: { type: string; value: string }[];
  };
}

// Only exception TYPE (class name) and a safe enum code survive — never the
// free-text error message, which may carry K1 fragments.
export function scrubSentryEvent(event: {
  error?: unknown;
  level?: 'error' | 'warning' | 'info';
  environment?: string | undefined;
  release?: string | undefined;
  tags?: Record<string, string> | undefined;
  safeCode?: string | undefined;
  runtime: string;
}): ScrubbedSentryEvent {
  const tags: Record<string, string> = { runtime: event.runtime };
  for (const key of SAFE_TAG_KEYS) {
    const value = event.tags?.[key];
    if (typeof value === 'string' && SAFE_TAG_PATTERN.test(value))
      tags[key] = value;
  }
  const scrubbed: ScrubbedSentryEvent = {
    event_id: randomUUID().replace(/-/g, ''),
    timestamp: Date.now() / 1000,
    level: event.level ?? 'error',
    platform: 'node',
    tags,
  };
  if (event.environment) scrubbed.environment = event.environment;
  if (event.release) scrubbed.release = event.release;
  if (event.error !== undefined) {
    const type =
      event.error instanceof Error
        ? event.error.constructor.name || 'Error'
        : 'NonError';
    scrubbed.exception = {
      values: [{ type, value: event.safeCode ?? 'error' }],
    };
  }
  return scrubbed;
}

export function buildSentryEnvelope(
  dsn: string,
  event: ScrubbedSentryEvent,
): string {
  const header = JSON.stringify({
    dsn,
    event_id: event.event_id,
    sent_at: new Date().toISOString(),
  });
  const itemHeader = JSON.stringify({
    type: 'event',
    content_type: 'application/json',
  });
  return `${header}\n${itemHeader}\n${JSON.stringify(event)}\n`;
}

export interface SentryClient {
  captureError(
    error: unknown,
    context?: { safeCode?: string; tags?: Record<string, string> },
  ): void;
  readonly enabled: boolean;
}

export function createSentryClient(options: {
  dsn?: string;
  relayUrl?: string;
  runtime: string;
  environment?: string;
  release?: string;
  beforeSend?: (event: ScrubbedSentryEvent) => ScrubbedSentryEvent | null;
}): SentryClient {
  if (!options.dsn || !options.relayUrl) {
    return { enabled: false, captureError: () => undefined };
  }
  let projectId: string;
  try {
    const dsnUrl = new URL(options.dsn);
    projectId = dsnUrl.pathname.replace(/^\//, '');
  } catch {
    return { enabled: false, captureError: () => undefined };
  }
  const upstreamUrl = new URL(
    `/api/${projectId}/envelope/`,
    options.relayUrl,
  ).toString();
  return {
    enabled: true,
    captureError(error, context) {
      try {
        let event = scrubSentryEvent({
          error,
          environment: options.environment,
          release: options.release,
          tags: context?.tags,
          safeCode: context?.safeCode,
          runtime: options.runtime,
        });
        if (options.beforeSend) {
          const result = options.beforeSend(event);
          if (!result) return;
          event = result;
        }
        const envelope = buildSentryEnvelope(options.dsn!, event);
        void fetch(upstreamUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope' },
          body: envelope,
          signal: AbortSignal.timeout(3000),
        }).catch(() => undefined);
      } catch {
        // Telemetry must never throw into business logic.
      }
    },
  };
}

// Process-level wiring for the four entrypoints: fatal errors are reported
// through the scrubbed client. Zero-network no-op unless both the DSN and
// relay URL are configured, so dev/CI never dial out.
export function startSentryReporting(options: {
  dsn?: string;
  relayUrl?: string;
  runtime: string;
}): { close(): void; client: SentryClient } {
  const client = createSentryClient(options);
  if (!client.enabled) return { close: () => undefined, client };
  const onUncaught = (error: Error) =>
    client.captureError(error, { safeCode: 'uncaught_exception' });
  const onUnhandled = (reason: unknown) =>
    client.captureError(reason, { safeCode: 'unhandled_rejection' });
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUnhandled);
  return {
    client,
    close() {
      process.removeListener('uncaughtException', onUncaught);
      process.removeListener('unhandledRejection', onUnhandled);
    },
  };
}
