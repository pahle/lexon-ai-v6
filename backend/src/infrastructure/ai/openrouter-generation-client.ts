import { z } from 'zod';

const MetadataSchema = z
  .strictObject({
    id: z.string().min(1).max(256),
    total_cost: z.number().finite().nonnegative(),
    usage: z
      .strictObject({
        prompt_tokens: z.number().int().nonnegative().optional(),
        completion_tokens: z.number().int().nonnegative().optional(),
        cached_tokens: z.number().int().nonnegative().optional(),
        reasoning_tokens: z.number().int().nonnegative().optional(),
      })
      .partial()
      .optional(),
    model: z.string().max(256).optional(),
    provider_name: z.string().max(128).optional(),
  })
  .passthrough();

export interface GenerationMetadata {
  readonly id: string;
  readonly totalCost: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly reasoningOutputTokens?: number;
  readonly provider?: string;
}

function decimalString(value: number): string {
  if (!Number.isFinite(value) || value < 0)
    throw new Error('Invalid generation cost');
  // OpenRouter serializes decimal JSON numbers. This preserves up to 12
  // significant decimal digits without ever using the float for arithmetic.
  return value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

export class OpenRouterGenerationClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async fetchMetadata(
    generationId: string,
  ): Promise<GenerationMetadata | null> {
    if (!/^[A-Za-z0-9._/-]{1,256}$/.test(generationId)) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(
        `https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(generationId)}`,
        {
          headers: { authorization: `Bearer ${this.apiKey}` },
          signal: controller.signal,
        },
      );
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('generation_metadata_unavailable');
      const body = MetadataSchema.parse(await response.json());
      const usage = body.usage;
      return {
        id: body.id,
        totalCost: decimalString(body.total_cost),
        ...(usage?.prompt_tokens !== undefined
          ? { inputTokens: usage.prompt_tokens }
          : {}),
        ...(usage?.completion_tokens !== undefined
          ? { outputTokens: usage.completion_tokens }
          : {}),
        ...(usage?.cached_tokens !== undefined
          ? { cachedInputTokens: usage.cached_tokens }
          : {}),
        ...(usage?.reasoning_tokens !== undefined
          ? { reasoningOutputTokens: usage.reasoning_tokens }
          : {}),
        ...(body.provider_name ? { provider: body.provider_name } : {}),
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
