import { describe, expect, it, vi } from 'vitest';
import { OpenRouterGenerationClient } from '../../src/infrastructure/ai/index.js';

function metadataResponse(totalCost: string, extra = '') {
  return new Response(
    `{"data":{"id":"gen-1","total_cost":${totalCost},"tokens_prompt":12,"tokens_completion":7,"native_tokens_cached":2,"native_tokens_reasoning":3,"provider_name":"openai"${extra}}}`,
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('OpenRouter generation metadata client', () => {
  it('uses only the metadata endpoint and preserves the exact serialized decimal cost', async () => {
    const fetchMock = vi.fn(async () => metadataResponse('0.0000000000000100'));
    const client = new OpenRouterGenerationClient('secret-key', fetchMock);
    await expect(client.fetchMetadata('gen-1')).resolves.toMatchObject({
      id: 'gen-1',
      totalCost: '0.0000000000000100',
      inputTokens: 12,
      outputTokens: 7,
      cachedInputTokens: 2,
      reasoningOutputTokens: 3,
      provider: 'openai',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://openrouter.ai/api/v1/generation?id=gen-1');
    expect(url).not.toContain('/generation/content');
    expect(init.headers).toMatchObject({ authorization: 'Bearer secret-key' });
  });

  it('rejects metadata for a different generation id', async () => {
    const client = new OpenRouterGenerationClient(
      'secret-key',
      vi.fn(async () => metadataResponse('0.01')),
    );
    await expect(client.fetchMetadata('gen-requested')).rejects.toThrow(
      'generation id mismatch',
    );
  });

  it('returns null for a missing generation and rejects malformed costs', async () => {
    const missing = new OpenRouterGenerationClient(
      'secret-key',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    await expect(missing.fetchMetadata('gen-missing')).resolves.toBeNull();
    const malformed = new OpenRouterGenerationClient(
      'secret-key',
      vi.fn(async () => metadataResponse('1e-7')),
    );
    await expect(malformed.fetchMetadata('gen-1')).rejects.toThrow(
      'Invalid generation cost',
    );
  });
});
