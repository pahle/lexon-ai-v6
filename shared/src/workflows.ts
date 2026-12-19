import { z } from 'zod';

/** F10 workflows & quick-actions wire contracts. Workflow titles, descriptions,
 * instructions and quick-action prompts are K1 data: lifecycle audit events
 * derive from ids/scope/visibility/role facts and never carry them (spec §5/§9).
 * Input schemas accept raw user text; services normalize CRLF/CR to LF and trim
 * before enforcing the persisted shape, mirroring the memory contracts. */
export const WORKFLOW_TITLE_MAX_CHARS = 120;
export const WORKFLOW_DESCRIPTION_MAX_CHARS = 500;
export const WORKFLOW_INSTRUCTIONS_MAX_CHARS = 16_000;
/** The byte ceiling keeps every writable workflow inside the 16 KiB provider
 * budget with fence/header headroom (spec S3). */
export const WORKFLOW_INSTRUCTIONS_MAX_BYTES = 15_000;
export const WORKFLOW_PRACTICE_AREA_MAX_CHARS = 80;
export const WORKFLOW_LANGUAGE_MAX_CHARS = 40;
export const WORKFLOW_JURISDICTIONS_MAX = 10;
export const WORKFLOW_SLUG_MAX_CHARS = 80;
export const WORKFLOW_CUSTOM_LIMIT = 200;
export const QUICK_ACTION_NAME_MAX_CHARS = 80;
export const QUICK_ACTION_PROMPT_MAX_CHARS = 2_000;
export const QUICK_ACTION_LIMIT = 12;
/** Provider context budget for the workflow piece (spec §6.1). */
export const WORKFLOW_CONTEXT_BUDGET_BYTES = 16_384;

export const WorkflowScopeSchema = z.enum([
  'built_in',
  'organization',
  'personal',
]);
export type WorkflowScope = z.infer<typeof WorkflowScopeSchema>;

export const WorkflowVisibilitySchema = z.enum(['private', 'organization']);
export type WorkflowVisibility = z.infer<typeof WorkflowVisibilitySchema>;

export const WorkflowRoleSchema = z.enum(['viewer', 'editor', 'owner']);
export type WorkflowRole = z.infer<typeof WorkflowRoleSchema>;

function hasUnsafeControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (
      code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    )
      return true;
  }
  return false;
}

