import { z } from 'zod';
import { type Uuid } from './identity.js';
import type { Page, Pagination } from './pagination.js';
import type { AccountDeletionRequestResponse, AccountDeletionStatusResponse } from './lifecycle.js';
import { type CreateOrganizationInput, type OrganizationSummary, type MemberSummary, type InvitationSummary, type InvitationInput, type InvitationAcceptance, type SwitchResult, type OrganizationSettingsInput, type OrgRole, type ProvisioningSummary, type ProvisioningInput } from './organizations.js';
import { type OwnSessionSummary, type SecurityState, type ReauthenticateInput } from './security.js';
export declare const SignUpInputSchema: z.ZodObject<{
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    password: z.ZodString;
    invitationId: z.ZodOptional<z.ZodUUID>;
    setupToken: z.ZodOptional<z.ZodString>;
    accountInvitationToken: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type SignUpInput = z.infer<typeof SignUpInputSchema>;
export declare const SignInInputSchema: z.ZodObject<{
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    password: z.ZodString;
}, z.core.$strict>;
export type SignInInput = z.infer<typeof SignInInputSchema>;
export declare const ProfileInputSchema: z.ZodObject<{
    name: z.ZodOptional<z.ZodString>;
    jobTitle: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strict>;
export type ProfileInput = z.infer<typeof ProfileInputSchema>;
export declare const SafeProfileSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    name: z.ZodString;
    emailVerified: z.ZodBoolean;
    twoFactorEnabled: z.ZodBoolean;
    jobTitle: z.ZodNullable<z.ZodString>;
    onboardingCompleted: z.ZodBoolean;
}, z.core.$strict>;
export type SafeProfile = z.infer<typeof SafeProfileSchema>;
export declare const IdentitySummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    platformAdmin: z.ZodBoolean;
    user: z.ZodObject<{
        version: z.ZodLiteral<1>;
        id: z.ZodUUID;
        email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
        name: z.ZodString;
        emailVerified: z.ZodBoolean;
        twoFactorEnabled: z.ZodBoolean;
        jobTitle: z.ZodNullable<z.ZodString>;
        onboardingCompleted: z.ZodBoolean;
    }, z.core.$strict>;
    organization: z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"personal">;
        require2fa: z.ZodLiteral<false>;
        role: z.ZodLiteral<"owner">;
        version: z.ZodLiteral<1>;
        id: z.ZodUUID;
        name: z.ZodString;
        slug: z.ZodString;
        state: z.ZodLiteral<"active">;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"team">;
        require2fa: z.ZodBoolean;
        role: z.ZodEnum<{
            owner: "owner";
            admin: "admin";
            member: "member";
        }>;
        version: z.ZodLiteral<1>;
        id: z.ZodUUID;
        name: z.ZodString;
        slug: z.ZodString;
        state: z.ZodLiteral<"active">;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>], "kind">;
    organizationMemberCount: z.ZodNullable<z.ZodNumber>;
    fallbackReason: z.ZodOptional<z.ZodEnum<{
        membership_removed: "membership_removed";
        selection_repaired: "selection_repaired";
    }>>;
    previousOrganizationName: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type IdentitySummary = z.infer<typeof IdentitySummarySchema>;
