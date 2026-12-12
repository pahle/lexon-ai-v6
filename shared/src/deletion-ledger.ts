import { z } from 'zod';

// F20 schemaVersion 1 is preserved byte-semantically for legacy document
// deletion entries. F18 adds an explicit strict v2 union for new bases and
// non-document resources; neither shape accepts unknown fields.
export const DeletionLedgerBasisSchema = z.enum([
  'document_delete',
  'project_cascade',
  'chat_delete',
  'workflow_delete',
  'project_delete',
  'account_delete',
  'organization_delete',
  'retention_sweep',
  'ai_results_retention',
]);
export type DeletionLedgerBasis = z.infer<typeof DeletionLedgerBasisSchema>;

const common = {
  id: z.uuid(),
  orgId: z.uuid(),
  resourceId: z.uuid(),
  objectKeys: z.array(z.string().min(1)).default([]),
  actorUserId: z.uuid().optional(),
  deletedAt: z.iso.datetime({ offset: true }),
};

export const DeletionLedgerV1EntrySchema = z
  .object({
    ...common,
    schemaVersion: z.literal(1),
    resourceType: z.literal('document'),
    documentVersionIds: z.array(z.uuid()).default([]),
    basis: z.enum(['document_delete', 'project_cascade']),
  })
  .strict();

export const DeletionLedgerV2EntrySchema = z
  .object({
    ...common,
    schemaVersion: z.literal(2),
    resourceType: z.enum([
      'document',
      'chat',
      'workflow',
      'project',
      'account',
      'organization',
      'ai_run_artifacts',
    ]),
    streamKeys: z.array(z.string().min(1)).default([]),
    cacheKeys: z.array(z.string().min(1)).default([]),
    basis: DeletionLedgerBasisSchema,
  })
  .strict();

export const DeletionLedgerExportEntrySchema = z.discriminatedUnion(
  'schemaVersion',
  [DeletionLedgerV1EntrySchema, DeletionLedgerV2EntrySchema],
);
export type DeletionLedgerV1Entry = z.infer<typeof DeletionLedgerV1EntrySchema>;
export type DeletionLedgerV2Entry = z.infer<typeof DeletionLedgerV2EntrySchema>;
export type DeletionLedgerExportEntry = z.infer<
  typeof DeletionLedgerExportEntrySchema
>;

// Validates every non-empty line BEFORE returning anything: a malformed
// export must fail the whole replay before a single mutation happens. Error
// messages carry the line number only, never line content.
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
