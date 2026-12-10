import * as contracts from '@lexon/contracts';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

/**
 * F9 — the memory REST surface (LEX-ARC-001 §5):
 * personal scope at `/memory/personal/*`, matter scope at
 * `/projects/:projectId/memory/*`. Reads are Zod-validated; writes send
 * contract-validated inputs so a malformed payload never leaves the client.
 */
export interface MemoryClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

export interface MemoryApi {
  matterState(projectId: string): Promise<contracts.MemoryScopeState>;
  updateMatterSettings(
    projectId: string,
    input: contracts.MemorySettingsInput,
  ): Promise<contracts.MemorySettings>;
  createMatterItem(
    projectId: string,
    input: contracts.MemoryItemCreateInput,
  ): Promise<contracts.MemoryItem>;
  updateMatterItem(
    projectId: string,
    itemId: string,
    input: contracts.MemoryItemUpdateInput,
  ): Promise<contracts.MemoryItem>;
  deleteMatterItem(projectId: string, itemId: string): Promise<void>;
  clearMatterItems(
    projectId: string,
    input: contracts.MemoryClearInput,
  ): Promise<void>;
  personalState(): Promise<contracts.MemoryScopeState>;
  updatePersonalSettings(
    input: contracts.MemorySettingsInput,
  ): Promise<contracts.MemorySettings>;
  createPersonalItem(
    input: contracts.MemoryItemCreateInput,
  ): Promise<contracts.MemoryItem>;
  updatePersonalItem(
    itemId: string,
    input: contracts.MemoryItemUpdateInput,
  ): Promise<contracts.MemoryItem>;
  deletePersonalItem(itemId: string): Promise<void>;
  clearPersonalItems(input: contracts.MemoryClearInput): Promise<void>;
}

export function createMemoryClient(options: MemoryClientOptions): MemoryApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Memory API must use the same origin');

  const base = options.baseUrl.replace(/\/$/, '');
  const id = (value: string) => contracts.UuidSchema.parse(value);

  async function call<T>(
    path: string,
    schema: import('zod').ZodType<T> | null,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      { fetch: options.fetch, method, body },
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

  const matterBase = (projectId: string) => `/projects/${id(projectId)}/memory`;
  const settingsInput = (input: contracts.MemorySettingsInput) =>
    contracts.MemorySettingsInputSchema.parse(input);
  const createInput = (input: contracts.MemoryItemCreateInput) =>
    contracts.MemoryItemCreateInputSchema.parse(input);
  const updateInput = (input: contracts.MemoryItemUpdateInput) =>
    contracts.MemoryItemUpdateInputSchema.parse(input);
  const clearInput = (input: contracts.MemoryClearInput) =>
    contracts.MemoryClearInputSchema.parse(input);

  return {
    matterState: (projectId) =>
      call(matterBase(projectId), contracts.MemoryScopeStateSchema),
    updateMatterSettings: (projectId, input) =>
      call(
        `${matterBase(projectId)}/settings`,
        contracts.MemorySettingsSchema,
        'PATCH',
        settingsInput(input),
      ),
    createMatterItem: (projectId, input) =>
      call(
        `${matterBase(projectId)}/items`,
        contracts.MemoryItemSchema,
        'POST',
        createInput(input),
      ),
    updateMatterItem: (projectId, itemId, input) =>
      call(
        `${matterBase(projectId)}/items/${id(itemId)}`,
        contracts.MemoryItemSchema,
        'PATCH',
        updateInput(input),
      ),
    deleteMatterItem: (projectId, itemId) =>
      call(`${matterBase(projectId)}/items/${id(itemId)}`, null, 'DELETE'),
    clearMatterItems: (projectId, input) =>
      call(`${matterBase(projectId)}/items`, null, 'DELETE', clearInput(input)),
    personalState: () =>
      call('/memory/personal', contracts.MemoryScopeStateSchema),
    updatePersonalSettings: (input) =>
      call(
        '/memory/personal/settings',
        contracts.MemorySettingsSchema,
        'PATCH',
        settingsInput(input),
      ),
    createPersonalItem: (input) =>
      call(
        '/memory/personal/items',
        contracts.MemoryItemSchema,
        'POST',
        createInput(input),
      ),
    updatePersonalItem: (itemId, input) =>
      call(
        `/memory/personal/items/${id(itemId)}`,
        contracts.MemoryItemSchema,
        'PATCH',
        updateInput(input),
      ),
    deletePersonalItem: (itemId) =>
      call(`/memory/personal/items/${id(itemId)}`, null, 'DELETE'),
    clearPersonalItems: (input) =>
      call('/memory/personal/items', null, 'DELETE', clearInput(input)),
  };
}
