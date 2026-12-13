import { z } from 'zod';
import { UuidSchema, EmailAddressSchema } from './identity.js';
export const NewPasswordSchema = z
    .string()
    .min(12, 'Use at least 12 characters.')
    .max(128, 'Use at most 128 characters.');
export const ExistingPasswordSchema = z
    .string()
    .min(1, 'Enter your password.')
    .max(128);
export const FlowTokenSchema = z.string().min(1).max(4096);
const totp = z.string().regex(/^[0-9]{6}$/, 'Enter the six-digit code.');
const recovery = z.string().trim().min(1, 'Enter a recovery code.').max(128);
export const TotpInputSchema = z.strictObject({ code: totp });
export const RecoveryCodeInputSchema = z.strictObject({ code: recovery });
export const ReauthenticateInputSchema = z
    .strictObject({
    password: ExistingPasswordSchema,
    totp: totp.optional(),
    recoveryCode: recovery.optional(),
})
    .refine((input) => !(input.totp && input.recoveryCode), {
    message: 'Use one authentication code.',
});
export const PasswordChangeInputSchema = z.strictObject({
    currentPassword: ExistingPasswordSchema,
    newPassword: NewPasswordSchema,
});
export const PasswordResetInputSchema = z.strictObject({
    token: FlowTokenSchema,
    newPassword: NewPasswordSchema,
});
export const PasswordResetRequestInputSchema = z.strictObject({
    email: EmailAddressSchema,
});
export const EmailChangeInputSchema = z.strictObject({
    newEmail: EmailAddressSchema,
});
export const OwnSessionSummarySchema = z.strictObject({
    version: z.literal(1),
    id: UuidSchema,
    channel: z.enum(['cookie', 'bearer']),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    current: z.boolean(),
    /** Browser and system named from the stored user agent; never the raw value. */
    deviceName: z.string().min(1).max(80),
    deviceKind: z.enum(['desktop', 'mobile', 'tablet', 'unknown']),
});
export const SecurityStateSchema = z.strictObject({
    version: z.literal(1),
    twoFactorEnabled: z.boolean(),
    mfaVerified: z.boolean(),
    reauthenticationExpiresAt: z.iso.datetime().nullable(),
    recoveryCodesRemaining: z.number().int().min(0),
    /** When the credential password was last set or changed; null if unknown. */
    passwordChangedAt: z.iso.datetime().nullable(),
});
export const BearerSessionResponseSchema = z.strictObject({
    version: z.literal(1),
    token: FlowTokenSchema,
    sessionId: UuidSchema,
    expiresAt: z.iso.datetime(),
});
//# sourceMappingURL=security.js.map