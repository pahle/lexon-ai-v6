import { z } from 'zod';

const uuid = z.uuid();
const timestamp = z.iso.datetime();

// F7/F7.1 — documents in matters. Wire-safe contracts only: no object keys,
// no parser output, no file content. Reason codes are the safe vocabulary the
// wire may carry (spec §5).
export const DOCUMENT_ACCEPTED_MEDIA_TYPES = [
  'pdf',
  'docx',
  'doc',
  'png',
  'jpeg',
  'tiff',
] as const;
export const DocumentAcceptedMediaTypeSchema = z.enum(
  DOCUMENT_ACCEPTED_MEDIA_TYPES,
);
export type DocumentAcceptedMediaType = z.infer<
  typeof DocumentAcceptedMediaTypeSchema
>;

/** One accepted-type list shared by the upload dialog, session schema,
 * complete-time magic verification, and refusal copy. Short type order is
 * contractual and stable. */
export const DOCUMENT_ACCEPTED_TYPES = [
  {
    shortType: 'pdf',
    mediaType: 'application/pdf',
    extensions: ['.pdf'],
    label: 'PDF',
  },
  {
    shortType: 'docx',
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['.docx'],
    label: 'DOCX',
  },
  {
    shortType: 'doc',
    mediaType: 'application/msword',
    extensions: ['.doc'],
    label: 'DOC',
  },
  {
    shortType: 'png',
    mediaType: 'image/png',
    extensions: ['.png'],
    label: 'PNG',
  },
  {
    shortType: 'jpeg',
    mediaType: 'image/jpeg',
    extensions: ['.jpg', '.jpeg'],
    label: 'JPEG',
  },
  {
    shortType: 'tiff',
    mediaType: 'image/tiff',
    extensions: ['.tif', '.tiff'],
    label: 'TIFF',
  },
] as const;
export const DOCUMENT_ACCEPTED_EXTENSIONS = DOCUMENT_ACCEPTED_TYPES.flatMap(
  (type) => type.extensions,
);
export const DOCUMENT_ACCEPTED_TYPE_LABELS = DOCUMENT_ACCEPTED_TYPES.map(
  (type) => type.label,
);

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((byte, index) => bytes[index] === byte);
}

/** Complete-time magic-byte verification over the bounded first range. The
 * container check intentionally remains shallow: ZIP only proves DOCX shape
 * here; structural OOXML validation happens inside the isolated pipeline. */
