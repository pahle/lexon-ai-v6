import { JobTitleSchema } from './job-title.js';
import { z } from 'zod';
import { UuidSchema, DisplayNameSchema, EmailAddressSchema, } from './identity.js';
import { ErrorResponseSchema } from './error.js';
import { OrganizationSummarySchema, } from './organizations.js';
import { NewPasswordSchema, ExistingPasswordSchema, FlowTokenSchema, } from './security.js';
export const SignUpInputSchema = z.strictObject({
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    password: NewPasswordSchema,
    invitationId: UuidSchema.optional(),
    setupToken: FlowTokenSchema.optional(),
    accountInvitationToken: FlowTokenSchema.optional(),
});
export const SignInInputSchema = z.strictObject({
    email: EmailAddressSchema,
    password: ExistingPasswordSchema,
});
export const ProfileInputSchema = z
    .strictObject({
    name: DisplayNameSchema.optional(),
    jobTitle: JobTitleSchema.nullable().optional(),
})
    .refine((input) => Object.keys(input).length > 0, {
    message: 'Provide a name or a job title.',
});
export const SafeProfileSchema = z.strictObject({
    version: z.literal(1),
    id: UuidSchema,
    email: EmailAddressSchema,
    name: DisplayNameSchema,
    emailVerified: z.boolean(),
    twoFactorEnabled: z.boolean(),
    jobTitle: JobTitleSchema.nullable(),
    onboardingCompleted: z.boolean(),
});
export const IdentitySummarySchema = z
    .strictObject({
    version: z.literal(1),
    platformAdmin: z.boolean(),
    user: SafeProfileSchema,
    organization: OrganizationSummarySchema,
    /**
     * How many members the active organization has when it is a team, shown
     * in the organization switcher. Always null for the personal workspace.
     */
    organizationMemberCount: z.number().int().min(1).nullable(),
    fallbackReason: z
        .enum(['membership_removed', 'selection_repaired'])
        .optional(),
    previousOrganizationName: DisplayNameSchema.optional(),
})
    .refine((summary) => (summary.organization.kind === 'team') ===
    (summary.organizationMemberCount !== null), {
    path: ['organizationMemberCount'],
    message: 'A member count is given for a team and only for a team.',
});
export const IdentityErrorCodeSchema = z.enum([
    'AUTH_REQUIRED',
    'AUTH_EMAIL_VERIFICATION_REQUIRED',
    'AUTH_2FA_REQUIRED',
    'AUTH_REAUTH_REQUIRED',
    'AUTH_RATE_LIMITED',
    'AUTH_UNAVAILABLE',
    'ORG_MEMBERSHIP_REQUIRED',
    'ORG_LAST_OWNER',
    'ORG_FORBIDDEN',
    'LEGAL_HOLD_ACTIVE',
    'ORG_STATE_CHANGED',
    'ORG_SLUG_TAKEN',
    'NOT_FOUND',
    'PLATFORM_SELF_ACTION',
    'PLATFORM_LAST_ADMINISTRATOR',
    'PLATFORM_ALREADY_VERIFIED',
    'PLATFORM_INVITATION_CONFLICT',
    'STREAM_UNAVAILABLE',
    'VALIDATION_ERROR',
    'CONFLICT',
    'EXPORT_ACTIVE',
    'ORGANIZATION_DELETION_ACTIVE',
    'ACCOUNT_SOLE_TEAM_OWNER',
    'REQUEST_REJECTED',
    'folder_depth_exceeded',
    'INVALID_JSON',
    'INTERNAL_ERROR',
]);
export const IdentityErrorResponseSchema = ErrorResponseSchema.extend({
    error: ErrorResponseSchema.shape.error.extend({
        code: IdentityErrorCodeSchema,
    }),
});
//# sourceMappingURL=auth.js.map