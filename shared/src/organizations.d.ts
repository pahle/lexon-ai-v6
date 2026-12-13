import { z } from 'zod';
export declare const OrgRoleSchema: z.ZodEnum<{
    owner: "owner";
    admin: "admin";
    member: "member";
}>;
export declare const OrgKindSchema: z.ZodEnum<{
    personal: "personal";
    team: "team";
}>;
export declare const OrgActionSchema: z.ZodEnum<{
    create_team: "create_team";
    read_members: "read_members";
    read_invitations: "read_invitations";
    invite_member: "invite_member";
    invite_admin: "invite_admin";
    promote_owner: "promote_owner";
    change_role: "change_role";
    remove_member: "remove_member";
    leave: "leave";
    settings: "settings";
}>;
export type OrgRole = z.infer<typeof OrgRoleSchema>;
export type OrgKind = z.infer<typeof OrgKindSchema>;
export type OrgAction = z.infer<typeof OrgActionSchema>;
export declare const TeamSlugSchema: z.ZodString;
export declare const CreateOrganizationInputSchema: z.ZodObject<{
    name: z.ZodString;
    slug: z.ZodString;
}, z.core.$strict>;
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationInputSchema>;
export declare const ActiveOrganizationInputSchema: z.ZodObject<{
    organizationId: z.ZodUUID;
}, z.core.$strict>;
export type ActiveOrganizationInput = z.infer<typeof ActiveOrganizationInputSchema>;
export declare const OrganizationSummarySchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
export type OrganizationSummary = z.infer<typeof OrganizationSummarySchema>;
export declare const MemberSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    userId: z.ZodUUID;
    organizationId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    role: z.ZodEnum<{
        owner: "owner";
        admin: "admin";
        member: "member";
    }>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type MemberSummary = z.infer<typeof MemberSummarySchema>;
export declare const InvitationStatusSchema: z.ZodEnum<{
    cancelled: "cancelled";
    pending: "pending";
    expired: "expired";
    accepted: "accepted";
    declined: "declined";
}>;
export type InvitationStatus = z.infer<typeof InvitationStatusSchema>;
export declare const InvitationInputSchema: z.ZodObject<{
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    role: z.ZodEnum<{
        admin: "admin";
        member: "member";
    }>;
}, z.core.$strict>;
export type InvitationInput = z.infer<typeof InvitationInputSchema>;
export declare const InvitationSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    organizationId: z.ZodUUID;
    organizationName: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    role: z.ZodEnum<{
        owner: "owner";
        admin: "admin";
        member: "member";
    }>;
    purpose: z.ZodEnum<{
        team: "team";
        first_owner: "first_owner";
    }>;
    status: z.ZodEnum<{
        cancelled: "cancelled";
        pending: "pending";
        expired: "expired";
        accepted: "accepted";
        declined: "declined";
    }>;
    createdAt: z.ZodISODateTime;
    expiresAt: z.ZodISODateTime;
}, z.core.$strict>;
export type InvitationSummary = z.infer<typeof InvitationSummarySchema>;
export declare const SwitchResultSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    status: z.ZodLiteral<"switched">;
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
}, z.core.$strict>, z.ZodObject<{
    status: z.ZodLiteral<"enrollment_required">;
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
    pendingOrganizationId: z.ZodUUID;
}, z.core.$strict>], "status">;
export type SwitchResult = z.infer<typeof SwitchResultSchema>;
export declare const InvitationAcceptanceSchema: z.ZodObject<{
    invitation: z.ZodObject<{
        version: z.ZodLiteral<1>;
        id: z.ZodUUID;
        organizationId: z.ZodUUID;
        organizationName: z.ZodString;
        email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
        role: z.ZodEnum<{
            owner: "owner";
            admin: "admin";
            member: "member";
        }>;
        purpose: z.ZodEnum<{
            team: "team";
            first_owner: "first_owner";
        }>;
        status: z.ZodEnum<{
            cancelled: "cancelled";
            pending: "pending";
            expired: "expired";
            accepted: "accepted";
            declined: "declined";
        }>;
        createdAt: z.ZodISODateTime;
        expiresAt: z.ZodISODateTime;
    }, z.core.$strict>;
    selection: z.ZodDiscriminatedUnion<[z.ZodObject<{
        status: z.ZodLiteral<"switched">;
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
    }, z.core.$strict>, z.ZodObject<{
        status: z.ZodLiteral<"enrollment_required">;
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
        pendingOrganizationId: z.ZodUUID;
    }, z.core.$strict>], "status">;
}, z.core.$strict>;
export type InvitationAcceptance = z.infer<typeof InvitationAcceptanceSchema>;
export declare const OrganizationSettingsInputSchema: z.ZodObject<{
    name: z.ZodOptional<z.ZodString>;
    slug: z.ZodOptional<z.ZodString>;
    require2fa: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type OrganizationSettingsInput = z.infer<typeof OrganizationSettingsInputSchema>;
export declare const ProvisioningInputSchema: z.ZodObject<{
    name: z.ZodString;
    slug: z.ZodString;
    ownerEmail: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
}, z.core.$strict>;
export type ProvisioningInput = z.infer<typeof ProvisioningInputSchema>;
export declare const ProvisioningSummarySchema: z.ZodObject<{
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
}, z.core.$strict>;
export type ProvisioningSummary = z.infer<typeof ProvisioningSummarySchema>;
