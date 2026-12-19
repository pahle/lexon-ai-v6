// F21 task 3 RED-turned-GREEN test — skills REST surface per spec S4/S6.
// Harness copies workflows.spec.ts: real NestJS API, fixture actors, org
// switching, uniform-404 existence-hiding matrix, audit row inspection.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { BUILTIN_SKILLS, SkillSharesResponseSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

const password = 'Skills-api-42!';

type Actor = { cookieHeaders: Headers; userId: string };

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-skills-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  const pools = createPlatformPools(services);
  async function activate(actor: Actor, orgId: string) {
    await security.identity(actor.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  async function signIn(name: string) {
    const email = `${randomUUID()}@example.test`;
    const actor = await proof.signIn({
      body: { name, email, password },
    });
    return { ...actor, email, name };
  }
  function jsonHeaders(actor: Actor) {
    const headers = new Headers(actor.cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  async function api(
    actor: Actor,
    method: string,
    path: string,
    body?: unknown,
  ) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: jsonHeaders(actor),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = response.status === 204 ? null : await response.json();
    return { status: response.status, json };
  }
  async function auditRows(orgId: string) {
    return (
      await pools.migrator.query(
        `SELECT type,outcome,metadata FROM ops.audit_events
         WHERE org_id=$1 AND type LIKE 'skill.%' ORDER BY occurred_at,event_id`,
        [orgId],
      )
    ).rows as {
      type: string;
      outcome: string;
      metadata: Record<string, unknown>;
    }[];
  }
  return {
    signIn,
    activate,
    api,
    auditRows,
    organizations,
    pools,
    close: async () => {
      await app.close();
    },
  };
}

test('catalog merges built-ins; CRUD, sharing, preferences and pins enforce the access matrix', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Siti Owner');
    const member = await world.signIn('Made Member');
    const outsider = await world.signIn('Oskar Outsider');
    const org = await world.organizations.seedTeam([
      owner.userId,
      member.userId,
    ]);
    await world.activate(owner, org.id);
    await world.activate(member, org.id);
    await world.pools.migrator.query(
      "UPDATE auth.member SET role='member' WHERE organization_id=$1 AND user_id=$2",
      [org.id, member.userId],
    );

    // ---- catalog: built-ins always present, read-only ----
    const initial = await world.api(owner, 'GET', '/api/skills');
    expect(initial.status).toBe(200);
    const builtinRow = initial.json.skills.find(
      (row: { key: string }) =>
        row.key === `builtin:${BUILTIN_SKILLS[0]!.slug}`,
    );
    expect(builtinRow.scope).toBe('built_in');
    expect(builtinRow.enabled).toBe(true);
    expect(builtinRow.canEdit).toBe(false);
    expect(builtinRow.referenceCount).toBeGreaterThanOrEqual(1);

    // built-in detail resolves with body + references
    const builtinDetail = await world.api(
      owner,
      'GET',
      `/api/skills/builtin:${BUILTIN_SKILLS[0]!.slug}`,
    );
    expect(builtinDetail.status).toBe(200);
    expect(builtinDetail.json.body.length).toBeGreaterThan(100);
    expect(builtinDetail.json.references.length).toBeGreaterThanOrEqual(1);
    expect(builtinDetail.json.canEdit).toBe(false);

    // ---- CRUD + validation ----
    const badName = await world.api(owner, 'POST', '/api/skills', {
      scope: 'personal',
      name: 'INVALID-NAME',
      description: 'x',
      body: 'body',
    });
    expect(badName.status).toBe(422);

    const builtinCollision = await world.api(owner, 'POST', '/api/skills', {
      scope: 'personal',
      name: BUILTIN_SKILLS[0]!.slug,
      description: 'x',
      body: 'body',
    });
    expect(builtinCollision.status).toBe(409);

    const created = await world.api(member, 'POST', '/api/skills', {
      scope: 'personal',
      name: 'member-skill',
      description: 'Member personal skill',
      body: '## Instructions\n\nSynthetic member skill body.',
    });
    expect(created.status).toBe(201);
    const skillKey = created.json.key as string;
    expect(skillKey.startsWith('custom:')).toBe(true);

    // uniform-404 existence hiding: outsider and unshared owner cannot read
    for (const actor of [owner, outsider]) {
      const denied = await world.api(actor, 'GET', `/api/skills/${skillKey}`);
      expect(denied.status).toBe(404);
    }
    const own = await world.api(member, 'GET', `/api/skills/${skillKey}`);
    expect(own.status).toBe(200);
    expect(own.json.body).toContain('Synthetic member skill body');

    // ---- sharing: grant makes visible, revoke hides ----
    const grant = await world.api(
      member,
      'PUT',
      `/api/skills/${skillKey}/shares`,
      {
        userId: owner.userId,
        role: 'viewer',
      },
    );
    expect(grant.status).toBe(200);
    const afterGrant = await world.api(owner, 'GET', `/api/skills/${skillKey}`);
    expect(afterGrant.status).toBe(200);
    expect(afterGrant.json.role).toBe('viewer');

    // viewer cannot edit
    const editDenied = await world.api(
      owner,
      'PATCH',
      `/api/skills/${skillKey}`,
      { body: 'hostile edit' },
    );
    expect(editDenied.status).toBe(403);

    const revoke = await world.api(
      member,
      'DELETE',
      `/api/skills/${skillKey}/shares/${owner.userId}`,
    );
    expect(revoke.status).toBe(200);
    const afterRevoke = await world.api(
      owner,
      'GET',
      `/api/skills/${skillKey}`,
    );
    expect(afterRevoke.status).toBe(404);

    // share target outside the org is rejected
    const outsiderShare = await world.api(
      member,
      'PUT',
      `/api/skills/${skillKey}/shares`,
      { userId: outsider.userId, role: 'viewer' },
    );
    expect([403, 404]).toContain(outsiderShare.status);

    // ---- references CRUD ----
    const putRef = await world.api(
      member,
      'PUT',
      `/api/skills/${skillKey}/references`,
      {
        path: 'references/notes.md',
        content: 'Synthetic reference content.',
      },
    );
    expect(putRef.status).toBe(200);
    expect(
      putRef.json.references.some(
        (ref: { path: string }) => ref.path === 'references/notes.md',
      ),
    ).toBe(true);
    const badRef = await world.api(
      member,
      'PUT',
      `/api/skills/${skillKey}/references`,
      {
        path: 'references/../escape.md',
        content: 'x',
      },
    );
    expect(badRef.status).toBe(422);
    const delRef = await world.api(
      member,
      'DELETE',
      `/api/skills/${skillKey}/references?path=${encodeURIComponent('references/notes.md')}`,
    );
    expect(delRef.status).toBe(200);

    // ---- preferences ----
    const prefOff = await world.api(
      owner,
      'PUT',
      `/api/skills/me/preferences/builtin:${BUILTIN_SKILLS[0]!.slug}`,
      { enabled: false },
    );
    expect(prefOff.status).toBe(200);
    const listAfterPref = await world.api(owner, 'GET', '/api/skills');
    const prefRow = listAfterPref.json.skills.find(
      (row: { key: string }) =>
        row.key === `builtin:${BUILTIN_SKILLS[0]!.slug}`,
    );
    expect(prefRow.enabled).toBe(false);
    // preference on an inaccessible custom key is a uniform 404
    const prefDenied = await world.api(
      owner,
      'PUT',
      `/api/skills/me/preferences/${skillKey}`,
      { enabled: false },
    );
    expect(prefDenied.status).toBe(404);

    // ---- duplicate ----
    const duplicated = await world.api(
      owner,
      'POST',
      `/api/skills/builtin:uu-pdp-compliance/duplicate`,
      {
        scope: 'personal',
      },
    );
    expect(duplicated.status).toBe(201);
    expect(duplicated.json.name).toBe('uu-pdp-compliance-copy');
    expect(duplicated.json.references.length).toBe(2);
    expect(duplicated.json.body).toContain('UU PDP');

    // ---- audit rows: ids/keys only, correct types, no K1 leakage ----
    const audits = await world.auditRows(org.id);
    const types = audits.map((row) => row.type);
    expect(types).toContain('skill.created.v1');
    expect(types).toContain('skill.share_changed.v1');
    expect(types).toContain('skill.updated.v1');
    for (const row of audits) {
      const blob = JSON.stringify(row.metadata);
      expect(blob).not.toContain('Synthetic member skill body');
      expect(blob).not.toContain('hostile');
    }
  } finally {
    await world.close();
  }
});

