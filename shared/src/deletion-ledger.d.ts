import { z } from 'zod';
export declare const DeletionLedgerBasisSchema: z.ZodEnum<{
    document_delete: "document_delete";
    project_cascade: "project_cascade";
}>;
export type DeletionLedgerBasis = z.infer<typeof DeletionLedgerBasisSchema>;
export declare const DeletionLedgerExportEntrySchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    id: z.ZodUUID;
    orgId: z.ZodUUID;
    resourceType: z.ZodLiteral<"document">;
    resourceId: z.ZodUUID;
    documentVersionIds: z.ZodDefault<z.ZodArray<z.ZodUUID>>;
    objectKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
    deletedAt: z.ZodISODateTime;
    basis: z.ZodEnum<{
        document_delete: "document_delete";
        project_cascade: "project_cascade";
    }>;
}, z.core.$strict>;
export type DeletionLedgerExportEntry = z.infer<typeof DeletionLedgerExportEntrySchema>;
export declare function parseDeletionLedgerJsonl(jsonl: string): DeletionLedgerExportEntry[];
export declare function serializeDeletionLedgerJsonl(entries: readonly DeletionLedgerExportEntry[]): string;
