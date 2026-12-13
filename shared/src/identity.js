import { z } from 'zod';
export const UuidSchema = z.uuid();
export const DisplayNameSchema = z
    .string()
    .trim()
    .min(1, 'Enter a name.')
    .max(100, 'Use at most 100 characters.');
/** Canonical form of an email address: trimmed and lower-cased. */
export function normalizeEmail(value) {
    return value.trim().toLowerCase();
}
export const EmailAddressSchema = z
    .string()
    .trim()
    .pipe(z.email({ error: 'Enter a valid email address.' }))
    .transform(normalizeEmail);
//# sourceMappingURL=identity.js.map