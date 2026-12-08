import { z } from 'zod';
import { DocumentSummarySchema } from './documents.js';
import { UuidSchema } from './identity.js';

const uuid = z.uuid();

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
export type MoveInput = z.infer<typeof MoveInputSchema>;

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
export type MoveRefusalCode = z.infer<typeof MoveRefusalCodeSchema>;

export const MoveRefusalSchema = z.strictObject({
  id: uuid,
  reason: MoveRefusalCodeSchema,
});
export type MoveRefusal = z.infer<typeof MoveRefusalSchema>;

/** Bulk move result: never partial-silent. Every input id appears exactly
 * once — in `succeeded` or in `refused` — in input order, so optimistic UI
 * reverts can be keyed per item without guessing. */
export const MoveResultSchema = z.strictObject({
  succeeded: z.array(uuid),
  refused: z.array(MoveRefusalSchema),
});
export type MoveResult = z.infer<typeof MoveResultSchema>;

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
