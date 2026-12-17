import { z } from 'zod';
export declare const EditorExportFormatSchema: z.ZodEnum<{
    pdf: "pdf";
    docx: "docx";
}>;
export type EditorExportFormat = z.infer<typeof EditorExportFormatSchema>;
export declare const EditorRevisionKindSchema: z.ZodEnum<{
    format: "format";
    insert: "insert";
    delete: "delete";
    moveFrom: "moveFrom";
    moveTo: "moveTo";
}>;
export type EditorRevisionKind = z.infer<typeof EditorRevisionKindSchema>;
export declare const EditorRevisionAnchorEntrySchema: z.ZodObject<{
    kind: z.ZodEnum<{
        format: "format";
        insert: "insert";
        delete: "delete";
        moveFrom: "moveFrom";
        moveTo: "moveTo";
    }>;
    id: z.ZodString;
    author: z.ZodString;
    date: z.ZodISODateTime;
    startParagraphId: z.ZodString;
    startOffset: z.ZodNumber;
    endParagraphId: z.ZodString;
    endOffset: z.ZodNumber;
}, z.core.$strict>;
export type EditorRevisionAnchorEntry = z.infer<typeof EditorRevisionAnchorEntrySchema>;
export declare const EditorRevisionAnchorSchema: z.ZodObject<{
    v: z.ZodLiteral<1>;
    partName: z.ZodString;
    revisions: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            format: "format";
            insert: "insert";
            delete: "delete";
            moveFrom: "moveFrom";
            moveTo: "moveTo";
        }>;
        id: z.ZodString;
        author: z.ZodString;
        date: z.ZodISODateTime;
        startParagraphId: z.ZodString;
        startOffset: z.ZodNumber;
        endParagraphId: z.ZodString;
        endOffset: z.ZodNumber;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type EditorRevisionAnchor = z.infer<typeof EditorRevisionAnchorSchema>;
