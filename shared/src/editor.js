import { z } from 'zod';
const uuid = z.uuid();
const timestamp = z.iso.datetime();
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/u);
const boundedLabel = z.string().min(1).max(240);
const partName = z.string().min(1).max(260).startsWith('/');
const paragraphId = z.string().min(1).max(128);
const offset = z.number().int().min(0).max(1_000_000);
export const EditorExportFormatSchema = z.enum(['docx', 'pdf']);
export const EditorRevisionKindSchema = z.enum([
    'insert',
    'delete',
    'moveFrom',
    'moveTo',
    'format',
]);
export const EditorRevisionAnchorEntrySchema = z.strictObject({
    kind: EditorRevisionKindSchema,
    id: z.string().min(1).max(64),
    author: z.string().min(1).max(240),
    date: timestamp,
    startParagraphId: paragraphId,
    startOffset: offset,
    endParagraphId: paragraphId,
    endOffset: offset,
});
export const EditorRevisionAnchorSchema = z.strictObject({
    v: z.literal(1),
    partName,
    revisions: z.array(EditorRevisionAnchorEntrySchema).min(1).max(100),
});
export const EditorOpenInputSchema = z.strictObject({
    documentId: uuid,
    versionId: uuid,
});
export const EditorSaveResultSchema = z.strictObject({
    versionId: uuid,
    sha256: sha256Hex,
    sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(50 * 1024 * 1024),
    createdAt: timestamp,
});
export const EditorSubstitutionSchema = z.strictObject({
    find: z.string().min(1).max(4000),
    replace: z.string().max(4000),
    contextBefore: z.string().max(1000).optional(),
    contextAfter: z.string().max(1000).optional(),
    reason: z.string().min(1).max(500),
});
export const EditorSuggestionInputSchema = z.strictObject({
    documentId: uuid.optional(),
    versionId: uuid,
    substitutions: z.array(EditorSubstitutionSchema).min(1).max(20),
});
export const EditorAppliedSuggestionSchema = z.strictObject({
    editId: uuid,
    sourceVersionId: uuid,
    resultVersionId: uuid.nullable(),
    revisionAnchor: EditorRevisionAnchorSchema,
});
export const EditorEditStatusSchema = z.enum([
    'pending',
    'accepted',
    'rejected',
    'stale',
]);
export const EditorTrackedChangeSchema = z.strictObject({
    changeId: uuid,
    status: EditorEditStatusSchema,
    revisionAnchor: EditorRevisionAnchorSchema,
});
export const EditorLockStateSchema = z.strictObject({
    holderUserId: uuid,
    acquiredAt: timestamp,
    heartbeatAt: timestamp,
    expiresAt: timestamp,
});
export const EditorLockSchema = EditorLockStateSchema.extend({
    leaseToken: uuid,
});
export const EditorDraftStateSchema = z.strictObject({
    documentId: uuid,
    baseVersionId: uuid,
    sha256: sha256Hex,
    sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(50 * 1024 * 1024),
    updatedAt: timestamp,
});
export const EditorOpenResultSchema = z.strictObject({
    documentId: uuid,
    documentName: boundedLabel,
    currentVersionId: uuid,
    currentVersionNumber: z.number().int().min(1),
    mediaType: z.string().min(1).max(255),
    access: z.enum(['owner', 'editor', 'viewer']),
    lock: EditorLockStateSchema.nullable(),
    draft: EditorDraftStateSchema.nullable(),
});
export const EditorVersionCreateResultSchema = z.strictObject({
    versionId: uuid,
    sha256: sha256Hex,
    sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(50 * 1024 * 1024),
    createdAt: timestamp,
});
export const EditorLockAcquireInputSchema = z.strictObject({});
export const EditorLockHeartbeatInputSchema = z.strictObject({
    leaseToken: uuid,
});
export const EditorLockReleaseInputSchema = EditorLockHeartbeatInputSchema;
export const EditorLockForceReleaseInputSchema = z.strictObject({});
export const EditorDraftSaveInputSchema = z.strictObject({
    baseVersionId: uuid,
    sha256: sha256Hex,
    sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(50 * 1024 * 1024),
});
export const EditorDraftDiscardInputSchema = z.strictObject({});
export const EditorVersionSaveInputSchema = z.strictObject({
    baseVersionId: uuid,
    sha256: sha256Hex,
    sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(50 * 1024 * 1024),
    conflictBranch: z.boolean().optional(),
    branchLabel: boundedLabel.optional(),
});
export const EditorVersionRestoreInputSchema = z.strictObject({});
export const EditorVersionRenameInputSchema = z.strictObject({
    originalFileName: boundedLabel,
});
export const EditorVersionDeleteInputSchema = z.strictObject({});
export const DocumentEditDecisionInputSchema = z.strictObject({
    decision: z.enum(['accept', 'reject']),
});
export const DocumentEditDecisionResultSchema = z.strictObject({
    editId: uuid,
    status: z.enum(['accepted', 'rejected']),
    decision: z.enum(['accept', 'reject']),
    decidedAt: timestamp,
    revisionAnchor: EditorRevisionAnchorSchema,
});
export const DocumentEditCardSchema = z.strictObject({
    editId: uuid,
    status: EditorEditStatusSchema,
    reasonSummary: z.string().max(500).nullable(),
    revisionAnchor: EditorRevisionAnchorSchema,
    decidedByUserId: uuid.nullable(),
    decidedAt: timestamp.nullable(),
    createdAt: timestamp,
    sourceVersionId: uuid,
    resultVersionId: uuid.nullable(),
    runId: uuid,
});
export const DocumentEditListResultSchema = z.strictObject({
    edits: z.array(DocumentEditCardSchema).max(100),
});
export const EditorExportInputSchema = z.strictObject({
    format: EditorExportFormatSchema,
});
//# sourceMappingURL=editor.js.map