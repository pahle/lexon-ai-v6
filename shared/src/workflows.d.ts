import { z } from 'zod';
/** F10 workflows & quick-actions wire contracts. Workflow titles, descriptions,
 * instructions and quick-action prompts are K1 data: lifecycle audit events
 * derive from ids/scope/visibility/role facts and never carry them (spec §5/§9).
 * Input schemas accept raw user text; services normalize CRLF/CR to LF and trim
 * before enforcing the persisted shape, mirroring the memory contracts. */
export declare const WORKFLOW_TITLE_MAX_CHARS = 120;
export declare const WORKFLOW_DESCRIPTION_MAX_CHARS = 500;
export declare const WORKFLOW_INSTRUCTIONS_MAX_CHARS = 16000;
/** The byte ceiling keeps every writable workflow inside the 16 KiB provider
 * budget with fence/header headroom (spec S3). */
export declare const WORKFLOW_INSTRUCTIONS_MAX_BYTES = 15000;
export declare const WORKFLOW_PRACTICE_AREA_MAX_CHARS = 80;
export declare const WORKFLOW_LANGUAGE_MAX_CHARS = 40;
export declare const WORKFLOW_JURISDICTIONS_MAX = 10;
export declare const WORKFLOW_SLUG_MAX_CHARS = 80;
export declare const WORKFLOW_CUSTOM_LIMIT = 200;
export declare const QUICK_ACTION_NAME_MAX_CHARS = 80;
export declare const QUICK_ACTION_PROMPT_MAX_CHARS = 2000;
export declare const QUICK_ACTION_LIMIT = 12;
/** Provider context budget for the workflow piece (spec §6.1). */
export declare const WORKFLOW_CONTEXT_BUDGET_BYTES = 16384;
export declare const WorkflowScopeSchema: z.ZodEnum<{
    built_in: "built_in";
    organization: "organization";
    personal: "personal";
}>;
export type WorkflowScope = z.infer<typeof WorkflowScopeSchema>;
export declare const WorkflowVisibilitySchema: z.ZodEnum<{
    organization: "organization";
    private: "private";
}>;
export type WorkflowVisibility = z.infer<typeof WorkflowVisibilitySchema>;
export declare const WorkflowRoleSchema: z.ZodEnum<{
    viewer: "viewer";
    editor: "editor";
    owner: "owner";
}>;
export type WorkflowRole = z.infer<typeof WorkflowRoleSchema>;
export declare function normalizeWorkflowText(value: string): string;
export declare const WorkflowTitleSchema: z.ZodString;
export declare const WorkflowDescriptionSchema: z.ZodString;
export declare const WorkflowInstructionsSchema: z.ZodString;
export declare const WorkflowSlugSchema: z.ZodString;
export declare const WorkflowPracticeAreaSchema: z.ZodString;
export declare const WorkflowLanguageSchema: z.ZodString;
export declare const WorkflowSummarySchema: z.ZodObject<{
    id: z.ZodUUID;
    slug: z.ZodString;
    scope: z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>;
    visibility: z.ZodEnum<{
        organization: "organization";
        private: "private";
    }>;
    title: z.ZodString;
    description: z.ZodNullable<z.ZodString>;
    practiceArea: z.ZodNullable<z.ZodString>;
    jurisdictions: z.ZodArray<z.ZodString>;
    language: z.ZodNullable<z.ZodString>;
    role: z.ZodNullable<z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>>;
    canEdit: z.ZodBoolean;
    canDelete: z.ZodBoolean;
    canManageShares: z.ZodBoolean;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type WorkflowSummary = z.infer<typeof WorkflowSummarySchema>;
export declare const WorkflowDetailSchema: z.ZodObject<{
    id: z.ZodUUID;
    slug: z.ZodString;
    scope: z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>;
    visibility: z.ZodEnum<{
        organization: "organization";
        private: "private";
    }>;
    title: z.ZodString;
    description: z.ZodNullable<z.ZodString>;
    practiceArea: z.ZodNullable<z.ZodString>;
    jurisdictions: z.ZodArray<z.ZodString>;
    language: z.ZodNullable<z.ZodString>;
    role: z.ZodNullable<z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>>;
    canEdit: z.ZodBoolean;
    canDelete: z.ZodBoolean;
    canManageShares: z.ZodBoolean;
    updatedAt: z.ZodISODateTime;
    instructions: z.ZodString;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type WorkflowDetail = z.infer<typeof WorkflowDetailSchema>;
export declare const WorkflowShareSchema: z.ZodObject<{
    userId: z.ZodUUID;
    email: z.ZodString;
    displayName: z.ZodNullable<z.ZodString>;
    role: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type WorkflowShare = z.infer<typeof WorkflowShareSchema>;
export declare const WorkflowListRequestSchema: z.ZodObject<{
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodDefault<z.ZodNumber>;
    scope: z.ZodOptional<z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>>;
    q: z.ZodOptional<z.ZodString>;
    practiceArea: z.ZodOptional<z.ZodString>;
    jurisdiction: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type WorkflowListRequest = z.infer<typeof WorkflowListRequestSchema>;
export declare const WorkflowListResponseSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        slug: z.ZodString;
        scope: z.ZodEnum<{
            built_in: "built_in";
            organization: "organization";
            personal: "personal";
        }>;
        visibility: z.ZodEnum<{
            organization: "organization";
            private: "private";
        }>;
        title: z.ZodString;
        description: z.ZodNullable<z.ZodString>;
        practiceArea: z.ZodNullable<z.ZodString>;
        jurisdictions: z.ZodArray<z.ZodString>;
        language: z.ZodNullable<z.ZodString>;
        role: z.ZodNullable<z.ZodEnum<{
            viewer: "viewer";
            editor: "editor";
            owner: "owner";
        }>>;
        canEdit: z.ZodBoolean;
        canDelete: z.ZodBoolean;
        canManageShares: z.ZodBoolean;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    nextCursor: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type WorkflowListResponse = z.infer<typeof WorkflowListResponseSchema>;
export declare const WorkflowCreateInputSchema: z.ZodObject<{
    scope: z.ZodEnum<{
        organization: "organization";
        personal: "personal";
    }>;
    visibility: z.ZodDefault<z.ZodEnum<{
        organization: "organization";
        private: "private";
    }>>;
    title: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
    instructions: z.ZodString;
    practiceArea: z.ZodOptional<z.ZodString>;
    jurisdictions: z.ZodOptional<z.ZodArray<z.ZodString>>;
    language: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type WorkflowCreateInput = z.infer<typeof WorkflowCreateInputSchema>;
export declare const WorkflowUpdateInputSchema: z.ZodObject<{
    title: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    instructions: z.ZodOptional<z.ZodString>;
    practiceArea: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    jurisdictions: z.ZodOptional<z.ZodArray<z.ZodString>>;
    language: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strict>;
export type WorkflowUpdateInput = z.infer<typeof WorkflowUpdateInputSchema>;
export declare const WorkflowDuplicateInputSchema: z.ZodObject<{
    scope: z.ZodEnum<{
        organization: "organization";
        personal: "personal";
    }>;
    title: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type WorkflowDuplicateInput = z.infer<typeof WorkflowDuplicateInputSchema>;
export declare const WorkflowShareEntryInputSchema: z.ZodObject<{
    userId: z.ZodUUID;
    role: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>;
}, z.core.$strict>;
export declare const WorkflowSharesPutInputSchema: z.ZodObject<{
    visibility: z.ZodEnum<{
        organization: "organization";
        private: "private";
    }>;
    shares: z.ZodArray<z.ZodObject<{
        userId: z.ZodUUID;
        role: z.ZodEnum<{
            viewer: "viewer";
            editor: "editor";
            owner: "owner";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type WorkflowSharesPutInput = z.infer<typeof WorkflowSharesPutInputSchema>;
export declare const WorkflowSharesResponseSchema: z.ZodObject<{
    visibility: z.ZodEnum<{
        organization: "organization";
        private: "private";
    }>;
    shares: z.ZodArray<z.ZodObject<{
        userId: z.ZodUUID;
        email: z.ZodString;
        displayName: z.ZodNullable<z.ZodString>;
        role: z.ZodEnum<{
            viewer: "viewer";
            editor: "editor";
            owner: "owner";
        }>;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type WorkflowSharesResponse = z.infer<typeof WorkflowSharesResponseSchema>;
export declare const QuickActionSchema: z.ZodObject<{
    id: z.ZodUUID;
    workflowId: z.ZodUUID;
    workflowTitle: z.ZodString;
    name: z.ZodString;
    prompt: z.ZodNullable<z.ZodString>;
    requiresDocument: z.ZodBoolean;
    enabled: z.ZodBoolean;
    sortOrder: z.ZodNumber;
    isDefault: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type QuickAction = z.infer<typeof QuickActionSchema>;
export declare const QuickActionListResponseSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        workflowId: z.ZodUUID;
        workflowTitle: z.ZodString;
        name: z.ZodString;
        prompt: z.ZodNullable<z.ZodString>;
        requiresDocument: z.ZodBoolean;
        enabled: z.ZodBoolean;
        sortOrder: z.ZodNumber;
        isDefault: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    customized: z.ZodBoolean;
}, z.core.$strict>;
export type QuickActionListResponse = z.infer<typeof QuickActionListResponseSchema>;
export declare const QuickActionCreateInputSchema: z.ZodObject<{
    workflowId: z.ZodUUID;
    name: z.ZodString;
    prompt: z.ZodOptional<z.ZodString>;
    requiresDocument: z.ZodDefault<z.ZodBoolean>;
    enabled: z.ZodDefault<z.ZodBoolean>;
    sortOrder: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type QuickActionCreateInput = z.infer<typeof QuickActionCreateInputSchema>;
export declare const QuickActionUpdateInputSchema: z.ZodObject<{
    name: z.ZodOptional<z.ZodString>;
    prompt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    requiresDocument: z.ZodOptional<z.ZodBoolean>;
    enabled: z.ZodOptional<z.ZodBoolean>;
    sortOrder: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type QuickActionUpdateInput = z.infer<typeof QuickActionUpdateInputSchema>;
/** Applied-workflow snapshot metadata on assistant turns (spec §6.3): rides
 * the snapshot-parts mechanism beside data-search-activity. */
export declare const ChatWorkflowAppliedDataSchema: z.ZodObject<{
    workflowId: z.ZodUUID;
    title: z.ZodString;
    scope: z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>;
    source: z.ZodEnum<{
        attached: "attached";
        tool: "tool";
    }>;
    operationId: z.ZodNullable<z.ZodUUID>;
}, z.core.$strict>;
export type ChatWorkflowAppliedData = z.infer<typeof ChatWorkflowAppliedDataSchema>;
/** Slash-menu / picker listing entry — the lightweight S5 hydration shape. */
export declare const WorkflowOptionSchema: z.ZodObject<{
    id: z.ZodUUID;
    slug: z.ZodString;
    scope: z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>;
    title: z.ZodString;
    description: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export declare const WorkflowOptionsResponseSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        slug: z.ZodString;
        scope: z.ZodEnum<{
            built_in: "built_in";
            organization: "organization";
            personal: "personal";
        }>;
        title: z.ZodString;
        description: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type WorkflowOptionsResponse = z.infer<typeof WorkflowOptionsResponseSchema>;
export declare const WORKFLOW_CREATED_AUDIT_EVENT = "workflow.created.v1";
export declare const WORKFLOW_UPDATED_AUDIT_EVENT = "workflow.updated.v1";
export declare const WORKFLOW_DELETED_AUDIT_EVENT = "workflow.deleted.v1";
export declare const WORKFLOW_DUPLICATED_AUDIT_EVENT = "workflow.duplicated.v1";
export declare const WORKFLOW_SHARED_AUDIT_EVENT = "workflow.shared.v1";
export declare const WORKFLOW_SHARE_REVOKED_AUDIT_EVENT = "workflow.share_revoked.v1";
export declare const WORKFLOW_VISIBILITY_CHANGED_AUDIT_EVENT = "workflow.visibility_changed.v1";
export declare const QUICK_ACTION_CREATED_AUDIT_EVENT = "quick_action.created.v1";
export declare const QUICK_ACTION_UPDATED_AUDIT_EVENT = "quick_action.updated.v1";
export declare const QUICK_ACTION_DELETED_AUDIT_EVENT = "quick_action.deleted.v1";
export declare const WORKFLOW_AUDIT_EVENT_TYPES: readonly ["workflow.created.v1", "workflow.updated.v1", "workflow.deleted.v1", "workflow.duplicated.v1", "workflow.shared.v1", "workflow.share_revoked.v1", "workflow.visibility_changed.v1", "quick_action.created.v1", "quick_action.updated.v1", "quick_action.deleted.v1"];
