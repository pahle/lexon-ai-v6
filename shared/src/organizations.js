import { z } from 'zod';
import { UuidSchema, DisplayNameSchema, EmailAddressSchema, } from './identity.js';
export const OrgRoleSchema = z.enum(['owner', 'admin', 'member']);
export const OrgKindSchema = z.enum(['personal', 'team']);
export const OrgActionSchema = z.enum([
    'create_team',
    'read_members',
    'read_invitations',
    'invite_member',
    'invite_admin',
    'promote_owner',
    'change_role',
    'remove_member',
    'leave',
    'settings',
]);
export const TeamSlugSchema = z
    .string()
    .min(3)
    .max(63)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and single internal hyphens.');
export const CreateOrganizationInputSchema = z.strictObject({
    name: DisplayNameSchema,
    slug: TeamSlugSchema,
});
export const ActiveOrganizationInputSchema = z.strictObject({
    organizationId: UuidSchema,
});
const organization = {
    version: z.literal(1),
    id: UuidSchema,
    name: DisplayNameSchema,
    slug: TeamSlugSchema,
    state: z.literal('active'),
    createdAt: z.iso.datetime(),
};
export const OrganizationSummarySchema = z.discriminatedUnion('kind', [
    z.strictObject({
        ...organization,
        kind: z.literal('personal'),
        require2fa: z.literal(false),
        role: z.literal('owner'),
    }),
    z.strictObject({
        ...organization,
        kind: z.literal('team'),
        require2fa: z.boolean(),
        role: OrgRoleSchema,
    }),
]);
export const MemberSummarySchema = z.strictObject({
    version: z.literal(1),
    id: UuidSchema,
    userId: UuidSchema,
    organizationId: UuidSchema,
    name: DisplayNameSchema,
    email: EmailAddressSchema,
    role: OrgRoleSchema,
    createdAt: z.iso.datetime(),
});
export const InvitationStatusSchema = z.enum([
    'pending',
    'accepted',
    'declined',
    'cancelled',
    'expired',
]);
export const InvitationInputSchema = z.strictObject({
    email: EmailAddressSchema,
    role: z.enum(['member', 'admin']),
});
export const InvitationSummarySchema = z.strictObject({
    version: z.literal(1),
    id: UuidSchema,
    organizationId: UuidSchema,
    organizationName: DisplayNameSchema,
    email: EmailAddressSchema,
    role: OrgRoleSchema,
    purpose: z.enum(['team', 'first_owner']),
    status: InvitationStatusSchema,
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
});
export const SwitchResultSchema = z.discriminatedUnion('status', [
    z.strictObject({
        status: z.literal('switched'),
        organization: OrganizationSummarySchema,
    }),
    z.strictObject({
        status: z.literal('enrollment_required'),
        organization: OrganizationSummarySchema,
        pendingOrganizationId: UuidSchema,
    }),
]);
export const InvitationAcceptanceSchema = z.strictObject({
    invitation: InvitationSummarySchema,
    selection: SwitchResultSchema,
});
export const OrganizationSettingsInputSchema = z
    .strictObject({
    name: DisplayNameSchema.optional(),
    slug: TeamSlugSchema.optional(),
    require2fa: z.boolean().optional(),
})
    .refine((input) => input.name !== undefined ||
    input.slug !== undefined ||
    input.require2fa !== undefined, { message: 'Choose a setting to update.' });
export const ProvisioningInputSchema = CreateOrganizationInputSchema.extend({
    ownerEmail: EmailAddressSchema,
});
export const ProvisioningSummarySchema = z.strictObject({
    version: z.literal(1),
    id: UuidSchema,
    name: DisplayNameSchema,
    slug: TeamSlugSchema,
    kind: z.literal('team'),
    state: z.literal('provisioning'),
    createdAt: z.iso.datetime(),
    invitation: z.strictObject({
        id: UuidSchema,
        status: InvitationStatusSchema,
        expiresAt: z.iso.datetime(),
    }),
});
//# sourceMappingURL=organizations.js.map