import { describe, expect, it } from 'vitest';
import {
  assertOpenRouterEndpointCatalogHasRoute,
  preflightOpenRouterPinnedRoute,
} from '../helpers/openrouter-route-preflight.js';

function catalog(tags: readonly string[]) {
  return {
    data: {
      endpoints: tags.map((tag) => ({ tag, status: 0 })),
    },
  };
}

describe('OpenRouter pinned-route preflight', () => {
  it('accepts an exact endpoint tag', () => {
    expect(() =>
      assertOpenRouterEndpointCatalogHasRoute(
        catalog(['openai', 'azure/us']),
        'azure/us',
      ),
    ).not.toThrow();
  });

  it('does not treat a base provider as a missing regional endpoint', () => {
    expect(() =>
      assertOpenRouterEndpointCatalogHasRoute(catalog(['azure']), 'azure/us'),
    ).toThrow('Pinned OpenRouter provider route unavailable');
  });

  it('fails closed for a malformed endpoint catalog', () => {
    expect(() =>
      assertOpenRouterEndpointCatalogHasRoute({ data: {} }, 'azure/us'),
    ).toThrow('OpenRouter endpoint preflight malformed');
  });

  it('queries the public model endpoint catalog and fails closed on transport errors', async () => {
    let requestedUrl: string | undefined;
    await expect(
      preflightOpenRouterPinnedRoute({
        modelId: 'openai/gpt-6-luna',
        provider: 'azure/us',
        fetchImplementation: async (url) => {
          requestedUrl = url;
          return {
            ok: false,
            json: async () => {
              throw new Error('unreachable');
            },
          };
        },
      }),
    ).rejects.toThrow('OpenRouter endpoint preflight unavailable');
    expect(requestedUrl).toBe(
      'https://openrouter.ai/api/v1/models/openai/gpt-6-luna/endpoints',
    );
  });
});