export declare const EditorOpenInputSchema: z.ZodObject<{
    documentId: z.ZodUUID;
    versionId: z.ZodUUID;
}, z.core.$strict>;
export type EditorOpenInput = z.infer<typeof EditorOpenInputSchema>;
export declare const EditorSaveResultSchema: z.ZodObject<{
    versionId: z.ZodUUID;
    sha256: z.ZodString;
    sizeBytes: z.ZodNumber;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type EditorSaveResult = z.infer<typeof EditorSaveResultSchema>;
export declare const EditorSubstitutionSchema: z.ZodObject<{
    find: z.ZodString;
    replace: z.ZodString;
    contextBefore: z.ZodOptional<z.ZodString>;
    contextAfter: z.ZodOptional<z.ZodString>;
    reason: z.ZodString;
}, z.core.$strict>;
export type EditorSubstitution = z.infer<typeof EditorSubstitutionSchema>;
export declare const EditorSuggestionInputSchema: z.ZodObject<{
    documentId: z.ZodOptional<z.ZodUUID>;
    versionId: z.ZodUUID;
    substitutions: z.ZodArray<z.ZodObject<{
        find: z.ZodString;
        replace: z.ZodString;
        contextBefore: z.ZodOptional<z.ZodString>;
        contextAfter: z.ZodOptional<z.ZodString>;
        reason: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type EditorSuggestionInput = z.infer<typeof EditorSuggestionInputSchema>;
export declare const EditorAppliedSuggestionSchema: z.ZodObject<{
    editId: z.ZodUUID;
    sourceVersionId: z.ZodUUID;
    resultVersionId: z.ZodNullable<z.ZodUUID>;
    revisionAnchor: z.ZodObject<{
        v: z.ZodLiteral<1>;
        partName: z.ZodString;
        revisions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<{
                format: "format";
                insert: "insert";
                delete: "delete";
                moveFrom: "moveFrom";
                moveTo: "moveTo";
            }>;
            id: z.ZodString;
            author: z.ZodString;
            date: z.ZodISODateTime;
            startParagraphId: z.ZodString;
            startOffset: z.ZodNumber;
            endParagraphId: z.ZodString;
            endOffset: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type EditorAppliedSuggestion = z.infer<typeof EditorAppliedSuggestionSchema>;
export declare const EditorEditStatusSchema: z.ZodEnum<{
    pending: "pending";
    rejected: "rejected";
    accepted: "accepted";
    stale: "stale";
}>;
export type EditorEditStatus = z.infer<typeof EditorEditStatusSchema>;
export declare const EditorTrackedChangeSchema: z.ZodObject<{
    changeId: z.ZodUUID;
    status: z.ZodEnum<{
        pending: "pending";
        rejected: "rejected";
        accepted: "accepted";
        stale: "stale";
    }>;
    revisionAnchor: z.ZodObject<{
        v: z.ZodLiteral<1>;
        partName: z.ZodString;
        revisions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<{
                format: "format";
                insert: "insert";
                delete: "delete";
                moveFrom: "moveFrom";
                moveTo: "moveTo";
            }>;
            id: z.ZodString;
            author: z.ZodString;
            date: z.ZodISODateTime;
            startParagraphId: z.ZodString;
            startOffset: z.ZodNumber;
            endParagraphId: z.ZodString;
            endOffset: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type EditorTrackedChange = z.infer<typeof EditorTrackedChangeSchema>;
export type EditorBytes = Uint8Array;
export interface EditorPort {
    open(input: EditorOpenInput & {
        bytes: EditorBytes;
    }): Promise<{
        bytes: EditorBytes;
    }>;
    save(input: {
        bytes: EditorBytes;
    }): Promise<{
        bytes: EditorBytes;
    }>;
    applySuggestions(input: {
        bytes: EditorBytes;
        author: string;
        substitutions: readonly EditorSubstitution[];
    }): Promise<{
        bytes: EditorBytes;
        revisionAnchor: EditorRevisionAnchor;
    }>;
    listChanges(input: {
        bytes: EditorBytes;
    }): Promise<readonly EditorTrackedChange[]>;
    resolveChanges(input: {
        bytes: EditorBytes;
        revisionAnchor: EditorRevisionAnchor;
        action: 'accept' | 'reject';
    }): Promise<{
        bytes: EditorBytes;
    }>;
    export(input: {
        bytes: EditorBytes;
        format: EditorExportFormat;
    }): Promise<EditorBytes>;
}
export declare const EditorLockStateSchema: z.ZodObject<{
    holderUserId: z.ZodUUID;
    acquiredAt: z.ZodISODateTime;
    heartbeatAt: z.ZodISODateTime;
    expiresAt: z.ZodISODateTime;
}, z.core.$strict>;
export type EditorLockState = z.infer<typeof EditorLockStateSchema>;
export declare const EditorLockSchema: z.ZodObject<{
    holderUserId: z.ZodUUID;
    acquiredAt: z.ZodISODateTime;
    heartbeatAt: z.ZodISODateTime;
    expiresAt: z.ZodISODateTime;
    leaseToken: z.ZodUUID;
}, z.core.$strict>;
export type EditorLock = z.infer<typeof EditorLockSchema>;
export declare const EditorDraftStateSchema: z.ZodObject<{
    documentId: z.ZodUUID;
    baseVersionId: z.ZodUUID;
    sha256: z.ZodString;
    sizeBytes: z.ZodNumber;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type EditorDraftState = z.infer<typeof EditorDraftStateSchema>;
export declare const EditorOpenResultSchema: z.ZodObject<{
    documentId: z.ZodUUID;
    documentName: z.ZodString;
    currentVersionId: z.ZodUUID;
    currentVersionNumber: z.ZodNumber;
    mediaType: z.ZodString;
    access: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>;
    lock: z.ZodNullable<z.ZodObject<{
        holderUserId: z.ZodUUID;
        acquiredAt: z.ZodISODateTime;
        heartbeatAt: z.ZodISODateTime;
        expiresAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    draft: z.ZodNullable<z.ZodObject<{
        documentId: z.ZodUUID;
        baseVersionId: z.ZodUUID;
        sha256: z.ZodString;
        sizeBytes: z.ZodNumber;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type EditorOpenResult = z.infer<typeof EditorOpenResultSchema>;
export declare const EditorVersionCreateResultSchema: z.ZodObject<{
    versionId: z.ZodUUID;
    sha256: z.ZodString;
    sizeBytes: z.ZodNumber;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type EditorVersionCreateResult = z.infer<typeof EditorVersionCreateResultSchema>;
export declare const EditorLockAcquireInputSchema: z.ZodObject<{}, z.core.$strict>;
export type EditorLockAcquireInput = z.infer<typeof EditorLockAcquireInputSchema>;
export declare const EditorLockHeartbeatInputSchema: z.ZodObject<{
    leaseToken: z.ZodUUID;
}, z.core.$strict>;
export type EditorLockHeartbeatInput = z.infer<typeof EditorLockHeartbeatInputSchema>;
export declare const EditorLockReleaseInputSchema: z.ZodObject<{
    leaseToken: z.ZodUUID;
}, z.core.$strict>;
export type EditorLockReleaseInput = EditorLockHeartbeatInput;
export declare const EditorLockForceReleaseInputSchema: z.ZodObject<{}, z.core.$strict>;
export type EditorLockForceReleaseInput = z.infer<typeof EditorLockForceReleaseInputSchema>;
export declare const EditorDraftSaveInputSchema: z.ZodObject<{
    baseVersionId: z.ZodUUID;
    sha256: z.ZodString;
    sizeBytes: z.ZodNumber;
}, z.core.$strict>;
export type EditorDraftSaveInput = z.infer<typeof EditorDraftSaveInputSchema>;
export declare const EditorDraftDiscardInputSchema: z.ZodObject<{}, z.core.$strict>;
export type EditorDraftDiscardInput = z.infer<typeof EditorDraftDiscardInputSchema>;
export declare const EditorVersionSaveInputSchema: z.ZodObject<{
    baseVersionId: z.ZodUUID;
    sha256: z.ZodString;
    sizeBytes: z.ZodNumber;
    conflictBranch: z.ZodOptional<z.ZodBoolean>;
    branchLabel: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type EditorVersionSaveInput = z.infer<typeof EditorVersionSaveInputSchema>;
export declare const EditorVersionRestoreInputSchema: z.ZodObject<{}, z.core.$strict>;
export type EditorVersionRestoreInput = z.infer<typeof EditorVersionRestoreInputSchema>;
export declare const EditorVersionRenameInputSchema: z.ZodObject<{
    originalFileName: z.ZodString;
}, z.core.$strict>;
export type EditorVersionRenameInput = z.infer<typeof EditorVersionRenameInputSchema>;
export declare const EditorVersionDeleteInputSchema: z.ZodObject<{}, z.core.$strict>;
export type EditorVersionDeleteInput = z.infer<typeof EditorVersionDeleteInputSchema>;
export declare const DocumentEditDecisionInputSchema: z.ZodObject<{
    decision: z.ZodEnum<{
        reject: "reject";
        accept: "accept";
    }>;
}, z.core.$strict>;
export type DocumentEditDecisionInput = z.infer<typeof DocumentEditDecisionInputSchema>;
export declare const DocumentEditDecisionResultSchema: z.ZodObject<{
    editId: z.ZodUUID;
    status: z.ZodEnum<{
        rejected: "rejected";
        accepted: "accepted";
    }>;
    decision: z.ZodEnum<{
        reject: "reject";
        accept: "accept";
    }>;
    decidedAt: z.ZodISODateTime;
    revisionAnchor: z.ZodObject<{
        v: z.ZodLiteral<1>;
        partName: z.ZodString;
        revisions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<{
                format: "format";
                insert: "insert";
                delete: "delete";
                moveFrom: "moveFrom";
                moveTo: "moveTo";
            }>;
            id: z.ZodString;
            author: z.ZodString;
            date: z.ZodISODateTime;
            startParagraphId: z.ZodString;
            startOffset: z.ZodNumber;
            endParagraphId: z.ZodString;
            endOffset: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type DocumentEditDecisionResult = z.infer<typeof DocumentEditDecisionResultSchema>;
export declare const DocumentEditCardSchema: z.ZodObject<{
    editId: z.ZodUUID;
    status: z.ZodEnum<{
        pending: "pending";
        rejected: "rejected";
        accepted: "accepted";
        stale: "stale";
    }>;
    reasonSummary: z.ZodNullable<z.ZodString>;
    revisionAnchor: z.ZodObject<{
        v: z.ZodLiteral<1>;
        partName: z.ZodString;
        revisions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<{
                format: "format";
                insert: "insert";
                delete: "delete";
                moveFrom: "moveFrom";
                moveTo: "moveTo";
            }>;
            id: z.ZodString;
            author: z.ZodString;
            date: z.ZodISODateTime;
            startParagraphId: z.ZodString;
            startOffset: z.ZodNumber;
            endParagraphId: z.ZodString;
            endOffset: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    decidedByUserId: z.ZodNullable<z.ZodUUID>;
    decidedAt: z.ZodNullable<z.ZodISODateTime>;
    createdAt: z.ZodISODateTime;
    sourceVersionId: z.ZodUUID;
    resultVersionId: z.ZodNullable<z.ZodUUID>;
    runId: z.ZodUUID;
}, z.core.$strict>;
export type DocumentEditCard = z.infer<typeof DocumentEditCardSchema>;
export declare const DocumentEditListResultSchema: z.ZodObject<{
    edits: z.ZodArray<z.ZodObject<{
        editId: z.ZodUUID;
        status: z.ZodEnum<{
            pending: "pending";
            rejected: "rejected";
            accepted: "accepted";
            stale: "stale";
        }>;
        reasonSummary: z.ZodNullable<z.ZodString>;
        revisionAnchor: z.ZodObject<{
            v: z.ZodLiteral<1>;
            partName: z.ZodString;
            revisions: z.ZodArray<z.ZodObject<{
                kind: z.ZodEnum<{
                    format: "format";
                    insert: "insert";
                    delete: "delete";
                    moveFrom: "moveFrom";
                    moveTo: "moveTo";
                }>;
                id: z.ZodString;
                author: z.ZodString;
                date: z.ZodISODateTime;
                startParagraphId: z.ZodString;
                startOffset: z.ZodNumber;
                endParagraphId: z.ZodString;
                endOffset: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>;
        decidedByUserId: z.ZodNullable<z.ZodUUID>;
        decidedAt: z.ZodNullable<z.ZodISODateTime>;
        createdAt: z.ZodISODateTime;
        sourceVersionId: z.ZodUUID;
        resultVersionId: z.ZodNullable<z.ZodUUID>;
        runId: z.ZodUUID;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type DocumentEditListResult = z.infer<typeof DocumentEditListResultSchema>;
export declare const EditorExportInputSchema: z.ZodObject<{
    format: z.ZodEnum<{
        pdf: "pdf";
        docx: "docx";
    }>;
}, z.core.$strict>;
export type EditorExportInput = z.infer<typeof EditorExportInputSchema>;