export function documentMediaTypeMatchesMagic(
  mediaType: string,
  prefix: Uint8Array,
): boolean {
  if (mediaType === 'application/pdf')
    return startsWith(prefix, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  if (
    mediaType ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )
    return startsWith(prefix, [0x50, 0x4b]);
  if (mediaType === 'application/msword')
    return startsWith(prefix, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  if (mediaType === 'image/png')
    return startsWith(prefix, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mediaType === 'image/jpeg') return startsWith(prefix, [0xff, 0xd8, 0xff]);
  if (mediaType === 'image/tiff')
    return (
      startsWith(prefix, [0x49, 0x49, 0x2a, 0x00]) ||
      startsWith(prefix, [0x4d, 0x4d, 0x00, 0x2a])
    );
  return false;
}

type AcceptedDocumentMediaType =
  (typeof DOCUMENT_ACCEPTED_TYPES)[number]['mediaType'];
export const DocumentMediaTypeSchema = z.enum(
  DOCUMENT_ACCEPTED_TYPES.map((type) => type.mediaType) as [
    AcceptedDocumentMediaType,
    ...AcceptedDocumentMediaType[],
  ],
);
export type DocumentMediaType = z.infer<typeof DocumentMediaTypeSchema>;

export const DocumentOcrStateSchema = z.enum([
  'not_needed',
  'queued',
  'waiting_capacity',
  'running',
  'done',
  'done_partial',
  'failed',
]);
export type DocumentOcrState = z.infer<typeof DocumentOcrStateSchema>;

export const DocumentOcrPageOutcomeSchema = z.enum([
  'text',
  'low_confidence',
  'blank',
  'unavailable',
  'not_read',
]);
export type DocumentOcrPageOutcome = z.infer<
  typeof DocumentOcrPageOutcomeSchema
>;

export const DocumentPreviewStateSchema = z.enum([
  'not_needed',
  'preparing',
  'ready',
  'unavailable',
]);
export type DocumentPreviewState = z.infer<typeof DocumentPreviewStateSchema>;

export const DocumentContentSourceSchema = z.enum([
  'original',
  'ocr',
  'rendition',
]);
export type DocumentContentSource = z.infer<typeof DocumentContentSourceSchema>;

export const DocumentReasonCodeSchema = z.enum([
  'unsupported_type',
  'file_too_large',
  'batch_too_large',
  'too_many_files',
  'size_mismatch',
  'magic_mismatch',
  'checksum_mismatch',
  'scan_unavailable',
  'malware_detected',
  'invalid_pdf',
  'invalid_docx',
  'password_protected',
  'archive_limits',
  'xml_forbidden',
  'page_limit',
  'parser_timeout',
  'parser_memory',
  'processing_unavailable',
  'image_decode_failed',
  'conversion_failed',
  'ocr_failed',
  'preview_failed',
  'folder_depth_exceeded',
  'folder_name_collision',
  'folder_not_found',
  'move_cross_container',
  'target_not_accessible',
]);
export type DocumentReasonCode = z.infer<typeof DocumentReasonCodeSchema>;

export const DocumentVersionStatusSchema = z.enum([
  'uploaded',
  'scanning',
  'validating',
  'converting',
  'extracting',
  'chunking',
  'ready',
  'failed',
  'blocked',
]);
export type DocumentVersionStatus = z.infer<typeof DocumentVersionStatusSchema>;

// The pipeline stage a failed version resumes at (spec §7); null while the
// version has not failed.
export const DocumentStageSchema = z.enum([
  'scan',
  'validate',
  'convert',
  'extract',
  'chunk',
]);
export type DocumentStage = z.infer<typeof DocumentStageSchema>;

// F8 — explicit retrieval scope filtering (brief §In scope/spec S3). The
// authorization predicate decides what is visible; this closed vocabulary is
// only the caller-selected corpus filter shared by the retrieval service and
// the AI tool wire contract.
export const DOCUMENT_RETRIEVAL_SCOPES = [
  'matter',
  'personal_library',
  'firm_library',
  'document',
] as const;
export const DocumentRetrievalScopeSchema = z.enum(DOCUMENT_RETRIEVAL_SCOPES);
export type DocumentRetrievalScope = z.infer<
  typeof DocumentRetrievalScopeSchema
>;

const FILE_SIZE_MAX = 50 * 1024 * 1024;
const BATCH_SIZE_MAX = 500 * 1024 * 1024;
const FILE_COUNT_MAX = 20;

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
const displayName = z.string().min(1).max(240);

// Browser directory drops use POSIX-like relative paths including the file
// name. The wire is deliberately snake_case because the amendment names the
// field relative_path; validation rejects traversal and separator ambiguity
// while intentionally not enforcing the depth cap here. Depth is a per-file
// completion outcome because it depends on the target folder's live depth.
const relativePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => {
    if (value.startsWith('/') || value.includes('\\') || value.includes('\0'))
      return false;
    return value
      .split('/')
      .every(
        (segment) =>
          segment.length > 0 &&
          segment.length <= 240 &&
          segment !== '.' &&
          segment !== '..' &&
          segment.trim().length > 0,
      );
  });

const uploadFileInput = z
  .strictObject({
    fileId: uuid,
    name: displayName,
    mediaType: DocumentMediaTypeSchema,
    sizeBytes: z.number().int().min(1).max(FILE_SIZE_MAX),
    sha256: sha256Hex,
    duplicateAction: z.enum(['keep_both', 'upload_as_new_version']),
    targetDocumentId: uuid.optional(),
    relative_path: relativePath.optional(),
  })
  .refine(
    (file) =>
      file.duplicateAction === 'upload_as_new_version'
        ? file.targetDocumentId !== undefined
        : file.targetDocumentId === undefined,
    { message: 'upload_as_new_version requires a target document' },
  );

export const DocumentUploadSessionCreateInputSchema = z
  .strictObject({
    folderId: uuid.optional(),
    files: z.array(uploadFileInput).min(1).max(FILE_COUNT_MAX),
  })
  .refine(
    (input) =>
      input.files.reduce((total, file) => total + file.sizeBytes, 0) <=
      BATCH_SIZE_MAX,
    { message: 'Batch exceeds 500 MiB' },
  );
export type DocumentUploadSessionCreateInput = z.infer<
  typeof DocumentUploadSessionCreateInputSchema
>;

export const DocumentUploadSessionFileStateSchema = z.enum([
  'pending',
  'uploaded',
  'completing',
  'completed',
  'refused',
  'cancelled',
]);
export const DocumentUploadSessionStateSchema = z.enum([
  'open',
  'completed',
  'cancelled',
  'expired',
]);

export const DocumentUploadSessionFileSchema = z.strictObject({
  id: uuid,
  name: displayName,
  mediaType: DocumentMediaTypeSchema,
  sizeBytes: z.number().int().min(1),
  sha256: sha256Hex,
  state: DocumentUploadSessionFileStateSchema,
  refusalReason: DocumentReasonCodeSchema.nullable(),
  targetDocumentId: uuid.nullable(),
  documentId: uuid.nullable(),
  documentVersionId: uuid.nullable(),
  relative_path: relativePath.nullable().optional(),
  // One-time presigned PUT URL — create responses only, never logged, never
  // repeated by the GET route (spec §5).
  uploadUrl: z.string().optional(),
});
export type DocumentUploadSessionFile = z.infer<
  typeof DocumentUploadSessionFileSchema
>;

export const DocumentUploadSessionSchema = z
  .strictObject({
    id: uuid,
    // Exactly one container arm is populated: a matter project id or the
    // library triple. Library fields are optional only so pre-F7.2 matter
    // responses remain valid wire documents; producers emit them explicitly.
    projectId: uuid.nullable(),
    folderId: uuid.nullable().optional(),
    libraryScope: z.enum(['personal', 'firm']).nullable().optional(),
    libraryKind: z.enum(['files', 'templates']).nullable().optional(),
    libraryOwnerUserId: uuid.nullable().optional(),
    state: DocumentUploadSessionStateSchema,
    files: z.array(DocumentUploadSessionFileSchema),
    expiresAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .refine(
    (session) =>
      (session.projectId !== null) !==
      (session.libraryScope !== null && session.libraryScope !== undefined),
    {
      message:
        'Upload session container must be exactly one project or library',
    },
  );
export type DocumentUploadSession = z.infer<typeof DocumentUploadSessionSchema>;

export const DocumentVersionSummarySchema = z.strictObject({
  id: uuid,
  versionNumber: z.number().int().positive(),
  mediaType: DocumentMediaTypeSchema,
  sizeBytes: z.number().int().min(1),
  status: DocumentVersionStatusSchema,
  stage: DocumentStageSchema.nullable(),
  reasonCode: DocumentReasonCodeSchema.nullable(),
  pageCount: z.number().int().positive().nullable(),
  lowTextPages: z.array(z.number().int().positive()),
  language: z.string().nullable(),
  processingAttempts: z.number().int().nonnegative(),
  // F7.1 enrichment state (spec §4.1/§4.6): the wire carries states, counts,
  // and page numbers only — never object keys, object ids, or error text.
  // ocrArtifactAvailable is a boolean rather than the object id because the
  // viewer only needs the source-selection fact, and the id itself is
  // storage internals.
  ocrState: DocumentOcrStateSchema,
  ocrPagesDone: z.number().int().nonnegative().nullable(),
  ocrPagesTotal: z.number().int().positive().nullable(),
  ocrPageLimitTotal: z.number().int().nonnegative().nullable(),
  ocrLowConfidencePages: z.array(z.number().int().positive()),
  ocrArtifactAvailable: z.boolean(),
  previewState: DocumentPreviewStateSchema,
  // T11-R1: the uploader identity is always carried by id; the display
  // name resolves only while the uploader is an org member — absent for a
  // departed user, the UI falls back to "Former member" (ownerName rule).
  uploadedByUserId: uuid,
  uploadedByName: z
    .string()
    .min(1)
    .refine((value) => Array.from(value).length <= 120)
    .optional(),
  // K1: the original upload name is response-only data, never an audit or
  // index input.
  originalFileName: z.string().optional(),
  createdAt: timestamp,
  activatedAt: timestamp.nullable(),
  processedAt: timestamp.nullable(),
});
export type DocumentVersionSummary = z.infer<
  typeof DocumentVersionSummarySchema
>;

export const DocumentSummarySchema = z.strictObject({
  id: uuid,
  projectId: uuid,
  displayName,
  versionCount: z.number().int().nonnegative(),
  // Null only while the first version has not been committed yet.
  currentVersion: DocumentVersionSummarySchema.nullable(),
  // T11-R1: the uploader identity is always carried by id; the display
  // name resolves only while the uploader is an org member — absent for a
  // departed user, the UI falls back to "Former member" (ownerName rule).
  uploadedByUserId: uuid,
  uploadedByName: z
    .string()
    .min(1)
    .refine((value) => Array.from(value).length <= 120)
    .optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type DocumentSummary = z.infer<typeof DocumentSummarySchema>;

export const DocumentDetailSchema = DocumentSummarySchema;
export type DocumentDetail = z.infer<typeof DocumentDetailSchema>;

export const DocumentListQuerySchema = z.strictObject({
  query: z.string().min(1).max(240).optional(),
  // M3/prototype-r19: the documents table sorts uploaded-descending by
  // default; name is the explicit alphabetical alternative.
  sort: z.enum(['name', 'uploaded']).optional().default('uploaded'),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type DocumentListQuery = z.infer<typeof DocumentListQuerySchema>;

const pageInfo = z.strictObject({
  nextCursor: z.string().max(256).nullable(),
});

export const DocumentPageSchema = z.strictObject({
  items: z.array(DocumentSummarySchema),
  pageInfo,
});
export type DocumentPage = z.infer<typeof DocumentPageSchema>;

export const DocumentVersionPageSchema = z.strictObject({
  items: z.array(DocumentVersionSummarySchema),
  pageInfo,
});
export type DocumentVersionPage = z.infer<typeof DocumentVersionPageSchema>;

export const DocumentRenameInputSchema = z.strictObject({
  displayName,
});
export type DocumentRenameInput = z.infer<typeof DocumentRenameInputSchema>;

export const DocumentRetryInputSchema = z.strictObject({
  versionId: uuid.optional(),
});
export type DocumentRetryInput = z.infer<typeof DocumentRetryInputSchema>;

// F7.1 enrichment retries address the version in the route path, so their
// bodies are deliberately empty strict objects (spec §4.5).
export const DocumentOcrRetryInputSchema = z.strictObject({});
export type DocumentOcrRetryInput = z.infer<typeof DocumentOcrRetryInputSchema>;

export const DocumentPreviewRetryInputSchema = z.strictObject({});
export type DocumentPreviewRetryInput = z.infer<
  typeof DocumentPreviewRetryInputSchema
>;
