import { z } from 'zod';

const uuid = z.uuid();
const timestamp = z.iso.datetime();
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/u);
const boundedLabel = z.string().min(1).max(240);
const partName = z.string().min(1).max(260).startsWith('/');
const paragraphId = z.string().min(1).max(128);
const offset = z.number().int().min(0).max(1_000_000);

export const EditorExportFormatSchema = z.enum(['docx', 'pdf']);
export type EditorExportFormat = z.infer<typeof EditorExportFormatSchema>;

export const EditorRevisionKindSchema = z.enum([
  'insert',
  'delete',
  'moveFrom',
  'moveTo',
  'format',
]);
export type EditorRevisionKind = z.infer<typeof EditorRevisionKindSchema>;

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
export type EditorRevisionAnchorEntry = z.infer<
  typeof EditorRevisionAnchorEntrySchema
>;

export const EditorRevisionAnchorSchema = z.strictObject({
  v: z.literal(1),
  partName,
  revisions: z.array(EditorRevisionAnchorEntrySchema).min(1).max(100),
});
export type EditorRevisionAnchor = z.infer<typeof EditorRevisionAnchorSchema>;

/**
 * F19 task 8: server-generated attributed OOXML fragment (spec §4.7/§4.8).
 * The fragment is flat OPC carrying exactly one revision-bearing paragraph
 * with native w:ins/w:del attribution, namespace-well-formed and inside the
 * byte budget — validated in the worker before it can reach Word.
 */
export const EditorFragmentResultSchema = z.strictObject({
  ooxml: z.string().min(1),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  revisionCount: z.number().int().min(1),
});
export type EditorFragmentResult = z.infer<typeof EditorFragmentResultSchema>;

export const EditorOpenInputSchema = z.strictObject({
  documentId: uuid,
  versionId: uuid,
});
export type EditorOpenInput = z.infer<typeof EditorOpenInputSchema>;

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
export type EditorSaveResult = z.infer<typeof EditorSaveResultSchema>;

export const EditorSubstitutionSchema = z.strictObject({
  find: z.string().min(1).max(4000),
  replace: z.string().max(4000),
  contextBefore: z.string().max(1000).optional(),
  contextAfter: z.string().max(1000).optional(),
  reason: z.string().min(1).max(500),
});
export type EditorSubstitution = z.infer<typeof EditorSubstitutionSchema>;

export const EditorSuggestionInputSchema = z.strictObject({
  documentId: uuid.optional(),
  versionId: uuid,
  substitutions: z.array(EditorSubstitutionSchema).min(1).max(20),
});
export type EditorSuggestionInput = z.infer<typeof EditorSuggestionInputSchema>;

export const EditorAppliedSuggestionSchema = z.strictObject({
  editId: uuid,
  sourceVersionId: uuid,
  resultVersionId: uuid.nullable(),
  revisionAnchor: EditorRevisionAnchorSchema,
});
export type EditorAppliedSuggestion = z.infer<
  typeof EditorAppliedSuggestionSchema
>;

export const EditorEditStatusSchema = z.enum([
  'pending',
  'accepted',
  'rejected',
  'stale',
]);
export type EditorEditStatus = z.infer<typeof EditorEditStatusSchema>;

export const EditorTrackedChangeSchema = z.strictObject({
  changeId: uuid,
  status: EditorEditStatusSchema,
  revisionAnchor: EditorRevisionAnchorSchema,
});
export type EditorTrackedChange = z.infer<typeof EditorTrackedChangeSchema>;

export type EditorBytes = Uint8Array;

