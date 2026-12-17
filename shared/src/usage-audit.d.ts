import { z } from 'zod';
export declare const DecimalCreditsSchema: z.ZodString;
export declare const UsageThresholdStateSchema: z.ZodEnum<{
    normal: "normal";
    warning: "warning";
    exceeded: "exceeded";
    unlimited: "unlimited";
}>;
export declare const UsageSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    orgId: z.ZodUUID;
    periodStart: z.ZodISODateTime;
    usedCredits: z.ZodString;
    monthlyCreditLimit: z.ZodNullable<z.ZodString>;
    ratioBasisPoints: z.ZodNullable<z.ZodNumber>;
    thresholdState: z.ZodEnum<{
        normal: "normal";
        warning: "warning";
        exceeded: "exceeded";
        unlimited: "unlimited";
    }>;
    canManage: z.ZodBoolean;
}, z.core.$strict>;
export type UsageSummary = z.infer<typeof UsageSummarySchema>;
export declare const UsageLimitInputSchema: z.ZodObject<{
    monthlyCreditLimit: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export declare const QuotaAdmissionSchema: z.ZodObject<{
    state: z.ZodEnum<{
        normal: "normal";
        warning: "warning";
    }>;
    usageCredits: z.ZodString;
    monthlyCreditLimit: z.ZodString;
    ratioBasisPoints: z.ZodNumber;
    thresholdBasisPoints: z.ZodLiteral<8000>;
}, z.core.$strict>;
export type QuotaAdmission = z.infer<typeof QuotaAdmissionSchema>;
export declare const AuditOutcomeSchema: z.ZodEnum<{
    success: "success";
    refused: "refused";
    failure: "failure";
}>;
export declare const AuditEventRowSchema: z.ZodObject<{
    eventId: z.ZodUUID;
    version: z.ZodLiteral<1>;
    type: z.ZodString;
    occurredAt: z.ZodISODateTime;
    outcome: z.ZodEnum<{
        success: "success";
        refused: "refused";
        failure: "failure";
    }>;
    actorUserId: z.ZodNullable<z.ZodUUID>;
    subjectUserId: z.ZodNullable<z.ZodUUID>;
    sessionId: z.ZodNullable<z.ZodUUID>;
    orgId: z.ZodNullable<z.ZodUUID>;
    invitationId: z.ZodNullable<z.ZodUUID>;
    memberId: z.ZodNullable<z.ZodUUID>;
    requestId: z.ZodNullable<z.ZodUUID>;
    metadata: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, z.core.$strict>;
export type AuditEventRow = z.infer<typeof AuditEventRowSchema>;
export declare const AuditEventPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        eventId: z.ZodUUID;
        version: z.ZodLiteral<1>;
        type: z.ZodString;
        occurredAt: z.ZodISODateTime;
        outcome: z.ZodEnum<{
            success: "success";
            refused: "refused";
            failure: "failure";
        }>;
        actorUserId: z.ZodNullable<z.ZodUUID>;
        subjectUserId: z.ZodNullable<z.ZodUUID>;
        sessionId: z.ZodNullable<z.ZodUUID>;
        orgId: z.ZodNullable<z.ZodUUID>;
        invitationId: z.ZodNullable<z.ZodUUID>;
        memberId: z.ZodNullable<z.ZodUUID>;
        requestId: z.ZodNullable<z.ZodUUID>;
        metadata: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type AuditEventPage = z.infer<typeof AuditEventPageSchema>;
export declare const AuditQuerySchema: z.ZodObject<{
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
    type: z.ZodOptional<z.ZodString>;
    category: z.ZodOptional<z.ZodEnum<{
        organization: "organization";
        document: "document";
        project: "project";
        chat: "chat";
        identity: "identity";
        platform: "platform";
        folder: "folder";
        memory: "memory";
        workflow: "workflow";
        quick_action: "quick_action";
        usage: "usage";
        audit: "audit";
    }>>;
    outcome: z.ZodOptional<z.ZodEnum<{
        success: "success";
        refused: "refused";
        failure: "failure";
    }>>;
    from: z.ZodOptional<z.ZodISODateTime>;
    to: z.ZodOptional<z.ZodISODateTime>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type AuditQuery = z.infer<typeof AuditQuerySchema>;
export declare const AuditActorSchema: z.ZodObject<{
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodString;
}, z.core.$strict>;
export type AuditActor = z.infer<typeof AuditActorSchema>;
export declare const AuditActorPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        userId: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodString;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const AuditExportScopeSchema: z.ZodEnum<{
    organization: "organization";
    personal: "personal";
}>;
export declare const AuditExportStatusSchema: z.ZodEnum<{
    queued: "queued";
    running: "running";
    completed: "completed";
    failed: "failed";
    expired: "expired";
}>;
export declare const AuditExportJobSchema: z.ZodObject<{
    exportId: z.ZodUUID;
    scope: z.ZodEnum<{
        organization: "organization";
        personal: "personal";
    }>;
    orgId: z.ZodNullable<z.ZodUUID>;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
        expired: "expired";
    }>;
    rowCount: z.ZodNullable<z.ZodNumber>;
    byteCount: z.ZodNullable<z.ZodNumber>;
    errorCode: z.ZodNullable<z.ZodString>;
    createdAt: z.ZodISODateTime;
    completedAt: z.ZodNullable<z.ZodISODateTime>;
    expiresAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export type AuditExportJob = z.infer<typeof AuditExportJobSchema>;
export declare const AuditExportRequestSchema: z.ZodObject<{
    scope: z.ZodEnum<{
        organization: "organization";
        personal: "personal";
    }>;
    filters: z.ZodObject<{
        type: z.ZodOptional<z.ZodOptional<z.ZodString>>;
        outcome: z.ZodOptional<z.ZodOptional<z.ZodEnum<{
            success: "success";
            refused: "refused";
            failure: "failure";
        }>>>;
        actorUserId: z.ZodOptional<z.ZodOptional<z.ZodUUID>>;
        category: z.ZodOptional<z.ZodOptional<z.ZodEnum<{
            organization: "organization";
            document: "document";
            project: "project";
            chat: "chat";
            identity: "identity";
            platform: "platform";
            folder: "folder";
            memory: "memory";
            workflow: "workflow";
            quick_action: "quick_action";
            usage: "usage";
            audit: "audit";
        }>>>;
        from: z.ZodOptional<z.ZodOptional<z.ZodISODateTime>>;
        to: z.ZodOptional<z.ZodOptional<z.ZodISODateTime>>;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const AuditExportJobPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        exportId: z.ZodUUID;
        scope: z.ZodEnum<{
            organization: "organization";
            personal: "personal";
        }>;
        orgId: z.ZodNullable<z.ZodUUID>;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
            expired: "expired";
        }>;
        rowCount: z.ZodNullable<z.ZodNumber>;
        byteCount: z.ZodNullable<z.ZodNumber>;
        errorCode: z.ZodNullable<z.ZodString>;
        createdAt: z.ZodISODateTime;
        completedAt: z.ZodNullable<z.ZodISODateTime>;
        expiresAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
