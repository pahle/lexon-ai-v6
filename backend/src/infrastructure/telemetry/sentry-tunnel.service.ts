// F20 task 6 (spec S7, Review Focus #3): pure validation logic for the
// Sentry tunnel. The upstream target is ALWAYS derived from the configured
// relay URL plus the allowlisted project id — never from the request DSN,
// so the tunnel has zero SSRF surface.
import type { SentryTunnelDsn } from '../../config/telemetry-config.js';

export type EnvelopeHeaderVerdict =
  | { ok: true; matched: SentryTunnelDsn }
  | { ok: false; status: 400 | 403; reason: string };

export function validateEnvelopeHeader(
  headerLine: string,
  allowlist: readonly SentryTunnelDsn[],
): EnvelopeHeaderVerdict {
  if (Buffer.byteLength(headerLine, 'utf8') > 8192)
    return { ok: false, status: 400, reason: 'header_too_long' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(headerLine);
  } catch {
    return { ok: false, status: 400, reason: 'invalid_header' };
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    typeof (parsed as { dsn?: unknown }).dsn !== 'string'
  )
    return { ok: false, status: 400, reason: 'missing_dsn' };
  const dsn = (parsed as { dsn: string }).dsn;
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return { ok: false, status: 400, reason: 'invalid_dsn' };
  }
  if (!['http:', 'https:'].includes(url.protocol))
    return { ok: false, status: 400, reason: 'invalid_dsn' };
  // Strict envelope DSN shape: no query, fragment, password, or anything
  // beyond a numeric project id — path traversal is a hard 400.
  if (url.search || url.hash || url.password)
    return { ok: false, status: 400, reason: 'invalid_dsn' };
  // Validate the RAW path, not url.pathname: the URL constructor
  // normalizes traversal away (`/1/../2` -> `/2`), which must stay a
  // hard 400 rather than silently becoming a valid project id.
  const rawPath = dsn
    .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
    .replace(/^[^/]*/, '')
    .split(/[?#]/)[0]!;
  if (!/^\/\d+$/.test(rawPath))
    return { ok: false, status: 400, reason: 'invalid_project' };
  const host = url.host.toLowerCase();
  const projectId = rawPath.slice(1);
  let publicKey: string;
  try {
    publicKey = decodeURIComponent(url.username);
  } catch {
    return { ok: false, status: 400, reason: 'invalid_dsn' };
  }
  if (!publicKey) return { ok: false, status: 400, reason: 'invalid_dsn' };
  const matched = allowlist.find(
    (entry) =>
      entry.host.toLowerCase() === host &&
      entry.projectId === projectId &&
      entry.publicKey === publicKey,
  );
  // Anything well-formed but not exactly allowlisted — foreign host,
  // subdomain spoof, or key mismatch — is a distinct 403.
  if (!matched) return { ok: false, status: 403, reason: 'dsn_not_allowed' };
  return { ok: true, matched };
}

export function envelopeUpstreamUrl(
  relayUrl: string,
  projectId: string,
): string {
  return new URL(`/api/${projectId}/envelope/`, relayUrl).toString();
}
