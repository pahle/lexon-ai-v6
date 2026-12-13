import { z } from 'zod';
export declare const NewPasswordSchema: z.ZodString;
export declare const ExistingPasswordSchema: z.ZodString;
export declare const FlowTokenSchema: z.ZodString;
export declare const TotpInputSchema: z.ZodObject<{
    code: z.ZodString;
}, z.core.$strict>;
export type TotpInput = z.infer<typeof TotpInputSchema>;
export declare const RecoveryCodeInputSchema: z.ZodObject<{
    code: z.ZodString;
}, z.core.$strict>;
export type RecoveryCodeInput = z.infer<typeof RecoveryCodeInputSchema>;
export declare const ReauthenticateInputSchema: z.ZodObject<{
    password: z.ZodString;
    totp: z.ZodOptional<z.ZodString>;
    recoveryCode: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ReauthenticateInput = z.infer<typeof ReauthenticateInputSchema>;
export declare const PasswordChangeInputSchema: z.ZodObject<{
    currentPassword: z.ZodString;
    newPassword: z.ZodString;
}, z.core.$strict>;
export type PasswordChangeInput = z.infer<typeof PasswordChangeInputSchema>;
export declare const PasswordResetInputSchema: z.ZodObject<{
    token: z.ZodString;
    newPassword: z.ZodString;
}, z.core.$strict>;
export type PasswordResetInput = z.infer<typeof PasswordResetInputSchema>;
export declare const PasswordResetRequestInputSchema: z.ZodObject<{
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
}, z.core.$strict>;
export type PasswordResetRequestInput = z.infer<typeof PasswordResetRequestInputSchema>;
export declare const EmailChangeInputSchema: z.ZodObject<{
    newEmail: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
}, z.core.$strict>;
export type EmailChangeInput = z.infer<typeof EmailChangeInputSchema>;
export declare const OwnSessionSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    channel: z.ZodEnum<{
        cookie: "cookie";
        bearer: "bearer";
    }>;
    createdAt: z.ZodISODateTime;
    expiresAt: z.ZodISODateTime;
    current: z.ZodBoolean;
    deviceName: z.ZodString;
    deviceKind: z.ZodEnum<{
        unknown: "unknown";
        desktop: "desktop";
        mobile: "mobile";
        tablet: "tablet";
    }>;
}, z.core.$strict>;
export type OwnSessionSummary = z.infer<typeof OwnSessionSummarySchema>;
export declare const SecurityStateSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    twoFactorEnabled: z.ZodBoolean;
    mfaVerified: z.ZodBoolean;
    reauthenticationExpiresAt: z.ZodNullable<z.ZodISODateTime>;
    recoveryCodesRemaining: z.ZodNumber;
    passwordChangedAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export type SecurityState = z.infer<typeof SecurityStateSchema>;
export declare const BearerSessionResponseSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    token: z.ZodString;
    sessionId: z.ZodUUID;
    expiresAt: z.ZodISODateTime;
}, z.core.$strict>;
export type BearerSessionResponse = z.infer<typeof BearerSessionResponseSchema>;
export interface BearerSessionApi {
    issueBearer(): Promise<BearerSessionResponse>;
}
