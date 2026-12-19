// F10 task 3 RED test — workflows & quick-actions REST surface per spec §5.
// Harness copies memory.spec.ts (integration): real NestJS API, fixture actors,
// org switching, uniform-404 existence-hiding matrix, audit row inspection.
// Owner-mandated tests (STOP a): uniform 404 hard-fail paths; org-admin denied
// on another member's unshared Personal workflow; personal-org org-scope rejection;
// team-org member may create org-scoped workflows.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import {
  WorkflowDetailSchema,
  WorkflowSharesResponseSchema,
  QuickActionSchema,
  QuickActionListResponseSchema,
  WORKFLOW_AUDIT_EVENT_TYPES,
  BUILTIN_WORKFLOWS,
} from '@lexon/contracts';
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

const password = 'Workflows-api-42!';

type Actor = { cookieHeaders: Headers };

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-workflows-${randomUUID()}.json`,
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
        `SELECT type,outcome,actor_user_id,org_id,metadata
         FROM ops.audit_events
         WHERE org_id=$1 AND (type LIKE 'workflow.%' OR type LIKE 'quick_action.%')
         ORDER BY occurred_at,event_id`,
        [orgId],
      )
    ).rows as Array<{
      type: string;
      outcome: string;
      actor_user_id: string;
      org_id: string;
      metadata: Record<string, unknown>;
    }>;
  }
  return {
    app,
    api,
    signIn,
    activate,
    organizations,
    auditRows,
    origin,
    proof,
    pools,
  };
}

test('workflows REST surface — CRUD, validation, scope rules, uniform 404', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Winnie Owner');
    const member = await world.signIn('Milan Member');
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

    // list merges the built-in catalog
    const initial = await world.api(owner, 'GET', '/api/workflows');
    expect(initial.status).toBe(200);
    expect(initial.json.items.length).toBeGreaterThanOrEqual(
      BUILTIN_WORKFLOWS.length,
    );
    const builtinRow = initial.json.items.find(
      (w: { id: string }) => w.id === BUILTIN_WORKFLOWS[0]!.id,
    );
    expect(builtinRow!.scope).toBe('built_in');

    // built-in detail reads resolve beside rows: read-only, instructions present
    const builtinDetail = await world.api(
      owner,
      'GET',
      `/api/workflows/${BUILTIN_WORKFLOWS[0]!.id}`,
    );
    expect(builtinDetail.status).toBe(200);
    const parsedBuiltin = WorkflowDetailSchema.parse(builtinDetail.json);
    expect(parsedBuiltin.scope).toBe('built_in');
    expect(parsedBuiltin.title).toBe(BUILTIN_WORKFLOWS[0]!.title);
    expect(parsedBuiltin.instructions.length).toBeGreaterThan(200);
    expect(parsedBuiltin.instructions).toContain('Indonesian law');
    expect(parsedBuiltin.canEdit).toBe(false);
    expect(parsedBuiltin.canDelete).toBe(false);
    expect(parsedBuiltin.canManageShares).toBe(false);

    // member may create an org-scoped workflow (owner ruling Q1)
    const created = await world.api(member, 'POST', '/api/workflows', {
      scope: 'organization',
      title: 'Member-created org workflow',
      instructions: '# Steps\n\nDo the thing.',
    });
    expect(created.status).toBe(201);
    expect(WorkflowDetailSchema.parse(created.json).scope).toBe('organization');

    // validation: byte ceiling rejects oversized instructions
    const oversized = await world.api(owner, 'POST', '/api/workflows', {
      scope: 'personal',
      title: 'Too big',
      instructions: 'x'.repeat(15001),
    });
    expect(oversized.status).toBe(400);

    // uniform 404: outsider cannot see member's org workflow in another org;
    // org admin cannot read member's UNSHARED personal workflow (mandated)
    const personal = await world.api(member, 'POST', '/api/workflows', {
      scope: 'personal',
      title: 'Milan private',
      instructions: 'private steps',
    });
    expect(personal.status).toBe(201);
    const denied = await world.api(
      owner,
      'GET',
      `/api/workflows/${personal.json.id}`,
    );
    expect(denied.status).toBe(404);
    const missing = await world.api(
      owner,
      'GET',
      `/api/workflows/${randomUUID()}`,
    );
    expect(missing.status).toBe(404);
    // existence-hiding uniformity: identical modulo per-request noise
    const strip = (body: Record<string, unknown>) => {
      const rest: Record<string, unknown> = { ...(body ?? {}) };
      delete rest.requestId;
      return rest;
    };
    expect(strip(denied.json)).toEqual(strip(missing.json));

    // owner can read the org-scoped one
    const orgRead = await world.api(
      owner,
      'GET',
      `/api/workflows/${created.json.id}`,
    );
    expect(orgRead.status).toBe(200);

    // outsider (not an org member) gets the uniform 404 as well
    const outsideRead = await world.api(
      outsider,
      'GET',
      `/api/workflows/${created.json.id}`,
    );
    expect(outsideRead.status).toBe(404);

    // duplicate a built-in into personal scope
    const dup = await world.api(
      member,
      'POST',
      `/api/workflows/${BUILTIN_WORKFLOWS[0]!.id}/duplicate`,
      { scope: 'personal' },
    );
    expect(dup.status).toBe(201);
    expect(dup.json.title).toMatch(/^Copy of /);
    expect(dup.json.scope).toBe('personal');

    // audit rows: narrow metadata, no title/instructions keys
    const rows = await world.auditRows(org.id);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(WORKFLOW_AUDIT_EVENT_TYPES).toContain(row.type);
      const keys = Object.keys(row.metadata);
      expect(keys).not.toContain('title');
      expect(keys).not.toContain('instructions');
      expect(keys).not.toContain('description');
    }
  } finally {
    await world.app.close();
  }
}, 120_000);

test('personal organizations reject org-scoped creation', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const solo = await world.signIn('Sara Solo');
    const personalOrg = await world.proof.inspect.personalFor(solo.userId);
    expect(personalOrg).not.toBeNull();
    await world.activate(solo, personalOrg!.orgId);
    const rejected = await world.api(solo, 'POST', '/api/workflows', {
      scope: 'organization',
      title: 'Nope',
      instructions: 'steps',
    });
    expect(rejected.status).toBe(422);
  } finally {
    await world.app.close();
  }
}, 120_000);

test('shares — visibility toggle, member roles, non-member rejection', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Owen Owner');
    const member = await world.signIn('Mia Member');
    const nonMember = await world.signIn('Nils Nonmember');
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
    const created = await world.api(owner, 'POST', '/api/workflows', {
      scope: 'organization',
      title: 'Shared workflow',
      instructions: 'steps',
    });
    const id = created.json.id;
    // visibility private + share with member as viewer
    const put = await world.api(
      owner,
      'PUT',
      `/api/workflows/${id}/shares/${member.userId}`,
      { role: 'viewer' },
    );
    expect(put.status).toBe(200);
    // member can still read via the share
    expect(
      (await world.api(member, 'GET', `/api/workflows/${id}`)).status,
    ).toBe(200);
    // non-member of the org is rejected with the uniform 404 even while shared
    expect(
      (await world.api(nonMember, 'GET', `/api/workflows/${id}`)).status,
    ).toBe(404);
    // revoke: member loses access (uniform 404)
    const revoke = await world.api(
      owner,
      'DELETE',
      `/api/workflows/${id}/shares/${member.userId}`,
    );
    expect(revoke.status).toBe(200);
    expect(
      (await world.api(member, 'GET', `/api/workflows/${id}`)).status,
    ).toBe(404);
  } finally {
    await world.app.close();
  }
}, 120_000);

test('quick actions — defaults synthesized, CRUD, reset, owner-private', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Quinn Owner');
    const other = await world.signIn('Ora Other');
    const org = await world.organizations.seedTeam([
      owner.userId,
      other.userId,
    ]);
    await world.activate(owner, org.id);
    await world.activate(other, org.id);
    const list = await world.api(owner, 'GET', '/api/quick-actions');
    expect(list.status).toBe(200);
    const listEnvelope = QuickActionListResponseSchema.parse(list.json);
    expect(listEnvelope.customized).toBe(false);
    expect(listEnvelope.items.length).toBeGreaterThanOrEqual(3);
    for (const item of listEnvelope.items)
      expect(QuickActionSchema.parse(item));
    // create + toggle + delete + reset roundtrip — every mutation response
    // must satisfy the strict shared contract the browser client parses with.
    const created = await world.api(owner, 'POST', '/api/quick-actions', {
      name: 'Review a lease',
      workflowId: BUILTIN_WORKFLOWS[0]!.id,
    });
    expect(created.status).toBe(201);
    expect(QuickActionSchema.parse(created.json));
    // S12 copy-on-write: the first create materializes the curated defaults
    // as rows — the listing keeps them beside the custom action instead of
    // collapsing to the custom row alone.
    const postCreateList = QuickActionListResponseSchema.parse(
      (await world.api(owner, 'GET', '/api/quick-actions')).json,
    );
    expect(postCreateList.customized).toBe(true);
    expect(postCreateList.items.length).toBeGreaterThan(1);
    const del = await world.api(
      owner,
      'DELETE',
      `/api/quick-actions/${created.json.id}`,
    );
    expect(del.status).toBe(204);
    const reset = await world.api(owner, 'POST', '/api/quick-actions/reset');
    expect(reset.status).toBe(200);
    const resetEnvelope = QuickActionListResponseSchema.parse(reset.json);
    expect(resetEnvelope.customized).toBe(false);
    for (const item of resetEnvelope.items)
      expect(QuickActionSchema.parse(item));
    expect(
      (await world.api(owner, 'GET', '/api/quick-actions')).json.items.length,
    ).toBeGreaterThanOrEqual(3);
  } finally {
    await world.app.close();
  }
}, 120_000);

test('F share contract — per-member workflow grants, visibility, and negative matrix', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const owner = await world.signIn('Andi Pratama');
    const member = await world.signIn('Dewi Lestari');
    const other = await world.signIn('Sari Wijaya');
    const outsider = await world.signIn('Nils Nonmember');
    const org = await world.organizations.seedTeam([
      owner.userId,
      member.userId,
      other.userId,
    ]);
    await world.activate(owner, org.id);
    await world.activate(member, org.id);
    await world.activate(other, org.id);
    await world.pools.migrator.query(
      "UPDATE auth.member SET role='member' WHERE organization_id=$1 AND user_id IN ($2,$3)",
      [org.id, member.userId, other.userId],
    );

    const created = await world.api(owner, 'POST', '/api/workflows', {
      scope: 'organization',
      visibility: 'private',
      title: 'Perjanjian Kerja Sama Operasi',
      instructions: 'steps',
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;

    const grant = await world.api(
      owner,
      'PUT',
      `/api/workflows/${id}/shares/${member.userId}`,
      { role: 'viewer' },
    );
    expect(grant.status).toBe(200);
    const truth = WorkflowSharesResponseSchema.parse(grant.json);
    expect(truth.shares).toContainEqual(
      expect.objectContaining({
        userId: member.userId,
        email: member.email,
        displayName: 'Dewi Lestari',
        role: 'viewer',
      }),
    );
    expect(
      (await world.api(member, 'GET', `/api/workflows/${id}`)).status,
    ).toBe(200);

    const update = await world.api(
      owner,
      'PUT',
      `/api/workflows/${id}/shares/${member.userId}`,
      { role: 'editor' },
    );
    expect(update.status).toBe(200);
    expect(
      WorkflowSharesResponseSchema.parse(update.json).shares.find(
        (share) => share.userId === member.userId,
      )?.role,
    ).toBe('editor');

    const memberDenied = await world.api(
      member,
      'PUT',
      `/api/workflows/${id}/shares/${other.userId}`,
      { role: 'viewer' },
    );
    expect(memberDenied.status).toBe(403);
    const nonMemberTarget = await world.api(
      owner,
      'PUT',
      `/api/workflows/${id}/shares/${outsider.userId}`,
      { role: 'viewer' },
    );
    expect([404, 409]).toContain(nonMemberTarget.status);

    const visible = await world.api(
      owner,
      'PUT',
      `/api/workflows/${id}/visibility`,
      {
        visibility: 'organization',
      },
    );
    expect(visible.status).toBe(200);
    expect(WorkflowSharesResponseSchema.parse(visible.json).visibility).toBe(
      'organization',
    );
    await expect
      .poll(async () =>
        (await world.auditRows(org.id)).some(
          (row) =>
            row.type === 'workflow.visibility_changed.v1' &&
            row.metadata.workflowId === id &&
            row.metadata.visibility === 'organization',
        ),
      )
      .toBe(true);

    const otherOwner = await world.signIn('Cross Owner');
    const otherOrg = await world.organizations.seedTeam([otherOwner.userId]);
    await world.activate(otherOwner, otherOrg.id);
    const foreign = await world.api(otherOwner, 'POST', '/api/workflows', {
      scope: 'organization',
      title: 'Cross tenant workflow',
      instructions: 'steps',
    });
    expect(foreign.status).toBe(201);
    const cross = await world.api(
      owner,
      'PUT',
      `/api/workflows/${foreign.json.id}/shares/${member.userId}`,
      { role: 'viewer' },
    );
    expect(cross.status).toBe(404);

    const personal = await world.api(owner, 'POST', '/api/workflows', {
      scope: 'personal',
      title: 'Personal workflow',
      instructions: 'steps',
    });
    expect(personal.status).toBe(201);
    const badVisibility = await world.api(
      owner,
      'PUT',
      `/api/workflows/${personal.json.id}/visibility`,
      { visibility: 'organization' },
    );
    expect(badVisibility.status).toBe(400);

    const revoke = await world.api(
      owner,
      'DELETE',
      `/api/workflows/${id}/shares/${member.userId}`,
    );
    expect(revoke.status).toBe(200);
    expect(
      WorkflowSharesResponseSchema.parse(revoke.json).shares.some(
        (share) => share.userId === member.userId,
      ),
    ).toBe(false);
    const missing = await world.api(
      owner,
      'DELETE',
      `/api/workflows/${id}/shares/${member.userId}`,
    );
    expect(missing.status).toBe(404);
  } finally {
    await world.app.close();
  }
}, 120_000);
