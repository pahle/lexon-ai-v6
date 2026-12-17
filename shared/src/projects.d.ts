import { z } from 'zod';
export declare const ProjectCreateInputSchema: z.ZodObject<{
    name: z.ZodString;
    matterNumber: z.ZodOptional<z.ZodString>;
    practiceArea: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;
export declare const ProjectSettingsInputSchema: z.ZodObject<{
    name: z.ZodOptional<z.ZodString>;
    matterNumber: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    practiceArea: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strict>;
export type ProjectSettingsInput = z.infer<typeof ProjectSettingsInputSchema>;
export declare const ProjectInstructionsInputSchema: z.ZodObject<{
    instructions: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type ProjectInstructionsInput = z.infer<typeof ProjectInstructionsInputSchema>;
export declare const ProjectRoleSchema: z.ZodEnum<{
    viewer: "viewer";
    editor: "editor";
}>;
export type ProjectRole = z.infer<typeof ProjectRoleSchema>;
export declare const ProjectAccessSchema: z.ZodEnum<{
    viewer: "viewer";
    editor: "editor";
    owner: "owner";
}>;
export type ProjectAccess = z.infer<typeof ProjectAccessSchema>;
export declare const MemberAddInputSchema: z.ZodObject<{
    userId: z.ZodUUID;
    role: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
    }>;
}, z.core.$strict>;
export type MemberAddInput = z.infer<typeof MemberAddInputSchema>;
export declare const MemberRoleInputSchema: z.ZodObject<{
    role: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
    }>;
}, z.core.$strict>;
export type MemberRoleInput = z.infer<typeof MemberRoleInputSchema>;
export declare const DenyAddInputSchema: z.ZodObject<{
    userId: z.ZodUUID;
}, z.core.$strict>;
export type DenyAddInput = z.infer<typeof DenyAddInputSchema>;
export declare const ShareAddInputSchema: z.ZodObject<{
    userIds: z.ZodArray<z.ZodUUID>;
}, z.core.$strict>;
export type ShareAddInput = z.infer<typeof ShareAddInputSchema>;
export declare const ProjectSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    name: z.ZodString;
    matterNumber: z.ZodNullable<z.ZodString>;
    practiceArea: z.ZodNullable<z.ZodString>;
    owner: z.ZodObject<{
        userId: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodOptional<z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>>;
    }, z.core.$strict>;
    myRole: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
        owner: "owner";
    }>;
    memberCount: z.ZodNumber;
    chatCount: z.ZodNumber;
    lastActivityAt: z.ZodISODateTime;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
export declare const ProjectPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        version: z.ZodLiteral<1>;
        id: z.ZodUUID;
        name: z.ZodString;
        matterNumber: z.ZodNullable<z.ZodString>;
        practiceArea: z.ZodNullable<z.ZodString>;
        owner: z.ZodObject<{
            userId: z.ZodUUID;
            name: z.ZodString;
            email: z.ZodOptional<z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>>;
        }, z.core.$strict>;
        myRole: z.ZodEnum<{
            viewer: "viewer";
            editor: "editor";
            owner: "owner";
        }>;
        memberCount: z.ZodNumber;
        chatCount: z.ZodNumber;
        lastActivityAt: z.ZodISODateTime;
        createdAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type ProjectPage = z.infer<typeof ProjectPageSchema>;
export declare const OrgProjectSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodUUID;
    name: z.ZodString;
    matterNumber: z.ZodNullable<z.ZodString>;
    practiceArea: z.ZodNullable<z.ZodString>;
    owner: z.ZodObject<{
        userId: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodOptional<z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>>;
    }, z.core.$strict>;
    memberCount: z.ZodNumber;
    chatCount: z.ZodNumber;
    restrictedCount: z.ZodNumber;
    lastActivityAt: z.ZodISODateTime;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type OrgProjectSummary = z.infer<typeof OrgProjectSummarySchema>;
export declare const ProjectMemberSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    memberId: z.ZodUUID;
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    role: z.ZodEnum<{
        viewer: "viewer";
        editor: "editor";
    }>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type ProjectMemberSummary = z.infer<typeof ProjectMemberSummarySchema>;
export declare const DenySummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    setByUserId: z.ZodUUID;
    setByName: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type DenySummary = z.infer<typeof DenySummarySchema>;
export declare const ChatShareSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    grantedByUserId: z.ZodUUID;
    createdAt: z.ZodISODateTime;
}, z.core.$strict>;
export type ChatShareSummary = z.infer<typeof ChatShareSummarySchema>;
export declare const MattersListQuerySchema: z.ZodObject<{
    filter: z.ZodDefault<z.ZodEnum<{
        all: "all";
        owned: "owned";
        shared: "shared";
    }>>;
    sort: z.ZodDefault<z.ZodEnum<{
        name: "name";
        activity: "activity";
    }>>;
    q: z.ZodOptional<z.ZodString>;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}, z.core.$strict>;
export type MattersListQuery = z.infer<typeof MattersListQuerySchema>;
export declare const OrgProjectsQuerySchema: z.ZodObject<{
    q: z.ZodOptional<z.ZodString>;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}, z.core.$strict>;
export type OrgProjectsQuery = z.infer<typeof OrgProjectsQuerySchema>;
export declare const OrgMemberSearchQuerySchema: z.ZodObject<{
    q: z.ZodString;
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}, z.core.$strict>;
export type OrgMemberSearchQuery = z.infer<typeof OrgMemberSearchQuerySchema>;
export declare const OrgMemberSummarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    userId: z.ZodUUID;
    name: z.ZodString;
    email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
    role: z.ZodEnum<{
        owner: "owner";
        admin: "admin";
        member: "member";
    }>;
}, z.core.$strict>;
export type OrgMemberSummary = z.infer<typeof OrgMemberSummarySchema>;
export declare const OrgMemberSearchResultSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        version: z.ZodLiteral<1>;
        userId: z.ZodUUID;
        name: z.ZodString;
        email: z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodEmail>, z.ZodTransform<string, string>>;
        role: z.ZodEnum<{
            owner: "owner";
            admin: "admin";
            member: "member";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type OrgMemberSearchResult = z.infer<typeof OrgMemberSearchResultSchema>;