test('org-scope visibility tiers, org toggle, and cross-scope rules hold', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Siti Owner');
    const member = await world.signIn('Made Member');
    const org = await world.organizations.seedTeam([
      owner.userId,
      member.userId,
    ]);
    await world.activate(owner, org.id);
    await world.activate(member, org.id);
    await world.pools.migrator.query(
      "UPDATE auth.member SET role='member' WHERE organization_id=$1 AND user_id=$2",
      [org.id, member.userId],
    );

    // member may create org-scoped skills in a team org
    const created = await world.api(member, 'POST', '/api/skills', {
      scope: 'organization',
      visibility: 'organization',
      name: 'org-wide-skill',
      description: 'Org skill',
      body: 'Org instructions body.',
    });
    expect(created.status).toBe(201);
    const key = created.json.key as string;
    const read = await world.api(owner, 'GET', `/api/skills/${key}`);
    expect(read.status).toBe(200);

    // personal-scope rows can never take organization visibility
    const personalSkill = await world.api(member, 'POST', '/api/skills', {
      scope: 'personal',
      name: 'member-private',
      description: 'p',
      body: 'body',
    });
    expect(personalSkill.status).toBe(201);
    const visViolation = await world.api(
      member,
      'PATCH',
      `/api/skills/${personalSkill.json.key}`,
      { visibility: 'organization' },
    );
    expect(visViolation.status).toBe(422);

    // org owner/admin toggles org-wide availability; audit emitted
    const toggle = await world.api(
      owner,
      'PUT',
      `/api/skills/${key}/org-enabled`,
      {
        enabled: false,
      },
    );
    expect(toggle.status).toBe(200);
    expect(toggle.json.enabledInOrg).toBe(false);
    const audits = await world.auditRows(org.id);
    expect(audits.some((row) => row.type === 'skill.org_toggle.v1')).toBe(true);

    // a plain member cannot toggle org-wide availability
    const toggleDenied = await world.api(
      member,
      'PUT',
      `/api/skills/${key}/org-enabled`,
      { enabled: true },
    );
    expect([403, 404]).toContain(toggleDenied.status);
  } finally {
    await world.close();
  }
});

