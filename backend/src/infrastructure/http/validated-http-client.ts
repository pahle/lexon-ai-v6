// The validated outbound HTTP client (F11 spec S2, LEX-ARC-001 §5.1). Every
// outbound connection: http(s) only, no userinfo, default ports only, DNS
// resolved once and pinned through the lookup seam (anti-rebinding), full
// re-validation on every manually-followed redirect hop, cross-origin header
// stripping, connect/read timeouts, mid-stream size caps, typed errors only.
// NOTHING is ever logged here — callers receive typed errors (K3 discipline).

import { Resolver } from 'node:dns/promises';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { request as httpRequest } from 'node:http';
import type { LookupFunction } from 'node:net';
import { classifyIp, parseIp } from './ip-blocklist.js';

export type ValidatedHttpErrorKind =
  | 'invalid_url'
  | 'blocked_host'
  | 'dns_failure'
  | 'connect_timeout'
  | 'read_timeout'
  | 'too_large'
  | 'redirect_loop'
  | 'too_many_redirects'
  | 'blocked_redirect'
  | 'tls_failure'
  | 'upstream_error';

export interface ValidatedHttpError {
  readonly kind: ValidatedHttpErrorKind;
  readonly upstreamStatus?: number;
}

export interface ValidatedHttpResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Uint8Array;
  // The final post-redirect URL — allowlist extensions key off this, never
  // off intermediate hops.
  readonly finalUrl: string;
  readonly redirects: number;
}

export type ValidatedHttpResult =
  | { readonly ok: true; readonly response: ValidatedHttpResponse }
  | { readonly ok: false; readonly error: ValidatedHttpError };

export interface ValidatedHttpRequest {
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array | string;
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
  readonly maxRedirects?: number;
}

// Dependency seams for tests: the resolver is injectable so rebinding
// sequences can be simulated; the transport is injectable so validation logic
// can be exercised against loopback fixtures without any policy escape hatch.
export interface ValidatedHttpDeps {
  readonly allowLiteralIp?: boolean;
  readonly resolveAll?: (hostname: string) => Promise<readonly string[]>;
  readonly transport?: (
    options: RequestOptions,
    body: Uint8Array | undefined,
  ) => Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    stream: AsyncIterable<Uint8Array>;
  }>;
}

const DEFAULT_MAX_REDIRECTS = 3;
const CONNECT_TIMEOUT_MS = 5_000;

function fail(kind: ValidatedHttpErrorKind, upstreamStatus?: number) {
  return {
    ok: false as const,
    error: upstreamStatus === undefined ? { kind } : { kind, upstreamStatus },
  };
}

export interface ParsedTarget {
  readonly protocol: 'http:' | 'https:';
  readonly hostname: string;
  readonly port: number;
  readonly path: string;
  readonly literalIp: boolean;
}

// Validates URL shape: http(s) only, no userinfo, default ports only. Literal
// IP hosts are flagged — the caller decides whether to permit them (the
// webresearch surface rejects them wholesale; validated-and-public literals
// may be opted into by future consumers).
export function parseTarget(rawUrl: string): ParsedTarget | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const isDefaultPort =
    url.port === '' ||
    (url.protocol === 'http:' && url.port === '80') ||
    (url.protocol === 'https:' && url.port === '443');
  if (!isDefaultPort) return null;
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  // WHATWG parsing normalizes every IPv4 notation (decimal, octal, hex,
  // shortened) into canonical dotted form, and IPv6 literals arrive bracketed —
  // so canonical parsing of the normalized hostname detects every literal.
  const literalIp = parseIp(hostname) !== null;
  const port =
    url.port === '' ? (url.protocol === 'http:' ? 80 : 443) : Number(url.port);
  return {
    protocol: url.protocol as 'http:' | 'https:',
    hostname,
    port,
    path: `${url.pathname}${url.search}`,
    literalIp,
  };
}

async function resolveAndValidate(
  target: ParsedTarget,
  deps: ValidatedHttpDeps,
): Promise<{ addresses: readonly string[] } | ValidatedHttpError> {
  // Literal IPs are rejected by policy (spec S2: DNS names only on the
  // webresearch surface) unless the consumer explicitly opts in — in which
  // case they skip DNS but pass the same matrix.
  if (target.literalIp) {
    if (!deps.allowLiteralIp) return { kind: 'blocked_host' };
    return classifyIp(target.hostname) === 'public'
      ? { addresses: [target.hostname] }
      : { kind: 'blocked_host' };
  }
  // DNS hostnames only: reject anything that is not a plausible DNS name.
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(target.hostname))
    return { kind: 'invalid_url' };
  let addresses: readonly string[];
  try {
    addresses = await (deps.resolveAll
      ? deps.resolveAll(target.hostname)
      : resolveAll(target.hostname));
  } catch {
    return { kind: 'dns_failure' };
  }
  if (addresses.length === 0) return { kind: 'dns_failure' };
  // Fail closed if ANY resolved address is blocked or unparseable — never
  // cherry-pick the one good address out of a poisoned set.
  for (const address of addresses) {
    if (classifyIp(address) !== 'public') return { kind: 'blocked_host' };
  }
  return { addresses };
}

