import { z } from 'zod';
import { UuidSchema } from './identity.js';

export const DecimalCreditsSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/)
  .max(64);
export const UsageThresholdStateSchema = z.enum([
  'normal',
  'warning',
  'exceeded',
  'unlimited',
]);
export const UsageSummarySchema = z.strictObject({
  version: z.literal(1),
  orgId: UuidSchema,
  periodStart: z.iso.datetime(),
  usedCredits: DecimalCreditsSchema,
  monthlyCreditLimit: DecimalCreditsSchema.nullable(),
  ratioBasisPoints: z.number().int().min(0).nullable(),
  thresholdState: UsageThresholdStateSchema,
  canManage: z.boolean(),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;
export const UsageLimitInputSchema = z.strictObject({
  monthlyCreditLimit: DecimalCreditsSchema.nullable(),
});
export const QuotaAdmissionSchema = z.strictObject({
  state: z.enum(['normal', 'warning']),
  usageCredits: DecimalCreditsSchema,
  monthlyCreditLimit: DecimalCreditsSchema,
  ratioBasisPoints: z.number().int().min(0),
  thresholdBasisPoints: z.literal(8000),
});
export type QuotaAdmission = z.infer<typeof QuotaAdmissionSchema>;

const AuditPageInfoSchema = z.strictObject({
  nextCursor: z.string().min(1).max(512).nullable(),
});

export const AuditOutcomeSchema = z.enum(['success', 'failure', 'refused']);
export const AuditEventRowSchema = z.strictObject({
  eventId: UuidSchema,
  version: z.literal(1),
  type: z.string().min(1).max(160),
  occurredAt: z.iso.datetime(),
  outcome: AuditOutcomeSchema,
  actorUserId: UuidSchema.nullable(),
  subjectUserId: UuidSchema.nullable(),
  sessionId: UuidSchema.nullable(),
  orgId: UuidSchema.nullable(),
  invitationId: UuidSchema.nullable(),
  memberId: UuidSchema.nullable(),
  requestId: UuidSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export type AuditEventRow = z.infer<typeof AuditEventRowSchema>;
export const AuditEventPageSchema = z.strictObject({
  items: z.array(AuditEventRowSchema),
  pageInfo: AuditPageInfoSchema,
});
export type AuditEventPage = z.infer<typeof AuditEventPageSchema>;
export const AuditQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  type: z.string().min(1).max(160).optional(),
  category: z
    .enum([
      'identity',
      'organization',
      'platform',
      'project',
      'chat',
      'document',
      'folder',
      'memory',
      'workflow',
      'quick_action',
      'usage',
      'audit',
    ])
    .optional(),
  outcome: AuditOutcomeSchema.optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  actorUserId: UuidSchema.optional(),
});
export type AuditQuery = z.infer<typeof AuditQuerySchema>;
export const AuditActorSchema = z.strictObject({
  userId: UuidSchema,
  name: z.string().min(1).max(200),
  email: z.string().email().max(320),
});
export type AuditActor = z.infer<typeof AuditActorSchema>;
export const AuditActorPageSchema = z.strictObject({
  items: z.array(AuditActorSchema),
  pageInfo: AuditPageInfoSchema,
});

export const AuditExportScopeSchema = z.enum(['personal', 'organization']);
export const AuditExportStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'expired',
]);
export const AuditExportJobSchema = z.strictObject({
  exportId: UuidSchema,
  scope: AuditExportScopeSchema,
  orgId: UuidSchema.nullable(),
  status: AuditExportStatusSchema,
  rowCount: z.number().int().min(0).nullable(),
  byteCount: z.number().int().min(0).nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
});
export type AuditExportJob = z.infer<typeof AuditExportJobSchema>;
export const AuditExportRequestSchema = z.strictObject({
  scope: AuditExportScopeSchema,
  filters: AuditQuerySchema.omit({ cursor: true, limit: true }).partial(),
});
export const AuditExportJobPageSchema = z.strictObject({
  items: z.array(AuditExportJobSchema),
  pageInfo: AuditPageInfoSchema,
});
