export interface OpenRouterPreflightResponse {
  readonly ok: boolean;
  json(): Promise<unknown>;
}

export type OpenRouterPreflightFetch = (
  url: string,
) => Promise<OpenRouterPreflightResponse>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertOpenRouterEndpointCatalogHasRoute(
  payload: unknown,
  provider: string,
): void {
  const data = isRecord(payload) ? payload.data : undefined;
  const endpoints = isRecord(data) ? data.endpoints : undefined;
  if (!Array.isArray(endpoints))
    throw new Error('OpenRouter endpoint preflight malformed');
  const available = endpoints.some(
    (endpoint) => isRecord(endpoint) && endpoint.tag === provider,
  );
  if (!available)
    throw new Error(
      `Pinned OpenRouter provider route unavailable: ${provider}`,
    );
}

export async function preflightOpenRouterPinnedRoute(options: {
  readonly modelId: string;
  readonly provider: string;
  readonly fetchImplementation?: OpenRouterPreflightFetch;
}): Promise<void> {
  const fetchImplementation =
    options.fetchImplementation ??
    ((url: string) =>
      fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      }));
  let response: OpenRouterPreflightResponse;
  try {
    response = await fetchImplementation(
      `https://openrouter.ai/api/v1/models/${options.modelId}/endpoints`,
    );
  } catch (error) {
    throw new Error('OpenRouter endpoint preflight unavailable', {
      cause: error,
    });
  }
  if (!response.ok)
    throw new Error('OpenRouter endpoint preflight unavailable');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new Error('OpenRouter endpoint preflight malformed', {
      cause: error,
    });
  }
  assertOpenRouterEndpointCatalogHasRoute(payload, options.provider);
}