async function resolveAll(hostname: string): Promise<readonly string[]> {
  const resolver = new Resolver();
  const [v4, v6] = await Promise.all([
    resolver.resolve4(hostname).catch(() => [] as string[]),
    resolver.resolve6(hostname).catch(() => [] as string[]),
  ]);
  return [...v4, ...v6];
}

// Builds the pinned lookup: the hostname always resolves to the validated
// addresses regardless of what DNS would say now — the rebinding defense.
function pinnedLookup(addresses: readonly string[]): LookupFunction {
  return (hostname, options, callback) => {
    const family =
      typeof options === 'number' ? options : (options?.family ?? 0);
    const first = addresses[0]!;
    if (family === 6) {
      const v6 = addresses.find((address) => address.includes(':'));
      if (v6) return callback(null, v6, 6);
    }
    if (family === 4 || !first.includes(':')) return callback(null, first, 4);
    callback(null, first, 6);
  };
}

async function defaultTransport(
  options: RequestOptions,
  body: Uint8Array | undefined,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  stream: AsyncIterable<Uint8Array>;
}> {
  const requestFn = options.protocol === 'http:' ? httpRequest : httpsRequest;
  return new Promise((resolvePromise, rejectPromise) => {
    const req = requestFn(options, (res) => {
      resolvePromise({
        status: res.statusCode ?? 0,
        headers: res.headers as Record<string, string | string[] | undefined>,
        stream: res as unknown as AsyncIterable<Uint8Array>,
      });
    });
    req.on('error', rejectPromise);
    if (body) req.write(body);
    req.end();
  });
}

// Headers never forwarded across origins on redirect: anything credential or
// identity-shaped. Everything else the caller set is preserved.
const CROSS_ORIGIN_STRIP = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'cookie',
]);

class DeadlineExceeded extends Error {}

function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(
      () => rejectPromise(new DeadlineExceeded()),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (error) => {
        clearTimeout(timer);
        rejectPromise(error);
      },
    );
  });
}

export async function validatedFetch(
  input: ValidatedHttpRequest,
  deps: ValidatedHttpDeps = {},
): Promise<ValidatedHttpResult> {
  const maxRedirects = input.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const seenHops = new Set<string>();
  let currentUrl = input.url;
  let headers = { ...(input.headers ?? {}) };
  let redirects = 0;

  for (;;) {
    const target = parseTarget(currentUrl);
    if (!target) return fail('invalid_url');
    const resolution = await resolveAndValidate(target, deps);
    if (!('addresses' in resolution)) return fail(resolution.kind);
    const hopKey = `${target.hostname}${target.path}`;
    if (seenHops.has(hopKey)) return fail('redirect_loop');
    seenHops.add(hopKey);

    const transport = deps.transport ?? defaultTransport;
    const lookup = pinnedLookup(resolution.addresses);
    const options: RequestOptions = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: target.path,
      method: input.method ?? 'GET',
      headers,
      lookup: lookup as RequestOptions['lookup'],
      timeout: Math.min(CONNECT_TIMEOUT_MS, input.timeoutMs),
    };

    const requestBody =
      input.body === undefined
        ? undefined
        : typeof input.body === 'string'
          ? new TextEncoder().encode(input.body)
          : input.body;
    let wire: Awaited<ReturnType<typeof defaultTransport>>;
    try {
      wire = await withDeadline(
        transport(options, requestBody),
        input.timeoutMs,
      );
    } catch (error) {
      if (error instanceof DeadlineExceeded) return fail('connect_timeout');
      return fail('upstream_error');
    }

    // Redirect handling: manual, re-validated, bounded.
    if (
      wire.status >= 300 &&
      wire.status < 400 &&
      typeof wire.headers.location === 'string'
    ) {
      // Drain the response body without retaining it.
      for await (const chunk of wire.stream) void chunk;
      redirects += 1;
      if (redirects > maxRedirects) return fail('too_many_redirects');
      const location = wire.headers.location;
      const next = new URL(location, currentUrl).toString();
      const nextTarget = parseTarget(next);
      if (!nextTarget) return fail('blocked_redirect');
      const crossOrigin =
        nextTarget.hostname !== target.hostname ||
        nextTarget.port !== target.port ||
        nextTarget.protocol !== target.protocol;
      if (crossOrigin) {
        headers = Object.fromEntries(
          Object.entries(headers).filter(
            ([key]) => !CROSS_ORIGIN_STRIP.has(key.toLowerCase()),
          ),
        );
      }
      currentUrl = next;
      continue;
    }

    // Read the body with mid-stream size enforcement and a hard read
    // deadline spanning the whole stream.
    const chunks: Uint8Array[] = [];
    let total = 0;
    let tooLarge = false;
    const readAll = async () => {
      for await (const chunk of wire.stream) {
        total += chunk.byteLength;
        if (total > input.maxBodyBytes) {
          tooLarge = true;
          break;
        }
        chunks.push(chunk);
      }
    };
    try {
      await withDeadline(readAll(), input.timeoutMs);
    } catch (error) {
      if (error instanceof DeadlineExceeded) return fail('read_timeout');
      return fail('read_timeout');
    }
    if (tooLarge) return fail('too_large');
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {
      ok: true,
      response: {
        status: wire.status,
        headers: wire.headers,
        body,
        finalUrl: currentUrl,
        redirects,
      },
    };
  }
}
