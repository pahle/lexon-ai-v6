import { z } from 'zod';
import { DocumentSummarySchema } from './documents.js';
import { UuidSchema } from './identity.js';

const uuid = z.uuid();

// F7.2 — library and matter folder/delete wire contracts. Wire-safe shapes
// only: ids, counts, and closed refusal vocabularies — never names, object
// keys, or content. Task 6 owns the delete contracts; sibling tasks extend
// this file with disjoint additions.
export const LibraryScopeSchema = z.enum(['personal', 'firm']);
export type LibraryScope = z.infer<typeof LibraryScopeSchema>;

export const LibraryKindSchema = z.enum(['files', 'templates']);
export type LibraryKind = z.infer<typeof LibraryKindSchema>;

/** Exact-count confirmation contract for folder cascade delete (spec §3 Q4):
 * the UI enumerates fresh counts, the user confirms them, and the execution
 * re-verifies the same counts under lock — a mismatch is a state conflict,
 * never a partial cascade. folderCount includes the target folder itself. */
export const FolderDeleteCountsSchema = z.strictObject({
  folderCount: z.number().int().min(1).safe(),
  documentCount: z.number().int().nonnegative().safe(),
});
export type FolderDeleteCounts = z.infer<typeof FolderDeleteCountsSchema>;

export const FolderDeleteInputSchema = FolderDeleteCountsSchema;
export type FolderDeleteInput = z.infer<typeof FolderDeleteInputSchema>;

export const DOCUMENTS_BULK_DELETE_CAP = 100;

export const DocumentsBulkDeleteInputSchema = z.strictObject({
  ids: z
    .array(uuid)
    .min(1)
    .max(DOCUMENTS_BULK_DELETE_CAP)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'ids must be unique',
    }),
});
export type DocumentsBulkDeleteInput = z.infer<
  typeof DocumentsBulkDeleteInputSchema
>;

/** Per-item refusal vocabulary for bulk delete. not_found collapses absent,
 * cross-container, and invisible identically; forbidden is the visible-but-
 * insufficient-role lane (the M1 distinction). */
export const DocumentBulkDeleteRefusalReasonSchema = z.enum([
  'not_found',
  'forbidden',
]);
export type DocumentBulkDeleteRefusalReason = z.infer<
  typeof DocumentBulkDeleteRefusalReasonSchema
>;

export const BulkDeleteResultSchema = z.strictObject({
  succeeded: z.array(uuid),
  refused: z.array(
    z.strictObject({
      id: uuid,
      reason: DocumentBulkDeleteRefusalReasonSchema,
    }),
  ),
});
export type BulkDeleteResult = z.infer<typeof BulkDeleteResultSchema>;

// F7.2 task 7 — minimal library search contracts. Folder, move, copy, delete,
// and preset schemas are intentionally absent here; task 3 owns those shapes.
// The type filter is a closed family vocabulary over exactly the media types
// the F7.1 pipeline accepts: PDF, Word (DOCX/DOC), and image (PNG/JPEG/TIFF).
export const LibraryFileTypeSchema = z.enum(['pdf', 'word', 'image']);
export type LibraryFileType = z.infer<typeof LibraryFileTypeSchema>;

export const LIBRARY_FILE_TYPE_MEDIA_TYPES: Record<
  LibraryFileType,
  readonly string[]
> = {
  pdf: ['application/pdf'],
  word: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
  ],
  image: ['image/png', 'image/jpeg', 'image/tiff'],
};

export const LibraryDocumentSearchInputSchema = z.strictObject({
  query: z.string().min(1).max(240).optional(),
  type: LibraryFileTypeSchema.optional(),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type LibraryDocumentSearchInput = z.infer<
  typeof LibraryDocumentSearchInputSchema
>;

// The search result reuses the document summary wire shape and adds folderId.
// projectId is structurally null for library documents because the documents
// table enforces the project XOR library-container discriminator. The full
// LibraryDocumentSchema remains task 3 scope; keeping the item inline here is
// the deliberately disjoint task-7 contract slice.
export const LibraryDocumentSearchResultSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      ...DocumentSummarySchema.shape,
      projectId: UuidSchema.nullable(),
      folderId: UuidSchema.nullable(),
    }),
  ),
  pageInfo: z.strictObject({
    nextCursor: z.string().max(256).nullable(),
  }),
});
export type LibraryDocumentSearchResult = z.infer<
  typeof LibraryDocumentSearchResultSchema
>;
