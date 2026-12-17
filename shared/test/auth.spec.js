import { expect, expectTypeOf, test } from 'vitest';
import { SignUpInputSchema, SignInInputSchema, ProfileInputSchema, SafeProfileSchema, IdentitySummarySchema, IdentityErrorCodeSchema, } from '../src/index.js';
const signup = {
    name: '  A Person  ',
    email: ' Person@Example.test ',
    password: 'x'.repeat(12),
};
test('signup normalizes display name/email and requires twelve password characters', () => {
    expect(SignUpInputSchema.parse(signup)).toEqual({
        name: 'A Person',
        email: 'person@example.test',
        password: 'x'.repeat(12),
    });
    expect(SignUpInputSchema.safeParse({ ...signup, password: 'x'.repeat(11) })
        .success).toBe(false);
    expect(SignInInputSchema.safeParse({
        email: 'person@example.test',
        password: 'existing-password',
    }).success).toBe(true);
});
test('forms reject authority injection and invalid display names', () => {
    for (const extra of [
        { role: 'admin' },
        { kind: 'team' },
        { channel: 'bearer' },
        { admin: true },
    ])
        expect(SignUpInputSchema.safeParse({ ...signup, ...extra }).success).toBe(false);
    for (const name of ['', ' ', 'x'.repeat(101)])
        expect(ProfileInputSchema.safeParse({ name }).success).toBe(false);
    expect(ProfileInputSchema.safeParse({
        name: 'A Person',
        email: 'other@example.test',
    }).success).toBe(false);
});
test('profile input accepts a name, a job title, or both, and nothing else', () => {
    for (const ok of [
        { jobTitle: null },
        { jobTitle: 'Partner' },
        { name: 'Ayu' },
        { name: 'Ayu', jobTitle: 'Partner' },
    ])
        expect(ProfileInputSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{}, { jobTitle: 'x', role: 'admin' }, { jobTitle: '' }])
        expect(ProfileInputSchema.safeParse(bad).success).toBe(false);
});
test('safe own profile is versioned and has no session credentials', () => {
    const profile = {
        version: 1,
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        email: 'person@example.test',
        name: 'A Person',
        emailVerified: true,
        twoFactorEnabled: false,
        jobTitle: null,
        onboardingCompleted: false,
    };
    expect(SafeProfileSchema.parse(profile)).toEqual(profile);
    expect(SafeProfileSchema.parse({ ...profile, jobTitle: 'Senior Associate' })
        .jobTitle).toBe('Senior Associate');
    const withoutTitle = { ...profile };
    delete withoutTitle.jobTitle;
    expect(SafeProfileSchema.safeParse(withoutTitle).success).toBe(false);
    expect(SafeProfileSchema.safeParse({ ...profile, jobTitle: '' }).success).toBe(false);
    expect(SafeProfileSchema.safeParse({ ...profile, jobTitle: 'a'.repeat(81) })
        .success).toBe(false);
    expect(SafeProfileSchema.safeParse({ ...profile, token: 'secret' }).success).toBe(false);
    expect(SafeProfileSchema.safeParse({ ...profile, version: 2 }).success).toBe(false);
    expect(IdentityErrorCodeSchema.safeParse('EMAIL_ALREADY_EXISTS').success).toBe(false);
    expect(IdentityErrorCodeSchema.parse('AUTH_REQUIRED')).toBe('AUTH_REQUIRED');
    expectTypeOf().toEqualTypeOf();
});
test('identity summary requires a boolean platform eligibility flag', () => {
    const summary = {
        version: 1,
        platformAdmin: false,
        user: {
            version: 1,
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            email: 'person@example.test',
            name: 'A Person',
            emailVerified: true,
            twoFactorEnabled: false,
            jobTitle: null,
            onboardingCompleted: false,
        },
        organization: {
            version: 1,
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            name: 'Personal',
            slug: 'personal-test',
            kind: 'personal',
            state: 'active',
            require2fa: false,
            role: 'owner',
            createdAt: '2026-11-01T00:00:00.000Z',
        },
        organizationMemberCount: null,
    };
    expect(IdentitySummarySchema.parse(summary).platformAdmin).toBe(false);
    expect(IdentitySummarySchema.safeParse(Object.fromEntries(Object.entries(summary).filter(([key]) => key !== 'platformAdmin'))).success).toBe(false);
    expect(IdentitySummarySchema.safeParse({ ...summary, platformAdmin: 'true' })
        .success).toBe(false);
});
test('the identity summary carries the member count of an active team only', () => {
    const user = {
        version: 1,
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        email: 'person@example.test',
        name: 'A Person',
        emailVerified: true,
        twoFactorEnabled: false,
        jobTitle: null,
        onboardingCompleted: true,
    };
    const organization = {
        version: 1,
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        name: 'Hukum Nusantara',
        slug: 'hukum-nusantara',
        state: 'active',
        createdAt: '2026-11-01T00:00:00.000Z',
    };
    const team = {
        version: 1,
        platformAdmin: false,
        user,
        organization: {
            ...organization,
            kind: 'team',
            require2fa: false,
            role: 'member',
        },
    };
    const personal = {
        version: 1,
        platformAdmin: false,
        user,
        organization: {
            ...organization,
            name: 'Personal',
            kind: 'personal',
            require2fa: false,
            role: 'owner',
        },
    };
    const parses = (value) => IdentitySummarySchema.safeParse(value).success;
    expect(IdentitySummarySchema.parse({ ...team, organizationMemberCount: 3 })
        .organizationMemberCount).toBe(3);
    expect(parses({ ...team, organizationMemberCount: 1 })).toBe(true);
    expect(parses({ ...personal, organizationMemberCount: null })).toBe(true);
    // The key is required, and its value must fit the kind of organization.
    expect(parses(team)).toBe(false);
    expect(parses(personal)).toBe(false);
    expect(parses({ ...team, organizationMemberCount: null })).toBe(false);
    expect(parses({ ...personal, organizationMemberCount: 1 })).toBe(false);
    for (const count of [0, -1, 1.5, '3', Number.NaN])
        expect(parses({ ...team, organizationMemberCount: count }), String(count)).toBe(false);
});
//# sourceMappingURL=auth.spec.js.map