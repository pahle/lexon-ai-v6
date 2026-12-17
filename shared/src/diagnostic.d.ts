import { z } from 'zod';
export declare const DiagnosticInputSchema: z.ZodObject<{
    probeId: z.ZodUUID;
}, z.core.$strict>;
export declare const DiagnosticResponseSchema: z.ZodObject<{
    probeId: z.ZodUUID;
    accepted: z.ZodLiteral<true>;
}, z.core.$strict>;
export type DiagnosticInput = z.infer<typeof DiagnosticInputSchema>;
export type DiagnosticResponse = z.infer<typeof DiagnosticResponseSchema>;
