// F20 task 5 (spec S6): Next.js server instrumentation. Strictly web-standard
// APIs — zero node:* builtins, zero new dependencies — because the frontend
// boundary rule forbids Node imports here. Everything is a no-op unless the
// operator opted in with LEXON_OTEL_COLLECTOR_URL, and the payloads are
// K3-only by construction: no query strings, no headers, no cookies, no
// error messages ever leave the process.
interface TelemetrySink {
  readonly collectorUrl?: string;
}

function readSink(env: Record<string, string | undefined>): TelemetrySink {
  const raw = env.LEXON_OTEL_COLLECTOR_URL;
  if (!raw) return {};
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return {};
    return { collectorUrl: url.origin + url.pathname.replace(/\/$/, '') };
  } catch {
    return {};
  }
}

// K3-only OTLP/HTTP JSON envelope. `route` is the matched route pattern
// (never the concrete URL), so document names, chat ids in practice are
// UUID-shaped, and query strings never appear.
export function buildK3TracePayload(options: {
  method: string;
  route: string;
  statusCode: number;
  startedAtUnixNano: bigint;
  endedAtUnixNano: bigint;
}): Record<string, unknown> {
  const hex = (bytes: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'lexon-frontend' } },
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: hex(16),
                spanId: hex(8),
                name: 'http.request',
                kind: 2,
                startTimeUnixNano: options.startedAtUnixNano.toString(),
                endTimeUnixNano: options.endedAtUnixNano.toString(),
                attributes: [
                  {
                    key: 'http.request.method',
                    value: { stringValue: options.method },
                  },
                  {
                    key: 'http.route',
                    value: { stringValue: options.route },
                  },
                  {
                    key: 'http.response.status_code',
                    value: { intValue: options.statusCode },
                  },
                ],
                status: { code: options.statusCode < 500 ? 1 : 2, message: '' },
                events: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

export async function postK3Trace(
  sink: TelemetrySink,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!sink.collectorUrl) return;
  const base = sink.collectorUrl.endsWith('/v1/traces')
    ? sink.collectorUrl
    : `${sink.collectorUrl}/v1/traces`;
  try {
    await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Telemetry must never break request handling.
  }
}

export function register(): void {
  // Deliberately no global side effects beyond readiness: request-time
  // reporting happens in onRequestError, and metric emission is handled
  // backend-side. The guard keeps edge/browser bundles clean.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  readSink(process.env);
}

export async function onRequestError(
  error: unknown,
  request: {
    method: string;
    path: string;
  },
  context: {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
  },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const sink = readSink(process.env);
  if (!sink.collectorUrl) return;
  // The route PATTERN is a K3 dimension; the concrete path and every error
  // detail are K1/K2 and are never read into the payload.
  const route =
    typeof context.routePath === 'string' && context.routePath
      ? context.routePath
      : '(unmatched)';
  const now = BigInt(Date.now()) * 1000000n;
  await postK3Trace(
    sink,
    buildK3TracePayload({
      method: typeof request.method === 'string' ? request.method : 'GET',
      route,
      statusCode: 500,
      startedAtUnixNano: now,
      endedAtUnixNano: now,
    }),
  );
}
