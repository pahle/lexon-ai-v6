import { z } from 'zod';
export declare const RunStatusSchema: z.ZodEnum<{
    queued: "queued";
    running: "running";
    awaiting_approval: "awaiting_approval";
    completed: "completed";
    failed: "failed";
    cancelling: "cancelling";
    cancelled: "cancelled";
}>;
export type RunStatus = z.infer<typeof RunStatusSchema>;
export declare const RunErrorCodeSchema: z.ZodEnum<{
    AI_BUDGET_EXCEEDED: "AI_BUDGET_EXCEEDED";
    AI_ATTEMPT_LIMIT: "AI_ATTEMPT_LIMIT";
    AI_ITERATION_LIMIT: "AI_ITERATION_LIMIT";
    AI_ACCESS_REVOKED: "AI_ACCESS_REVOKED";
    AI_MODEL_FORBIDDEN: "AI_MODEL_FORBIDDEN";
    AI_PROVIDER_UNAVAILABLE: "AI_PROVIDER_UNAVAILABLE";
    AI_PROVIDER_AUTH: "AI_PROVIDER_AUTH";
    AI_INVALID_TOOL: "AI_INVALID_TOOL";
    AI_TOOL_TIMEOUT: "AI_TOOL_TIMEOUT";
    AI_TOOL_OUTCOME_UNKNOWN: "AI_TOOL_OUTCOME_UNKNOWN";
    AI_CAPACITY_EXCEEDED: "AI_CAPACITY_EXCEEDED";
    AI_OUTPUT_LIMIT: "AI_OUTPUT_LIMIT";
    AI_INTERNAL: "AI_INTERNAL";
}>;
export type RunErrorCode = z.infer<typeof RunErrorCodeSchema>;
export declare const OperationStatusSchema: z.ZodEnum<{
    awaiting_approval: "awaiting_approval";
    completed: "completed";
    failed: "failed";
    pending: "pending";
    approved: "approved";
    rejected: "rejected";
    answered: "answered";
    dismissed: "dismissed";
    expired: "expired";
    outcome_unknown: "outcome_unknown";
}>;
export type OperationStatus = z.infer<typeof OperationStatusSchema>;
export declare const OperationKindSchema: z.ZodEnum<{
    approval: "approval";
    question: "question";
}>;
export type OperationKind = z.infer<typeof OperationKindSchema>;
export declare const ChatOperationSnapshotSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    kind: z.ZodEnum<{
        approval: "approval";
        question: "question";
    }>;
    status: z.ZodEnum<{
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        pending: "pending";
        approved: "approved";
        rejected: "rejected";
        answered: "answered";
        dismissed: "dismissed";
        expired: "expired";
        outcome_unknown: "outcome_unknown";
    }>;
    approvalRequired: z.ZodBoolean;
    snapshotHash: z.ZodString;
    expiresAt: z.ZodNullable<z.ZodISODateTime>;
    decidedAt: z.ZodNullable<z.ZodISODateTime>;
    toolName: z.ZodString;
    input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    display: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    output: z.ZodOptional<z.ZodUnknown>;
}, z.core.$strict>;
export type ChatOperationSnapshot = z.infer<typeof ChatOperationSnapshotSchema>;
export declare const ChatCitationDataSchema: z.ZodObject<{
    citationId: z.ZodString;
    chunkRef: z.ZodObject<{
        documentVersionId: z.ZodUUID;
        chunkIndex: z.ZodNumber;
    }, z.core.$strict>;
    quote: z.ZodString;
    status: z.ZodEnum<{
        verified: "verified";
        unverified: "unverified";
    }>;
    tier: z.ZodUnion<readonly [z.ZodLiteral<1>, z.ZodLiteral<2>, z.ZodLiteral<3>, z.ZodLiteral<4>, z.ZodNull]>;
    ocrLowConfidence: z.ZodBoolean;
    anchor: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    position: z.ZodNumber;
    document: z.ZodOptional<z.ZodObject<{
        documentId: z.ZodUUID;
        projectId: z.ZodNullable<z.ZodUUID>;
        title: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ChatCitationData = z.infer<typeof ChatCitationDataSchema>;
export declare const ChatSearchQueryInterpretationSchema: z.ZodObject<{
    keywordCount: z.ZodNumber;
    articleReferenceCount: z.ZodNumber;
    expansions: z.ZodArray<z.ZodObject<{
        source: z.ZodString;
        abbreviation: z.ZodString;
        expansion: z.ZodString;
    }, z.core.$strict>>;
    truncatedExpansions: z.ZodNumber;
}, z.core.$strict>;
export type ChatSearchQueryInterpretation = z.infer<typeof ChatSearchQueryInterpretationSchema>;
export declare const ChatSearchActivityDataSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    scopeLabel: z.ZodEnum<{
        document: "document";
        all_accessible: "all_accessible";
        matter: "matter";
        personal_library: "personal_library";
        firm_library: "firm_library";
    }>;
    matchCount: z.ZodNumber;
    coverage: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    armStats: z.ZodRecord<z.ZodString, z.ZodNumber>;
    errorCategory: z.ZodNullable<z.ZodEnum<{
        invalid_input: "invalid_input";
        timeout: "timeout";
        unavailable: "unavailable";
    }>>;
    queryText: z.ZodNullable<z.ZodString>;
    interpretation: z.ZodNullable<z.ZodObject<{
        keywordCount: z.ZodNumber;
        articleReferenceCount: z.ZodNumber;
        expansions: z.ZodArray<z.ZodObject<{
            source: z.ZodString;
            abbreviation: z.ZodString;
            expansion: z.ZodString;
        }, z.core.$strict>>;
        truncatedExpansions: z.ZodNumber;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ChatSearchActivityData = z.infer<typeof ChatSearchActivityDataSchema>;
export declare const WebSearchActivityDataSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    v: z.ZodLiteral<1>;
    query: z.ZodString;
    results: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        title: z.ZodString;
    }, z.core.$strict>>;
    errorKind: z.ZodNullable<z.ZodString>;
    state: z.ZodEnum<{
        error: "error";
        started: "started";
        done: "done";
    }>;
}, z.core.$strict>;
export type WebSearchActivityData = z.infer<typeof WebSearchActivityDataSchema>;
export declare const SkillLoadActivityDataSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    v: z.ZodLiteral<1>;
    skillName: z.ZodString;
    scope: z.ZodNullable<z.ZodEnum<{
        built_in: "built_in";
        organization: "organization";
        personal: "personal";
    }>>;
    errorKind: z.ZodNullable<z.ZodString>;
    state: z.ZodEnum<{
        error: "error";
        started: "started";
        done: "done";
    }>;
}, z.core.$strict>;
export type SkillLoadActivityData = z.infer<typeof SkillLoadActivityDataSchema>;
export declare const SkillReferenceActivityDataSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    v: z.ZodLiteral<1>;
    skillName: z.ZodString;
    path: z.ZodString;
    errorKind: z.ZodNullable<z.ZodString>;
    state: z.ZodEnum<{
        error: "error";
        started: "started";
        done: "done";
    }>;
}, z.core.$strict>;
export type SkillReferenceActivityData = z.infer<typeof SkillReferenceActivityDataSchema>;
export declare const WebReadActivityDataSchema: z.ZodObject<{
    operationId: z.ZodUUID;
    v: z.ZodLiteral<1>;
    url: z.ZodString;
    finalUrl: z.ZodNullable<z.ZodString>;
    title: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    errorKind: z.ZodNullable<z.ZodString>;
    state: z.ZodEnum<{
        error: "error";
        started: "started";
        done: "done";
    }>;
}, z.core.$strict>;
export type WebReadActivityData = z.infer<typeof WebReadActivityDataSchema>;
export declare const SubagentActivityLabelSchema: z.ZodEnum<{
    Starting: "Starting";
    "Searching documents\u2026": "Searching documents…";
    "Reading documents\u2026": "Reading documents…";
    "Searching the web\u2026": "Searching the web…";
    "Reading a page\u2026": "Reading a page…";
    "Writing brief\u2026": "Writing brief…";
    Completed: "Completed";
    "Stopped at its limit": "Stopped at its limit";
    "Couldn't finish": "Couldn't finish";
    Stopped: "Stopped";
}>;
export declare const SubagentStreamDataSchema: z.ZodObject<{
    v: z.ZodLiteral<1>;
    delegationId: z.ZodUUID;
    operationId: z.ZodUUID;
    childRunId: z.ZodOptional<z.ZodUUID>;
    parentRunId: z.ZodUUID;
    title: z.ZodString;
    effort: z.ZodEnum<{
        quick: "quick";
        standard: "standard";
        deep: "deep";
    }>;
    model: z.ZodOptional<z.ZodString>;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
        cancelled: "cancelled";
        incomplete: "incomplete";
        refused: "refused";
    }>;
    activity: z.ZodNullable<z.ZodEnum<{
        Starting: "Starting";
        "Searching documents\u2026": "Searching documents…";
        "Reading documents\u2026": "Reading documents…";
        "Searching the web\u2026": "Searching the web…";
        "Reading a page\u2026": "Reading a page…";
        "Writing brief\u2026": "Writing brief…";
        Completed: "Completed";
        "Stopped at its limit": "Stopped at its limit";
        "Couldn't finish": "Couldn't finish";
        Stopped: "Stopped";
    }>>;
    stepCount: z.ZodNumber;
    startedAt: z.ZodOptional<z.ZodISODateTime>;
    completedAt: z.ZodOptional<z.ZodISODateTime>;
    outcomeSummary: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strict>;
