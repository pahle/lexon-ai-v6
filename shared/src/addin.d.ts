import { z } from 'zod';
export declare const addinRuntimeConfigSchema: z.ZodObject<{
    webOrigin: z.ZodString;
}, z.core.$strict>;
export type AddinRuntimeConfig = z.infer<typeof addinRuntimeConfigSchema>;
