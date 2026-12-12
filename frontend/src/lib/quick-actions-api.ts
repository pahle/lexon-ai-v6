import { z } from 'zod';
import * as contracts from '@lexon/contracts';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

export interface QuickActionsClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

export interface QuickActionsApi {
  list(signal?: AbortSignal): Promise<contracts.QuickActionListResponse>;
  create(
    input: contracts.QuickActionCreateInput,
  ): Promise<contracts.QuickAction>;
  update(
    actionId: string,
    input: contracts.QuickActionUpdateInput,
  ): Promise<contracts.QuickAction>;
  remove(actionId: string): Promise<void>;
  reset(): Promise<void>;
}

export function createQuickActionsClient(
  options: QuickActionsClientOptions,
): QuickActionsApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Quick actions API baseUrl must be same-origin.');

  const base = options.baseUrl.replace(/\/$/, '');
  const id = (value: string) => contracts.UuidSchema.parse(value);

  async function call<T>(
    path: string,
    schema: z.ZodType<T> | null,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      { fetch: options.fetch, method, body, signal },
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
    list(signal) {
      return call(
        '/quick-actions',
        contracts.QuickActionListResponseSchema,
        'GET',
        undefined,
        signal,
      );
    },
    create(input) {
      return call('/quick-actions', contracts.QuickActionSchema, 'POST', input);
    },
    update(actionId, input) {
      return call(
        `/quick-actions/${id(actionId)}`,
        contracts.QuickActionSchema,
        'PATCH',
        input,
      );
    },
    async remove(actionId) {
      await call(`/quick-actions/${id(actionId)}`, null, 'DELETE', undefined);
    },
    async reset() {
      await call('/quick-actions/reset', null, 'POST', {});
    },
  };
}