export function normalizeWorkflowText(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

function shapeValid(value: string): boolean {
  return (
    value === value.trim() && !value.includes('\r') && !hasUnsafeControl(value)
  );
}

function inputValid(
  value: string,
  validate: (normalized: string) => boolean,
): boolean {
  return !hasUnsafeControl(value) && validate(normalizeWorkflowText(value));
}

export const WorkflowTitleSchema = z
  .string()
  .refine(
    (value) =>
      shapeValid(value) &&
      Array.from(value).length >= 1 &&
      Array.from(value).length <= WORKFLOW_TITLE_MAX_CHARS,
    'Invalid workflow title',
  );
const WorkflowTitleInputSchema = z
  .string()
  .refine(
    (value) =>
      inputValid(
        value,
        (normalized) =>
          normalized.length >= 1 &&
          Array.from(normalized).length <= WORKFLOW_TITLE_MAX_CHARS,
      ),
    'Invalid workflow title',
  );

export const WorkflowDescriptionSchema = z
  .string()
  .refine(
    (value) =>
      shapeValid(value) &&
      Array.from(value).length <= WORKFLOW_DESCRIPTION_MAX_CHARS,
    'Invalid workflow description',
  );
const WorkflowDescriptionInputSchema = z
  .string()
  .refine(
    (value) =>
      inputValid(
        value,
        (normalized) =>
          Array.from(normalized).length <= WORKFLOW_DESCRIPTION_MAX_CHARS,
      ),
    'Invalid workflow description',
  );

function validInstructions(normalized: string): boolean {
  return (
    normalized.length >= 1 &&
    Array.from(normalized).length <= WORKFLOW_INSTRUCTIONS_MAX_CHARS &&
    Buffer.byteLength(normalized, 'utf8') <= WORKFLOW_INSTRUCTIONS_MAX_BYTES
  );
}
export const WorkflowInstructionsSchema = z
  .string()
  .refine(
    (value) => shapeValid(value) && validInstructions(value),
    'Invalid workflow instructions',
  );
const WorkflowInstructionsInputSchema = z
  .string()
  .refine(
    (value) => inputValid(value, validInstructions),
    'Invalid workflow instructions',
  );

export const WorkflowSlugSchema = z
  .string()
  .min(1)
  .max(WORKFLOW_SLUG_MAX_CHARS)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid workflow slug');

export const WorkflowPracticeAreaSchema = z
  .string()
  .min(1)
  .max(WORKFLOW_PRACTICE_AREA_MAX_CHARS);
export const WorkflowLanguageSchema = z
  .string()
  .min(1)
  .max(WORKFLOW_LANGUAGE_MAX_CHARS);
const WorkflowJurisdictionsSchema = z
  .array(z.string().min(1).max(80))
  .max(WORKFLOW_JURISDICTIONS_MAX);

export const WorkflowSummarySchema = z.strictObject({
  id: z.uuid(),
  slug: WorkflowSlugSchema,
  scope: WorkflowScopeSchema,
  visibility: WorkflowVisibilitySchema,
  title: z.string(),
  description: z.string().nullable(),
  practiceArea: z.string().nullable(),
  jurisdictions: z.array(z.string()),
  language: z.string().nullable(),
  role: WorkflowRoleSchema.nullable(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canManageShares: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type WorkflowSummary = z.infer<typeof WorkflowSummarySchema>;

export const WorkflowDetailSchema = WorkflowSummarySchema.extend({
  instructions: z.string(),
  createdAt: z.iso.datetime(),
});
export type WorkflowDetail = z.infer<typeof WorkflowDetailSchema>;

export const WorkflowShareSchema = z.strictObject({
  userId: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  role: WorkflowRoleSchema,
  createdAt: z.iso.datetime(),
});
export type WorkflowShare = z.infer<typeof WorkflowShareSchema>;

export const WorkflowShareRoleSchema = z.enum(['viewer', 'editor']);
export type WorkflowShareRole = z.infer<typeof WorkflowShareRoleSchema>;
/** F share contract v1: PUT /workflows/:id/shares/:userId → WorkflowSharesResponse. */
export const WorkflowShareUpsertInputSchema = z.strictObject({
  role: WorkflowShareRoleSchema,
});
export type WorkflowShareUpsertInput = z.infer<
  typeof WorkflowShareUpsertInputSchema
>;
/** F share contract v1: PUT /workflows/:id/visibility → WorkflowSharesResponse. DELETE /workflows/:id/shares/:userId → WorkflowSharesResponse. */
export const WorkflowVisibilityInputSchema = z.strictObject({
  visibility: WorkflowVisibilitySchema,
});
export type WorkflowVisibilityInput = z.infer<
  typeof WorkflowVisibilityInputSchema
>;

export const WorkflowListRequestSchema = z.strictObject({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  scope: WorkflowScopeSchema.optional(),
  q: z.string().max(200).optional(),
  practiceArea: z.string().max(WORKFLOW_PRACTICE_AREA_MAX_CHARS).optional(),
  jurisdiction: z.string().max(80).optional(),
});
export type WorkflowListRequest = z.infer<typeof WorkflowListRequestSchema>;

export const WorkflowListResponseSchema = z.strictObject({
  items: z.array(WorkflowSummarySchema),
  nextCursor: z.string().nullable(),
});
export type WorkflowListResponse = z.infer<typeof WorkflowListResponseSchema>;

export const WorkflowCreateInputSchema = z
  .strictObject({
    scope: z.enum(['organization', 'personal']),
    visibility: WorkflowVisibilitySchema.default('private'),
    title: WorkflowTitleInputSchema,
    description: WorkflowDescriptionInputSchema.optional(),
    instructions: WorkflowInstructionsInputSchema,
    practiceArea: z.string().max(WORKFLOW_PRACTICE_AREA_MAX_CHARS).optional(),
    jurisdictions: WorkflowJurisdictionsSchema.optional(),
    language: z.string().max(WORKFLOW_LANGUAGE_MAX_CHARS).optional(),
  })
  .refine(
    (input) => input.scope === 'organization' || input.visibility === 'private',
    'Personal workflows are always private',
  );
export type WorkflowCreateInput = z.infer<typeof WorkflowCreateInputSchema>;

export const WorkflowUpdateInputSchema = z.strictObject({
  title: WorkflowTitleInputSchema.optional(),
  description: WorkflowDescriptionInputSchema.nullable().optional(),
  instructions: WorkflowInstructionsInputSchema.optional(),
  practiceArea: z
    .string()
    .max(WORKFLOW_PRACTICE_AREA_MAX_CHARS)
    .nullable()
    .optional(),
  jurisdictions: WorkflowJurisdictionsSchema.optional(),
  language: z.string().max(WORKFLOW_LANGUAGE_MAX_CHARS).nullable().optional(),
});
export type WorkflowUpdateInput = z.infer<typeof WorkflowUpdateInputSchema>;

export const WorkflowDuplicateInputSchema = z.strictObject({
  scope: z.enum(['organization', 'personal']),
  title: WorkflowTitleInputSchema.optional(),
});
export type WorkflowDuplicateInput = z.infer<
  typeof WorkflowDuplicateInputSchema
>;

export const WorkflowShareEntryInputSchema = z.strictObject({
  userId: z.uuid(),
  role: WorkflowRoleSchema,
});
export const WorkflowSharesPutInputSchema = z.strictObject({
  visibility: WorkflowVisibilitySchema,
  shares: z.array(WorkflowShareEntryInputSchema).max(100),
});
export type WorkflowSharesPutInput = z.infer<
  typeof WorkflowSharesPutInputSchema
>;

export const WorkflowSharesResponseSchema = z.strictObject({
  visibility: WorkflowVisibilitySchema,
  shares: z.array(WorkflowShareSchema),
});
export type WorkflowSharesResponse = z.infer<
  typeof WorkflowSharesResponseSchema
>;

export const QuickActionSchema = z.strictObject({
  id: z.uuid(),
  workflowId: z.uuid(),
  workflowTitle: z.string(),
  name: z.string(),
  prompt: z.string().nullable(),
  requiresDocument: z.boolean(),
  enabled: z.boolean(),
  sortOrder: z.number().int().min(0),
  isDefault: z.boolean().optional(),
});
export type QuickAction = z.infer<typeof QuickActionSchema>;

export const QuickActionListResponseSchema = z.strictObject({
  items: z.array(QuickActionSchema).max(QUICK_ACTION_LIMIT),
  customized: z.boolean(),
});
export type QuickActionListResponse = z.infer<
  typeof QuickActionListResponseSchema
>;

export const QuickActionCreateInputSchema = z.strictObject({
  workflowId: z.uuid(),
  name: z.string().min(1).max(QUICK_ACTION_NAME_MAX_CHARS),
  prompt: z.string().max(QUICK_ACTION_PROMPT_MAX_CHARS).optional(),
  requiresDocument: z.boolean().default(false),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});
export type QuickActionCreateInput = z.infer<
  typeof QuickActionCreateInputSchema
>;

export const QuickActionUpdateInputSchema = z.strictObject({
  name: z.string().min(1).max(QUICK_ACTION_NAME_MAX_CHARS).optional(),
  prompt: z.string().max(QUICK_ACTION_PROMPT_MAX_CHARS).nullable().optional(),
  requiresDocument: z.boolean().optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});
export type QuickActionUpdateInput = z.infer<
  typeof QuickActionUpdateInputSchema
>;

/** Applied-workflow snapshot metadata on assistant turns (spec §6.3): rides
 * the snapshot-parts mechanism beside data-search-activity. */
export const ChatWorkflowAppliedDataSchema = z.strictObject({
  workflowId: z.uuid(),
  title: z.string(),
  scope: WorkflowScopeSchema,
  source: z.enum(['attached', 'tool']),
  operationId: z.uuid().nullable(),
});
export type ChatWorkflowAppliedData = z.infer<
  typeof ChatWorkflowAppliedDataSchema
>;

/** Slash-menu / picker listing entry — the lightweight S5 hydration shape. */
export const WorkflowOptionSchema = z.strictObject({
  id: z.uuid(),
  slug: WorkflowSlugSchema,
  scope: WorkflowScopeSchema,
  title: z.string(),
  description: z.string().nullable(),
});
export const WorkflowOptionsResponseSchema = z.strictObject({
  items: z.array(WorkflowOptionSchema),
});
export type WorkflowOptionsResponse = z.infer<
  typeof WorkflowOptionsResponseSchema
>;

export const WORKFLOW_CREATED_AUDIT_EVENT = 'workflow.created.v1';
export const WORKFLOW_UPDATED_AUDIT_EVENT = 'workflow.updated.v1';
export const WORKFLOW_DELETED_AUDIT_EVENT = 'workflow.deleted.v1';
export const WORKFLOW_DUPLICATED_AUDIT_EVENT = 'workflow.duplicated.v1';
export const WORKFLOW_SHARED_AUDIT_EVENT = 'workflow.shared.v1';
export const WORKFLOW_SHARE_REVOKED_AUDIT_EVENT = 'workflow.share_revoked.v1';
export const WORKFLOW_VISIBILITY_CHANGED_AUDIT_EVENT =
  'workflow.visibility_changed.v1';
export const QUICK_ACTION_CREATED_AUDIT_EVENT = 'quick_action.created.v1';
export const QUICK_ACTION_UPDATED_AUDIT_EVENT = 'quick_action.updated.v1';
export const QUICK_ACTION_DELETED_AUDIT_EVENT = 'quick_action.deleted.v1';

export const WORKFLOW_AUDIT_EVENT_TYPES = [
  WORKFLOW_CREATED_AUDIT_EVENT,
  WORKFLOW_UPDATED_AUDIT_EVENT,
  WORKFLOW_DELETED_AUDIT_EVENT,
  WORKFLOW_DUPLICATED_AUDIT_EVENT,
  WORKFLOW_SHARED_AUDIT_EVENT,
  WORKFLOW_SHARE_REVOKED_AUDIT_EVENT,
  WORKFLOW_VISIBILITY_CHANGED_AUDIT_EVENT,
  QUICK_ACTION_CREATED_AUDIT_EVENT,
  QUICK_ACTION_UPDATED_AUDIT_EVENT,
  QUICK_ACTION_DELETED_AUDIT_EVENT,
] as const;
