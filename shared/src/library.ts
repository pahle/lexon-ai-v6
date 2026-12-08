import { z } from 'zod';
import { DocumentSummarySchema } from './documents.js';
import { UuidSchema } from './identity.js';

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
