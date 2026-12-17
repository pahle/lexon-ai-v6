import { z } from 'zod';
export const HealthResponseSchema = z.strictObject({
    status: z.enum(['ok', 'unavailable']),
    version: z.string().min(1),
    dependencies: z.record(z.string(), z.enum(['up', 'down'])),
});
//# sourceMappingURL=health.js.map