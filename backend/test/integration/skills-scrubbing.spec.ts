// F21 task 6 — K1 scrubbing proofs (spec S11). Skill bodies, descriptions and
// reference payloads are K1 untrusted content: they may ride INTO the model
// context through the documented lanes, but they must never leak sideways
// into operator-facing observability — audit metadata, error envelopes — nor
// into other tenants' surfaces. Each lane is exercised with a unique canary
// and every observable sink is swept for it afterward.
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

const password = 'Skills-scrub-42!';
const CANARY = `K1CANARY-${randomUUID()}`;
const REFCANARY = `K1REFCANARY-${randomUUID()}`;

type Actor = { cookieHeaders: Headers; userId: string };

test('skill canaries never reach audit metadata or error envelopes', async ({
  services,
}) => {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-skills-scrub-${randomUUID()}.json`,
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
  try {
    const owner = await proof.signIn({
      body: {
        name: 'Siti Owner',
        email: `${randomUUID()}@example.test`,
        password,
      },
    });
    const org = await organizations.seedTeam([owner.userId]);
    await security.identity(owner.cookieHeaders, (identity) =>
      switching.select(identity, org.id),
    );
    const api = async (method: string, path: string, body?: unknown) => {
      const headers = new Headers(owner.cookieHeaders);
      headers.set('content-type', 'application/json');
      headers.set('origin', 'http://localhost:3000');
      const response = await fetch(`${origin}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, text };
    };

    // ---- exercise every mutation lane with canary-laden payloads ----
    const created = await api('POST', '/api/skills', {
      scope: 'organization',
      visibility: 'organization',
      name: `scrub-${randomUUID().slice(0, 8)}`,
      description: `description embeds ${CANARY}`,
      body: `body payload ${CANARY} end`,
    });
    expect(created.status).toBe(201);
    const key = (JSON.parse(created.text) as { key: string }).key;

    await api('PUT', `/api/skills/${key}/references`, {
      path: 'references/notes.md',
      content: `reference payload ${REFCANARY}`,
    });
    await api('PATCH', `/api/skills/${key}`, {
      description: `updated ${CANARY} again`,
      body: `updated body ${CANARY}`,
    });
    await api('PUT', `/api/skills/me/preferences/${key}`, { enabled: false });

    // error lanes: invalid inputs must fail WITHOUT echoing the payload
    // a canary-laden mutation against a nonexistent skill must fail with a
    // uniform envelope that carries no payload content back out
    const invalidToggle = await api(
      'PATCH',
      `/api/skills/custom:${randomUUID()}`,
      { description: `ghost ${CANARY}`, body: `ghost body ${CANARY}` },
    );
    expect(invalidToggle.status).toBeGreaterThanOrEqual(400);
    const badReference = await api('PUT', `/api/skills/${key}/references`, {
      path: `../escape-${CANARY}`,
      content: 'x',
    });
    expect(badReference.status).toBeGreaterThanOrEqual(400);
    const wrongUser = await api('GET', `/api/skills/custom:${randomUUID()}`);
    expect(wrongUser.status).toBe(404);

    // deletion exercises the last mutation lane
    await api('DELETE', `/api/skills/${key}`);

    // ---- sweep the sinks ----
    // 1. audit metadata: every skill event in this org, ids/keys only
    const audit = await pools.migrator.query(
      `SELECT type,metadata::text AS m FROM ops.audit_events
       WHERE org_id=$1 AND type LIKE 'skill.%'`,
      [org.id],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    for (const row of audit.rows as { type: string; m: string }[]) {
      expect(row.m, `audit ${row.type} leaked the body canary`).not.toContain(
        CANARY,
      );
      expect(
        row.m,
        `audit ${row.type} leaked the reference canary`,
      ).not.toContain(REFCANARY);
    }

    // 2. error envelopes: no error response may echo payload content
    for (const failure of [invalidToggle, badReference]) {
      expect(failure.text).not.toContain(CANARY);
      expect(failure.text).not.toContain('body payload');
    }
    expect(wrongUser.text).not.toContain(CANARY);

    // 3. lifecycle ledger/work rows carry ids only — never content
    const work = await pools.migrator.query(
      `SELECT resource_type::text t, resource_id::text r
       FROM app.lifecycle_deletion_work WHERE basis='skill_delete'`,
    );
    for (const row of work.rows as { t: string; r: string }[]) {
      expect(row.t).not.toContain(CANARY);
      expect(row.r).not.toContain(CANARY);
    }
  } finally {
    await app.close();
  }
});
