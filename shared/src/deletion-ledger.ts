import { z } from 'zod';

// F20 task 4 (spec S5): the deletion-ledger export/replay contract. Strictly
// K3 metadata — ids, object keys, and timestamps only. The .strict() shape
// rejects any unknown (potentially K1) field on both export and replay.
export const DeletionLedgerBasisSchema = z.enum([
  'document_delete',
  'project_cascade',
]);
export type DeletionLedgerBasis = z.infer<typeof DeletionLedgerBasisSchema>;

export const DeletionLedgerExportEntrySchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.uuid(),
    orgId: z.uuid(),
    resourceType: z.literal('document'),
    resourceId: z.uuid(),
    documentVersionIds: z.array(z.uuid()).default([]),
    objectKeys: z.array(z.string().min(1)).default([]),
    actorUserId: z.uuid().optional(),
    deletedAt: z.iso.datetime({ offset: true }),
    basis: DeletionLedgerBasisSchema,
  })
  .strict();
export type DeletionLedgerExportEntry = z.infer<
  typeof DeletionLedgerExportEntrySchema
>;

// Validates every non-empty line BEFORE returning anything: a malformed
// export must fail the whole replay before a single mutation happens
// (Review Focus #4). Error messages carry the line number and the validation
// path, never line content — the JSONL is K3 but the discipline is uniform.
export function parseDeletionLedgerJsonl(
  jsonl: string,
): DeletionLedgerExportEntry[] {
  const entries: DeletionLedgerExportEntry[] = [];
  const lines = jsonl.split('\n');
  for (const [index, line] of lines.entries()) {
    if (line.trim() === '') continue;
    const lineNumber = index + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`Invalid deletion ledger export: line ${lineNumber}`);
    }
    const result = DeletionLedgerExportEntrySchema.safeParse(raw);
    if (!result.success)
      throw new Error(`Invalid deletion ledger export: line ${lineNumber}`);
    entries.push(result.data);
  }
  return entries;
}

export function serializeDeletionLedgerJsonl(
  entries: readonly DeletionLedgerExportEntry[],
): string {
  return (
    entries
      .map((entry) => {
        const validated = DeletionLedgerExportEntrySchema.parse(entry);
        return JSON.stringify(validated);
      })
      .join('\n') + (entries.length > 0 ? '\n' : '')
  );
}
