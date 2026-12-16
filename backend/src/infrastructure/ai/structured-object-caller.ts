import { generateText, NoObjectGeneratedError, Output } from 'ai';
import type { LanguageModel, LanguageModelUsage } from 'ai';
import { readProviderUsage } from './provider-stream.js';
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
                ) => Promise<{ providerMetadata?: unknown }>;
                const result = await generate(options);
                capturedProviderMetadata = result.providerMetadata;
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
      return {
        output: result.output,
        usage: usage(result.usage),
        ...(providerUsage.usage?.costUsd !== undefined
          ? { costUsd: providerUsage.usage.costUsd }
          : {}),
      };
    } catch (error) {
      if (!NoObjectGeneratedError.isInstance(error)) throw error;
      const providerUsage = readProviderUsage(capturedProviderMetadata);
      return {
        output: parseObjectText(error.text),
        usage: usage(error.usage),
        ...(providerUsage.usage?.costUsd !== undefined
          ? { costUsd: providerUsage.usage.costUsd }
          : {}),
      };
    }
  }
}
