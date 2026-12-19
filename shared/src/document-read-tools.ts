import { z } from 'zod';
import {
  DocumentMediaTypeSchema,
  DocumentOcrStateSchema,
  DocumentReasonCodeSchema,
  DocumentVersionStatusSchema,
} from './documents.js';

const uuid = z.uuid();
const safeText = z.string().min(1).max(240);
const continuationToken = z.string().min(1).max(512);

export const DOCUMENT_READ_TOOL_IDS = Object.freeze({
  list: 'list_documents',
  read: 'read_documents',
  find: 'find_in_document',
} as const);

export const DOCUMENT_READ_MAX_VERSIONS_PER_CALL = 8;
export const DOCUMENT_FIND_MAX_MATCHES = 25;
export const DOCUMENT_READ_CONTINUATION_MAX_BYTES = 32 * 1024;
export const DOCUMENT_READ_TOOL_MAX_RESULT_BYTES = 24_576;
export const COMPOSER_DOCUMENT_UPLOADS_MAX = 8;
export const COMPOSER_DOCUMENT_READINESS_WAIT_MS = 90_000;

/** List input is deliberately empty: the tool resolves matter/standalone
 * scope from the authoritative run context rather than trusting an id the
 * model invents. */
export const DocumentListToolInputSchema = z
  .strictObject({})
  .describe(
    'List the documents visible to this chat run. The server derives the matter and attachment scope; do not supply ids.',
  );
export type DocumentListToolInput = z.infer<typeof DocumentListToolInputSchema>;

export const DocumentReadRequestItemSchema = z
  .strictObject({
    documentVersionId: uuid.describe(
      'Current document version id exactly as returned by list_documents.',
    ),
    /** Opaque continuation returned by a prior read call. Absent means start
     * at the first ordered unit of the version. */
    continuationToken: continuationToken
      .optional()
      .describe(
        'Opaque continuation token returned by a previous partial read of the same version.',
      ),
  })
  .describe('One current document version to read.');
export type DocumentReadRequestItem = z.infer<
  typeof DocumentReadRequestItemSchema
>;

export const ReadDocumentsToolInputSchema = z
  .strictObject({
    documents: z
      .array(DocumentReadRequestItemSchema)
      .min(1)
      .max(DOCUMENT_READ_MAX_VERSIONS_PER_CALL)
      .describe(
        'Documents to read in logical document order. Each item must use a current version id from list_documents.',
      ),
  })
  .describe(
    'Read ordered, citable text segments from up to eight documents in the current chat scope.',
  );
export type ReadDocumentsToolInput = z.infer<
  typeof ReadDocumentsToolInputSchema
>;

export const FindInDocumentToolInputSchema = z
  .strictObject({
    documentVersionId: uuid.describe(
      'Current document version id exactly as returned by list_documents or read_documents.',
    ),
    phrase: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .describe('Short literal phrase to locate inside the document.'),
    maxMatches: z
      .number()
      .int()
      .positive()
      .max(DOCUMENT_FIND_MAX_MATCHES)
      .default(10)
      .describe('Maximum number of match excerpts to return, at most 25.'),
  })
  .describe(
    'Find follow-up occurrences of a phrase inside one document already visible to the chat and return citable excerpts.',
  );
export type FindInDocumentToolInput = z.infer<
  typeof FindInDocumentToolInputSchema
>;

export const DocumentToolContainerKindSchema = z.enum([
  'matter',
  'personal_library',
  'firm_library',
]);
export type DocumentToolContainerKind = z.infer<
  typeof DocumentToolContainerKindSchema
>;

export const DocumentToolListItemSchema = z.strictObject({
  documentId: uuid,
  currentDocumentVersionId: uuid,
  versionNumber: z.number().int().positive(),
  displayName: safeText,
  mediaType: DocumentMediaTypeSchema,
  pageCount: z.number().int().positive().nullable(),
  status: DocumentVersionStatusSchema,
  reasonCode: DocumentReasonCodeSchema.nullable(),
  ocrState: DocumentOcrStateSchema,
  containerKind: DocumentToolContainerKindSchema,
});
export type DocumentToolListItem = z.infer<typeof DocumentToolListItemSchema>;

export const DocumentListToolResultSchema = z.strictObject({
  status: z.enum(['ok', 'error']),
  documents: z.array(DocumentToolListItemSchema),
  error: z
    .strictObject({ kind: z.string().max(80), message: safeText })
    .optional(),
});
export type DocumentListToolResult = z.infer<
  typeof DocumentListToolResultSchema
