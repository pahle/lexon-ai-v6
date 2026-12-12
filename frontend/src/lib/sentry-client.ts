// F20 task 6 (spec S7, Approach D1): minimal browser K3-scrubbed Sentry
// envelope client. Enabled only when NEXT_PUBLIC_SENTRY_DSN is set; posts
// strictly scrubbed envelopes through the same-origin tunnel with
// credentials: 'omit' — no cookies ever ride along. Zero node:* imports,
// zero UI/DOM changes.
const SAFE_TAG_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/;
const SAFE_TAG_KEYS = ['runtime', 'service', 'safeCode', 'release'] as const;

export interface BrowserSentryEvent {
  event_id: string;
  timestamp: number;
  level: 'error' | 'warning' | 'info';
  platform: string;
  tags: Record<string, string>;
  exception?: { values: { type: string; value: string }[] };
}

export function scrubBrowserEvent(input: {
  error?: unknown;
  level?: 'error' | 'warning' | 'info';
  tags?: Record<string, string> | undefined;
  safeCode?: string | undefined;
}): BrowserSentryEvent {
  const tags: Record<string, string> = { runtime: 'frontend' };
  for (const key of SAFE_TAG_KEYS) {
    const value = input.tags?.[key];
    if (typeof value === 'string' && SAFE_TAG_PATTERN.test(value))
      tags[key] = value;
  }
  const event: BrowserSentryEvent = {
    event_id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`,
    timestamp: Date.now() / 1000,
    level: input.level ?? 'error',
    platform: 'javascript',
    tags,
  };
  if (input.error !== undefined) {
    const type =
      input.error instanceof Error
        ? input.error.constructor.name || 'Error'
        : 'NonError';
    event.exception = {
      values: [{ type, value: input.safeCode ?? 'error' }],
    };
  }
  return event;
}

export function buildBrowserEnvelope(
  dsn: string,
  event: BrowserSentryEvent,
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

export interface BrowserSentryClient {
  readonly enabled: boolean;
  captureError(error: unknown, context?: { safeCode?: string }): void;
}

export function createBrowserSentryClient(options: {
  dsn?: string;
  tunnelPath?: string;
  beforeSend?: (event: BrowserSentryEvent) => BrowserSentryEvent | null;
}): BrowserSentryClient {
  const dsn = options.dsn;
  if (!dsn) return { enabled: false, captureError: () => undefined };
  const tunnelPath = options.tunnelPath ?? '/api/telemetry/sentry-tunnel';
  return {
    enabled: true,
    captureError(error, context) {
      try {
        let event = scrubBrowserEvent({ error, safeCode: context?.safeCode });
        if (options.beforeSend) {
          const result = options.beforeSend(event);
          if (!result) return;
          event = result;
        }
        void fetch(tunnelPath, {
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope' },
          body: buildBrowserEnvelope(dsn, event),
          credentials: 'omit',
          signal: AbortSignal.timeout(3000),
        }).catch(() => undefined);
      } catch {
        // Telemetry must never throw into the app.
      }
    },
  };
}
