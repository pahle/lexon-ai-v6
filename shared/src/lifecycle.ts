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
