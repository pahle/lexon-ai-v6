import { z } from 'zod';
import {
  SkillSharesResponseSchema as ContractSkillSharesResponseSchema,
  type SkillShareSummary,
} from '@lexon/contracts';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

const scopeSchema = z.enum(['built_in', 'organization', 'personal']);
const roleSchema = z.enum(['owner', 'editor', 'viewer']);
export const SkillSummarySchema = z.strictObject({
  key: z.string().min(1),
  id: z.uuid().nullable(),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  scope: scopeSchema,
  enabled: z.boolean(),
  enabledInOrg: z.boolean(),
  referenceCount: z.number().int().nonnegative(),
  role: roleSchema.nullable(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canManageShares: z.boolean(),
  updatedAt: z.string(),
});
export const SkillReferenceSchema = z.strictObject({
  path: z.string().min(1),
  content: z.string(),
  sortOrder: z.number().int(),
});
const SkillDetailShareSchema = z.strictObject({
  userId: z.uuid(),
  role: roleSchema,
});
export const SkillDetailSchema = z.strictObject({
  key: z.string().min(1),
  id: z.uuid().nullable(),
  scope: scopeSchema,
  visibility: z.enum(['private', 'organization']),
  name: z.string().min(1),
  description: z.string(),
  license: z.string().nullable(),
  compatibility: z.string().nullable(),
  metadata: z.record(z.string(), z.string()).nullable(),
  body: z.string(),
  enabled: z.boolean(),
  enabledInOrg: z.boolean(),
  references: z.array(SkillReferenceSchema),
  shares: z.array(SkillDetailShareSchema),
  role: roleSchema.nullable(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canManageShares: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const SkillListResponseSchema = z.strictObject({
  skills: z.array(SkillSummarySchema),
});
const SkillSharesResponseSchema = ContractSkillSharesResponseSchema;
const SkillPreferenceResponseSchema = z.strictObject({
  skillKey: z.string(),
  enabled: z.boolean(),
});
const SkillPinsResponseSchema = z.strictObject({
  pins: z.array(
    z.strictObject({ skillKey: z.string(), pinnedByUserId: z.uuid() }),
  ),
});
const SkillPinResponseSchema = z.strictObject({
  projectId: z.uuid(),
  skillKey: z.string(),
  pinned: z.boolean(),
});

export type SkillScope = z.infer<typeof scopeSchema>;
export type SkillSummary = z.infer<typeof SkillSummarySchema>;
export type SkillDetail = z.infer<typeof SkillDetailSchema>;
export type SkillShare = SkillShareSummary;
export type SkillListResponse = z.infer<typeof SkillListResponseSchema>;
export type SkillPinsResponse = z.infer<typeof SkillPinsResponseSchema>;

export interface SkillCreateInput {
  readonly scope: 'organization' | 'personal';
  readonly visibility?: 'private' | 'organization';
  readonly name: string;
  readonly description: string;
  readonly license?: string;
  readonly compatibility?: string;
  readonly metadata?: Record<string, string>;
  readonly body: string;
}
export interface SkillUpdateInput {
  readonly description?: string;
  readonly license?: string | null;
  readonly compatibility?: string | null;
  readonly metadata?: Record<string, string> | null;
  readonly body?: string;
  readonly visibility?: 'private' | 'organization';
}
export interface SkillsApi {
  list(
    input: { scope?: SkillScope; q?: string },
    signal?: AbortSignal,
  ): Promise<SkillListResponse>;
  create(input: SkillCreateInput): Promise<SkillDetail>;
  read(key: string): Promise<SkillDetail>;
  update(key: string, input: SkillUpdateInput): Promise<SkillDetail>;
  remove(key: string): Promise<void>;
  duplicate(
    key: string,
    input: { scope: 'organization' | 'personal' },
  ): Promise<SkillDetail>;
  putReference(
    key: string,
    input: { path: string; content: string; sortOrder?: number },
  ): Promise<SkillDetail>;
  deleteReference(key: string, path: string): Promise<SkillDetail>;
  listShares(key: string): Promise<{ shares: SkillShare[] }>;
  putShare(
    key: string,
    input: { userId: string; role: 'viewer' | 'editor' | 'owner' },
  ): Promise<SkillDetail>;
  deleteShare(key: string, userId: string): Promise<SkillDetail>;
  setPreference(
    key: string,
    enabled: boolean,
  ): Promise<{ skillKey: string; enabled: boolean }>;
  setOrgEnabled(key: string, enabled: boolean): Promise<SkillDetail>;
  listPins(projectId: string): Promise<SkillPinsResponse>;
  pin(projectId: string, key: string): Promise<unknown>;
  unpin(projectId: string, key: string): Promise<unknown>;
}

export function createSkillsClient(options: {
  baseUrl: string;
  fetch?: typeof fetch;
}): SkillsApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Skills API baseUrl must be same-origin.');
  const base = options.baseUrl.replace(/\/$/, '');
  const key = (value: string) => encodeURIComponent(value);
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
      const query = params.toString();
      return call(
        `/skills${query ? `?${query}` : ''}`,
        SkillListResponseSchema,
        'GET',
        undefined,
        signal,
      );
    },
    create: (input) => call('/skills', SkillDetailSchema, 'POST', input),
    read: (skillKey) => call(`/skills/${key(skillKey)}`, SkillDetailSchema),
    update: (skillKey, input) =>
      call(`/skills/${key(skillKey)}`, SkillDetailSchema, 'PATCH', input),
    remove: async (skillKey) => {
      await call(`/skills/${key(skillKey)}`, null, 'DELETE');
    },
    duplicate: (skillKey, input) =>
      call(
        `/skills/${key(skillKey)}/duplicate`,
        SkillDetailSchema,
        'POST',
        input,
      ),
    putReference: (skillKey, input) =>
      call(
        `/skills/${key(skillKey)}/references`,
        SkillDetailSchema,
        'PUT',
        input,
      ),
    deleteReference: (skillKey, path) =>
      call(
        `/skills/${key(skillKey)}/references?path=${encodeURIComponent(path)}`,
        SkillDetailSchema,
        'DELETE',
      ),
    listShares: (skillKey) =>
      call(`/skills/${key(skillKey)}/shares`, SkillSharesResponseSchema),
    putShare: (skillKey, input) =>
      call(`/skills/${key(skillKey)}/shares`, SkillDetailSchema, 'PUT', input),
    deleteShare: (skillKey, userId) =>
      call(
        `/skills/${key(skillKey)}/shares/${encodeURIComponent(userId)}`,
        SkillDetailSchema,
        'DELETE',
      ),
    setPreference: (skillKey, enabled) =>
      call(
        `/skills/me/preferences/${key(skillKey)}`,
        SkillPreferenceResponseSchema,
        'PUT',
        { enabled },
      ),
    setOrgEnabled: (skillKey, enabled) =>
      call(`/skills/${key(skillKey)}/org-enabled`, SkillDetailSchema, 'PUT', {
        enabled,
      }),
    listPins: (projectId) =>
      call(`/projects/${projectId}/pinned-skills`, SkillPinsResponseSchema),
    pin: (projectId, skillKey) =>
      call(
        `/projects/${projectId}/pinned-skills/${key(skillKey)}`,
        SkillPinResponseSchema,
        'PUT',
      ),
    unpin: (projectId, skillKey) =>
      call(
        `/projects/${projectId}/pinned-skills/${key(skillKey)}`,
        SkillPinResponseSchema,
        'DELETE',
      ),
  };
}
