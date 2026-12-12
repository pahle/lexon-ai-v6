import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createTestApi, apiHeaders } from '../setup/test-api.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

/** F17 route-composition proof: usage and audit controllers must be mounted
 * on the real API application, not merely present in the source tree. The
 * personal organization is enough for these metadata-only reads because a
 * new verified user is its owner and has no usage/export rows yet. */
test('usage and audit API routes are mounted and owner-readable', async ({
  services,
}) => {
  const app = await createTestApi(
    loadRuntimeConfig(
      'api',
      createAuthEnvironment(
        services,
        `/tmp/lexon-f17-api-${randomUUID()}.json`,
      ),
    ),
  );
  try {
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const headers = await apiHeaders(app);

    const usage = await fetch(`${origin}/api/organizations/active/usage`, {
      headers,
    });
    expect(usage.status).toBe(200);
    const summary = (await usage.json()) as { orgId?: string };
    expect(summary.orgId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    const orgId = summary.orgId!;

    const personal = await fetch(`${origin}/api/audit/me`, { headers });
    expect(personal.status).toBe(200);
    const personalBody = (await personal.json()) as {
      items: Array<{ type?: string; metadata?: unknown }>;
      pageInfo: { nextCursor: string | null };
    };
    expect(personalBody.pageInfo.nextCursor).toBeNull();
    expect(
      personalBody.items.some(
        (item) => item.type === 'identity.sign_in_succeeded.v1',
      ),
    ).toBe(true);
    expect(JSON.stringify(personalBody)).not.toContain(
      'Authenticated-test-api-42!',
    );

    const organization = await fetch(
      `${origin}/api/organizations/${orgId}/audit`,
      { headers },
    );
    expect(organization.status).toBe(200);
    const organizationBody = (await organization.json()) as {
      items: unknown[];
      pageInfo: { nextCursor: string | null };
    };
    expect(Array.isArray(organizationBody.items)).toBe(true);
    expect(organizationBody.pageInfo.nextCursor).toBeNull();

    const actors = await fetch(
      `${origin}/api/organizations/${orgId}/audit/actors?q=`,
      { headers },
    );
    expect(actors.status).toBe(200);
    const actorBody = (await actors.json()) as {
      items: unknown[];
      pageInfo: { nextCursor: string | null };
    };
    expect(Array.isArray(actorBody.items)).toBe(true);
    expect(actorBody.pageInfo.nextCursor).toBeNull();

    const invalidActors = await fetch(
      `${origin}/api/organizations/${orgId}/audit/actors?limit=51`,
      { headers },
    );
    expect(invalidActors.status).toBe(400);

    const exports = await fetch(`${origin}/api/audit/exports`, { headers });
    expect(exports.status).toBe(200);
    const exportBody = (await exports.json()) as {
      items: unknown[];
      pageInfo: { nextCursor: string | null };
    };
    expect(Array.isArray(exportBody.items)).toBe(true);
    expect(exportBody.pageInfo.nextCursor).toBeNull();
  } finally {
    await app.close();
  }
});