export declare const IdentityErrorCodeSchema: z.ZodEnum<{
    AUTH_REQUIRED: "AUTH_REQUIRED";
    AUTH_EMAIL_VERIFICATION_REQUIRED: "AUTH_EMAIL_VERIFICATION_REQUIRED";
    AUTH_2FA_REQUIRED: "AUTH_2FA_REQUIRED";
    AUTH_REAUTH_REQUIRED: "AUTH_REAUTH_REQUIRED";
    AUTH_RATE_LIMITED: "AUTH_RATE_LIMITED";
    AUTH_UNAVAILABLE: "AUTH_UNAVAILABLE";
    ORG_MEMBERSHIP_REQUIRED: "ORG_MEMBERSHIP_REQUIRED";
    ORG_LAST_OWNER: "ORG_LAST_OWNER";
    ORG_FORBIDDEN: "ORG_FORBIDDEN";
    LEGAL_HOLD_ACTIVE: "LEGAL_HOLD_ACTIVE";
    ORG_STATE_CHANGED: "ORG_STATE_CHANGED";
    ORG_SLUG_TAKEN: "ORG_SLUG_TAKEN";
    NOT_FOUND: "NOT_FOUND";
    PLATFORM_SELF_ACTION: "PLATFORM_SELF_ACTION";
    PLATFORM_LAST_ADMINISTRATOR: "PLATFORM_LAST_ADMINISTRATOR";
    PLATFORM_ALREADY_VERIFIED: "PLATFORM_ALREADY_VERIFIED";
    PLATFORM_INVITATION_CONFLICT: "PLATFORM_INVITATION_CONFLICT";
    STREAM_UNAVAILABLE: "STREAM_UNAVAILABLE";
    VALIDATION_ERROR: "VALIDATION_ERROR";
    CONFLICT: "CONFLICT";
    EXPORT_ACTIVE: "EXPORT_ACTIVE";
    ORGANIZATION_DELETION_ACTIVE: "ORGANIZATION_DELETION_ACTIVE";
    ACCOUNT_SOLE_TEAM_OWNER: "ACCOUNT_SOLE_TEAM_OWNER";
    REQUEST_REJECTED: "REQUEST_REJECTED";
    folder_depth_exceeded: "folder_depth_exceeded";
    INVALID_JSON: "INVALID_JSON";
    INTERNAL_ERROR: "INTERNAL_ERROR";
}>;
export type IdentityErrorCode = z.infer<typeof IdentityErrorCodeSchema>;
export declare const IdentityErrorResponseSchema: z.ZodObject<{
    requestId: z.ZodOptional<z.ZodString>;
    error: z.ZodObject<{
        message: z.ZodString;
        issues: z.ZodOptional<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            message: z.ZodString;
        }, z.core.$strict>>>;
        code: z.ZodEnum<{
            AUTH_REQUIRED: "AUTH_REQUIRED";
            AUTH_EMAIL_VERIFICATION_REQUIRED: "AUTH_EMAIL_VERIFICATION_REQUIRED";
            AUTH_2FA_REQUIRED: "AUTH_2FA_REQUIRED";
            AUTH_REAUTH_REQUIRED: "AUTH_REAUTH_REQUIRED";
            AUTH_RATE_LIMITED: "AUTH_RATE_LIMITED";
            AUTH_UNAVAILABLE: "AUTH_UNAVAILABLE";
            ORG_MEMBERSHIP_REQUIRED: "ORG_MEMBERSHIP_REQUIRED";
            ORG_LAST_OWNER: "ORG_LAST_OWNER";
            ORG_FORBIDDEN: "ORG_FORBIDDEN";
            LEGAL_HOLD_ACTIVE: "LEGAL_HOLD_ACTIVE";
            ORG_STATE_CHANGED: "ORG_STATE_CHANGED";
            ORG_SLUG_TAKEN: "ORG_SLUG_TAKEN";
            NOT_FOUND: "NOT_FOUND";
            PLATFORM_SELF_ACTION: "PLATFORM_SELF_ACTION";
            PLATFORM_LAST_ADMINISTRATOR: "PLATFORM_LAST_ADMINISTRATOR";
            PLATFORM_ALREADY_VERIFIED: "PLATFORM_ALREADY_VERIFIED";
            PLATFORM_INVITATION_CONFLICT: "PLATFORM_INVITATION_CONFLICT";
            STREAM_UNAVAILABLE: "STREAM_UNAVAILABLE";
            VALIDATION_ERROR: "VALIDATION_ERROR";
            CONFLICT: "CONFLICT";
            EXPORT_ACTIVE: "EXPORT_ACTIVE";
            ORGANIZATION_DELETION_ACTIVE: "ORGANIZATION_DELETION_ACTIVE";
            ACCOUNT_SOLE_TEAM_OWNER: "ACCOUNT_SOLE_TEAM_OWNER";
            REQUEST_REJECTED: "REQUEST_REJECTED";
            folder_depth_exceeded: "folder_depth_exceeded";
            INVALID_JSON: "INVALID_JSON";
            INTERNAL_ERROR: "INTERNAL_ERROR";
        }>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type IdentityErrorResponse = z.infer<typeof IdentityErrorResponseSchema>;
export interface IdentityApi {
    identity(): Promise<IdentitySummary>;
    profile(): Promise<SafeProfile>;
    updateProfile(input: ProfileInput): Promise<SafeProfile>;
    completeOnboarding(): Promise<void>;
    security(): Promise<SecurityState>;
    deleteAccount(): Promise<AccountDeletionRequestResponse>;
    accountDeletionStatus(): Promise<AccountDeletionStatusResponse>;
    reauthenticate(input: ReauthenticateInput): Promise<void>;
    listSessions(): Promise<OwnSessionSummary[]>;
    revokeSession(sessionId: Uuid): Promise<void>;
    listOrganizations(page?: Pagination): Promise<Page<OrganizationSummary>>;
    createOrganization(input: CreateOrganizationInput): Promise<OrganizationSummary>;
    switchOrganization(organizationId: Uuid): Promise<SwitchResult>;
    updateOrganization(organizationId: Uuid, input: OrganizationSettingsInput): Promise<OrganizationSummary>;
    listMembers(organizationId: Uuid, page?: Pagination): Promise<Page<MemberSummary>>;
    changeMemberRole(organizationId: Uuid, memberId: Uuid, role: OrgRole): Promise<MemberSummary>;
    removeMember(organizationId: Uuid, memberId: Uuid): Promise<void>;
    leaveOrganization(organizationId: Uuid): Promise<void>;
    listOrganizationInvitations(organizationId: Uuid, page?: Pagination): Promise<Page<InvitationSummary>>;
    createInvitation(organizationId: Uuid, input: InvitationInput): Promise<InvitationSummary>;
    listMyInvitations(page?: Pagination): Promise<Page<InvitationSummary>>;
    resendInvitation(invitationId: Uuid): Promise<InvitationSummary>;
    cancelInvitation(invitationId: Uuid): Promise<void>;
    declineInvitation(invitationId: Uuid): Promise<void>;
    acceptInvitation(invitationId: Uuid): Promise<InvitationAcceptance>;
    createProvisioning(input: ProvisioningInput): Promise<ProvisioningSummary>;
    resendOwnerInvitation(organizationId: Uuid): Promise<ProvisioningSummary>;
    replaceOwnerEmail(organizationId: Uuid, input: {
        email: string;
    }): Promise<ProvisioningSummary>;
    cancelProvisioning(organizationId: Uuid): Promise<void>;
    setAccountDisabled(userId: Uuid, disabled: boolean): Promise<void>;
}
