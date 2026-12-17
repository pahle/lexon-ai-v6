import { z } from 'zod';
export declare const DeletionLedgerBasisSchema: z.ZodEnum<{
    document_delete: "document_delete";
    project_cascade: "project_cascade";
    chat_delete: "chat_delete";
    workflow_delete: "workflow_delete";
    project_delete: "project_delete";
    account_delete: "account_delete";
    organization_delete: "organization_delete";
    retention_sweep: "retention_sweep";
    ai_results_retention: "ai_results_retention";
}>;
export type DeletionLedgerBasis = z.infer<typeof DeletionLedgerBasisSchema>;
export declare const DeletionLedgerV1EntrySchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    resourceType: z.ZodLiteral<"document">;
    documentVersionIds: z.ZodDefault<z.ZodArray<z.ZodUUID>>;
    basis: z.ZodEnum<{
        document_delete: "document_delete";
        project_cascade: "project_cascade";
    }>;
    id: z.ZodUUID;
    orgId: z.ZodUUID;
    resourceId: z.ZodUUID;
    objectKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
    deletedAt: z.ZodISODateTime;
}, z.core.$strict>;
export declare const DeletionLedgerV2EntrySchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<2>;
    resourceType: z.ZodEnum<{
        organization: "organization";
        document: "document";
        project: "project";
        chat: "chat";
        ai_run_artifacts: "ai_run_artifacts";
        workflow: "workflow";
        account: "account";
    }>;
    streamKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    cacheKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    basis: z.ZodEnum<{
        document_delete: "document_delete";
        project_cascade: "project_cascade";
        chat_delete: "chat_delete";
        workflow_delete: "workflow_delete";
        project_delete: "project_delete";
        account_delete: "account_delete";
        organization_delete: "organization_delete";
        retention_sweep: "retention_sweep";
        ai_results_retention: "ai_results_retention";
    }>;
    id: z.ZodUUID;
    orgId: z.ZodUUID;
    resourceId: z.ZodUUID;
    objectKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
    deletedAt: z.ZodISODateTime;
}, z.core.$strict>;
export declare const DeletionLedgerExportEntrySchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    resourceType: z.ZodLiteral<"document">;
    documentVersionIds: z.ZodDefault<z.ZodArray<z.ZodUUID>>;
    basis: z.ZodEnum<{
        document_delete: "document_delete";
        project_cascade: "project_cascade";
    }>;
    id: z.ZodUUID;
    orgId: z.ZodUUID;
    resourceId: z.ZodUUID;
    objectKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
    deletedAt: z.ZodISODateTime;
}, z.core.$strict>, z.ZodObject<{
    schemaVersion: z.ZodLiteral<2>;
    resourceType: z.ZodEnum<{
        organization: "organization";
        document: "document";
        project: "project";
        chat: "chat";
        ai_run_artifacts: "ai_run_artifacts";
        workflow: "workflow";
        account: "account";
    }>;
    streamKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    cacheKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    basis: z.ZodEnum<{
        document_delete: "document_delete";
        project_cascade: "project_cascade";
        chat_delete: "chat_delete";
        workflow_delete: "workflow_delete";
        project_delete: "project_delete";
        account_delete: "account_delete";
        organization_delete: "organization_delete";
        retention_sweep: "retention_sweep";
        ai_results_retention: "ai_results_retention";
    }>;
    id: z.ZodUUID;
    orgId: z.ZodUUID;
    resourceId: z.ZodUUID;
    objectKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    actorUserId: z.ZodOptional<z.ZodUUID>;
    deletedAt: z.ZodISODateTime;
}, z.core.$strict>], "schemaVersion">;
export type DeletionLedgerV1Entry = z.infer<typeof DeletionLedgerV1EntrySchema>;
export type DeletionLedgerV2Entry = z.infer<typeof DeletionLedgerV2EntrySchema>;
export type DeletionLedgerExportEntry = z.infer<typeof DeletionLedgerExportEntrySchema>;
export declare function parseDeletionLedgerJsonl(jsonl: string): DeletionLedgerExportEntry[];
export declare function serializeDeletionLedgerJsonl(entries: readonly DeletionLedgerExportEntry[]): string;
