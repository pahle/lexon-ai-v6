import { z } from 'zod';
import { UuidSchema, DisplayNameSchema, EmailAddressSchema, } from './identity.js';
import { OrgRoleSchema } from './organizations.js';
const uuid = UuidSchema;
const timestamp = z.iso.datetime();
// Bounds mirror the app.projects CHECK constraints (spec §3): char_length,
// counted the same way RenameChatInputSchema counts characters.
const boundedText = (max) => z
    .string()
    .trim()
    .min(1)
    .refine((value) => Array.from(value).length <= max, {
    error: `Text must be at most ${max.toLocaleString('en-US')} characters`,
});
const projectName = boundedText(120);
const matterNumber = boundedText(64);
const practiceArea = boundedText(120);
export const ProjectCreateInputSchema = z.strictObject({
    name: projectName,
    matterNumber: matterNumber.optional(),
    practiceArea: practiceArea.optional(),
});
export const ProjectSettingsInputSchema = z
    .strictObject({
    name: projectName.optional(),
    // Nullable so settings can clear optional metadata explicitly.
    matterNumber: matterNumber.nullable().optional(),
    practiceArea: practiceArea.nullable().optional(),
})
    .refine((input) => input.name !== undefined ||
    input.matterNumber !== undefined ||
    input.practiceArea !== undefined, { message: 'Choose a setting to update.' });
export const ProjectInstructionsInputSchema = z.strictObject({
    // Null clears the document (the row is deleted); the API shape is
    // `instructions: string | null`.
    instructions: z
        .string()
        .refine((value) => Array.from(value).length <= 8_000, {
        error: 'Text must be at most 8,000 characters',
    })
        .nullable(),
});
// The single owner is implied by projects.owner_user_id and is never a member
// row, so assignable roles exclude 'owner'.
export const ProjectRoleSchema = z.enum(['viewer', 'editor']);
// A caller's standing on a project, owner included (access definers return
// this vocabulary plus 'none', which never crosses the wire).
export const ProjectAccessSchema = z.enum(['owner', 'editor', 'viewer']);
export const MemberAddInputSchema = z.strictObject({
    userId: uuid,
    role: ProjectRoleSchema,
});
export const MemberRoleInputSchema = z.strictObject({
    role: ProjectRoleSchema,
});
export const DenyAddInputSchema = z.strictObject({
    userId: uuid,
});
export const ShareAddInputSchema = z.strictObject({
    userIds: z.array(uuid).min(1).max(50),
});
const projectOwner = z.strictObject({
    userId: uuid,
    name: DisplayNameSchema,
    email: EmailAddressSchema.optional(),
});
export const ProjectSummarySchema = z.strictObject({
    version: z.literal(1),
    id: uuid,
    name: projectName,
    matterNumber: matterNumber.nullable(),
    practiceArea: practiceArea.nullable(),
    owner: projectOwner,
    myRole: ProjectAccessSchema,
    memberCount: z.number().int().nonnegative().safe(),
    chatCount: z.number().int().nonnegative().safe(),
    lastActivityAt: timestamp,
    createdAt: timestamp,
});
export const ProjectPageSchema = z.strictObject({
    items: z.array(ProjectSummarySchema),
    pageInfo: z.strictObject({ nextCursor: z.string().max(256).nullable() }),
});
// Org owner/admin metadata list: project-identifying metadata only — never
// instructions, member identities or the caller's role.
export const OrgProjectSummarySchema = z.strictObject({
    version: z.literal(1),
    id: uuid,
    name: projectName,
    matterNumber: matterNumber.nullable(),
    practiceArea: practiceArea.nullable(),
    owner: projectOwner,
    memberCount: z.number().int().nonnegative().safe(),
    chatCount: z.number().int().nonnegative().safe(),
    // The settings Restricted column — a count, never identities.
    restrictedCount: z.number().int().nonnegative().safe(),
    lastActivityAt: timestamp,
    createdAt: timestamp,
});
// project_members is keyed by (org, project, user): the member's identity in
// the project is their user id — memberId mirrors it for client keying.
export const ProjectMemberSummarySchema = z.strictObject({
    version: z.literal(1),
    memberId: uuid,
    userId: uuid,
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    role: ProjectRoleSchema,
    createdAt: timestamp,
});
export const DenySummarySchema = z.strictObject({
    version: z.literal(1),
    userId: uuid,
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    setByUserId: uuid,
    // "Restricted by <name> · <date>" on the org-admin dialog (r18): the
    // resolver degrades to absent when the actor's name no longer resolves.
    setByName: DisplayNameSchema.optional(),
    createdAt: timestamp,
});
export const ChatShareSummarySchema = z.strictObject({
    version: z.literal(1),
    userId: uuid,
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    grantedByUserId: uuid,
    createdAt: timestamp,
});
const listQuery = {
    q: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().min(1).max(256).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
};
export const MattersListQuerySchema = z.strictObject({
    ...listQuery,
    filter: z.enum(['all', 'owned', 'shared']).default('all'),
    sort: z.enum(['name', 'activity']).default('activity'),
});
export const OrgProjectsQuerySchema = z.strictObject({ ...listQuery });
export const OrgMemberSearchQuerySchema = z.strictObject({
    q: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(50).optional(),
});
// Picker row for member/share/deny target selection over current org members.
export const OrgMemberSummarySchema = z.strictObject({
    version: z.literal(1),
    userId: uuid,
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    role: OrgRoleSchema,
});
export const OrgMemberSearchResultSchema = z.strictObject({
    items: z.array(OrgMemberSummarySchema),
});
//# sourceMappingURL=projects.js.map