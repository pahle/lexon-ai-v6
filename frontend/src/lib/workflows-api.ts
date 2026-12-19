import { z } from 'zod';
import * as contracts from '@lexon/contracts';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

export interface WorkflowsClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

export interface WorkflowsApi {
  list(
    input: {
      scope?: contracts.WorkflowScope;
      q?: string;
      practiceArea?: string;
      jurisdiction?: string;
      cursor?: string;
      limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<contracts.WorkflowListResponse>;
  create(
    input: contracts.WorkflowCreateInput,
  ): Promise<contracts.WorkflowDetail>;
  read(workflowId: string): Promise<contracts.WorkflowDetail>;
  update(
    workflowId: string,
    input: contracts.WorkflowUpdateInput,
  ): Promise<contracts.WorkflowDetail>;
  remove(workflowId: string): Promise<void>;
  duplicate(
    workflowId: string,
    input: contracts.WorkflowDuplicateInput,
  ): Promise<contracts.WorkflowDetail>;
  listShares(workflowId: string): Promise<contracts.WorkflowSharesResponse>;
  upsertShare(
    workflowId: string,
    userId: string,
    input: contracts.WorkflowShareUpsertInput,
  ): Promise<contracts.WorkflowSharesResponse>;
  deleteShare(
    workflowId: string,
    userId: string,
  ): Promise<contracts.WorkflowSharesResponse>;
  setVisibility(
    workflowId: string,
    input: contracts.WorkflowVisibilityInput,
  ): Promise<contracts.WorkflowSharesResponse>;
}

export function createWorkflowsClient(
  options: WorkflowsClientOptions,
): WorkflowsApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Workflows API baseUrl must be same-origin.');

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
    list(input, signal) {
      const params = new URLSearchParams();
      if (input.scope) params.set('scope', input.scope);
      if (input.q) params.set('q', input.q);
      if (input.practiceArea) params.set('practiceArea', input.practiceArea);
      if (input.jurisdiction) params.set('jurisdiction', input.jurisdiction);
      if (input.cursor) params.set('cursor', input.cursor);
      if (input.limit) params.set('limit', String(input.limit));
      const query = params.toString();
      return call(
        `/workflows${query ? `?${query}` : ''}`,
        contracts.WorkflowListResponseSchema,
        'GET',
        undefined,
        signal,
      );
    },
    create(input) {
      return call('/workflows', contracts.WorkflowDetailSchema, 'POST', input);
    },
    read(workflowId) {
      return call(
        `/workflows/${id(workflowId)}`,
        contracts.WorkflowDetailSchema,
      );
    },
    update(workflowId, input) {
      return call(
        `/workflows/${id(workflowId)}`,
        contracts.WorkflowDetailSchema,
        'PATCH',
        input,
      );
    },
    async remove(workflowId) {
      await call(`/workflows/${id(workflowId)}`, null, 'DELETE');
    },
    duplicate(workflowId, input) {
      return call(
        `/workflows/${id(workflowId)}/duplicate`,
        contracts.WorkflowDetailSchema,
        'POST',
        input,
      );
    },
    listShares(workflowId) {
      return call(
        `/workflows/${id(workflowId)}/shares`,
        contracts.WorkflowSharesResponseSchema,
      );
    },
    upsertShare(workflowId, userId, input) {
      return call(
        `/workflows/${id(workflowId)}/shares/${id(userId)}`,
        contracts.WorkflowSharesResponseSchema,
        'PUT',
        input,
      );
    },
    deleteShare(workflowId, userId) {
      return call(
        `/workflows/${id(workflowId)}/shares/${id(userId)}`,
        contracts.WorkflowSharesResponseSchema,
        'DELETE',
      );
    },
    setVisibility(workflowId, input) {
      return call(
        `/workflows/${id(workflowId)}/visibility`,
        contracts.WorkflowSharesResponseSchema,
        'PUT',
        input,
      );
    },
  };
}
