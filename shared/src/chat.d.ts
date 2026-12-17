import { z } from 'zod';
import { ChatOperationSnapshotSchema } from './ai-run.js';
import type { ChatShareSummary, ShareAddInput } from './projects.js';
export { ChatOperationSnapshotSchema };
export type { ChatOperationSnapshot } from './ai-run.js';
export declare const ChatStreamRecoveryModeSchema: z.ZodEnum<{
    snapshot: "snapshot";
    incremental: "incremental";
}>;
export type ChatStreamRecoveryMode = z.infer<typeof ChatStreamRecoveryModeSchema>;
export declare const CHAT_STREAM_RECOVERY_HEADER = "x-lexon-stream-recovery";
export declare const CHAT_STREAM_RECOVERY_RESULT_HEADER = "x-lexon-stream-recovery-result";
export declare const ChatEffortSchema: z.ZodEnum<{
    high: "high";
    max: "max";
}>;
export type ChatEffort = z.infer<typeof ChatEffortSchema>;
export declare const ChatFeedbackSchema: z.ZodNullable<z.ZodEnum<{
    good: "good";
    bad: "bad";
}>>;
export type ChatFeedback = z.infer<typeof ChatFeedbackSchema>;
export declare const ChatMessageSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    id: z.ZodUUID;
    role: z.ZodLiteral<"user">;
    parentId: z.ZodNullable<z.ZodUUID>;
    text: z.ZodString;
    effort: z.ZodEnum<{
        high: "high";
        max: "max";
    }>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodUUID;
    role: z.ZodLiteral<"assistant">;
    parentId: z.ZodUUID;
    runId: z.ZodUUID;
    requestId: z.ZodOptional<z.ZodNullable<z.ZodUUID>>;
    text: z.ZodString;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        cancelling: "cancelling";
        cancelled: "cancelled";
    }>;
    reasoningSummary: z.ZodNullable<z.ZodString>;
    reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
    feedback: z.ZodNullable<z.ZodEnum<{
        good: "good";
        bad: "bad";
    }>>;
    operations: z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>;
    citations: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>>;
    searchActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>>;
    webActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
    }, z.core.$strict>, z.ZodObject<{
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
    }, z.core.$strict>]>>>;
    skillActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
    }, z.core.$strict>, z.ZodObject<{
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
    }, z.core.$strict>]>>>;
    workflowApplied: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>>;
    subagentActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>], "role">;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export declare const ChatMutationResultSchema: z.ZodObject<{
    chatId: z.ZodUUID;
    userMessageId: z.ZodUUID;
    assistantMessageId: z.ZodUUID;
    runId: z.ZodUUID;
    quotaAdmission: z.ZodOptional<z.ZodObject<{
        state: z.ZodEnum<{
            normal: "normal";
            warning: "warning";
        }>;
        usageCredits: z.ZodString;
        monthlyCreditLimit: z.ZodString;
        ratioBasisPoints: z.ZodNumber;
        thresholdBasisPoints: z.ZodLiteral<8000>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ChatMutationResult = z.infer<typeof ChatMutationResultSchema>;
export declare const ChatTreeSchema: z.ZodObject<{
    id: z.ZodUUID;
    title: z.ZodString;
    messages: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        id: z.ZodUUID;
        role: z.ZodLiteral<"user">;
        parentId: z.ZodNullable<z.ZodUUID>;
        text: z.ZodString;
        effort: z.ZodEnum<{
            high: "high";
            max: "max";
        }>;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodUUID;
        role: z.ZodLiteral<"assistant">;
        parentId: z.ZodUUID;
        runId: z.ZodUUID;
        requestId: z.ZodOptional<z.ZodNullable<z.ZodUUID>>;
        text: z.ZodString;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            awaiting_approval: "awaiting_approval";
            completed: "completed";
            failed: "failed";
            cancelling: "cancelling";
            cancelled: "cancelled";
        }>;
        reasoningSummary: z.ZodNullable<z.ZodString>;
        reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
        feedback: z.ZodNullable<z.ZodEnum<{
            good: "good";
            bad: "bad";
        }>>;
        operations: z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>;
        citations: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        searchActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        webActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
        }, z.core.$strict>, z.ZodObject<{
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
        }, z.core.$strict>]>>>;
        skillActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
        }, z.core.$strict>, z.ZodObject<{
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
        }, z.core.$strict>]>>>;
        workflowApplied: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        subagentActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>], "role">>;
    viewedLeafId: z.ZodNullable<z.ZodUUID>;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type ChatTree = z.infer<typeof ChatTreeSchema>;