>;

export const DocumentReadPositionKindSchema = z.enum(['page', 'chunk']);
export type DocumentReadPositionKind = z.infer<
  typeof DocumentReadPositionKindSchema
>;

export const DocumentReadContinuationSchema = z.strictObject({
  token: continuationToken,
  /** Human-facing label such as "page 21" or "chunk 34". The token is
   * authoritative; the label is only for activity rows and answer prose. */
  label: safeText,
  positionKind: DocumentReadPositionKindSchema,
  page: z.number().int().positive().nullable(),
  chunkIndex: z.number().int().nonnegative().nullable(),
});
export type DocumentReadContinuation = z.infer<
  typeof DocumentReadContinuationSchema
>;

export const DocumentChunkRefSchema = z.strictObject({
  documentVersionId: uuid,
  chunkIndex: z.number().int().nonnegative(),
});
export type DocumentChunkRef = z.infer<typeof DocumentChunkRefSchema>;

export const DocumentReadSegmentSchema = z.strictObject({
  chunkRef: DocumentChunkRefSchema,
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  paragraphStart: z.number().int().positive().nullable().optional(),
  paragraphEnd: z.number().int().positive().nullable().optional(),
  text: z.string().min(1).max(DOCUMENT_READ_CONTINUATION_MAX_BYTES),
});
export type DocumentReadSegment = z.infer<typeof DocumentReadSegmentSchema>;

export const DocumentReadDocumentResultSchema = z.strictObject({
  documentId: uuid,
  documentVersionId: uuid,
  versionNumber: z.number().int().positive(),
  displayName: safeText,
  segments: z.array(DocumentReadSegmentSchema).min(1),
  positionKind: DocumentReadPositionKindSchema,
  rangeLabel: safeText,
  continuation: DocumentReadContinuationSchema.nullable(),
});
export type DocumentReadDocumentResult = z.infer<
  typeof DocumentReadDocumentResultSchema
>;

export const ReadDocumentsToolResultSchema = z.strictObject({
  status: z.enum(['ok', 'partial', 'error']),
  documents: z.array(DocumentReadDocumentResultSchema),
  unavailable: z.array(
    z.strictObject({
      documentVersionId: uuid,
      reason: z.enum([
        'not_found',
        'not_current_version',
        'already_read',
        'budget_exhausted',
        'processing',
        'failed',
        'empty',
      ]),
    }),
  ),
  error: z
    .strictObject({ kind: z.string().max(80), message: safeText })
    .optional(),
});
export type ReadDocumentsToolResult = z.infer<
  typeof ReadDocumentsToolResultSchema
>;

export const DocumentFindMatchSchema = z.strictObject({
  chunkRef: DocumentChunkRefSchema,
  chunkIndex: z.number().int().nonnegative(),
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  paragraphStart: z.number().int().positive().nullable().optional(),
  paragraphEnd: z.number().int().positive().nullable().optional(),
  excerpt: z.string().min(1).max(1_000),
});
export type DocumentFindMatch = z.infer<typeof DocumentFindMatchSchema>;

export const FindInDocumentToolResultSchema = z.strictObject({
  status: z.enum(['ok', 'error']),
  documentId: uuid.nullable(),
  documentVersionId: uuid,
  displayName: safeText.nullable(),
  phrase: z.string().min(1).max(240),
  matches: z.array(DocumentFindMatchSchema).max(DOCUMENT_FIND_MAX_MATCHES),
  error: z
    .strictObject({ kind: z.string().max(80), message: safeText })
    .optional(),
});
export type FindInDocumentToolResult = z.infer<
  typeof FindInDocumentToolResultSchema
>;

export const DocumentRetrievalCoverageDocumentSchema = z.strictObject({
  documentId: uuid,
  displayName: safeText,
});
export type DocumentRetrievalCoverageDocument = z.infer<
  typeof DocumentRetrievalCoverageDocumentSchema
>;

export const DocumentRetrievalCoverageSchema = z
  .strictObject({
    totalDocuments: z.number().int().nonnegative(),
    searchedDocuments: z.number().int().nonnegative(),
    processing: z.array(DocumentRetrievalCoverageDocumentSchema),
    failed: z.array(DocumentRetrievalCoverageDocumentSchema),
    ocrIncomplete: z.array(DocumentRetrievalCoverageDocumentSchema),
    newerProcessing: z.array(DocumentRetrievalCoverageDocumentSchema),
  })
  .refine((coverage) => coverage.searchedDocuments <= coverage.totalDocuments, {
    message: 'searchedDocuments cannot exceed totalDocuments',
  });
