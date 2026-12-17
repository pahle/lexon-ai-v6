import { z } from 'zod';
export declare const PlatformSearchSchema: z.ZodString;
export declare const PlatformAccountStatusSchema: z.ZodEnum<{
    unverified: "unverified";
    active: "active";
    disabled: "disabled";
}>;
export declare const PlatformAccountsQuerySchema: z.ZodObject<{
    page: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    pageSize: z.ZodDefault<z.ZodPipe<z.ZodCoercedNumber<unknown>, z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>>>;
    query: z.ZodOptional<z.ZodString>;
    status: z.ZodPreprocess<z.ZodOptional<z.ZodArray<z.ZodEnum<{
        unverified: "unverified";
        active: "active";
        disabled: "disabled";
    }>>>, unknown>;
    twoFactor: z.ZodPreprocess<z.ZodOptional<z.ZodArray<z.ZodEnum<{
        on: "on";
        off: "off";
    }>>>, unknown>;
}, z.core.$strict>;
export declare const PlatformAccountSummarySchema: z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodString;
    status: z.ZodEnum<{
        unverified: "unverified";
        active: "active";
        disabled: "disabled";
    }>;
    twoFactorEnabled: z.ZodBoolean;
    isPlatformAdministrator: z.ZodBoolean;
    teamCount: z.ZodNumber;
    createdAt: z.ZodISODateTime;
    lastActiveAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export declare const PlatformAccountsPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodString;
        status: z.ZodEnum<{
            unverified: "unverified";
            active: "active";
            disabled: "disabled";
        }>;
        twoFactorEnabled: z.ZodBoolean;
        isPlatformAdministrator: z.ZodBoolean;
        teamCount: z.ZodNumber;
        createdAt: z.ZodISODateTime;
        lastActiveAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
    page: z.ZodNumber;
    pageSize: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
    total: z.ZodNumber;
}, z.core.$strict>;
export declare const PlatformAccountTeamSchema: z.ZodObject<{
    organizationId: z.ZodUUID;
    name: z.ZodString;
    slug: z.ZodString;
    role: z.ZodEnum<{
        owner: "owner";
        admin: "admin";
        member: "member";
    }>;
}, z.core.$strict>;
export declare const PlatformAccountDetailSchema: z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodString;
    status: z.ZodEnum<{
        unverified: "unverified";
        active: "active";
        disabled: "disabled";
    }>;
    twoFactorEnabled: z.ZodBoolean;
    isPlatformAdministrator: z.ZodBoolean;
    teamCount: z.ZodNumber;
    createdAt: z.ZodISODateTime;
    lastActiveAt: z.ZodNullable<z.ZodISODateTime>;
    emailVerified: z.ZodBoolean;
    activeSessionCount: z.ZodNumber;
    teams: z.ZodArray<z.ZodObject<{
        organizationId: z.ZodUUID;
        name: z.ZodString;
        slug: z.ZodString;
        role: z.ZodEnum<{
            owner: "owner";
            admin: "admin";
            member: "member";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const AccountInvitationStatusSchema: z.ZodEnum<{
    pending: "pending";
    expired: "expired";
}>;
export declare const AccountInvitationsQuerySchema: z.ZodObject<{
    page: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    pageSize: z.ZodDefault<z.ZodPipe<z.ZodCoercedNumber<unknown>, z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>>>;
    query: z.ZodOptional<z.ZodString>;
    status: z.ZodPreprocess<z.ZodOptional<z.ZodArray<z.ZodEnum<{
        pending: "pending";
        expired: "expired";
    }>>>, unknown>;
}, z.core.$strict>;
export declare const AccountInvitationSchema: z.ZodObject<{
    id: z.ZodUUID;
    email: z.ZodString;
    name: z.ZodNullable<z.ZodString>;
    status: z.ZodEnum<{
        pending: "pending";
        expired: "expired";
    }>;
    invitedBy: z.ZodString;
    sentAt: z.ZodISODateTime;
    expiresAt: z.ZodISODateTime;
}, z.core.$strict>;
export declare const AccountInvitationsPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        email: z.ZodString;
        name: z.ZodNullable<z.ZodString>;
        status: z.ZodEnum<{
            pending: "pending";
            expired: "expired";
        }>;
        invitedBy: z.ZodString;
        sentAt: z.ZodISODateTime;
        expiresAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    page: z.ZodNumber;
    pageSize: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
    total: z.ZodNumber;
}, z.core.$strict>;
export declare const AccountInvitationInputSchema: z.ZodObject<{
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    name: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const PlatformOrganizationStateSchema: z.ZodEnum<{
    active: "active";
    provisioning: "provisioning";
}>;
export declare const PlatformOrganizationsQuerySchema: z.ZodObject<{
    page: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    pageSize: z.ZodDefault<z.ZodPipe<z.ZodCoercedNumber<unknown>, z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>>>;
    query: z.ZodOptional<z.ZodString>;
    state: z.ZodPreprocess<z.ZodOptional<z.ZodArray<z.ZodEnum<{
        active: "active";
        provisioning: "provisioning";
    }>>>, unknown>;
}, z.core.$strict>;
export declare const PlatformOrganizationSummarySchema: z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
    slug: z.ZodString;
    state: z.ZodEnum<{
        active: "active";
        provisioning: "provisioning";
    }>;
    memberCount: z.ZodNumber;
    ownerEmail: z.ZodString;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export declare const PlatformOrganizationsPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        name: z.ZodString;
        slug: z.ZodString;
        state: z.ZodEnum<{
            active: "active";
            provisioning: "provisioning";
        }>;
        memberCount: z.ZodNumber;
        ownerEmail: z.ZodString;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    page: z.ZodNumber;
    pageSize: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
    total: z.ZodNumber;
}, z.core.$strict>;
export declare const PlatformOrganizationDeletionSchema: z.ZodObject<{
    id: z.ZodUUID;
    status: z.ZodEnum<{
        queued: "queued";
        running: "running";
        completed: "completed";
        failed: "failed";
    }>;
    errorCode: z.ZodNullable<z.ZodString>;
    requestedAt: z.ZodISODateTime;
    startedAt: z.ZodNullable<z.ZodISODateTime>;
    completedAt: z.ZodNullable<z.ZodISODateTime>;
}, z.core.$strict>;
export declare const PlatformOrganizationDetailSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
    slug: z.ZodString;
    memberCount: z.ZodNumber;
    ownerEmail: z.ZodString;
    createdAt: z.ZodISODateTime;
    state: z.ZodLiteral<"active">;
    requireTwoFactor: z.ZodBoolean;
    deletion: z.ZodNullable<z.ZodObject<{
        id: z.ZodUUID;
        status: z.ZodEnum<{
            queued: "queued";
            running: "running";
            completed: "completed";
            failed: "failed";
        }>;
        errorCode: z.ZodNullable<z.ZodString>;
        requestedAt: z.ZodISODateTime;
        startedAt: z.ZodNullable<z.ZodISODateTime>;
        completedAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    name: z.ZodString;
    slug: z.ZodString;
    kind: z.ZodLiteral<"team">;
    state: z.ZodLiteral<"provisioning">;
    createdAt: z.ZodISODateTime;
    invitation: z.ZodObject<{
        id: z.ZodUUID;
        status: z.ZodEnum<{
            cancelled: "cancelled";
            pending: "pending";
            expired: "expired";
            accepted: "accepted";
            declined: "declined";
        }>;
        expiresAt: z.ZodISODateTime;
    }, z.core.$strict>;
    memberCount: z.ZodNumber;
    ownerEmail: z.ZodString;
}, z.core.$strict>], "state">;
export declare const PlatformMemberSchema: z.ZodObject<{
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodString;
    role: z.ZodEnum<{
        owner: "owner";
        admin: "admin";
        member: "member";
    }>;
    joinedAt: z.ZodISODateTime;
}, z.core.$strict>;
export declare const PlatformMembersPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        userId: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodString;
        role: z.ZodEnum<{
            owner: "owner";
            admin: "admin";
            member: "member";
        }>;
        joinedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    page: z.ZodNumber;
    pageSize: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
    total: z.ZodNumber;
}, z.core.$strict>;
export type PlatformAccountStatus = z.infer<typeof PlatformAccountStatusSchema>;
export type PlatformAccountsQuery = z.infer<typeof PlatformAccountsQuerySchema>;
export type PlatformAccountSummary = z.infer<typeof PlatformAccountSummarySchema>;
export type PlatformAccountsPage = z.infer<typeof PlatformAccountsPageSchema>;
export type PlatformAccountTeam = z.infer<typeof PlatformAccountTeamSchema>;
export type PlatformAccountDetail = z.infer<typeof PlatformAccountDetailSchema>;
export type AccountInvitationStatus = z.infer<typeof AccountInvitationStatusSchema>;
export type AccountInvitationsQuery = z.infer<typeof AccountInvitationsQuerySchema>;
export type AccountInvitation = z.infer<typeof AccountInvitationSchema>;
export type AccountInvitationsPage = z.infer<typeof AccountInvitationsPageSchema>;
export type AccountInvitationInput = z.infer<typeof AccountInvitationInputSchema>;
export type PlatformOrganizationState = z.infer<typeof PlatformOrganizationStateSchema>;
export type PlatformOrganizationsQuery = z.infer<typeof PlatformOrganizationsQuerySchema>;
export type PlatformOrganizationSummary = z.infer<typeof PlatformOrganizationSummarySchema>;
export type PlatformOrganizationsPage = z.infer<typeof PlatformOrganizationsPageSchema>;
export type PlatformOrganizationDetail = z.infer<typeof PlatformOrganizationDetailSchema>;
export type PlatformMember = z.infer<typeof PlatformMemberSchema>;
export type PlatformMembersPage = z.infer<typeof PlatformMembersPageSchema>;
export type PlatformErrorCode = 'PLATFORM_SELF_ACTION' | 'PLATFORM_LAST_ADMINISTRATOR' | 'PLATFORM_ALREADY_VERIFIED' | 'PLATFORM_INVITATION_CONFLICT';
