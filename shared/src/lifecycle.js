import { z } from 'zod';
import { UuidSchema } from './identity.js';
export const LegalHoldResourceTypeSchema = z.enum(['project', 'document']);
export const LegalHoldSetInputSchema = z.strictObject({
    resourceType: LegalHoldResourceTypeSchema,
    resourceId: UuidSchema,
    basisNote: z.string().max(500).optional(),
});
export const LegalHoldRecordSchema = z.strictObject({
    id: UuidSchema,
    resourceType: LegalHoldResourceTypeSchema,
    resourceId: UuidSchema,
    setByUserId: UuidSchema,
    basisNote: z.string().nullable(),
    setAt: z.iso.datetime(),
});
export const LegalHoldListResponseSchema = z.strictObject({
    items: z.array(LegalHoldRecordSchema),
});
export const LegalHoldListQuerySchema = z.union([
    z.strictObject({}),
    z.strictObject({ projectId: UuidSchema }),
    z.strictObject({
        resourceType: LegalHoldResourceTypeSchema,
        resourceId: UuidSchema,
    }),
]);
const retentionDays = z.number().int().min(30).max(3650).nullable();
export const RetentionPolicyInputSchema = z.strictObject({
    conversationsRetentionDays: retentionDays,
    documentsRetentionDays: retentionDays,
    aiResultsRetentionDays: retentionDays,
});
export const RetentionWarningResourceTypeSchema = z.enum([
    'chat',
    'document',
    'ai_run_artifacts',
]);
export const RetentionWarningItemSchema = z.strictObject({
    id: UuidSchema,
    batchId: UuidSchema,
    resourceType: RetentionWarningResourceTypeSchema,
    resourceId: UuidSchema,
    status: z.enum(['pending', 'cancelled', 'held', 'executed', 'failed']),
    deleteAfter: z.iso.datetime(),
    title: z.string().nullable(),
    heldLegalHoldId: UuidSchema.nullable(),
    failureCode: z.string().nullable(),
    documentProjectId: UuidSchema.nullable(),
    documentVersionCount: z.number().int().min(0).nullable(),
});
export const RetentionWarningBatchSchema = z.strictObject({
    id: UuidSchema,
    status: z.enum(['open', 'executed', 'cancelled']),
    warnedAt: z.iso.datetime(),
    deleteAfter: z.iso.datetime(),
    itemCount: z.number().int().min(0),
    heldCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
    items: z.array(RetentionWarningItemSchema),
});
export const RetentionWarningsResponseSchema = z.strictObject({
    batches: z.array(RetentionWarningBatchSchema),
});
export const RetentionRetryResponseSchema = z.strictObject({
    retriedCount: z.number().int().min(0),
});
export const PersonalExportJobStatusSchema = z.enum([
    'queued',
    'running',
    'completed',
    'failed',
    'expired',
]);
export const PersonalExportJobSchema = z.strictObject({
    exportId: UuidSchema,
    status: PersonalExportJobStatusSchema,
    fileCount: z.number().int().min(0).nullable(),
    byteCount: z.number().int().min(0).nullable(),
    errorCode: z.string().nullable(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
});
export const PersonalExportJobPageSchema = z.strictObject({
    items: z.array(PersonalExportJobSchema),
});
export const PersonalExportRequestResponseSchema = z.strictObject({
    id: UuidSchema,
    status: z.literal('queued'),
});
export const OrganizationDeletionJobSchema = z.strictObject({
    id: UuidSchema,
    status: z.enum(['queued', 'running', 'completed', 'failed']),
    errorCode: z.string().nullable(),
    createdAt: z.iso.datetime(),
    startedAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
});
export const OrganizationDeletionStatusResponseSchema = z.strictObject({
    job: OrganizationDeletionJobSchema.nullable(),
});
export const OrganizationDeletionRequestSchema = z.strictObject({
    organizationName: z.string().min(1).max(200),
    confirmIrreversible: z.literal(true),
});
export const OrganizationDeletionRequestResponseSchema = z.strictObject({
    id: UuidSchema,
    status: z.literal('queued'),
});
export const AccountDeletionRequestSchema = z.strictObject({
    confirmIrreversible: z.literal(true),
});
export const AccountDeletionRequestResponseSchema = z.strictObject({
    id: UuidSchema,
    status: z.literal('queued'),
});
export const AccountDeletionStatusResponseSchema = z.strictObject({
    job: OrganizationDeletionJobSchema.nullable(),
});
//# sourceMappingURL=lifecycle.js.map