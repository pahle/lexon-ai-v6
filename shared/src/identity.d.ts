import { z } from 'zod';
export declare const UuidSchema: z.ZodUUID;
export type Uuid = z.infer<typeof UuidSchema>;
export declare const DisplayNameSchema: z.ZodString;
/** Canonical form of an email address: trimmed and lower-cased. */
export declare function normalizeEmail(value: string): string;
export declare const EmailAddressSchema: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