export declare const ChatAccessSchema: z.ZodEnum<{
    owner: "owner";
    reader: "reader";
}>;
export type ChatAccess = z.infer<typeof ChatAccessSchema>;
export declare const ChatDetailSchema: z.ZodObject<{
    access: z.ZodEnum<{
        owner: "owner";
        reader: "reader";
    }>;
    ownerName: z.ZodOptional<z.ZodString>;
    projectId: z.ZodOptional<z.ZodUUID>;
    projectName: z.ZodOptional<z.ZodString>;
    id: z.ZodUUID;
    title: z.ZodString;
    messages: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        id: z.ZodUUID;
        role: z.ZodLiteral<"user">;
        parentId: z.ZodNullable<z.ZodUUID>;
        text: z.ZodString;
        effort: z.ZodEnum<{
            high: "high";
            max: "max";
        }>;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodUUID;
        role: z.ZodLiteral<"assistant">;
        parentId: z.ZodUUID;
        runId: z.ZodUUID;
        requestId: z.ZodOptional<z.ZodNullable<z.ZodUUID>>;
        text: z.ZodString;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            awaiting_approval: "awaiting_approval";
            completed: "completed";
            failed: "failed";
            cancelling: "cancelling";
            cancelled: "cancelled";
        }>;
        reasoningSummary: z.ZodNullable<z.ZodString>;
        reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
        feedback: z.ZodNullable<z.ZodEnum<{
            good: "good";
            bad: "bad";
        }>>;
        operations: z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>;
        citations: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        searchActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        webActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
        }, z.core.$strict>, z.ZodObject<{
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
        }, z.core.$strict>]>>>;
        skillActivity: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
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
        }, z.core.$strict>, z.ZodObject<{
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
        }, z.core.$strict>]>>>;
        workflowApplied: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        subagentActivity: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>], "role">>;
    viewedLeafId: z.ZodNullable<z.ZodUUID>;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type ChatDetail = z.infer<typeof ChatDetailSchema>;
export declare const ChatListScopeSchema: z.ZodEnum<{
    shared: "shared";
    own: "own";
}>;
export type ChatListScope = z.infer<typeof ChatListScopeSchema>;
export declare const ChatPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        title: z.ZodString;
        updatedAt: z.ZodISODateTime;
        lastMessageAt: z.ZodNullable<z.ZodISODateTime>;
        awaitingUser: z.ZodBoolean;
        projectName: z.ZodOptional<z.ZodString>;
        ownerName: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type ChatPage = z.infer<typeof ChatPageSchema>;
export declare const ChatIdentityFallbackEventSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"identity-fallback">;
    reason: z.ZodEnum<{
        membership_removed: "membership_removed";
        selection_repaired: "selection_repaired";
    }>;
    orgId: z.ZodUUID;
}, z.core.$strict>;
export type ChatIdentityFallbackEvent = z.infer<typeof ChatIdentityFallbackEventSchema>;
export declare const ChatInvalidationEventSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"chat.invalidated">;
    chatId: z.ZodNullable<z.ZodUUID>;
}, z.core.$strict>;
export type ChatInvalidationEvent = z.infer<typeof ChatInvalidationEventSchema>;
export declare const RenameChatInputSchema: z.ZodObject<{
    title: z.ZodString;
}, z.core.$strict>;
export type RenameChatInput = z.infer<typeof RenameChatInputSchema>;
export declare const ChatSearchRequestSchema: z.ZodObject<{
    query: z.ZodString;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type ChatSearchRequest = z.infer<typeof ChatSearchRequestSchema>;
export declare const ChatSearchPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        chatId: z.ZodUUID;
        title: z.ZodString;
        messageId: z.ZodNullable<z.ZodUUID>;
        excerpt: z.ZodString;
        matchStart: z.ZodNullable<z.ZodNumber>;
        matchEnd: z.ZodNullable<z.ZodNumber>;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type ChatSearchPage = z.infer<typeof ChatSearchPageSchema>;
export declare const ChatSearchMatchSchema: z.ZodObject<{
    leafId: z.ZodUUID;
    messageId: z.ZodUUID;
}, z.core.$strict>;
export type ChatSearchMatch = z.infer<typeof ChatSearchMatchSchema>;
export declare const SetChatFeedbackInputSchema: z.ZodObject<{
    rating: z.ZodNullable<z.ZodEnum<{
        good: "good";
        bad: "bad";
    }>>;
}, z.core.$strict>;
export type SetChatFeedbackInput = z.infer<typeof SetChatFeedbackInputSchema>;
export declare const ChatDocumentOptionSchema: z.ZodObject<{
    documentId: z.ZodUUID;
    documentVersionId: z.ZodUUID;
    title: z.ZodString;
    projectId: z.ZodNullable<z.ZodUUID>;
    containerLabel: z.ZodString;
}, z.core.$strict>;
export type ChatDocumentOption = z.infer<typeof ChatDocumentOptionSchema>;
export declare const ChatDocumentOptionsSchema: z.ZodArray<z.ZodObject<{
    documentId: z.ZodUUID;
    documentVersionId: z.ZodUUID;
    title: z.ZodString;
    projectId: z.ZodNullable<z.ZodUUID>;
    containerLabel: z.ZodString;
}, z.core.$strict>>;
export declare const CreateChatInputSchema: z.ZodObject<{
    chatId: z.ZodUUID;
    userMessageId: z.ZodUUID;
    requestId: z.ZodUUID;
    text: z.ZodString;
    effort: z.ZodEnum<{
        high: "high";
        max: "max";
    }>;
    projectId: z.ZodOptional<z.ZodUUID>;
    documentVersionIds: z.ZodOptional<z.ZodArray<z.ZodUUID>>;
    skillKeys: z.ZodOptional<z.ZodArray<z.ZodString>>;
    workflowId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type CreateChatInput = z.infer<typeof CreateChatInputSchema>;
export declare const SendMessageInputSchema: z.ZodObject<{
    userMessageId: z.ZodUUID;
    parentMessageId: z.ZodNullable<z.ZodUUID>;
    text: z.ZodString;
    effort: z.ZodEnum<{
        high: "high";
        max: "max";
    }>;
    documentVersionIds: z.ZodOptional<z.ZodArray<z.ZodUUID>>;
    skillKeys: z.ZodOptional<z.ZodArray<z.ZodString>>;
    workflowId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>;
export declare const EditMessageInputSchema: z.ZodObject<{
    messageId: z.ZodUUID;
    newMessageId: z.ZodUUID;
    text: z.ZodString;
    effort: z.ZodEnum<{
        high: "high";
        max: "max";
    }>;
}, z.core.$strict>;
export type EditMessageInput = z.infer<typeof EditMessageInputSchema>;
export declare const RegenerateInputSchema: z.ZodObject<{
    messageId: z.ZodUUID;
    requestId: z.ZodUUID;
}, z.core.$strict>;
export type RegenerateInput = z.infer<typeof RegenerateInputSchema>;
export declare const ViewedLeafInputSchema: z.ZodObject<{
    leafId: z.ZodUUID;
}, z.core.$strict>;
export type ViewedLeafInput = z.infer<typeof ViewedLeafInputSchema>;
export declare const ChatSnapshotPartSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"text">;
    id: z.ZodString;
    text: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"reasoning">;
    id: z.ZodString;
    text: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"tool">;
    id: z.ZodString;
    toolCallId: z.ZodString;
    toolName: z.ZodString;
    operationId: z.ZodUUID;
    input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    output: z.ZodOptional<z.ZodUnknown>;
    outcome: z.ZodEnum<{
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
}, z.core.$strict>], "type">;
export declare const ChatSnapshotMetadataSchema: z.ZodObject<{
    runId: z.ZodUUID;
    messageId: z.ZodUUID;
    attemptId: z.ZodNullable<z.ZodUUID>;
    generation: z.ZodNullable<z.ZodNumber>;
    revision: z.ZodNumber;
    eventId: z.ZodNullable<z.ZodString>;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        cancelling: "cancelling";
        cancelled: "cancelled";
    }>;
    errorCode: z.ZodNullable<z.ZodEnum<{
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
    }>>;
    reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>;
export declare const ChatSnapshotSchema: z.ZodObject<{
    parts: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        type: z.ZodLiteral<"text">;
        id: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        type: z.ZodLiteral<"reasoning">;
        id: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        type: z.ZodLiteral<"tool">;
        id: z.ZodString;
        toolCallId: z.ZodString;
        toolName: z.ZodString;
        operationId: z.ZodUUID;
        input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        output: z.ZodOptional<z.ZodUnknown>;
        outcome: z.ZodEnum<{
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
    }, z.core.$strict>], "type">>;
    operations: z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>;
    runId: z.ZodUUID;
    messageId: z.ZodUUID;
    attemptId: z.ZodNullable<z.ZodUUID>;
    generation: z.ZodNullable<z.ZodNumber>;
    revision: z.ZodNumber;
    eventId: z.ZodNullable<z.ZodString>;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        awaiting_approval: "awaiting_approval";
        completed: "completed";
        failed: "failed";
        cancelling: "cancelling";
        cancelled: "cancelled";
    }>;
    errorCode: z.ZodNullable<z.ZodEnum<{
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
    }>>;
    reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>;
export type ChatSnapshot = z.infer<typeof ChatSnapshotSchema>;
export declare const ChatSnapshotFrameSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-reset">;
    reason: z.ZodEnum<{
        "cursor-gap": "cursor-gap";
        "stream-unavailable": "stream-unavailable";
    }>;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-start">;
    reset: z.ZodLiteral<true>;
    snapshot: z.ZodObject<{
        runId: z.ZodUUID;
        messageId: z.ZodUUID;
        attemptId: z.ZodNullable<z.ZodUUID>;
        generation: z.ZodNullable<z.ZodNumber>;
        revision: z.ZodNumber;
        eventId: z.ZodNullable<z.ZodString>;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            awaiting_approval: "awaiting_approval";
            completed: "completed";
            failed: "failed";
            cancelling: "cancelling";
            cancelled: "cancelled";
        }>;
        errorCode: z.ZodNullable<z.ZodEnum<{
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
        }>>;
        reasoningDurationMs: z.ZodNullable<z.ZodNumber>;
    }, z.core.$strict>;
    partCount: z.ZodNumber;
    operationCount: z.ZodNumber;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-operation">;
    index: z.ZodNumber;
    operation: z.ZodObject<{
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
}, z.core.$strict>, z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodEnum<{
        text: "text";
        reasoning: "reasoning";
    }>;
    id: z.ZodString;
    text: z.ZodString;
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"tool">;
    id: z.ZodString;
    toolCallId: z.ZodString;
    toolName: z.ZodString;
    operationId: z.ZodUUID;
    input: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    output: z.ZodOptional<z.ZodUnknown>;
    outcome: z.ZodEnum<{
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-citation">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-search-activity">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-web-search">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-web-read">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-skill-load">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-skill-reference">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-workflow-applied">;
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
    final: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-part">;
    partIndex: z.ZodNumber;
    chunkIndex: z.ZodNumber;
    partType: z.ZodLiteral<"data-subagent">;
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
    final: z.ZodBoolean;
}, z.core.$strict>], "partType">, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"snapshot-end">;
    partCount: z.ZodNumber;
    operationCount: z.ZodNumber;
}, z.core.$strict>], "type">;
export type ChatSnapshotFrame = z.infer<typeof ChatSnapshotFrameSchema>;
export declare const OperationDecisionActionSchema: z.ZodEnum<{
    approve: "approve";
    reject: "reject";
    answer: "answer";
    dismiss: "dismiss";
}>;
export type OperationDecisionAction = z.infer<typeof OperationDecisionActionSchema>;
export declare const OperationAnswerChoiceSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"option">;
    index: z.ZodNumber;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"options">;
    indexes: z.ZodArray<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"text">;
    text: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"skipped">;
}, z.core.$strict>], "kind">;
export type OperationAnswerChoice = z.infer<typeof OperationAnswerChoiceSchema>;
export declare const OperationAnswerSchema: z.ZodObject<{
    questionId: z.ZodString;
    choice: z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"option">;
        index: z.ZodNumber;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"options">;
        indexes: z.ZodArray<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"text">;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"skipped">;
    }, z.core.$strict>], "kind">;
}, z.core.$strict>;
export type OperationAnswer = z.infer<typeof OperationAnswerSchema>;
export declare const OperationDecisionInputSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    snapshotHash: z.ZodString;
    action: z.ZodLiteral<"approve">;
}, z.core.$strict>, z.ZodObject<{
    snapshotHash: z.ZodString;
    action: z.ZodLiteral<"reject">;
}, z.core.$strict>, z.ZodObject<{
    snapshotHash: z.ZodString;
    action: z.ZodLiteral<"dismiss">;
}, z.core.$strict>, z.ZodObject<{
    snapshotHash: z.ZodString;
    action: z.ZodLiteral<"answer">;
    answers: z.ZodArray<z.ZodObject<{
        questionId: z.ZodString;
        choice: z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"option">;
            index: z.ZodNumber;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"options">;
            indexes: z.ZodArray<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"text">;
            text: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"skipped">;
        }, z.core.$strict>], "kind">;
    }, z.core.$strict>>;
}, z.core.$strict>], "action">;
export type OperationDecisionInput = z.infer<typeof OperationDecisionInputSchema>;
export declare const OperationDecisionResultSchema: z.ZodObject<{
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
    decision: z.ZodNullable<z.ZodEnum<{
        approve: "approve";
        reject: "reject";
        answer: "answer";
        dismiss: "dismiss";
    }>>;
    decidedAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export type OperationDecisionResult = z.infer<typeof OperationDecisionResultSchema>;
export declare const ChatAuditEventSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"chat.deletion_requested.v1">;
    eventId: z.ZodUUID;
    chatId: z.ZodUUID;
    orgId: z.ZodOptional<z.ZodUUID>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    type: z.ZodLiteral<"chat.deletion_completed.v1">;
    eventId: z.ZodUUID;
    chatId: z.ZodUUID;
    orgId: z.ZodOptional<z.ZodUUID>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>], "type">;
