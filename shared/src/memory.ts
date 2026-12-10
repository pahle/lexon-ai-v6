import { z } from 'zod';

/** F9 memory wire contracts. Content is the only free-text field; every
 * lifecycle audit event derives from ids/counts/facts and never carries it.
 * Input schemas accept raw user text, while the service normalizes CRLF/CR to
 * LF and trims before enforcing the persisted shape. */
export const MEMORY_ITEM_MAX_CHARS = 500;
export const MEMORY_ITEM_LIMIT = 100;

export const MemoryScopeSchema = z.enum(['user', 'project']);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemorySourceSchema = z.enum(['manual', 'ai_proposed']);
export type MemorySource = z.infer<typeof MemorySourceSchema>;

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

export function normalizeMemoryContent(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

function validNormalizedMemoryContent(value: string): boolean {
  return (
    value.length > 0 &&
    Array.from(value).length <= MEMORY_ITEM_MAX_CHARS &&
    value === value.trim() &&
    !value.includes('\r') &&
    !hasUnsafeControl(value)
  );
}

function validMemoryContentInput(value: string): boolean {
  return validNormalizedMemoryContent(normalizeMemoryContent(value));
}

const MemoryContentInputSchema = z
  .string()
  // Reject unsafe controls in the raw submission before trim can erase a
  // leading/trailing vertical-tab/form-feed. CR is deliberately absent from
  // the unsafe class because normalization maps CRLF/CR to LF first.
  .refine((value) => !hasUnsafeControl(value), 'Invalid memory content')
  .refine(validMemoryContentInput, 'Invalid memory content');
export const MemoryContentSchema = z
  .string()
  .refine(validNormalizedMemoryContent, 'Invalid memory content');

export const MemoryItemSchema = z
  .strictObject({
    id: z.uuid(),
    scope: MemoryScopeSchema,
    projectId: z.uuid().nullable(),
    content: MemoryContentSchema,
    source: MemorySourceSchema,
    sourceChatId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .refine(
    (item) =>
      (item.scope === 'user' && item.projectId === null) ||
      (item.scope === 'project' && item.projectId !== null),
    'Invalid memory scope',
  );
export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const MemoryScopeStateSchema = z
  .strictObject({
    enabled: z.boolean(),
    items: z.array(MemoryItemSchema).max(MEMORY_ITEM_LIMIT),
    count: z.number().int().min(0).max(MEMORY_ITEM_LIMIT),
    limit: z.literal(MEMORY_ITEM_LIMIT),
    canEdit: z.boolean().optional(),
  })
  .refine(
    (state) => state.count === state.items.length,
    'Memory count must match the returned page',
  );
export type MemoryScopeState = z.infer<typeof MemoryScopeStateSchema>;

export const MemorySettingsSchema = z.strictObject({
  enabled: z.boolean(),
});
export type MemorySettings = z.infer<typeof MemorySettingsSchema>;

export const MemoryItemCreateInputSchema = z.strictObject({
  content: MemoryContentInputSchema,
});
export type MemoryItemCreateInput = z.infer<typeof MemoryItemCreateInputSchema>;

export const MemoryItemUpdateInputSchema = z.strictObject({
  content: MemoryContentInputSchema,
});
export type MemoryItemUpdateInput = z.infer<typeof MemoryItemUpdateInputSchema>;

export const MemorySettingsInputSchema = z.strictObject({
  enabled: z.boolean(),
});
export type MemorySettingsInput = z.infer<typeof MemorySettingsInputSchema>;

export const MemoryClearInputSchema = z.strictObject({
  expectedCount: z.number().int().min(0).max(MEMORY_ITEM_LIMIT).safe(),
});
export type MemoryClearInput = z.infer<typeof MemoryClearInputSchema>;

const proposalReason = z
  .string()
  .trim()
  .min(1)
  .refine((value) => Array.from(value).length <= 200, 'Reason is too long')
  .refine((value) => !hasUnsafeControl(value), 'Invalid reason');

export const ProposeMemoryToolInputSchema = z
  .strictObject({
    scope: MemoryScopeSchema.describe(
      'Personal memory is private to the initiating user; project memory is shared with matter members.',
    ),
    operation: z.enum(['add', 'update']),
    content: MemoryContentInputSchema.describe(
      'Durable memory candidate. Never copy sensitive matter facts verbatim.',
    ),
    targetItemId: z
      .uuid()
      .optional()
      .describe('Required when operation is update; omitted for add.'),
    reason: proposalReason
      .optional()
      .describe('Short user-visible explanation for this proposal.'),
  })
  .superRefine((value, context) => {
    if (value.operation === 'update' && !value.targetItemId)
      context.addIssue({
        code: 'custom',
        path: ['targetItemId'],
        message: 'Update proposals require targetItemId',
      });
    if (value.operation === 'add' && value.targetItemId)
      context.addIssue({
        code: 'custom',
        path: ['targetItemId'],
        message: 'Add proposals cannot carry targetItemId',
      });
  });
export type ProposeMemoryToolInput = z.infer<
  typeof ProposeMemoryToolInputSchema
>;

export const ProposeMemoryApprovalDisplaySchema = z.strictObject({
  scopeLabel: z
    .string()
    .trim()
    .min(1)
    .refine((value) => Array.from(value).length <= 200, 'Label is too long'),
  previousContent: MemoryContentSchema.optional(),
});
export type ProposeMemoryApprovalDisplay = z.infer<
  typeof ProposeMemoryApprovalDisplaySchema
>;

export const MEMORY_ITEM_CREATED_AUDIT_EVENT = 'memory.item_created.v1';
export const MEMORY_ITEM_UPDATED_AUDIT_EVENT = 'memory.item_updated.v1';
export const MEMORY_ITEM_DELETED_AUDIT_EVENT = 'memory.item_deleted.v1';
export const MEMORY_SCOPE_CLEARED_AUDIT_EVENT = 'memory.scope_cleared.v1';
export const MEMORY_SCOPE_TOGGLED_AUDIT_EVENT = 'memory.scope_toggled.v1';
export const MEMORY_PROPOSAL_REJECTED_AUDIT_EVENT =
  'memory.proposal_rejected.v1';
export const MEMORY_PROPOSAL_EXPIRED_AUDIT_EVENT = 'memory.proposal_expired.v1';

export const MEMORY_AUDIT_EVENT_TYPES = [
  MEMORY_ITEM_CREATED_AUDIT_EVENT,
  MEMORY_ITEM_UPDATED_AUDIT_EVENT,
  MEMORY_ITEM_DELETED_AUDIT_EVENT,
  MEMORY_SCOPE_CLEARED_AUDIT_EVENT,
  MEMORY_SCOPE_TOGGLED_AUDIT_EVENT,
  MEMORY_PROPOSAL_REJECTED_AUDIT_EVENT,
  MEMORY_PROPOSAL_EXPIRED_AUDIT_EVENT,
] as const;
