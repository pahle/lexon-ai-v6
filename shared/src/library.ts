import { z } from 'zod';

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
