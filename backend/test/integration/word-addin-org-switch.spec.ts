import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { securityHarness, responseCookies } from '../setup/security-harness.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';
import { AddinSessionService } from '../../src/modules/word-addin/addin-session.service.js';
import { IdentityError } from '../../src/modules/identity-access/index.js';

// F19 task 6 organization switch proof (adjudicated design): switching uses a
// fresh dialog handoff for the target organization — a new ticket exchange —
// and revokes the prior bearer/refresh family only after the switch succeeds.
// The prior bearer stays valid until then, so it authenticates the cleanup.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

test('organization switch: fresh handoff for target org, prior family revoked only after', async ({
  services,
}) => {
  if (!services.appUrl) throw new Error('appUrl required');
  const urls = { ...services, appUrl: services.appUrl };
  const proof = await createAuthFixture(urls);
  const organizations = createOrganizationInspector(urls);
  const database = new TenantDatabase({
    appUrl: urls.appUrl,
    poolMax: 3,
    statementTimeoutMs: 5000,
  });
  const handoff = new AddinHandoffService(database, {
    targetOrigin: TARGET_ORIGIN,
  });
  const sessions = new AddinSessionService(database, proof.integration, {
    targetOrigin: TARGET_ORIGIN,
  });
  const identities = new IdentitySessionService(proof.integration);
  const security = securityHarness(proof);
  try {
    const email = `${randomUUID()}@example.test`;
    const password = 'Org-switch-42!';
    const user = await proof.signIn({
      body: { name: 'Switch user', email, password },
    });
    const cookie = responseCookies(
      await security.run('/sign-in/email', { email, password }, new Headers()),
    );
    const team = await organizations.seedTeam([user.userId]);
    // 1. Session family in the personal organization.
    let sessionA!: Awaited<ReturnType<typeof sessions.exchange>>;
    await security.identity(cookie, async (identity) => {
      const state = validState();
      const ticket = await handoff.issueTicket(identity, { state });
      sessionA = await sessions.exchange({
        ticket: ticket.ticket,
        state,
        addinVersion: '0.1.0',
      });
    });
    expect(sessionA.organizationId).not.toBe(team.id);
    // 2. Dialog switches selection to the team and the add-in exchanges a
    // fresh handoff ticket for the target organization.
    await security.identity(cookie, (identity) =>
      identities.select(identity, team.id),
    );
    let sessionB!: Awaited<ReturnType<typeof sessions.exchange>>;
    await security.identity(cookie, async (identity) => {
      const state = validState();
      const ticket = await handoff.issueTicket(identity, { state });
      sessionB = await sessions.exchange({
        ticket: ticket.ticket,
        state,
        addinVersion: '0.1.0',
      });
    });
    expect(sessionB.organizationId).toBe(team.id);
    // 3. Both families live until the switch cleanup — the prior family is
    // not revoked before the target session exists.
    const probeA = await sessions.refresh({
      refreshToken: sessionA.refreshToken,
    });
    expect(probeA.organizationId).toBe(sessionA.organizationId);
    // probeA rotation advanced the family; the original secret is rotated out.
    // 4. Cleanup with the prior family binding: revokes the prior family.
    await sessions.signOut(
      {
        orgId: sessionA.organizationId,
        userId: sessionA.userId,
        sessionId: 'prior-bearer',
      },
      { refreshToken: probeA.refreshToken },
    );
    const deadA = await sessions
      .refresh({ refreshToken: probeA.refreshToken })
      .catch((error: unknown) => error);
    expect(deadA).toBeInstanceOf(IdentityError);
    expect((deadA as IdentityError).code).toBe('AUTH_REQUIRED');
    // 5. The target-organization family is untouched.
    const probeB = await sessions.refresh({
      refreshToken: sessionB.refreshToken,
    });
    expect(probeB.organizationId).toBe(team.id);
  } finally {
    await database.close();
    await organizations.close();
  }
});

test('deleting organization: refresh fails uniformly closed', async ({
  services,
}) => {
  if (!services.appUrl) throw new Error('appUrl required');
  const urls = { ...services, appUrl: services.appUrl };
  const proof = await createAuthFixture(urls);
  const organizations = createOrganizationInspector(urls);
  const database = new TenantDatabase({
    appUrl: urls.appUrl,
    poolMax: 3,
    statementTimeoutMs: 5000,
  });
  const handoff = new AddinHandoffService(database, {
    targetOrigin: TARGET_ORIGIN,
  });
  const sessions = new AddinSessionService(database, proof.integration, {
    targetOrigin: TARGET_ORIGIN,
  });
  const identities = new IdentitySessionService(proof.integration);
  const security = securityHarness(proof);
  try {
    const email = `${randomUUID()}@example.test`;
    const password = 'Inactive-org-42!';
    const user = await proof.signIn({
      body: { name: 'Inactive user', email, password },
    });
    const cookie = responseCookies(
      await security.run('/sign-in/email', { email, password }, new Headers()),
    );
    const team = await organizations.seedTeam([user.userId]);
    await security.identity(cookie, (identity) =>
      identities.select(identity, team.id),
    );
    // Live family in the team organization.
    let session!: Awaited<ReturnType<typeof sessions.exchange>>;
    await security.identity(cookie, async (identity) => {
      const state = validState();
      const ticket = await handoff.issueTicket(identity, { state });
      session = await sessions.exchange({
        ticket: ticket.ticket,
        state,
        addinVersion: '0.1.0',
      });
    });
    expect(session.organizationId).toBe(team.id);
    // Sanity: refresh succeeds while the organization is active.
    const rotated = await sessions.refresh({
      refreshToken: session.refreshToken,
    });
    expect(rotated.organizationId).toBe(team.id);
    // Move the organization into deletion underneath the live family — direct
    // migrator mutation, exactly what an admin suspension does.
    const { createPlatformPools } =
      await import('../../src/infrastructure/db/testing/platform-console-fixture.js');
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        "UPDATE auth.organization SET state='deleting' WHERE id=$1",
        [team.id],
      );
    } finally {
      await pools.close();
    }
    // THE PROOF: refresh now fails with the identical uniform rejection —
    // a deleting organization is indistinguishable from every other dead
    // binding, and no bearer material ever issues against it.
    await expect(
      sessions.refresh({ refreshToken: rotated.refreshToken }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  } finally {
    await database.close();
    await organizations.close();
  }
});