export type SubagentStreamData = z.infer<typeof SubagentStreamDataSchema>;
/** Canonical persisted delegation projection attached to an assistant
 * message. Unlike high-frequency live frames this may carry the validated
 * task and bounded returned brief for expansion after reload. */
export declare const SubagentMessageActivityDataSchema: z.ZodObject<{
    v: z.ZodLiteral<1>;
    delegationId: z.ZodUUID;
    operationId: z.ZodUUID;
    childRunId: z.ZodNullable<z.ZodUUID>;
    parentRunId: z.ZodUUID;
    title: z.ZodString;
    effort: z.ZodEnum<{
        quick: "quick";
        standard: "standard";
        deep: "deep";
    }>;
    model: z.ZodNullable<z.ZodString>;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
        cancelled: "cancelled";
        incomplete: "incomplete";
        refused: "refused";
    }>;
    activity: z.ZodNullable<z.ZodEnum<{
        Starting: "Starting";
        "Searching documents\u2026": "Searching documents…";
        "Reading documents\u2026": "Reading documents…";
        "Searching the web\u2026": "Searching the web…";
        "Reading a page\u2026": "Reading a page…";
        "Writing brief\u2026": "Writing brief…";
        Completed: "Completed";
        "Stopped at its limit": "Stopped at its limit";
        "Couldn't finish": "Couldn't finish";
        Stopped: "Stopped";
    }>>;
    stepCount: z.ZodNumber;
    durationMs: z.ZodNullable<z.ZodNumber>;
    outcomeSummary: z.ZodNullable<z.ZodString>;
    activitySummary: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    task: z.ZodString;
    brief: z.ZodString;
    documentIds: z.ZodNullable<z.ZodArray<z.ZodUUID>>;
}, z.core.$strict>;
export type SubagentMessageActivityData = z.infer<typeof SubagentMessageActivityDataSchema>;
export declare const RunJobSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
    sequence: z.ZodNumber;
    expectedVersion: z.ZodNumber;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodUUID;
    }, z.core.$strict>;
    type: z.ZodLiteral<"run.start.v1">;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
    sequence: z.ZodNumber;
    expectedVersion: z.ZodNumber;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodUUID;
    }, z.core.$strict>;
    type: z.ZodLiteral<"run.advance.v1">;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
    sequence: z.ZodNumber;
    expectedVersion: z.ZodNumber;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodUUID;
    }, z.core.$strict>;
    type: z.ZodLiteral<"run.resume.v1">;
}, z.core.$strict>, z.ZodObject<{
    outboxId: z.ZodUUID;
    type: z.ZodLiteral<"platform.noop.v1">;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodOptional<z.ZodUUID>;
    }, z.core.$strict>;
    payload: z.ZodObject<{
        probeId: z.ZodUUID;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    outboxId: z.ZodUUID;
    type: z.ZodLiteral<"chat.title.v1">;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodUUID;
    }, z.core.$strict>;
    payload: z.ZodObject<{
        chatId: z.ZodUUID;
        runId: z.ZodUUID;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    outboxId: z.ZodUUID;
    type: z.ZodLiteral<"chat.cleanup.v1">;
    ctx: z.ZodObject<{
        orgId: z.ZodUUID;
        userId: z.ZodUUID;
    }, z.core.$strict>;
    payload: z.ZodObject<{
        chatId: z.ZodUUID;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"ai.operation-expiry.v1">;
    data: z.ZodObject<{}, z.core.$strict>;
}, z.core.$strict>], "type">;
export type RunJob = z.infer<typeof RunJobSchema>;
export declare const RunStreamEventSchema: z.ZodUnion<readonly [z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"start">;
    messageId: z.ZodUUID;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"status">;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        cancelling: "cancelling";
        cancelled: "cancelled";
    }>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"reset">;
    sequence: z.ZodNumber;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"approval-required">;
    operationId: z.ZodUUID;
    kind: z.ZodOptional<z.ZodLiteral<"approval">>;
    operation: z.ZodOptional<z.ZodObject<{
        operationId: z.ZodUUID;
        status: z.ZodEnum<{
            awaiting_approval: "awaiting_approval";
            completed: "completed";
            failed: "failed";
            pending: "pending";
            approved: "approved";
            rejected: "rejected";
            answered: "answered";
            dismissed: "dismissed";
            expired: "expired";
            outcome_unknown: "outcome_unknown";
        }>;
        approvalRequired: z.ZodBoolean;
        snapshotHash: z.ZodString;
        expiresAt: z.ZodNullable<z.ZodISODateTime>;
        decidedAt: z.ZodNullable<z.ZodISODateTime>;
        toolName: z.ZodString;
        input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        display: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        output: z.ZodOptional<z.ZodUnknown>;
        kind: z.ZodLiteral<"approval">;
    }, z.core.$strict>>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"question-required">;
    operationId: z.ZodUUID;
    kind: z.ZodOptional<z.ZodLiteral<"question">>;
    operation: z.ZodOptional<z.ZodObject<{
        operationId: z.ZodUUID;
        status: z.ZodEnum<{
            awaiting_approval: "awaiting_approval";
            completed: "completed";
            failed: "failed";
            pending: "pending";
            approved: "approved";
            rejected: "rejected";
            answered: "answered";
            dismissed: "dismissed";
            expired: "expired";
            outcome_unknown: "outcome_unknown";
        }>;
        approvalRequired: z.ZodBoolean;
        snapshotHash: z.ZodString;
        expiresAt: z.ZodNullable<z.ZodISODateTime>;
        decidedAt: z.ZodNullable<z.ZodISODateTime>;
        toolName: z.ZodString;
        input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        display: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        output: z.ZodOptional<z.ZodUnknown>;
        kind: z.ZodLiteral<"question">;
    }, z.core.$strict>>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"operation-status">;
    operationId: z.ZodUUID;
    status: z.ZodEnum<{
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        pending: "pending";
        approved: "approved";
        rejected: "rejected";
        answered: "answered";
        dismissed: "dismissed";
        expired: "expired";
        outcome_unknown: "outcome_unknown";
    }>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"finish">;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"error">;
    code: z.ZodEnum<{
        AI_BUDGET_EXCEEDED: "AI_BUDGET_EXCEEDED";
        AI_ATTEMPT_LIMIT: "AI_ATTEMPT_LIMIT";
        AI_ITERATION_LIMIT: "AI_ITERATION_LIMIT";
        AI_ACCESS_REVOKED: "AI_ACCESS_REVOKED";
        AI_MODEL_FORBIDDEN: "AI_MODEL_FORBIDDEN";
        AI_PROVIDER_UNAVAILABLE: "AI_PROVIDER_UNAVAILABLE";
        AI_PROVIDER_AUTH: "AI_PROVIDER_AUTH";
        AI_INVALID_TOOL: "AI_INVALID_TOOL";
        AI_TOOL_TIMEOUT: "AI_TOOL_TIMEOUT";
        AI_TOOL_OUTCOME_UNKNOWN: "AI_TOOL_OUTCOME_UNKNOWN";
        AI_CAPACITY_EXCEEDED: "AI_CAPACITY_EXCEEDED";
        AI_OUTPUT_LIMIT: "AI_OUTPUT_LIMIT";
        AI_INTERNAL: "AI_INTERNAL";
    }>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"start-step">;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"finish-step">;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"reset-step">;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"text-start">;
    id: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"text-delta">;
    id: z.ZodString;
    delta: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"text-end">;
    id: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-input-start">;
    toolCallId: z.ZodString;
    toolName: z.ZodString;
    inputEncoding: z.ZodOptional<z.ZodEnum<{
        json: "json";
        text: "text";
    }>>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-input-delta">;
    toolCallId: z.ZodString;
    inputTextDelta: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-input-available">;
    toolCallId: z.ZodString;
    toolName: z.ZodString;
    operationId: z.ZodOptional<z.ZodUUID>;
    input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-approval-request">;
    toolCallId: z.ZodString;
    approvalId: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-approval-response">;
    approvalId: z.ZodString;
    approved: z.ZodBoolean;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-output-available">;
    toolCallId: z.ZodString;
    operationId: z.ZodOptional<z.ZodUUID>;
    output: z.ZodOptional<z.ZodUnknown>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool-output-denied">;
    toolCallId: z.ZodString;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-citation">;
    id: z.ZodString;
    data: z.ZodObject<{
        citationId: z.ZodString;
        chunkRef: z.ZodObject<{
            documentVersionId: z.ZodUUID;
            chunkIndex: z.ZodNumber;
        }, z.core.$strict>;
        quote: z.ZodString;
        status: z.ZodEnum<{
            verified: "verified";
            unverified: "unverified";
        }>;
        tier: z.ZodUnion<readonly [z.ZodLiteral<1>, z.ZodLiteral<2>, z.ZodLiteral<3>, z.ZodLiteral<4>, z.ZodNull]>;
        ocrLowConfidence: z.ZodBoolean;
        anchor: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        position: z.ZodNumber;
        document: z.ZodOptional<z.ZodObject<{
            documentId: z.ZodUUID;
            projectId: z.ZodNullable<z.ZodUUID>;
            title: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-search-activity">;
    id: z.ZodString;
    data: z.ZodObject<{
        operationId: z.ZodUUID;
        scopeLabel: z.ZodEnum<{
            document: "document";
            all_accessible: "all_accessible";
            matter: "matter";
            personal_library: "personal_library";
            firm_library: "firm_library";
        }>;
        matchCount: z.ZodNumber;
        coverage: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        armStats: z.ZodRecord<z.ZodString, z.ZodNumber>;
        errorCategory: z.ZodNullable<z.ZodEnum<{
            invalid_input: "invalid_input";
            timeout: "timeout";
            unavailable: "unavailable";
        }>>;
        queryText: z.ZodNullable<z.ZodString>;
        interpretation: z.ZodNullable<z.ZodObject<{
            keywordCount: z.ZodNumber;
            articleReferenceCount: z.ZodNumber;
            expansions: z.ZodArray<z.ZodObject<{
                source: z.ZodString;
                abbreviation: z.ZodString;
                expansion: z.ZodString;
            }, z.core.$strict>>;
            truncatedExpansions: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-web-search">;
    id: z.ZodString;
    data: z.ZodObject<{
        operationId: z.ZodUUID;
        v: z.ZodLiteral<1>;
        query: z.ZodString;
        results: z.ZodArray<z.ZodObject<{
            url: z.ZodString;
            title: z.ZodString;
        }, z.core.$strict>>;
        errorKind: z.ZodNullable<z.ZodString>;
        state: z.ZodEnum<{
            error: "error";
            started: "started";
            done: "done";
        }>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-web-read">;
    id: z.ZodString;
    data: z.ZodObject<{
        operationId: z.ZodUUID;
        v: z.ZodLiteral<1>;
        url: z.ZodString;
        finalUrl: z.ZodNullable<z.ZodString>;
        title: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        errorKind: z.ZodNullable<z.ZodString>;
        state: z.ZodEnum<{
            error: "error";
            started: "started";
            done: "done";
        }>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-skill-load">;
    id: z.ZodString;
    data: z.ZodObject<{
        operationId: z.ZodUUID;
        v: z.ZodLiteral<1>;
        skillName: z.ZodString;
        scope: z.ZodNullable<z.ZodEnum<{
            built_in: "built_in";
            organization: "organization";
            personal: "personal";
        }>>;
        errorKind: z.ZodNullable<z.ZodString>;
        state: z.ZodEnum<{
            error: "error";
            started: "started";
            done: "done";
        }>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-skill-reference">;
    id: z.ZodString;
    data: z.ZodObject<{
        operationId: z.ZodUUID;
        v: z.ZodLiteral<1>;
        skillName: z.ZodString;
        path: z.ZodString;
        errorKind: z.ZodNullable<z.ZodString>;
        state: z.ZodEnum<{
            error: "error";
            started: "started";
            done: "done";
        }>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-workflow-applied">;
    id: z.ZodString;
    data: z.ZodObject<{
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
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"data-subagent">;
    id: z.ZodString;
    data: z.ZodObject<{
        v: z.ZodLiteral<1>;
        delegationId: z.ZodUUID;
        operationId: z.ZodUUID;
        childRunId: z.ZodOptional<z.ZodUUID>;
        parentRunId: z.ZodUUID;
        title: z.ZodString;
        effort: z.ZodEnum<{
            quick: "quick";
            standard: "standard";
            deep: "deep";
        }>;
        model: z.ZodOptional<z.ZodString>;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
            cancelled: "cancelled";
            incomplete: "incomplete";
            refused: "refused";
        }>;
        activity: z.ZodNullable<z.ZodEnum<{
            Starting: "Starting";
            "Searching documents\u2026": "Searching documents…";
            "Reading documents\u2026": "Reading documents…";
            "Searching the web\u2026": "Searching the web…";
            "Reading a page\u2026": "Reading a page…";
            "Writing brief\u2026": "Writing brief…";
            Completed: "Completed";
            "Stopped at its limit": "Stopped at its limit";
            "Couldn't finish": "Couldn't finish";
            Stopped: "Stopped";
        }>>;
        stepCount: z.ZodNumber;
        startedAt: z.ZodOptional<z.ZodISODateTime>;
        completedAt: z.ZodOptional<z.ZodISODateTime>;
        outcomeSummary: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    }, z.core.$strict>;
    version: z.ZodLiteral<1>;
    runId: z.ZodUUID;
}, z.core.$strict>], "type">, z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<2>;
    type: z.ZodLiteral<"reasoning-start">;
    runId: z.ZodUUID;
    id: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<2>;
    type: z.ZodLiteral<"reasoning-delta">;
    runId: z.ZodUUID;
    id: z.ZodString;
    delta: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<2>;
    type: z.ZodLiteral<"reasoning-end">;
    runId: z.ZodUUID;
    id: z.ZodString;
    durationMs: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>], "type">]>;
export type RunStreamEvent = z.infer<typeof RunStreamEventSchema>;
