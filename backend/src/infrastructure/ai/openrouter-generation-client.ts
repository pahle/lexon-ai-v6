import { z } from 'zod';

const GenerationDataSchema = z
  .strictObject({
    id: z.string().min(1).max(256),
    total_cost: z.number().finite().nonnegative(),
    tokens_prompt: z.number().int().nonnegative().optional(),
    tokens_completion: z.number().int().nonnegative().optional(),
    native_tokens_cached: z.number().int().nonnegative().nullable().optional(),
    native_tokens_reasoning: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .optional(),
    model: z.string().max(256).optional(),
    provider_name: z.string().max(128).optional(),
  })
  .passthrough();
const MetadataSchema = z
  .strictObject({ data: GenerationDataSchema })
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
      const body = MetadataSchema.parse(await response.json()).data;
      return {
        id: body.id,
        totalCost: decimalString(body.total_cost),
        ...(body.tokens_prompt !== undefined
          ? { inputTokens: body.tokens_prompt }
          : {}),
        ...(body.tokens_completion !== undefined
          ? { outputTokens: body.tokens_completion }
          : {}),
        ...(body.native_tokens_cached != null
          ? { cachedInputTokens: body.native_tokens_cached }
          : {}),
        ...(body.native_tokens_reasoning != null
          ? { reasoningOutputTokens: body.native_tokens_reasoning }
          : {}),
        ...(body.provider_name ? { provider: body.provider_name } : {}),
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
