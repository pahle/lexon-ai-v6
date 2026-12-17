import { z } from 'zod';
import { DocumentSummarySchema } from './documents.js';
import { UuidSchema } from './identity.js';
const uuid = z.uuid();
// F7.2 copy/preset wire contracts. These are deliberately narrow for task 5:
// ids, refusal codes and preset metadata only — never names beyond the public
// preset catalog, never object keys or document content.
export const LibraryScopeSchema = z.enum(['personal', 'firm']);
export const LibraryKindSchema = z.enum(['files', 'templates']);
export const LibraryCopyInputSchema = z.strictObject({
    documentIds: z.array(uuid).min(1).max(100),
    targetProjectId: uuid,
    targetFolderId: uuid.optional(),
});
export const LibraryCopyRefusalReasonSchema = z.enum([
    'not_found',
    'target_not_accessible',
    'folder_not_found',
    'source_not_ready',
]);
export const LibraryCopyResultSchema = z.strictObject({
    succeeded: z.array(z.strictObject({
        documentId: uuid,
        newDocumentId: uuid,
        newDocumentVersionId: uuid,
    })),
    refused: z.array(z.strictObject({
        documentId: uuid,
        reason: LibraryCopyRefusalReasonSchema,
    })),
});
export const LibraryPresetSchema = z.strictObject({
    id: z.string().min(1).max(80),
    title: z.string().min(1).max(160),
    fileName: z.string().min(1).max(240),
    mediaType: z.literal('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    sizeBytes: z.number().int().positive().safe(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const LibraryPresetListSchema = z.strictObject({
    items: z.array(LibraryPresetSchema),
});
export const LibraryPresetImportInputSchema = z.union([
    z.strictObject({ targetProjectId: uuid, targetFolderId: uuid.optional() }),
    z.strictObject({
        targetLibraryScope: LibraryScopeSchema,
        targetLibraryKind: z.literal('templates'),
    }),
]);
export const LibraryPresetImportResultSchema = z.strictObject({
    documentId: uuid,
    documentVersionId: uuid,
});
// F7.2 task 4 — move wire contracts. This file is a disjoint addition scoped
// to the move operation family only: folder CRUD/tree, copy, delete and
// preset contracts land on parallel task branches and merge here. Nothing in
// a move payload may carry names, object keys or content — ids and closed
// reason codes only (spec section 6).
/** Server-side cap on bulk move resolution (spec section 8: caps are enforced
 * server-side regardless of the client). Matches the list pagination cap so a
 * full page can always move in one call. */
export const MOVE_IDS_MAX = 100;
/** Bulk move input for both container shapes and both object kinds. A null
 * target is the container root — this is also remove-from-folder; there is no
 * separate remove operation (spec Q5). Ids must be unique so every input id
 * accounts for exactly one outcome in the result. */
export const MoveInputSchema = z
    .strictObject({
    ids: z.array(uuid).min(1).max(MOVE_IDS_MAX),
    targetFolderId: uuid.nullable(),
})
    .refine((input) => new Set(input.ids).size === input.ids.length, {
    message: 'ids must be unique',
});
/** Closed per-item refusal vocabulary. `not_found` covers items missing or
 * invisible inside the route container's namespace; `target_not_accessible`
 * covers target folders missing or invisible across the container boundary
 * (existence hiding is indistinguishable); `move_cross_container` is the
 * visible foreign-container target; `folder_depth_exceeded` and `move_cycle`
 * are the folder-tree structural refusals. */
export const MoveRefusalCodeSchema = z.enum([
    'not_found',
    'forbidden',
    'target_not_accessible',
    'move_cross_container',
    'folder_depth_exceeded',
    'move_cycle',
]);
export const MoveRefusalSchema = z.strictObject({
    id: uuid,
    reason: MoveRefusalCodeSchema,
});
/** Bulk move result: never partial-silent. Every input id appears exactly
 * once — in `succeeded` or in `refused` — in input order, so optimistic UI
 * reverts can be keyed per item without guessing. */
export const MoveResultSchema = z.strictObject({
    succeeded: z.array(uuid),
    refused: z.array(MoveRefusalSchema),
});
const timestamp = z.iso.datetime();
const folderName = z
    .string()
    .min(1)
    .max(240)
    .refine((value) => value.trim().length > 0, {
    message: 'Folder name is required',
});
// F7.2 — library/folder wire contracts. These schemas carry navigation facts
// only: ids, names, counts and pagination. They never carry object keys,
// quarantine keys, document content, parser output, or audit names.
export const FolderSchema = z.strictObject({
    id: uuid,
    parentId: uuid.nullable(),
    name: folderName,
    directDocumentCount: z.number().int().nonnegative().safe(),
    createdByUserId: uuid,
    createdAt: timestamp,
    updatedAt: timestamp,
});
export const FolderBreadcrumbSchema = z.strictObject({
    id: uuid,
    name: folderName,
});
/** The document wire shape reused inside folder tree levels. `projectId` is
 * nullable because the same document substrate now serves libraries; the
 * library triple is nullable for the same reason. Exactly one container arm
 * is populated by the backend. `folderId` is the level placement fact the
 * original matter document shape did not need. */
export const LibraryDocumentSchema = DocumentSummarySchema.extend({
    projectId: uuid.nullable(),
    folderId: uuid.nullable(),
    libraryScope: LibraryScopeSchema.nullable(),
    libraryKind: LibraryKindSchema.nullable(),
    libraryOwnerUserId: uuid.nullable(),
});
const pageInfo = z.strictObject({
    nextCursor: z.string().max(256).nullable(),
});
export const LibraryDocumentPageSchema = z.strictObject({
    items: z.array(LibraryDocumentSchema),
    pageInfo,
});
export const FolderTreeNoticeSchema = z.enum(['folder_not_found']);
/** One tree level: every direct child folder, plus one keyset page of direct
 * child documents. `folder: null` is the root level; `notice` is present only
 * when a deep-linked folder no longer exists or is no longer visible and the
 * backend deliberately answered the root level instead. */
export const FolderTreeLevelSchema = z.strictObject({
    folder: FolderSchema.nullable(),
    notice: FolderTreeNoticeSchema.optional(),
    breadcrumbs: z.array(FolderBreadcrumbSchema).max(10),
    folders: z.array(FolderSchema),
    documents: LibraryDocumentPageSchema,
});
export const FolderCreateInputSchema = z.strictObject({
    name: folderName,
    parentId: uuid.optional(),
});
export const FolderRenameInputSchema = z.strictObject({
    name: folderName,
});
export const FolderTreeQuerySchema = z.strictObject({
    folderId: uuid.optional(),
    sort: z.enum(['name', 'uploaded']).optional().default('uploaded'),
    cursor: z.string().min(1).max(256).optional(),
    limit: z.number().int().min(1).max(100).optional(),
});
/** Closed refusal vocabulary shared by folder operations. Task 3 uses only
 * folder_depth_exceeded; the remaining codes reserve the task-4/5 boundary
 * vocabulary so clients do not invent string matching later. */
export const FolderRefusalCodeSchema = z.enum([
    'folder_depth_exceeded',
    'move_cross_container',
    'target_not_accessible',
    'folder_not_found',
]);
// F7.2 task 7 — minimal library search contracts. Folder, move, copy, delete,
// and preset schemas are intentionally absent here; task 3 owns those shapes.
// The type filter is a closed family vocabulary over exactly the media types
// the F7.1 pipeline accepts: PDF, Word (DOCX/DOC), and image (PNG/JPEG/TIFF).
export const LibraryFileTypeSchema = z.enum(['pdf', 'word', 'image']);
export const LIBRARY_FILE_TYPE_MEDIA_TYPES = {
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
// The search result reuses the document summary wire shape and adds folderId.
// projectId is structurally null for library documents because the documents
// table enforces the project XOR library-container discriminator. The full
// LibraryDocumentSchema remains task 3 scope; keeping the item inline here is
// the deliberately disjoint task-7 contract slice.
export const LibraryDocumentSearchResultSchema = z.strictObject({
    items: z.array(z.strictObject({
        ...DocumentSummarySchema.shape,
        projectId: UuidSchema.nullable(),
        folderId: UuidSchema.nullable(),
    })),
    pageInfo: z.strictObject({
        nextCursor: z.string().max(256).nullable(),
    }),
});
/** Exact-count confirmation contract for folder cascade delete (spec §3 Q4):
 * the UI enumerates fresh counts, the user confirms them, and the execution
 * re-verifies the same counts under lock — a mismatch is a state conflict,
 * never a partial cascade. folderCount includes the target folder itself. */
export const FolderDeleteCountsSchema = z.strictObject({
    folderCount: z.number().int().min(1).safe(),
    documentCount: z.number().int().nonnegative().safe(),
});
export const FolderDeleteInputSchema = FolderDeleteCountsSchema;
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
/** Per-item refusal vocabulary for bulk delete. not_found collapses absent,
 * cross-container, and invisible identically; forbidden is the visible-but-
 * insufficient-role lane (the M1 distinction). */
export const DocumentBulkDeleteRefusalReasonSchema = z.enum([
    'not_found',
    'forbidden',
    'legal_hold',
]);
export const BulkDeleteResultSchema = z.strictObject({
    succeeded: z.array(uuid),
    refused: z.array(z.strictObject({
        id: uuid,
        reason: DocumentBulkDeleteRefusalReasonSchema,
    })),
});
//# sourceMappingURL=library.js.map