import {
  addinRuntimeConfigSchema,
  type AddinRuntimeConfig,
} from '@lexon/contracts';

/**
 * Parses the deployment runtime-config.json payload. Fails closed: anything
 * other than the exact shared contract is a hard error before authentication
 * or API use (spec §4.1).
 */
export function parseRuntimeConfig(payload: unknown): AddinRuntimeConfig {
  const result = addinRuntimeConfigSchema.safeParse(payload);
  if (!result.success) {
    throw new Error(
      `Lexon runtime-config.json is invalid: ${result.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`)
        .join('; ')}`,
    );
  }
  return result.data;
}

/**
 * The add-in trusts only its own origin, derived from window.location.origin
 * by the caller — never a client-supplied value.
 */
export function runtimeConfigUrl(ownOrigin: string): string {
  return `${ownOrigin}/runtime-config.json`;
}

/**
 * Loads and validates the bootstrap configuration with explicit no-store
 * semantics so a stale deployment fact can never be resurrected from cache.
 */
export async function loadRuntimeConfig(
  ownOrigin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AddinRuntimeConfig> {
  const response = await fetchImpl(runtimeConfigUrl(ownOrigin), {
    cache: 'no-store',
    credentials: 'omit',
  });
  if (!response.ok) {
    throw new Error(
      `Lexon runtime-config.json unavailable (${response.status})`,
    );
  }
  return parseRuntimeConfig(await response.json());
}
