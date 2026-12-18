import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { GenerateTextTabularModelCaller } from '../../src/infrastructure/ai/index.js';

function usage(input = 101, output = 23, cached = 17) {
  return {
    inputTokens: {
      total: input,
      noCache: input - cached,
      cacheRead: cached,
      cacheWrite: undefined,
    },
    outputTokens: { total: output, text: output, reasoning: undefined },
  };
}

function providerMetadata(cost = 0.000123) {
  return {
    openrouter: {
      id: 'gen-tabular-unit',
      provider: 'openrouter',
      usage: {
        promptTokens: 101,
        completionTokens: 23,
        promptTokensDetails: { cachedTokens: 17 },
        cost,
      },
    },
  };
}

describe('generateText tabular model caller', () => {
  test('normalizes validated output, token/cache usage, and provider cost', async () => {
    const output = { cell_000: { value: 'answer', citations: [] } };
    const model = new MockLanguageModelV4({
      provider: 'f13-test',
      modelId: 'openai/gpt-6-luna',
      doGenerate: async () => ({
        content: [{ type: 'text', text: JSON.stringify(output) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        warnings: [],
        usage: usage(),
        providerMetadata: providerMetadata(),
      }),
    });
    const caller = new GenerateTextTabularModelCaller(() => model);
    const result = await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'instructions',
      messages: [{ role: 'user', content: 'question' }],
      schema: z.strictObject({
        cell_000: z.strictObject({
          value: z.string(),
          citations: z.array(z.never()),
        }),
      }),
      maxOutputTokens: 512,
      signal: AbortSignal.timeout(5_000),
    });
    expect(result).toEqual({
      output,
      usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
      costUsd: '0.000123',
      generationId: 'gen-tabular-unit',
      provider: 'openrouter',
    });
  });

  test('captures generation id and provider from the raw doGenerate response when provider metadata omits them', async () => {
    const output = { cell_000: { value: 'answer', citations: [] } };
    const realWorldMetadata = {
      openrouter: {
        usage: {
          promptTokens: 101,
          completionTokens: 23,
          promptTokensDetails: { cachedTokens: 17 },
          cost: 0.000123,
        },
      },
    };
    const model = new MockLanguageModelV4({
      provider: 'f13-test',
      modelId: 'openai/gpt-6-luna',
      doGenerate: async () => ({
        content: [{ type: 'text', text: JSON.stringify(output) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        warnings: [],
        usage: usage(),
        providerMetadata: realWorldMetadata,
        response: {
          id: 'gen-real-response-id',
          modelId: 'openai/gpt-6-luna',
          headers: {},
          body: { provider: 'azure' },
        },
      }),
    });
    const caller = new GenerateTextTabularModelCaller(() => model);
    const result = await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'instructions',
      messages: [{ role: 'user', content: 'question' }],
      schema: z.strictObject({
        cell_000: z.strictObject({
          value: z.string(),
          citations: z.array(z.never()),
        }),
      }),
      maxOutputTokens: 512,
      signal: AbortSignal.timeout(5_000),
    });
    expect(result.generationId).toBe('gen-real-response-id');
    expect(result.provider).toBe('azure');
    expect(result.costUsd).toBe('0.000123');
  });

  test('returns parseable malformed object text with usage so valid cells can be isolated', async () => {
    const malformed = { cell_000: { value: 'answer', citations: [] } };
    const model = new MockLanguageModelV4({
      provider: 'f13-test',
      modelId: 'openai/gpt-6-luna',
      doGenerate: async () => ({
        content: [{ type: 'text', text: JSON.stringify(malformed) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        warnings: [],
        usage: usage(),
        providerMetadata: providerMetadata(),
      }),
    });
    const caller = new GenerateTextTabularModelCaller(() => model);
    const result = await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'instructions',
      messages: [{ role: 'user', content: 'question' }],
      schema: z.strictObject({
        cell_000: z.strictObject({
          value: z.string(),
          citations: z.array(z.never()),
        }),
        cell_001: z.strictObject({
          value: z.string(),
          citations: z.array(z.never()),
        }),
      }),
      maxOutputTokens: 512,
      signal: AbortSignal.timeout(5_000),
    });
    expect(result).toEqual({
      output: malformed,
      usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
      costUsd: '0.000123',
      generationId: 'gen-tabular-unit',
      provider: 'openrouter',
    });
  });

  test('passes configured OpenRouter routing and privacy options to the provider call', async () => {
    const routing = {
      openrouter: {
        provider: {
          only: ['azure/us'],
          order: ['azure/us'],
          allow_fallbacks: false,
          zdr: true,
          data_collection: 'deny',
          max_price: { prompt: 0.25, completion: 1 },
        },
      },
    };
    let observed: unknown;
    const model = new MockLanguageModelV4({
      provider: 'f13-test',
      modelId: 'openai/gpt-6-luna',
      doGenerate: async (options) => {
        observed = options.providerOptions;
        return {
          content: [{ type: 'text', text: '{}' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          warnings: [],
          usage: usage(),
          providerMetadata: providerMetadata(),
        };
      },
    });
    const caller = new GenerateTextTabularModelCaller(() => model, routing);
    await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'instructions',
      messages: [{ role: 'user', content: 'question' }],
      schema: z.strictObject({}),
      maxOutputTokens: 512,
      signal: AbortSignal.timeout(5_000),
    });
    expect(observed).toEqual(routing);
  });
});
