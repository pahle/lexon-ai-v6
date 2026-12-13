import { z } from 'zod';
/** F9 memory wire contracts. Content is the only free-text field; every
 * lifecycle audit event derives from ids/counts/facts and never carries it.
 * Input schemas accept raw user text, while the service normalizes CRLF/CR to
 * LF and trims before enforcing the persisted shape. */
export declare const MEMORY_ITEM_MAX_CHARS = 500;
export declare const MEMORY_ITEM_LIMIT = 100;
export declare const MemoryScopeSchema: z.ZodEnum<{
    user: "user";
    project: "project";
}>;
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;
export declare const MemorySourceSchema: z.ZodEnum<{
    manual: "manual";
    ai_proposed: "ai_proposed";
}>;
export type MemorySource = z.infer<typeof MemorySourceSchema>;
export declare function normalizeMemoryContent(value: string): string;
export declare const MemoryContentSchema: z.ZodString;
export declare const MemoryItemSchema: z.ZodObject<{
    id: z.ZodUUID;
    scope: z.ZodEnum<{
        user: "user";
        project: "project";
    }>;
    projectId: z.ZodNullable<z.ZodUUID>;
    content: z.ZodString;
    source: z.ZodEnum<{
        manual: "manual";
        ai_proposed: "ai_proposed";
    }>;
    sourceChatId: z.ZodNullable<z.ZodUUID>;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type MemoryItem = z.infer<typeof MemoryItemSchema>;
export declare const MemoryScopeStateSchema: z.ZodObject<{
    enabled: z.ZodBoolean;
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        scope: z.ZodEnum<{
            user: "user";
            project: "project";
        }>;
        projectId: z.ZodNullable<z.ZodUUID>;
        content: z.ZodString;
        source: z.ZodEnum<{
            manual: "manual";
            ai_proposed: "ai_proposed";
        }>;
        sourceChatId: z.ZodNullable<z.ZodUUID>;
        createdAt: z.ZodISODateTime;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    count: z.ZodNumber;
    limit: z.ZodLiteral<100>;
    canEdit: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type MemoryScopeState = z.infer<typeof MemoryScopeStateSchema>;
export declare const MemorySettingsSchema: z.ZodObject<{
    enabled: z.ZodBoolean;
}, z.core.$strict>;
export type MemorySettings = z.infer<typeof MemorySettingsSchema>;
export declare const MemoryItemCreateInputSchema: z.ZodObject<{
    content: z.ZodString;
}, z.core.$strict>;
export type MemoryItemCreateInput = z.infer<typeof MemoryItemCreateInputSchema>;
export declare const MemoryItemUpdateInputSchema: z.ZodObject<{
    content: z.ZodString;
}, z.core.$strict>;
export type MemoryItemUpdateInput = z.infer<typeof MemoryItemUpdateInputSchema>;
export declare const MemorySettingsInputSchema: z.ZodObject<{
    enabled: z.ZodBoolean;
}, z.core.$strict>;
export type MemorySettingsInput = z.infer<typeof MemorySettingsInputSchema>;
export declare const MemoryClearInputSchema: z.ZodObject<{
    expectedCount: z.ZodNumber;
}, z.core.$strict>;
export type MemoryClearInput = z.infer<typeof MemoryClearInputSchema>;
export declare const ProposeMemoryToolInputSchema: z.ZodObject<{
    scope: z.ZodEnum<{
        user: "user";
        project: "project";
    }>;
    operation: z.ZodEnum<{
        add: "add";
        update: "update";
    }>;
    content: z.ZodString;
    targetItemId: z.ZodOptional<z.ZodUUID>;
    reason: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ProposeMemoryToolInput = z.infer<typeof ProposeMemoryToolInputSchema>;
export declare const ProposeMemoryApprovalDisplaySchema: z.ZodObject<{
    scopeLabel: z.ZodString;
    previousContent: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ProposeMemoryApprovalDisplay = z.infer<typeof ProposeMemoryApprovalDisplaySchema>;
export declare const MEMORY_ITEM_CREATED_AUDIT_EVENT = "memory.item_created.v1";
export declare const MEMORY_ITEM_UPDATED_AUDIT_EVENT = "memory.item_updated.v1";
export declare const MEMORY_ITEM_DELETED_AUDIT_EVENT = "memory.item_deleted.v1";
export declare const MEMORY_SCOPE_CLEARED_AUDIT_EVENT = "memory.scope_cleared.v1";
export declare const MEMORY_SCOPE_TOGGLED_AUDIT_EVENT = "memory.scope_toggled.v1";
export declare const MEMORY_PROPOSAL_REJECTED_AUDIT_EVENT = "memory.proposal_rejected.v1";
export declare const MEMORY_PROPOSAL_EXPIRED_AUDIT_EVENT = "memory.proposal_expired.v1";
export declare const MEMORY_AUDIT_EVENT_TYPES: readonly ["memory.item_created.v1", "memory.item_updated.v1", "memory.item_deleted.v1", "memory.scope_cleared.v1", "memory.scope_toggled.v1", "memory.proposal_rejected.v1", "memory.proposal_expired.v1"];
