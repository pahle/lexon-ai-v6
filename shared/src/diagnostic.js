import { z } from 'zod';
import { UuidSchema } from './identity.js';
export const DiagnosticInputSchema = z.strictObject({ probeId: UuidSchema });
export const DiagnosticResponseSchema = z.strictObject({
    probeId: UuidSchema,
    accepted: z.literal(true),
});
//# sourceMappingURL=diagnostic.js.map