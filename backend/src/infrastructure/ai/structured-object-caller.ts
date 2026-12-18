import { generateText, NoObjectGeneratedError, Output } from 'ai';
import type { LanguageModel, LanguageModelUsage } from 'ai';
import { readProviderUsage } from './provider-stream.js';
import { ModelAllowlistSchema } from './model-allowlist.js';
import { createOpenRouterProvider } from './openrouter-provider.js';
import { validateRealModelPrerequisites } from './real-model-prerequisites.js';
import type { z } from 'zod';

export interface StructuredObjectModelCall {
  readonly model: string;
  readonly instructions: string;
  readonly messages: readonly {
    readonly role: 'user';
    readonly content: string;
  }[];
  readonly schema: z.ZodTypeAny;
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
}

type StructuredJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly StructuredJsonValue[]
  | { readonly [key: string]: StructuredJsonValue };

export type StructuredProviderOptions = Record<
  string,
  Record<string, StructuredJsonValue>
>;

export interface StructuredObjectModelResult {
  readonly output: unknown;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedInputTokens?: number | undefined;
  };
  readonly costUsd?: string | undefined;
  readonly generationId?: string | undefined;
  readonly provider?: string | undefined;
}

function usage(value: LanguageModelUsage | undefined) {
  return {
    inputTokens: value?.inputTokens ?? 0,
    outputTokens: value?.outputTokens ?? 0,
    cachedInputTokens: value?.inputTokenDetails.cacheReadTokens ?? 0,
  };
}

function parseObjectText(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** AI SDK 7 structured-output boundary for tabular extraction. The model is
 * proxied so provider metadata remains available even when schema validation
 * throws after a provider-successful generation; raw object text is returned
 * only as data for per-cell validation, never as an error message. */
export class GenerateTextTabularModelCaller {
  constructor(
    private readonly resolveModel: (modelId: string) => LanguageModel,
    private readonly providerOptions?: StructuredProviderOptions,
  ) {}

  async call(
    input: StructuredObjectModelCall,
  ): Promise<StructuredObjectModelResult> {
    let capturedProviderMetadata: unknown;
    let capturedGenerationId: string | undefined;
    let capturedProvider: string | undefined;
    const base = this.resolveModel(input.model);
    const model =
      typeof base === 'object'
        ? new Proxy(base, {
            get(target, property, receiver) {
              if (property !== 'doGenerate' || !('doGenerate' in target))
                return Reflect.get(target, property, receiver);
              return async (options: unknown) => {
                const generate = Reflect.get(
                  target,
                  property,
                  receiver,
                ) as unknown as (
                  callOptions: unknown,
                ) => Promise<{
                  providerMetadata?: unknown;
                  response?: {
                    id?: unknown;
                    body?: unknown;
                  };
                }>;
                const result = await generate.call(target, options);
                capturedProviderMetadata = result.providerMetadata;
                if (typeof result.response?.id === 'string')
                  capturedGenerationId = result.response.id;
                const body = result.response?.body;
                if (
                  typeof body === 'object' &&
                  body !== null &&
                  typeof (body as { provider?: unknown }).provider ===
                    'string' &&
                  ((body as { provider?: string }).provider ?? '').length > 0
                )
                  capturedProvider = (body as { provider?: string }).provider;
                return result;
              };
            },
          })
        : base;
    try {
      const result = await generateText({
        model,
        instructions: input.instructions,
        messages: [...input.messages],
        output: Output.object({ schema: input.schema }),
        maxOutputTokens: input.maxOutputTokens,
        maxRetries: 0,
        abortSignal: input.signal,
        ...(this.providerOptions
          ? { providerOptions: this.providerOptions }
          : {}),
        telemetry: {
          isEnabled: true,
          recordInputs: false,
          recordOutputs: false,
          functionId: 'tabular-extraction',
        },
      });
      const providerUsage = readProviderUsage(
        result.providerMetadata ?? capturedProviderMetadata,
      );
      const generationId = providerUsage.generationId ?? capturedGenerationId;
      const provider = providerUsage.provider ?? capturedProvider;
      return {
        output: result.output,
        usage: usage(result.usage),
        ...(providerUsage.usage?.costUsd !== undefined
          ? { costUsd: providerUsage.usage.costUsd }
          : {}),
        ...(generationId !== undefined ? { generationId } : {}),
        ...(provider !== undefined ? { provider } : {}),
      };
    } catch (error) {
      if (!NoObjectGeneratedError.isInstance(error)) throw error;
      const providerUsage = readProviderUsage(capturedProviderMetadata);
      const generationId = providerUsage.generationId ?? capturedGenerationId;
      const provider = providerUsage.provider ?? capturedProvider;
      return {
        output: parseObjectText(error.text),
        usage: usage(error.usage),
        ...(providerUsage.usage?.costUsd !== undefined
          ? { costUsd: providerUsage.usage.costUsd }
          : {}),
        ...(generationId !== undefined ? { generationId } : {}),
        ...(provider !== undefined ? { provider } : {}),
      };
    }
  }
}

export const TABULAR_STRUCTURED_MODEL_CALLER = Symbol(
  'TabularStructuredModelCaller',
);

export interface StructuredObjectModelCaller {
  call(input: StructuredObjectModelCall): Promise<StructuredObjectModelResult>;
}

/** Creates the production structured-output caller behind the same allowlist,
 * ZDR attestation, pinned-route, fallback, collection, and price controls as
 * the streaming model gateway. Missing credentials remain request-time
 * failures so an unconfigured AI worker can still boot in its documented
 * unavailable mode. */
export function createTabularStructuredModelCaller(options: {
  readonly allowlist: unknown;
  readonly key?: string | undefined;
  readonly attestation?: string | undefined;
  readonly priceCeiling?:
    { readonly prompt: number; readonly completion: number } | undefined;
  readonly fetch?: typeof fetch | undefined;
}): StructuredObjectModelCaller {
  const allowlist = ModelAllowlistSchema.parse(options.allowlist);
  return {
    async call(input) {
      if (!options.key) throw new Error('OpenRouter API key is required');
      validateRealModelPrerequisites({
        LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: options.attestation,
      });
      const route = allowlist.models.find(
        (candidate) => candidate.id === input.model,
      );
      if (!route) throw new Error('Requested model is not allowlisted');
      const provider = createOpenRouterProvider({
        apiKey: options.key,
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
      const providerOptions: StructuredProviderOptions = {
        openrouter: {
          provider: {
            only: [route.provider],
            order: [route.provider],
            allow_fallbacks: false,
            zdr: true,
            data_collection: 'deny',
            ...(options.priceCeiling
              ? {
                  max_price: {
                    prompt: options.priceCeiling.prompt,
                    completion: options.priceCeiling.completion,
                  },
                }
              : {}),
          },
        },
      };
      return new GenerateTextTabularModelCaller(
        (modelId) => provider(modelId),
        providerOptions,
      ).call(input);
    },
  };
}
