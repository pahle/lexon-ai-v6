import { z } from 'zod';
export declare const LegalHoldResourceTypeSchema: z.ZodEnum<{
    document: "document";
    project: "project";
}>;
export declare const LegalHoldSetInputSchema: z.ZodObject<{
    resourceType: z.ZodEnum<{
        document: "document";
        project: "project";
    }>;
    resourceId: z.ZodUUID;
    basisNote: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type LegalHoldResourceType = z.infer<typeof LegalHoldResourceTypeSchema>;
export type LegalHoldSetInput = z.infer<typeof LegalHoldSetInputSchema>;
export declare const LegalHoldRecordSchema: z.ZodObject<{
    id: z.ZodUUID;
    resourceType: z.ZodEnum<{
        document: "document";
        project: "project";
    }>;
    resourceId: z.ZodUUID;
    setByUserId: z.ZodUUID;
    basisNote: z.ZodNullable<z.ZodString>;
    setAt: z.ZodISODateTime;
}, z.core.$strict>;
export type LegalHoldRecordContract = z.infer<typeof LegalHoldRecordSchema>;
export declare const LegalHoldListResponseSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        resourceType: z.ZodEnum<{
            document: "document";
            project: "project";
        }>;
        resourceId: z.ZodUUID;
        setByUserId: z.ZodUUID;
        basisNote: z.ZodNullable<z.ZodString>;
        setAt: z.ZodISODateTime;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type LegalHoldListResponse = z.infer<typeof LegalHoldListResponseSchema>;
export declare const LegalHoldListQuerySchema: z.ZodUnion<readonly [z.ZodObject<{}, z.core.$strict>, z.ZodObject<{
    projectId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    resourceType: z.ZodEnum<{
        document: "document";
        project: "project";
    }>;
    resourceId: z.ZodUUID;
}, z.core.$strict>]>;
export type LegalHoldListQuery = z.infer<typeof LegalHoldListQuerySchema>;
export declare const RetentionPolicyInputSchema: z.ZodObject<{
    conversationsRetentionDays: z.ZodNullable<z.ZodNumber>;
    documentsRetentionDays: z.ZodNullable<z.ZodNumber>;
    aiResultsRetentionDays: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>;
export type RetentionPolicyInput = z.infer<typeof RetentionPolicyInputSchema>;
export declare const RetentionWarningResourceTypeSchema: z.ZodEnum<{
    document: "document";
    chat: "chat";
    ai_run_artifacts: "ai_run_artifacts";
}>;
export declare const RetentionWarningItemSchema: z.ZodObject<{
    id: z.ZodUUID;
    batchId: z.ZodUUID;
    resourceType: z.ZodEnum<{
        document: "document";
        chat: "chat";
        ai_run_artifacts: "ai_run_artifacts";
    }>;
    resourceId: z.ZodUUID;
    status: z.ZodEnum<{
        failed: "failed";
        cancelled: "cancelled";
        pending: "pending";
        held: "held";
        executed: "executed";
    }>;
    deleteAfter: z.ZodISODateTime;
    title: z.ZodNullable<z.ZodString>;
    heldLegalHoldId: z.ZodNullable<z.ZodUUID>;
    failureCode: z.ZodNullable<z.ZodString>;
    documentProjectId: z.ZodNullable<z.ZodUUID>;
    documentVersionCount: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>;
export declare const RetentionWarningBatchSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodEnum<{
        cancelled: "cancelled";
        executed: "executed";
        open: "open";
    }>;
    warnedAt: z.ZodISODateTime;
    deleteAfter: z.ZodISODateTime;
    itemCount: z.ZodNumber;
    heldCount: z.ZodNumber;
    failedCount: z.ZodNumber;
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        batchId: z.ZodUUID;
        resourceType: z.ZodEnum<{
            document: "document";
            chat: "chat";
            ai_run_artifacts: "ai_run_artifacts";
        }>;
        resourceId: z.ZodUUID;
        status: z.ZodEnum<{
            failed: "failed";
            cancelled: "cancelled";
            pending: "pending";
            held: "held";
            executed: "executed";
        }>;
        deleteAfter: z.ZodISODateTime;
        title: z.ZodNullable<z.ZodString>;
        heldLegalHoldId: z.ZodNullable<z.ZodUUID>;
        failureCode: z.ZodNullable<z.ZodString>;
        documentProjectId: z.ZodNullable<z.ZodUUID>;
        documentVersionCount: z.ZodNullable<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const RetentionWarningsResponseSchema: z.ZodObject<{
    batches: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        status: z.ZodEnum<{
            cancelled: "cancelled";
            executed: "executed";
            open: "open";
        }>;
        warnedAt: z.ZodISODateTime;
        deleteAfter: z.ZodISODateTime;
        itemCount: z.ZodNumber;
        heldCount: z.ZodNumber;
        failedCount: z.ZodNumber;
        items: z.ZodArray<z.ZodObject<{
            id: z.ZodUUID;
            batchId: z.ZodUUID;
            resourceType: z.ZodEnum<{
                document: "document";
                chat: "chat";
                ai_run_artifacts: "ai_run_artifacts";
            }>;
            resourceId: z.ZodUUID;
            status: z.ZodEnum<{
                failed: "failed";
                cancelled: "cancelled";
                pending: "pending";
                held: "held";
                executed: "executed";
            }>;
            deleteAfter: z.ZodISODateTime;
            title: z.ZodNullable<z.ZodString>;
            heldLegalHoldId: z.ZodNullable<z.ZodUUID>;
            failureCode: z.ZodNullable<z.ZodString>;
            documentProjectId: z.ZodNullable<z.ZodUUID>;
            documentVersionCount: z.ZodNullable<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type RetentionWarningsResponse = z.infer<typeof RetentionWarningsResponseSchema>;
export declare const RetentionRetryResponseSchema: z.ZodObject<{
    retriedCount: z.ZodNumber;
}, z.core.$strict>;
export type RetentionRetryResponse = z.infer<typeof RetentionRetryResponseSchema>;
export declare const PersonalExportJobStatusSchema: z.ZodEnum<{
    queued: "queued";
    running: "running";
    completed: "completed";
    failed: "failed";
    expired: "expired";
}>;
export declare const PersonalExportJobSchema: z.ZodObject<{
    exportId: z.ZodUUID;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
        expired: "expired";
    }>;
    fileCount: z.ZodNullable<z.ZodNumber>;
    byteCount: z.ZodNullable<z.ZodNumber>;
    errorCode: z.ZodNullable<z.ZodString>;
    createdAt: z.ZodISODateTime;
    completedAt: z.ZodNullable<z.ZodISODateTime>;
    expiresAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export type PersonalExportJob = z.infer<typeof PersonalExportJobSchema>;
export declare const PersonalExportJobPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        exportId: z.ZodUUID;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
            expired: "expired";
        }>;
        fileCount: z.ZodNullable<z.ZodNumber>;
        byteCount: z.ZodNullable<z.ZodNumber>;
        errorCode: z.ZodNullable<z.ZodString>;
        createdAt: z.ZodISODateTime;
        completedAt: z.ZodNullable<z.ZodISODateTime>;
        expiresAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type PersonalExportJobPage = z.infer<typeof PersonalExportJobPageSchema>;
export declare const PersonalExportRequestResponseSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodLiteral<"queued">;
}, z.core.$strict>;
export type PersonalExportRequestResponse = z.infer<typeof PersonalExportRequestResponseSchema>;
export declare const OrganizationDeletionJobSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
    }>;
    errorCode: z.ZodNullable<z.ZodString>;
    createdAt: z.ZodISODateTime;
    startedAt: z.ZodNullable<z.ZodISODateTime>;
    completedAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export type OrganizationDeletionJob = z.infer<typeof OrganizationDeletionJobSchema>;
export declare const OrganizationDeletionStatusResponseSchema: z.ZodObject<{
    job: z.ZodNullable<z.ZodObject<{
        id: z.ZodUUID;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
        }>;
        errorCode: z.ZodNullable<z.ZodString>;
        createdAt: z.ZodISODateTime;
        startedAt: z.ZodNullable<z.ZodISODateTime>;
        completedAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type OrganizationDeletionStatusResponse = z.infer<typeof OrganizationDeletionStatusResponseSchema>;
export declare const OrganizationDeletionRequestSchema: z.ZodObject<{
    organizationName: z.ZodString;
    confirmIrreversible: z.ZodLiteral<true>;
}, z.core.$strict>;
export type OrganizationDeletionRequest = z.infer<typeof OrganizationDeletionRequestSchema>;
export declare const OrganizationDeletionRequestResponseSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodLiteral<"queued">;
}, z.core.$strict>;
export type OrganizationDeletionRequestResponse = z.infer<typeof OrganizationDeletionRequestResponseSchema>;
export declare const AccountDeletionRequestSchema: z.ZodObject<{
    confirmIrreversible: z.ZodLiteral<true>;
}, z.core.$strict>;
export type AccountDeletionRequest = z.infer<typeof AccountDeletionRequestSchema>;
export declare const AccountDeletionRequestResponseSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodLiteral<"queued">;
}, z.core.$strict>;
export type AccountDeletionRequestResponse = z.infer<typeof AccountDeletionRequestResponseSchema>;
export declare const AccountDeletionStatusResponseSchema: z.ZodObject<{
    job: z.ZodNullable<z.ZodObject<{
        id: z.ZodUUID;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
        }>;
        errorCode: z.ZodNullable<z.ZodString>;
        createdAt: z.ZodISODateTime;
        startedAt: z.ZodNullable<z.ZodISODateTime>;
        completedAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type AccountDeletionStatusResponse = z.infer<typeof AccountDeletionStatusResponseSchema>;
