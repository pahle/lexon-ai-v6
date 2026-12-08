import { z } from 'zod';

const uuid = z.uuid();

// F7.2 copy/preset wire contracts. These are deliberately narrow for task 5:
// ids, refusal codes and preset metadata only — never names beyond the public
// preset catalog, never object keys or document content.
export const LibraryScopeSchema = z.enum(['personal', 'firm']);
export type LibraryScope = z.infer<typeof LibraryScopeSchema>;
export const LibraryKindSchema = z.enum(['files', 'templates']);
export type LibraryKind = z.infer<typeof LibraryKindSchema>;

export const LibraryCopyInputSchema = z.strictObject({
  documentIds: z.array(uuid).min(1).max(100),
  targetProjectId: uuid,
  targetFolderId: uuid.optional(),
});
export type LibraryCopyInput = z.infer<typeof LibraryCopyInputSchema>;

export const LibraryCopyRefusalReasonSchema = z.enum([
  'not_found',
  'target_not_accessible',
  'folder_not_found',
  'source_not_ready',
]);
export type LibraryCopyRefusalReason = z.infer<
  typeof LibraryCopyRefusalReasonSchema
>;

export const LibraryCopyResultSchema = z.strictObject({
  succeeded: z.array(
    z.strictObject({
      documentId: uuid,
      newDocumentId: uuid,
      newDocumentVersionId: uuid,
    }),
  ),
  refused: z.array(
    z.strictObject({
      documentId: uuid,
      reason: LibraryCopyRefusalReasonSchema,
    }),
  ),
});
export type LibraryCopyResult = z.infer<typeof LibraryCopyResultSchema>;

export const LibraryPresetSchema = z.strictObject({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  fileName: z.string().min(1).max(240),
  mediaType: z.literal(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ),
  sizeBytes: z.number().int().positive().safe(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type LibraryPreset = z.infer<typeof LibraryPresetSchema>;

export const LibraryPresetListSchema = z.strictObject({
  items: z.array(LibraryPresetSchema),
});
export type LibraryPresetList = z.infer<typeof LibraryPresetListSchema>;

export const LibraryPresetImportInputSchema = z.union([
  z.strictObject({ targetProjectId: uuid, targetFolderId: uuid.optional() }),
  z.strictObject({
    targetLibraryScope: LibraryScopeSchema,
    targetLibraryKind: z.literal('templates'),
  }),
]);
export type LibraryPresetImportInput = z.infer<
  typeof LibraryPresetImportInputSchema
>;

export const LibraryPresetImportResultSchema = z.strictObject({
  documentId: uuid,
  documentVersionId: uuid,
});
export type LibraryPresetImportResult = z.infer<
  typeof LibraryPresetImportResultSchema
>;