export interface EditorPort {
  open(
    input: EditorOpenInput & { bytes: EditorBytes },
  ): Promise<{ bytes: EditorBytes }>;
  save(input: { bytes: EditorBytes }): Promise<{ bytes: EditorBytes }>;
  applySuggestions(input: {
    bytes: EditorBytes;
    author: string;
    substitutions: readonly EditorSubstitution[];
  }): Promise<{ bytes: EditorBytes; revisionAnchor: EditorRevisionAnchor }>;
  listChanges(input: {
    bytes: EditorBytes;
  }): Promise<readonly EditorTrackedChange[]>;
  resolveChanges(input: {
    bytes: EditorBytes;
    revisionAnchor: EditorRevisionAnchor;
    action: 'accept' | 'reject';
  }): Promise<{ bytes: EditorBytes }>;
  export(input: {
    bytes: EditorBytes;
    format: EditorExportFormat;
  }): Promise<EditorBytes>;
  buildFragment(input: {
    bytes: EditorBytes;
    revisionAnchor: EditorRevisionAnchor;
    maximumBytes?: number;
  }): Promise<EditorFragmentResult>;
}

export const EditorLockStateSchema = z.strictObject({
  holderUserId: uuid,
  acquiredAt: timestamp,
  heartbeatAt: timestamp,
  expiresAt: timestamp,
});
export type EditorLockState = z.infer<typeof EditorLockStateSchema>;

export const EditorLockSchema = EditorLockStateSchema.extend({
  leaseToken: uuid,
});
export type EditorLock = z.infer<typeof EditorLockSchema>;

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
export type EditorDraftState = z.infer<typeof EditorDraftStateSchema>;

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
export type EditorOpenResult = z.infer<typeof EditorOpenResultSchema>;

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
export type EditorVersionCreateResult = z.infer<
  typeof EditorVersionCreateResultSchema
>;

export const EditorLockAcquireInputSchema = z.strictObject({});
export type EditorLockAcquireInput = z.infer<
  typeof EditorLockAcquireInputSchema
>;
export const EditorLockHeartbeatInputSchema = z.strictObject({
  leaseToken: uuid,
});
export type EditorLockHeartbeatInput = z.infer<
  typeof EditorLockHeartbeatInputSchema
>;
export const EditorLockReleaseInputSchema = EditorLockHeartbeatInputSchema;
export type EditorLockReleaseInput = EditorLockHeartbeatInput;
export const EditorLockForceReleaseInputSchema = z.strictObject({});
export type EditorLockForceReleaseInput = z.infer<
  typeof EditorLockForceReleaseInputSchema
>;

export const EditorDraftSaveInputSchema = z.strictObject({
  baseVersionId: uuid,
  sha256: sha256Hex,
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(50 * 1024 * 1024),
});
export type EditorDraftSaveInput = z.infer<typeof EditorDraftSaveInputSchema>;
export const EditorDraftDiscardInputSchema = z.strictObject({});
export type EditorDraftDiscardInput = z.infer<
  typeof EditorDraftDiscardInputSchema
>;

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
export type EditorVersionSaveInput = z.infer<
  typeof EditorVersionSaveInputSchema
>;
export const EditorVersionRestoreInputSchema = z.strictObject({});
export type EditorVersionRestoreInput = z.infer<
  typeof EditorVersionRestoreInputSchema
>;
export const EditorVersionRenameInputSchema = z.strictObject({
  originalFileName: boundedLabel,
});
export type EditorVersionRenameInput = z.infer<
  typeof EditorVersionRenameInputSchema
>;
export const EditorVersionDeleteInputSchema = z.strictObject({});
export type EditorVersionDeleteInput = z.infer<
  typeof EditorVersionDeleteInputSchema
>;

export const DocumentEditDecisionInputSchema = z.strictObject({
  decision: z.enum(['accept', 'reject']),
});
export type DocumentEditDecisionInput = z.infer<
  typeof DocumentEditDecisionInputSchema
>;

export const DocumentEditDecisionResultSchema = z.strictObject({
  editId: uuid,
  status: z.enum(['accepted', 'rejected']),
  decision: z.enum(['accept', 'reject']),
  decidedAt: timestamp,
  revisionAnchor: EditorRevisionAnchorSchema,
});
export type DocumentEditDecisionResult = z.infer<
  typeof DocumentEditDecisionResultSchema