export type DocumentRetrievalCoverage = z.infer<
  typeof DocumentRetrievalCoverageSchema
>;

export const DocumentSearchCitationSchema = z.strictObject({
  documentId: uuid,
  documentVersionId: uuid,
  chunkIndex: z.number().int().nonnegative(),
  displayName: safeText,
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  paragraphStart: z.number().int().positive().nullable().optional(),
  paragraphEnd: z.number().int().positive().nullable().optional(),
});
export type DocumentSearchCitation = z.infer<
  typeof DocumentSearchCitationSchema
>;

export const DocumentSearchMatchSchema = z.strictObject({
  citation: DocumentSearchCitationSchema,
  excerpt: z.string().min(1).max(1_000),
  score: z.number().finite().nonnegative(),
});
export type DocumentSearchMatch = z.infer<typeof DocumentSearchMatchSchema>;

export const DocumentSearchToolResultSchema = z.strictObject({
  status: z.enum(['ok', 'error']),
  matches: z.array(DocumentSearchMatchSchema),
  coverage: DocumentRetrievalCoverageSchema,
  nextPage: z.string().max(512).nullable(),
  error: z
    .strictObject({ kind: z.string().max(80), message: safeText })
    .optional(),
});
export type DocumentSearchToolResult = z.infer<
  typeof DocumentSearchToolResultSchema
>;

/** Composer uploads are references to existing upload-session rows, never
 * bytes or object keys. document/version ids are absent until completion has
 * materialized them. */
export const ComposerDocumentUploadReferenceSchema = z.strictObject({
  uploadSessionId: uuid,
  fileId: uuid,
  documentId: uuid.optional(),
  documentVersionId: uuid.optional(),
  displayName: safeText,
  mediaType: DocumentMediaTypeSchema,
  state: z.enum(['uploading', 'processing', 'ready', 'failed']),
});
export type ComposerDocumentUploadReference = z.infer<
  typeof ComposerDocumentUploadReferenceSchema
>;

export const ComposerDocumentUploadsSchema = z
  .array(ComposerDocumentUploadReferenceSchema)
  .max(COMPOSER_DOCUMENT_UPLOADS_MAX);

const activityBase = {
  operationId: uuid,
  state: z.enum(['started', 'done', 'error']),
  errorKind: z.string().max(80).optional(),
};

export const DocumentWaitActivityDataSchema = z.strictObject({
  ...activityBase,
  documents: z
    .array(
      z.strictObject({
        documentVersionId: uuid.optional(),
        displayName: safeText,
        outcome: z.enum(['ready', 'timed_out', 'failed']).optional(),
      }),
    )
    .max(COMPOSER_DOCUMENT_UPLOADS_MAX),
  elapsedMs: z
    .number()
    .int()
    .nonnegative()
    .max(COMPOSER_DOCUMENT_READINESS_WAIT_MS)
    .optional(),
});
export type DocumentWaitActivityData = z.infer<
  typeof DocumentWaitActivityDataSchema
>;

export const DocumentListActivityDataSchema = z.strictObject({
  ...activityBase,
  documentCount: z.number().int().nonnegative(),
  readyCount: z.number().int().nonnegative(),
});
export type DocumentListActivityData = z.infer<
  typeof DocumentListActivityDataSchema
>;

export const DocumentReadActivityDataSchema = z.strictObject({
  ...activityBase,
  documents: z.array(
    z.strictObject({
      documentVersionId: uuid,
      displayName: safeText,
      positionKind: DocumentReadPositionKindSchema,
      rangeLabel: safeText,
      continued: z.boolean(),
    }),
  ),
});
export type DocumentReadActivityData = z.infer<
  typeof DocumentReadActivityDataSchema
>;

export const DocumentFindActivityDataSchema = z.strictObject({
  ...activityBase,
  documentVersionId: uuid,
  displayName: safeText,
  phrase: z.string().min(1).max(240),
  matchCount: z.number().int().nonnegative(),
});
export type DocumentFindActivityData = z.infer<
  typeof DocumentFindActivityDataSchema
>;
