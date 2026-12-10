import { describe, expect, test } from 'vitest';
import { decideRunCapabilities } from '../../src/modules/identity-access/run-capability-policy.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';

const baseFacts = {
  phase: 'decision' as const,
  actorUserId: '10000000-0000-4000-8000-000000000001',
  initiatingUserId: '10000000-0000-4000-8000-000000000001',
  emailVerified: true,
  banned: false,
  twoFactorEnabled: false,
  mfaVerifiedAt: null,
  membershipRole: 'owner' as const,
  organizationKind: 'team' as const,
  organizationState: 'active' as const,
  require2fa: false,
  profileId: 'workspace-chat',
  capabilities: ['chat:read', 'documents:write'],
  // F6 §9 gate inputs; standalone-run shape keeps the project arms inert.
  projectId: null,
  ownerProjectRole: null,
  ownerDenied: false,
  // F9 S2 memory-gate inputs; the standalone zero-audience default is
  // overridden per matrix row below.
  personalMemoryEnabled: true,
  matterMemoryEnabled: false,
  activeShareCount: 0,
  projectMemberCount: 0,
};

describe('decideRunCapabilities', () => {
  test('removes all capability when current membership is lost', () => {
    const decision = decideRunCapabilities({
      ...baseFacts,
      phase: 'tool',
      membershipRole: null,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.capabilities).toEqual([]);
  });

  test('denies banned users and organizations still provisioning', () => {
    expect(decideRunCapabilities({ ...baseFacts, banned: true }).allowed).toBe(
      false,
    );
    expect(
      decideRunCapabilities({
        ...baseFacts,
        organizationState: 'provisioning',
      }).allowed,
    ).toBe(false);
  });

  test('does not let a role approve for another initiator', () => {
    const otherInitiatorFacts = {
      ...baseFacts,
      actorUserId: '10000000-0000-4000-8000-000000000002',
    };

    const decision = decideRunCapabilities(otherInitiatorFacts);
    let executedUnapprovedWrites = 0;
    if (decision.allowed) executedUnapprovedWrites += 1;

    expect(decision.mayDecide).toBe(false);
    expect(executedUnapprovedWrites).toBe(0);
  });

  test('requires trusted MFA evidence when the organization requires it', () => {
    const insufficientEvidence = decideRunCapabilities({
      ...baseFacts,
      require2fa: true,
    });

    expect(insufficientEvidence.allowed).toBe(false);
    expect(
      decideRunCapabilities({
        ...baseFacts,
        require2fa: true,
        mfaVerifiedAt: new Date('2026-11-05T08:00:00.000Z'),
      }).allowed,
    ).toBe(true);
  });

  test('does not expose capabilities outside the supplied profile policy', () => {
    const decision = decideRunCapabilities({
      ...baseFacts,
      phase: 'tool',
      capabilities: ['chat:read'],
    });

    expect(decision.capabilities).toEqual(['chat:read']);
  });
});

describe('memory.propose capability gate', () => {
  const projectId = '40000000-0000-4000-8000-000000000101';
  const memoryCapabilities = ['chat.ask', 'memory.propose'];
  const privateStandalone = {
    ...baseFacts,
    profileId: 'chat',
    capabilities: memoryCapabilities,
    projectId: null,
    ownerProjectRole: null,
    personalMemoryEnabled: true,
    matterMemoryEnabled: false,
    activeShareCount: 0,
    projectMemberCount: 0,
  };
  const personalSoloMatter = {
    ...privateStandalone,
    profileId: 'project-chat',
    organizationKind: 'personal',
    projectId,
    ownerProjectRole: 'owner' as const,
    matterMemoryEnabled: true,
    projectMemberCount: 1,
  };
  const teamMatterOwner = {
    ...privateStandalone,
    profileId: 'project-chat',
    organizationKind: 'team',
    projectId,
    ownerProjectRole: 'owner' as const,
    matterMemoryEnabled: true,
    projectMemberCount: 2,
  };

  type PolicyInput = Parameters<typeof decideRunCapabilities>[0];
  const rows: Array<[string, PolicyInput, boolean, boolean]> = [
    [
      'private standalone chat enables the user scope',
      privateStandalone,
      true,
      true,
    ],
    [
      'an actively shared standalone chat enables neither scope',
      { ...privateStandalone, activeShareCount: 1 },
      false,
      true,
    ],
    [
      'two active shares on a standalone chat still enable neither scope',
      { ...privateStandalone, activeShareCount: 2 },
      false,
      true,
    ],
    [
      'a solo personal-workspace matter enables user and project scopes',
      personalSoloMatter,
      true,
      true,
    ],
    [
      'a team matter owner enables the project scope',
      teamMatterOwner,
      true,
      true,
    ],
    [
      'a team matter editor enables the project scope',
      { ...teamMatterOwner, ownerProjectRole: 'editor' as const },
      true,
      true,
    ],
    [
      'a team matter viewer enables neither scope',
      { ...teamMatterOwner, ownerProjectRole: 'viewer' as const },
      false,
      false,
    ],
    [
      'personal memory toggled off removes the standalone user scope',
      { ...privateStandalone, personalMemoryEnabled: false },
      false,
      true,
    ],
    [
      'matter memory toggled off removes the only writable team-matter scope',
      { ...teamMatterOwner, matterMemoryEnabled: false },
      false,
      true,
    ],
    [
      'both scopes toggled off remove a solo personal-workspace matter',
      {
        ...personalSoloMatter,
        personalMemoryEnabled: false,
        matterMemoryEnabled: false,
      },
      false,
      true,
    ],
    [
      'personal off still leaves the solo matter project scope eligible',
      { ...personalSoloMatter, personalMemoryEnabled: false },
      true,
      true,
    ],
    [
      'matter off still leaves the solo personal-workspace user scope eligible',
      { ...personalSoloMatter, matterMemoryEnabled: false },
      true,
      true,
    ],
    [
      'personal-workspace member count zero fails closed outside the exact solo boundary',
      {
        ...personalSoloMatter,
        matterMemoryEnabled: false,
        projectMemberCount: 0,
      },
      false,
      true,
    ],
    [
      'personal-workspace member count one stays inside the solo boundary',
      {
        ...personalSoloMatter,
        matterMemoryEnabled: false,
        projectMemberCount: 1,
      },
      true,
      true,
    ],
    [
      'personal-workspace member count two crosses the personal-memory audience boundary',
      {
        ...personalSoloMatter,
        matterMemoryEnabled: false,
        projectMemberCount: 2,
      },
      false,
      true,
    ],
    [
      'a one-person team matter still never enables the user scope',
      {
        ...teamMatterOwner,
        matterMemoryEnabled: false,
        projectMemberCount: 1,
      },
      false,
      true,
    ],
    [
      'a zero-resource run outside the chat surfaces enables no memory scope',
      {
        ...privateStandalone,
        profileId: 'executor-test-profile',
      },
      false,
      true,
    ],
  ];

  for (const [name, facts, memoryExpected, allowedExpected] of rows) {
    test(name, () => {
      const decision = decideRunCapabilities(facts);
      expect(decision.allowed).toBe(allowedExpected);
      expect(decision.capabilities.includes('memory.propose')).toBe(
        memoryExpected,
      );
    });
  }

  test('leaves the capability list untouched when memory.propose is not requested', () => {
    const capabilities = ['chat.ask', 'documents.retrieve'];
    const decision = decideRunCapabilities({
      ...privateStandalone,
      activeShareCount: 1,
      capabilities,
    });

    expect(decision.capabilities).toEqual(capabilities);
  });
});

describe('RunAuthorizationService.withActor', () => {
  const service = new RunAuthorizationService();

  test('requires the active verified identity scope and prevents actor reuse', async () => {
    const request = {};
    const identities = new RequestIdentity();
    identities.prepare(
      request,
      {
        identity: {
          userId: baseFacts.actorUserId,
          sessionId: '20000000-0000-4000-8000-000000000001',
          activeOrganizationId: '30000000-0000-4000-8000-000000000001',
          channel: 'cookie',
          platformAdmin: false,
          mfaVerifiedAt: new Date('2026-11-05T08:00:00.000Z'),
          reauthenticatedAt: null,
        },
        tenant: {
          orgId: '30000000-0000-4000-8000-000000000001',
          userId: baseFacts.actorUserId,
          role: 'owner',
        },
        summary: {
          version: 1,
          user: {
            version: 1,
            id: baseFacts.actorUserId,
            name: 'Run initiator',
            email: 'initiator@example.test',
            emailVerified: true,
            twoFactorEnabled: true,
            jobTitle: null,
            onboardingCompleted: false,
          },
          organization: {
            version: 1,
            id: '30000000-0000-4000-8000-000000000001',
            name: 'Run team',
            slug: 'run-team',
            kind: 'team',
            state: 'active',
            require2fa: true,
            role: 'owner',
            createdAt: '2026-11-05T08:00:00.000Z',
          },
          platformAdmin: false,
          organizationMemberCount: 1,
        },
      },
      new Headers(),
    );

    let escapedActor: { sessionId: string } | undefined;
    await identities.run(request, async () => {
      await service.withActor(currentVerifiedIdentity(), async (actor) => {
        escapedActor = actor;
        expect(actor.sessionId).toBe('20000000-0000-4000-8000-000000000001');
        expect(actor.mfaVerifiedAt?.toISOString()).toBe(
          '2026-11-05T08:00:00.000Z',
        );
        actor.mfaVerifiedAt?.setTime(0);
        expect(actor.mfaVerifiedAt?.toISOString()).toBe(
          '2026-11-05T08:00:00.000Z',
        );
      });
    });

    expect(() => escapedActor!.sessionId).toThrow();
    expect(() =>
      service.withActor(
        {
          userId: baseFacts.actorUserId,
          sessionId: '20000000-0000-4000-8000-000000000001',
          activeOrganizationId: '30000000-0000-4000-8000-000000000001',
          channel: 'cookie',
          platformAdmin: false,
          mfaVerifiedAt: null,
          reauthenticatedAt: null,
        } as never,
        async () => undefined,
      ),
    ).toThrow();
  });

  test('asserts that a RunActor is the current live actor before persistence', async () => {
    const request = {};
    const identities = new RequestIdentity();
    identities.prepare(
      request,
      {
        identity: {
          userId: baseFacts.actorUserId,
          sessionId: '20000000-0000-4000-8000-000000000001',
          activeOrganizationId: '30000000-0000-4000-8000-000000000001',
          channel: 'cookie',
          platformAdmin: false,
          mfaVerifiedAt: null,
          reauthenticatedAt: null,
        },
        tenant: {
          orgId: '30000000-0000-4000-8000-000000000001',
          userId: baseFacts.actorUserId,
          role: 'owner',
        },
        summary: {
          version: 1,
          user: {
            version: 1,
            id: baseFacts.actorUserId,
            name: 'Run initiator',
            email: 'initiator@example.test',
            emailVerified: true,
            twoFactorEnabled: false,
            jobTitle: null,
            onboardingCompleted: false,
          },
          organization: {
            version: 1,
            id: '30000000-0000-4000-8000-000000000001',
            name: 'Run team',
            slug: 'run-team',
            kind: 'team',
            state: 'active',
            require2fa: false,
            role: 'owner',
            createdAt: '2026-11-05T08:00:00.000Z',
          },
          platformAdmin: false,
          organizationMemberCount: 1,
        },
      },
      new Headers(),
    );
    let actorOutsideScope:
      import('../../src/modules/identity-access/index.js').RunActor | undefined;
    await identities.run(request, async () => {
      await service.withActor(currentVerifiedIdentity(), async (actor) => {
        actorOutsideScope = actor;
        expect(() => service.assertLiveActor(actor)).not.toThrow();
      });
    });
    expect(() => service.assertLiveActor(actorOutsideScope!)).toThrow();
    expect(() =>
      service.assertLiveActor({
        orgId: '30000000-0000-4000-8000-000000000001',
        userId: baseFacts.actorUserId,
        sessionId: '20000000-0000-4000-8000-000000000001',
        mfaVerifiedAt: new Date(),
      } as never),
    ).toThrow();
  });
});