>;

// C2 #7: server-resolved informed diff stamped into the edit_document
// approval display (hashed with the snapshot). K1 content: never logged.
export const EditDocumentApprovalDisplaySchema = z.strictObject({
  documentName: boundedLabel,
  targetVersionLabel: z.string().min(1).max(80),
  substitutions: z
    .array(
      z.strictObject({
        ordinal: z.number().int().min(0).max(19),
        before: z.string().min(1).max(4000),
        after: z.string().max(4000),
        contextBefore: z.string().max(400),
        contextAfter: z.string().max(400),
        reason: z.string().min(1).max(500),
        match: z.enum(['unique', 'ambiguous', 'not_found']),
      }),
    )
    .min(1)
    .max(20),
});
export type EditDocumentApprovalDisplay = z.infer<
  typeof EditDocumentApprovalDisplaySchema
>;

// C2 #10/#11: one stable change group per substitution.
export const DocumentEditChangeStaleReasonSchema = z.enum([
  'anchor_missing',
  'overlaps_earlier_change',
  'document_changed',
]);
export type DocumentEditChangeStaleReason = z.infer<
  typeof DocumentEditChangeStaleReasonSchema
>;

export const DocumentEditChangeSchema = z
  .strictObject({
    changeId: uuid,
    ordinal: z.number().int().min(0).max(19),
    status: EditorEditStatusSchema,
    staleReason: DocumentEditChangeStaleReasonSchema.nullable(),
    before: z.string().max(4000),
    after: z.string().max(4000),
    contextBefore: z.string().max(1000),
    contextAfter: z.string().max(1000),
    reason: z.string().max(500),
    revisionAnchor: EditorRevisionAnchorSchema.nullable(),
    decidedByUserId: uuid.nullable(),
    decidedAt: timestamp.nullable(),
  })
  .refine(
    (change) => (change.status === 'stale') === (change.staleReason !== null),
    {
      error: 'Stale changes carry a reason; other changes do not',
    },
  );
export type DocumentEditChange = z.infer<typeof DocumentEditChangeSchema>;

/** POST …/edits/:editId/decisions — one change or every remaining pending
 * change, idempotent by requestId (A23). */
export const DocumentEditChangeDecisionInputSchema = z.discriminatedUnion(
  'scope',
  [
    z.strictObject({
      scope: z.literal('change'),
      changeId: uuid,
      decision: z.enum(['accept', 'reject']),
      requestId: uuid,
    }),
    z.strictObject({
      scope: z.literal('remaining'),
      decision: z.enum(['accept', 'reject']),
      requestId: uuid,
    }),
  ],
);
export type DocumentEditChangeDecisionInput = z.infer<
  typeof DocumentEditChangeDecisionInputSchema
>;

export const DocumentEditChangeDecisionResultSchema = z.strictObject({
  editId: uuid,
  resultVersionId: uuid.nullable(),
  changes: z.array(DocumentEditChangeSchema).max(20),
});
export type DocumentEditChangeDecisionResult = z.infer<
  typeof DocumentEditChangeDecisionResultSchema
>;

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
  // C2: per-change groups; optional for pre-C2 rows until Track B backfills.
  changes: z.array(DocumentEditChangeSchema).max(20).optional(),
});
export type DocumentEditCard = z.infer<typeof DocumentEditCardSchema>;

export const DocumentEditListResultSchema = z.strictObject({
  edits: z.array(DocumentEditCardSchema).max(100),
});
export type DocumentEditListResult = z.infer<
  typeof DocumentEditListResultSchema
>;

export const EditorExportInputSchema = z.strictObject({
  format: EditorExportFormatSchema,
});
export type EditorExportInput = z.infer<typeof EditorExportInputSchema>;
