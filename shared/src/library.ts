import { z } from 'zod';
import { DocumentSummarySchema } from './documents.js';
import { UuidSchema } from './identity.js';

const uuid = z.uuid();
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
export const LibraryScopeSchema = z.enum(['personal', 'firm']);
export type LibraryScope = z.infer<typeof LibraryScopeSchema>;
export const LibraryKindSchema = z.enum(['files', 'templates']);
export type LibraryKind = z.infer<typeof LibraryKindSchema>;

export const FolderSchema = z.strictObject({
  id: uuid,
  parentId: uuid.nullable(),
  name: folderName,
  directDocumentCount: z.number().int().nonnegative().safe(),
  createdByUserId: uuid,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Folder = z.infer<typeof FolderSchema>;

export const FolderBreadcrumbSchema = z.strictObject({
  id: uuid,
  name: folderName,
});
export type FolderBreadcrumb = z.infer<typeof FolderBreadcrumbSchema>;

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
export type LibraryDocument = z.infer<typeof LibraryDocumentSchema>;

const pageInfo = z.strictObject({
  nextCursor: z.string().max(256).nullable(),
});

export const LibraryDocumentPageSchema = z.strictObject({
  items: z.array(LibraryDocumentSchema),
  pageInfo,
});
export type LibraryDocumentPage = z.infer<typeof LibraryDocumentPageSchema>;

export const FolderTreeNoticeSchema = z.enum(['folder_not_found']);
export type FolderTreeNotice = z.infer<typeof FolderTreeNoticeSchema>;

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
export type FolderTreeLevel = z.infer<typeof FolderTreeLevelSchema>;

export const FolderCreateInputSchema = z.strictObject({
  name: folderName,
  parentId: uuid.optional(),
});
export type FolderCreateInput = z.infer<typeof FolderCreateInputSchema>;

export const FolderRenameInputSchema = z.strictObject({
  name: folderName,
});
export type FolderRenameInput = z.infer<typeof FolderRenameInputSchema>;

export const FolderTreeQuerySchema = z.strictObject({
  folderId: uuid.optional(),
  sort: z.enum(['name', 'uploaded']).optional().default('uploaded'),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type FolderTreeQuery = z.infer<typeof FolderTreeQuerySchema>;

/** Closed refusal vocabulary shared by folder operations. Task 3 uses only
 * folder_depth_exceeded; the remaining codes reserve the task-4/5 boundary
 * vocabulary so clients do not invent string matching later. */
export const FolderRefusalCodeSchema = z.enum([
  'folder_depth_exceeded',
  'move_cross_container',
  'target_not_accessible',
  'folder_not_found',
]);
export type FolderRefusalCode = z.infer<typeof FolderRefusalCodeSchema>;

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
