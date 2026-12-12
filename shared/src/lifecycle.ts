import { z } from 'zod';
import { UuidSchema } from './identity.js';

export const LegalHoldResourceTypeSchema = z.enum(['project', 'document']);
export const LegalHoldSetInputSchema = z.strictObject({
  resourceType: LegalHoldResourceTypeSchema,
  resourceId: UuidSchema,
  basisNote: z.string().max(500).optional(),
});
export type LegalHoldResourceType = z.infer<typeof LegalHoldResourceTypeSchema>;
export type LegalHoldSetInput = z.infer<typeof LegalHoldSetInputSchema>;
const retentionDays = z.number().int().min(30).max(3650).nullable();
export const RetentionPolicyInputSchema = z.strictObject({
  conversationsRetentionDays: retentionDays,
  documentsRetentionDays: retentionDays,
  aiResultsRetentionDays: retentionDays,
});
export type RetentionPolicyInput = z.infer<typeof RetentionPolicyInputSchema>;
