// F21 task 5 — deletion-lane convergence proof per spec S7. Real NestJS API
// boot: DELETE /api/skills/custom:<id> admits the lifecycle lane exactly
// once, cleans pins/preferences keyed by text union in the same transaction,
// cascades shares/references by FK, writes the ledger entry, and emits the
// ids-only audit event. Zero orphans across all five tables.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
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

const password = 'Skills-delete-42!';

type Actor = { cookieHeaders: Headers; userId: string };

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-skills-del-${randomUUID()}.json`,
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
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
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
  return {
    signIn,
    activate,
    api,
    organizations,
    pools,
    close: async () => {
      await app.close();
    },
  };
}

test('skill deletion converges through the lifecycle lane with zero orphans', async ({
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

    // seed a fully-referenced custom skill: reference row, share, preference,
    // and a matter pin — every orphan-able arm populated
    const created = await world.api(owner, 'POST', '/api/skills', {
      scope: 'organization',
      visibility: 'organization',
      name: 'delete-me-skill',
      description: 'lane proof',
      body: 'body under test',
    });
    expect(created.status).toBe(201);
    const key = created.json.key as string;
    const skillId = key.slice('custom:'.length);
    expect(
      (
        await world.api(owner, 'PUT', `/api/skills/${key}/references`, {
          path: 'references/notes.md',
          content: 'reference content',
        })
      ).status,
    ).toBeLessThan(300);
    expect(
      (
        await world.api(owner, 'PUT', `/api/skills/${key}/shares`, {
          userId: member.userId,
          role: 'viewer',
        })
      ).status,
    ).toBeLessThan(300);
    expect(
      (
        await world.api(owner, 'PUT', `/api/skills/me/preferences/${key}`, {
          enabled: false,
        })
      ).status,
    ).toBeLessThan(300);
    const projectId = randomUUID();
    await world.pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'deletion lane matter','DL-001','litigation')`,
      [projectId, org.id, owner.userId],
    );
    const project = { id: projectId };
    expect(
      (
        await world.api(
          owner,
          'PUT',
          `/api/projects/${project.id}/pinned-skills/${key}`,
        )
      ).status,
    ).toBeLessThan(300);

    // ---- the deletion ----
    const deleted = await world.api(owner, 'DELETE', `/api/skills/${key}`);
    expect(deleted.status).toBeLessThan(300);

    // uniform existence-hiding on read-after-delete
    expect((await world.api(owner, 'GET', `/api/skills/${key}`)).status).toBe(
      404,
    );

    // zero-orphan proof across all five tables
    const orphans = async (sql: string, params: unknown[]) =>
      Number(
        (await world.pools.migrator.query<{ count: string }>(sql, params))
          .rows[0]!.count,
      );
    expect(
      await orphans('SELECT count(*) FROM app.skills WHERE id=$1', [skillId]),
    ).toBe(0);
    expect(
      await orphans(
        'SELECT count(*) FROM app.skill_references WHERE skill_id=$1',
        [skillId],
      ),
    ).toBe(0);
    expect(
      await orphans('SELECT count(*) FROM app.skill_shares WHERE skill_id=$1', [
        skillId,
      ]),
    ).toBe(0);
    expect(
      await orphans(
        'SELECT count(*) FROM app.skill_user_preferences WHERE skill_key=$1',
        [key],
      ),
    ).toBe(0);
    expect(
      await orphans(
        'SELECT count(*) FROM app.matter_pinned_skills WHERE skill_key=$1',
        [key],
      ),
    ).toBe(0);

    // lane convergence: exactly one work row and one ledger entry
    const work = await world.pools.migrator.query(
      `SELECT resource_type,basis,status FROM app.lifecycle_deletion_work
       WHERE resource_id=$1`,
      [skillId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0]).toMatchObject({
      resource_type: 'skill',
      basis: 'skill_delete',
    });
    const ledger = await world.pools.migrator.query(
      `SELECT resource_type,cause FROM ops.deletion_ledger
       WHERE resource_id=$1`,
      [skillId],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({
      resource_type: 'skill',
      cause: 'skill_delete',
    });

    // audit: ids-only deletion event, no content leakage
    const audit = await world.pools.migrator.query(
      `SELECT type,metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='skill.deleted.v1'`,
      [org.id],
    );
    expect(audit.rows).toHaveLength(1);
    const metadata = audit.rows[0]!.metadata as Record<string, unknown>;
    expect(metadata.skillId).toBe(skillId);
    expect(JSON.stringify(metadata)).not.toContain('body under test');
    expect(JSON.stringify(metadata)).not.toContain('reference content');
  } finally {
    await world.close();
  }
});

test('non-owners cannot delete; built-ins hide uniformly', async ({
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
    const created = await world.api(owner, 'POST', '/api/skills', {
      scope: 'organization',
      visibility: 'organization',
      name: 'guarded-skill',
      description: 'access proof',
      body: 'guarded body',
    });
    const key = created.json.key as string;
    // a viewer share grants no deletion power
    await world.api(owner, 'PUT', `/api/skills/${key}/shares`, {
      userId: member.userId,
      role: 'viewer',
    });
    const memberDelete = await world.api(
      member,
      'DELETE',
      `/api/skills/${key}`,
    );
    expect([403, 404]).toContain(memberDelete.status);
    // the skill survives
    expect((await world.api(owner, 'GET', `/api/skills/${key}`)).status).toBe(
      200,
    );
    // built-ins are not rows — deletion hides uniformly
    const builtinDelete = await world.api(
      owner,
      'DELETE',
      '/api/skills/builtin:uu-pdp-compliance',
    );
    expect(builtinDelete.status).toBe(404);
  } finally {
    await world.close();
  }
});