export type ChatAuditEvent = z.infer<typeof ChatAuditEventSchema>;
export interface ChatGetOptions {
    readonly signal?: AbortSignal;
    readonly ifNoneMatch?: string | undefined;
}
export type ChatGetResult = {
    notModified: false;
    tree: ChatDetail;
    etag: string | null;
} | {
    notModified: true;
    etag: string;
};
export interface ChatApi {
    documentOptions(signal?: AbortSignal): Promise<ChatDocumentOption[]>;
    create(input: CreateChatInput): Promise<ChatMutationResult>;
    get(chatId: string, options?: ChatGetOptions): Promise<ChatGetResult>;
    list(input?: {
        cursor?: string;
        limit?: number;
        scope?: ChatListScope;
    }, signal?: AbortSignal): Promise<ChatPage>;
    search(input: Omit<ChatSearchRequest, 'limit'> & {
        limit?: number;
    }, signal?: AbortSignal): Promise<ChatSearchPage>;
    resolveSearchMatch(chatId: string, messageId: string): Promise<ChatSearchMatch>;
    setFeedback(chatId: string, messageId: string, input: SetChatFeedbackInput): Promise<void>;
    send(chatId: string, input: SendMessageInput, signal?: AbortSignal): Promise<ChatMutationResult>;
    edit(chatId: string, input: EditMessageInput, signal?: AbortSignal): Promise<ChatMutationResult>;
    regenerate(chatId: string, input: RegenerateInput, signal?: AbortSignal): Promise<ChatMutationResult>;
    setViewedLeaf(chatId: string, input: ViewedLeafInput): Promise<void>;
    rename(chatId: string, input: RenameChatInput): Promise<void>;
    delete(chatId: string): Promise<void>;
    /** §6.3 owner-only decision route; idempotent 200 with the stored outcome. */
    decideOperation(runId: string, operationId: string, input: OperationDecisionInput): Promise<OperationDecisionResult>;
    /** F6 §10 owner-only standalone-chat sharing (chat_shares arm). */
    listShares(chatId: string): Promise<ChatShareSummary[]>;
    addShares(chatId: string, input: ShareAddInput): Promise<ChatShareSummary[]>;
    removeShare(chatId: string, userId: string): Promise<void>;
}
