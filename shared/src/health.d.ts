import { z } from 'zod';
import type { DiagnosticInput, DiagnosticResponse } from './diagnostic.js';
export declare const HealthResponseSchema: z.ZodObject<{
    status: z.ZodEnum<{
        unavailable: "unavailable";
        ok: "ok";
    }>;
    version: z.ZodString;
    dependencies: z.ZodRecord<z.ZodString, z.ZodEnum<{
        up: "up";
        down: "down";
    }>>;
}, z.core.$strict>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export interface FoundationApi {
    health(): Promise<HealthResponse>;
    diagnose(input: DiagnosticInput): Promise<DiagnosticResponse>;
}
