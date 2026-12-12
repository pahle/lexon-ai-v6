import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { OpenRouterGenerationClient } from '../../src/infrastructure/ai/index.js';

describe('OpenRouter generation metadata client', () => {
  it('uses only the metadata generation endpoint and maps exact decimal cost', async () => {
    const urls: string[] = [];
    const client = new OpenRouterGenerationClient('secret', (async (url) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify({
          data: {
            id: 'gen-1',
            total_cost: 0.000001,
            tokens_prompt: 10,
            tokens_completion: 2,
            native_tokens_cached: 3,
            native_tokens_reasoning: 1,
            provider_name: 'anthropic',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch);
    const result = await client.fetchMetadata('gen-1');
    expect(urls[0]).toContain('/api/v1/generation?id=gen-1');
    expect(urls[0]).not.toContain('generation/content');
    expect(result?.totalCost).toBe('0.000001');
  });
  it('rejects malformed provider payloads fail-closed', async () => {
    const client = new OpenRouterGenerationClient(
      'secret',
      (async () =>
        new Response(
          JSON.stringify({ data: { id: 'gen-1', total_cost: -1 } }),
          {
            status: 200,
          },
        )) as typeof fetch,
    );
    await expect(client.fetchMetadata('gen-1')).rejects.toBeInstanceOf(
      z.ZodError,
    );
  });
});
