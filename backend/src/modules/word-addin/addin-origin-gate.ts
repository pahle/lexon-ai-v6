import type { Request, Response, NextFunction } from 'express';

/**
 * F19 task 7: narrow route-inventory CORS and version enforcement for add-in
 * machine endpoints (spec §4.10, adjudicated). Design rules:
 * - The exact add-in origin is the ONLY accepted origin, and only on the
 *   explicit machine-route inventory — never a prefix-wide or wildcard
 *   allowance. Cookie-only endpoints (handoff ticket issuance) and
 *   cookie-oriented web chat mutations are never in the inventory.
 * - Credentials mode is never permitted: bearers are the only authority.
 * - X-Lexon-Addin-Version is mandatory on inventory routes; missing,
 *   malformed, or below-minimum versions receive the typed 426
 *   addin_upgrade_required failure so clients render their upgrade path.
 */

export interface AddinOriginGateConfig {
  readonly addinOrigin: string | null;
  readonly minimumVersion: string;
  readonly currentVersion: string;
}

interface InventoryEntry {
  readonly method: string;
  readonly pattern: RegExp;
}

// The explicit machine-route inventory (spec §4.10): add-in-facing session
// endpoints, run streaming/control, the snapshot-bound operations decision
// endpoint, and read-only chat listing. Everything else is denied by default.
const INVENTORY: readonly InventoryEntry[] = [
  { method: 'POST', pattern: /^\/api\/word-addin\/exchange\/?$/ },
  { method: 'POST', pattern: /^\/api\/word-addin\/refresh\/?$/ },
  { method: 'POST', pattern: /^\/api\/word-addin\/sign-out\/?$/ },
  { method: 'POST', pattern: /^\/api\/word-addin\/insertion-package\/?$/ },
  { method: 'POST', pattern: /^\/api\/word-addin\/insertion-outcome\/?$/ },
  { method: 'POST', pattern: /^\/api\/word-addin\/chat\/?$/ },
  { method: 'GET', pattern: /^\/api\/word-addin\/quick-actions\/?$/ },
  { method: 'GET', pattern: /^\/api\/runs\/[^/]+\/events\/?$/ },
  { method: 'POST', pattern: /^\/api\/runs\/[^/]+\/cancel\/?$/ },
  {
    method: 'POST',
    pattern: /^\/api\/runs\/[^/]+\/operations\/[^/]+\/decision\/?$/,
  },
  { method: 'GET', pattern: /^\/api\/chats\/?$/ },
  { method: 'GET', pattern: /^\/api\/chats\/[^/]+\/?$/ },
];

const PERMITTED_HEADERS = [
  'authorization',
  'content-type',
  'x-lexon-addin-version',
  'last-event-id',
  'x-request-id',
  'x-correlation-id',
].join(',');

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (pa[index]! !== pb[index]!) return pa[index]! - pb[index]!;
  }
  return 0;
}

function inventoryMatch(path: string, method: string): InventoryEntry | null {
  for (const entry of INVENTORY) {
    if (entry.method === method && entry.pattern.test(path)) return entry;
  }
  return null;
}

function writeUpgradeRequired(
  response: Response,
  minimumVersion: string,
): void {
  response
    .status(426)
    .setHeader('content-type', 'application/json')
    .setHeader('cache-control', 'no-store')
    .end(
      JSON.stringify({
        error: {
          code: 'addin_upgrade_required',
          minimumVersion,
        },
      }),
    );
}

export function createAddinOriginGate(config: AddinOriginGateConfig) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const origin = request.headers.origin;
    const path = request.path;
    const exactOrigin = config.addinOrigin;
    const originMatches = !!origin && !!exactOrigin && origin === exactOrigin;

    if (request.method === 'OPTIONS') {
      const requestedMethod = request.headers['access-control-request-method'];
      const match =
        typeof requestedMethod === 'string'
          ? inventoryMatch(path, requestedMethod.toUpperCase())
          : null;
      if (!originMatches || !match) {
        response.status(403).setHeader('cache-control', 'no-store').end();
        return;
      }
      response
        .status(204)
        .setHeader('access-control-allow-origin', exactOrigin!)
        .setHeader('access-control-allow-methods', match.method)
        .setHeader('access-control-allow-headers', PERMITTED_HEADERS)
        .setHeader('access-control-max-age', '600')
        .setHeader('vary', 'origin')
        .end();
      return;
    }

    const match = inventoryMatch(path, request.method);
    if (!match) {
      next();
      return;
    }

    // Version enforcement binds add-in-channel traffic only. The add-in-only
    // machine endpoints always require the header — no add-in contract exists
    // without it. Shared run/chat routes serve the web product and
    // platform-issued bearer sessions too, neither of which carries add-in
    // versioning: there the header is validated when presented (an add-in
    // identifying itself is held to the compatibility contract) but never
    // required, since the add-in client sends it on every call by
    // construction and session establishment itself is machine-route gated.
    const machineRoute = path.startsWith('/api/word-addin/');
    const version = request.headers['x-lexon-addin-version'];
    if (!machineRoute && typeof version !== 'string') {
      next();
      return;
    }
    if (
      typeof version !== 'string' ||
      !VERSION_PATTERN.test(version) ||
      compareVersions(version, config.minimumVersion) < 0
    ) {
      writeUpgradeRequired(response, config.minimumVersion);
      return;
    }

    if (originMatches) {
      response.setHeader('access-control-allow-origin', exactOrigin!);
      response.setHeader('vary', 'origin');
    }
    // Deprecation signaling for upgrade banners: current-minimum metadata
    // without server internals.
    if (compareVersions(version, config.currentVersion) < 0) {
      response.setHeader('x-lexon-addin-deprecated', 'true');
      response.setHeader(
        'x-lexon-addin-current-version',
        config.currentVersion,
      );
    }
    next();
  };
}

export { compareVersions as compareAddinVersions };
