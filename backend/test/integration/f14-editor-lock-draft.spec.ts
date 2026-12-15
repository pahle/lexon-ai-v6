import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

const password = 'Editor-api-42!';
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const bytes = new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(100).fill(0)]);

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-f14api-${randomUUID()}.json`,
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
  const headers = (cookies: Headers) => {
    const result = new Headers(cookies);
    result.set('content-type', 'application/json');
    result.set('origin', 'http://localhost:3000');
    return result;
  };
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  const [owner, editor, viewer, outsider] = await Promise.all([
    signIn('owner'),
    signIn('editor'),
    signIn('viewer'),
    signIn('outsider'),
  ]);
  const team = await organizations.seedTeam([
    owner.userId,
    editor.userId,
    viewer.userId,
    outsider.userId,
  ]);
  for (const user of [owner, editor, viewer, outsider])
    await activate(user, team.id);
  const projectResponse = await fetch(`${origin}/api/projects`, {
    method: 'POST',
    headers: headers(owner.cookieHeaders),
    body: JSON.stringify({ name: 'Editor matter' }),
  });
  const project = (await projectResponse.json()) as { id: string };
  for (const [user, role] of [
    [editor, 'editor'],
    [viewer, 'viewer'],
  ] as const)
    await fetch(`${origin}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: headers(owner.cookieHeaders),
      body: JSON.stringify({ userId: user.userId, role }),
    });
  const file = {
    fileId: randomUUID(),
    name: 'contract.docx',
    mediaType: docxMedia,
    sizeBytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    duplicateAction: 'keep_both',
  };
  const session = await fetch(
    `${origin}/api/projects/${project.id}/upload-sessions`,
    {
      method: 'POST',
      headers: headers(owner.cookieHeaders),
      body: JSON.stringify({ files: [file] }),
    },
  );
  const sessionBody = (await session.json()) as {
    id: string;
    files: [{ id: string; uploadUrl: string }];
  };
  const upload = sessionBody.files[0]!;
  await fetch(upload.uploadUrl, {
    method: 'PUT',
    headers: {
      'content-type': docxMedia,
      'x-amz-checksum-sha256': Buffer.from(file.sha256, 'hex').toString(
        'base64',
      ),
    },
    body: bytes,
  });
  const complete = await fetch(
    `${origin}/api/projects/${project.id}/upload-sessions/${sessionBody.id}/files/${upload.id}/complete`,
    { method: 'POST', headers: headers(owner.cookieHeaders) },
  );
  const completed = (await complete.json()) as { documentId: string };
  return {
    app,
    origin,
    owner,
    editor,
    viewer,
    outsider,
    orgId: team.id,
    projectId: project.id,
    documentId: completed.documentId,
    headers,
  };
}

test('editor locks enforce roles, lease tokens, conflict, and tenant invisibility', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const base = `${api.origin}/api/projects/${api.projectId}/documents/${api.documentId}/editor/lock`;
    const acquired = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(acquired.status).toBe(201);
    const lock = (await acquired.json()) as {
      leaseToken: string;
      expiresAt: string;
      holderUserId: string;
    };
    expect(lock.holderUserId).toBe(api.owner.userId);
    expect(lock.leaseToken).toMatch(/^[0-9a-f-]{36}$/u);

    const conflict = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.editor.cookieHeaders),
      body: '{}',
    });
    expect(conflict.status).toBe(409);
    const heartbeat = await fetch(`${base}/heartbeat`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: JSON.stringify({ leaseToken: lock.leaseToken }),
    });
    expect(heartbeat.status).toBe(200);
    const wrongToken = await fetch(`${base}/heartbeat`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: JSON.stringify({ leaseToken: randomUUID() }),
    });
    expect(wrongToken.status).toBe(409);
    const viewer = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.viewer.cookieHeaders),
      body: '{}',
    });
    expect(viewer.status).toBe(403);
    const outsider = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.outsider.cookieHeaders),
      body: '{}',
    });
    expect(outsider.status).toBe(404);

    const releaseWrong = await fetch(`${base}/release`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: JSON.stringify({ leaseToken: randomUUID() }),
    });
    expect(releaseWrong.status).toBe(409);
    const released = await fetch(`${base}/release`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: JSON.stringify({ leaseToken: lock.leaseToken }),
    });
    expect(released.status).toBe(200);
    expect(await released.json()).toEqual({ ok: true });

    const editorLockResponse = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.editor.cookieHeaders),
      body: '{}',
    });
    expect(editorLockResponse.status).toBe(201);
    const editorLock = (await editorLockResponse.json()) as {
      leaseToken: string;
    };
    const forceByEditor = await fetch(`${base}/force-release`, {
      method: 'POST',
      headers: api.headers(api.editor.cookieHeaders),
      body: '{}',
    });
    expect(forceByEditor.status).toBe(403);
    const forced = await fetch(`${base}/force-release`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(forced.status).toBe(200);

    const expiredResponse = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    const expiredLock = (await expiredResponse.json()) as {
      leaseToken: string;
    };
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.document_editor_locks
         SET acquired_at=clock_timestamp()-interval '3 minutes',
             heartbeat_at=clock_timestamp()-interval '3 minutes',
             expires_at=clock_timestamp()-interval '1 second'
         WHERE org_id=$1 AND document_id=$2`,
        [api.orgId, api.documentId],
      );
    } finally {
      await pools.close();
    }
    const reacquired = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.editor.cookieHeaders),
      body: '{}',
    });
    expect(reacquired.status).toBe(201);

    const auditPools = createPlatformPools(services);
    try {
      const audit = await auditPools.migrator.query(
        `SELECT type,count(*)::int AS count FROM ops.audit_events
         WHERE org_id=$1 AND metadata->>'documentId'=$2
           AND type IN ('document.editor.lock_acquired.v1','document.editor.lock_released.v1','document.editor.lock_force_released.v1')
         GROUP BY type ORDER BY type`,
        [api.orgId, api.documentId],
      );
      expect(audit.rows).toEqual([
        { type: 'document.editor.lock_acquired.v1', count: 4 },
        { type: 'document.editor.lock_force_released.v1', count: 1 },
        { type: 'document.editor.lock_released.v1', count: 1 },
      ]);
    } finally {
      await auditPools.close();
    }
    expect(expiredLock.leaseToken).toBeDefined();
  } finally {
    await api.app.close();
  }
});
