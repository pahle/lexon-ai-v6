import { z } from 'zod';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

/**
 * F11 — the user feature-settings REST surface (spec S10):
 * `GET/PUT /api/user-settings/features/web_research` answering
 * `{enabled, available}`. Default OFF; `available` reflects deployment
 * configuration — when false the settings dialog hides the section and
 * enabling is refused server-side with 409.
 */
export const FeatureStateSchema = z.strictObject({
  enabled: z.boolean(),
  available: z.boolean(),
});
export type FeatureState = z.infer<typeof FeatureStateSchema>;

export interface FeaturesClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

export interface FeaturesApi {
  webResearch(): Promise<FeatureState>;
  setWebResearch(enabled: boolean): Promise<FeatureState>;
}

export function createFeaturesClient(
  options: FeaturesClientOptions,
): FeaturesApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Features API must use the same origin');
  const base = options.baseUrl.replace(/\/$/, '');
  const path = '/user-settings/features/web_research';

  async function call<T>(
    schema: z.ZodType<T>,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      { fetch: options.fetch, method, body },
      () => new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
    );
    if (notifyIdentityFallbackHint(response))
      throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
    if (!response.ok) throw await chatClientError(response);
    return parseJsonResponse(
      response,
      schema,
      () => new ChatClientError('AI_INTERNAL', 503),
    );
  }

  return {
    webResearch: () => call(FeatureStateSchema),
    setWebResearch: (enabled) => call(FeatureStateSchema, 'PUT', { enabled }),
  };
}