test('F share contract — skill share list carries names and hides negatives uniformly', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Andi Pratama');
    const member = await world.signIn('Dewi Lestari');
    const outsider = await world.signIn('Nils Nonmember');
    const org = await world.organizations.seedTeam([
      owner.userId,
      member.userId,
    ]);
    await world.activate(owner, org.id);
    await world.activate(member, org.id);

    const created = await world.api(owner, 'POST', '/api/skills', {
      scope: 'personal',
      name: 'hukum-nusantara-share',
      description: 'Synthetic share contract skill',
      body: '## Instructions\n\nSynthetic body.',
    });
    expect(created.status).toBe(201);
    const key = created.json.key as string;
    const grant = await world.api(owner, 'PUT', `/api/skills/${key}/shares`, {
      userId: member.userId,
      role: 'viewer',
    });
    expect(grant.status).toBe(200);

    const list = await world.api(owner, 'GET', `/api/skills/${key}/shares`);
    expect(list.status).toBe(200);
    const truth = SkillSharesResponseSchema.parse(list.json);
    expect(truth.shares).toContainEqual(
      expect.objectContaining({
        userId: member.userId,
        email: member.email,
        displayName: 'Dewi Lestari',
        role: 'viewer',
      }),
    );

    const nonOwnerList = await world.api(
      member,
      'GET',
      `/api/skills/${key}/shares`,
    );
    expect(nonOwnerList.status).toBe(403);
    const outsiderList = await world.api(
      outsider,
      'GET',
      `/api/skills/${key}/shares`,
    );
    expect(outsiderList.status).toBe(404);

    await world.pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [org.id, member.userId],
    );
    const departed = await world.api(owner, 'GET', `/api/skills/${key}/shares`);
    expect(departed.status).toBe(200);
    const departedTruth = SkillSharesResponseSchema.parse(departed.json);
    expect(departedTruth.shares).toContainEqual(
      expect.objectContaining({
        userId: member.userId,
        email: member.email,
        displayName: null,
        role: 'viewer',
      }),
    );

    const crossOwner = await world.signIn('Cross Owner');
    const crossOrg = await world.organizations.seedTeam([crossOwner.userId]);
    await world.activate(crossOwner, crossOrg.id);
    const crossList = await world.api(
      crossOwner,
      'GET',
      `/api/skills/${key}/shares`,
    );
    expect(crossList.status).toBe(404);
  } finally {
    await world.close();
  }
}, 120_000);
