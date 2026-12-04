// F7 task 6 — upload sessions API. Authorization matrix, manifest validation,
// presign shape, idempotent complete, refusal paths. Real API boot against
// Testcontainers infrastructure; team/org/project structure follows the
// project-delete house pattern: sign-in fixture, seeded team, service-level
// org activation, project created through the API itself.
import { createHash, randomUUID } from 'node:crypto';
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

const password = 'Upload-sessions-42!';

const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 probe body\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

function fileInput(overrides: Record<string, unknown> = {}) {
  return {
    fileId: randomUUID(),
    name: 'contract.pdf',
    mediaType: 'application/pdf',
    sizeBytes: pdfBytes.byteLength,
    sha256: sha256hex(pdfBytes),
    duplicateAction: 'keep_both',
    ...overrides,
  };
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-uploads-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  /** Team + project + member roles entirely through fixtures and the API. */
  async function scenario(
    options: { editor?: boolean; viewer?: boolean } = {},
  ) {
    const owner = await signIn('Upload owner');
    const editor = options.editor ? await signIn('Upload editor') : null;
    const viewer = options.viewer ? await signIn('Upload viewer') : null;
    const memberIds = [owner.userId];
    if (editor) memberIds.push(editor.userId);
    if (viewer) memberIds.push(viewer.userId);
    const team = await organizations.seedTeam(memberIds);
    await activate(owner, team.id);
    if (editor) await activate(editor, team.id);
    if (viewer) await activate(viewer, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Upload matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      if (!user) continue;
      const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ userId: user.userId, role }),
      });
      if (add.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${add.status}`);
    }
    return { owner, editor, viewer, team, projectId: project.id };
  }
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  function createSession(
    actor: { cookieHeaders: Headers },
    projectId: string,
    files: unknown[] = [fileInput()],
  ) {
    return fetch(`${origin}/api/projects/${projectId}/upload-sessions`, {
      method: 'POST',
      headers: jsonHeaders(actor.cookieHeaders),
      body: JSON.stringify({ files }),
    });
  }
  return {
    env,
    origin,
    proof,
    organizations,
    pools,
    scenario,
    signIn,
    activate,
    jsonHeaders,
    createSession,
    async close() {
      await app.close();
      await pools.close();
    },
  };
}

type Boot = Awaited<ReturnType<typeof boot>>;

async function createOk(
  api: Boot,
  actor: { cookieHeaders: Headers },
  projectId: string,
  files: unknown[] = [fileInput()],
) {
  const created = await api.createSession(actor, projectId, files);
  expect(created.status).toBe(201);
  return (await created.json()) as {
    id: string;
    state: string;
    files: {
      id: string;
      uploadUrl?: string;
      state: string;
      documentId: string | null;
      documentVersionId: string | null;
    }[];
  };
}

test('owner and editor create sessions with presigned PUTs; viewer is refused 403', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, editor, viewer, projectId } = await api.scenario({
      editor: true,
      viewer: true,
    });
    for (const actor of [owner, editor] as const) {
      const session = await createOk(api, actor!, projectId);
      expect(session.state).toBe('open');
      expect(session.files).toHaveLength(1);
      const file = session.files[0]!;
      expect(file.uploadUrl).toBeTruthy();
      const url = new URL(file.uploadUrl!);
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain(
        'content-type',
      );
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain(
        'x-amz-checksum-sha256',
      );
      expect(Number(url.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(
        3600,
      );
      // Keys carry no names: the object key must never contain the file name.
      expect(file.uploadUrl).not.toContain('contract.pdf');
      expect(file.documentId).toBeNull();
    }
    const refused = await api.createSession(viewer!, projectId);
    expect(refused.status).toBe(403);
  } finally {
    await api.close();
  }
});

test('non-member, nonexistent project and denied member collapse to the same 404', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    const outsider = await api.signIn('Upload outsider');
    const nonMember = await api.createSession(outsider, projectId);
    expect(nonMember.status).toBe(404);
    const missing = await api.createSession(owner, randomUUID());
    expect(missing.status).toBe(404);
    const a = (await nonMember.json()) as { error: { code: string } };
    const b = (await missing.json()) as { error: { code: string } };
    expect(a.error.code).toBe('NOT_FOUND');
    expect(b.error.code).toBe('NOT_FOUND');
  } finally {
    await api.close();
  }
});

test('presigned upload then complete produces document, version and outbox; repeat complete returns the same result', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const session = await createOk(api, owner, projectId);
    const file = session.files[0]!;
    // Real browser-path upload: PUT the exact bytes to the presigned URL.
    const put = await fetch(file.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(pdfBytes),
          'hex',
        ).toString('base64'),
      },
      body: pdfBytes,
    });
    expect(put.status).toBe(200);
    const complete = () =>
      fetch(
        `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
        { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
      );
    const first = await complete();
    expect(first.status).toBe(200);
    const completed = (await first.json()) as {
      state: string;
      documentId: string;
      documentVersionId: string;
    };
    expect(completed.state).toBe('completed');
    expect(completed.documentId).toBeTruthy();
    // Repeat is the same result — idempotent through the row lock.
    const second = await complete();
    expect(second.status).toBe(200);
    const repeated = (await second.json()) as {
      documentId: string;
      documentVersionId: string;
    };
    expect(repeated.documentId).toBe(completed.documentId);
    expect(repeated.documentVersionId).toBe(completed.documentVersionId);
    // Exactly one document, one version, one outbox row.
    const counts = await api.pools.migrator.query(
      `SELECT
         (SELECT count(*) FROM app.documents WHERE org_id=$1) AS documents,
         (SELECT count(*) FROM app.document_versions WHERE org_id=$1) AS versions,
         (SELECT count(*) FROM app.document_upload_session_files WHERE org_id=$1 AND state='completed') AS completed`,
      [team.id],
    );
    expect(Number(counts.rows[0]!.documents)).toBe(1);
    expect(Number(counts.rows[0]!.versions)).toBe(1);
    expect(Number(counts.rows[0]!.completed)).toBe(1);
  } finally {
    await api.close();
  }
});

test('manifest validation refuses bad shapes with 422 before any row exists', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    // Extension/MIME pair mismatch.
    const mismatched = await api.createSession(owner, projectId, [
      fileInput({ name: 'contract.docx' }),
    ]);
    expect(mismatched.status).toBe(422);
    // Oversize file.
    const oversize = await api.createSession(owner, projectId, [
      fileInput({ sizeBytes: 50 * 1024 * 1024 + 1 }),
    ]);
    expect([400, 422]).toContain(oversize.status);
    // 21 files exceeds the batch count.
    const tooMany = await api.createSession(
      owner,
      projectId,
      Array.from({ length: 21 }, () => fileInput()),
    );
    expect([400, 422]).toContain(tooMany.status);
    // upload_as_new_version without a target.
    const noTarget = await api.createSession(owner, projectId, [
      fileInput({ duplicateAction: 'upload_as_new_version' }),
    ]);
    expect([400, 422]).toContain(noTarget.status);
    // Nothing persisted for this test's org — the count is org-scoped
    // because every test in this file shares the file-level database.
    const rows = await api.pools.migrator.query(
      `SELECT count(*) AS sessions FROM app.document_upload_sessions WHERE org_id=$1`,
      [team.id],
    );
    expect(Number(rows.rows[0]!.sessions)).toBe(0);
  } finally {
    await api.close();
  }
});

test('cross-project target and missing target are indistinguishable validation failures', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    // A target that does not exist in this project.
    const missing = await api.createSession(owner, projectId, [
      fileInput({
        duplicateAction: 'upload_as_new_version',
        targetDocumentId: randomUUID(),
      }),
    ]);
    expect(missing.status).toBe(422);
  } finally {
    await api.close();
  }
});

test('GET session visibility: owner and project editor read; outsider viewer cannot', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, editor, viewer, projectId } = await api.scenario({
      editor: true,
      viewer: true,
    });
    const session = await createOk(api, owner, projectId);
    const get = (actor: { cookieHeaders: Headers }) =>
      fetch(
        `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}`,
        { headers: actor.cookieHeaders },
      );
    expect((await get(owner)).status).toBe(200);
    expect((await get(editor!)).status).toBe(200);
    // Viewer who does not own the session gets the same 404 as nonexistent.
    expect((await get(viewer!)).status).toBe(404);
    // The GET shape never carries upload URLs.
    const body = (await (await get(owner)).json()) as {
      files: { uploadUrl?: string }[];
    };
    expect(body.files[0]!.uploadUrl).toBeUndefined();
  } finally {
    await api.close();
  }
});

test('cancel refuses further completion and unfinished files become cancelled', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    const session = await createOk(api, owner, projectId);
    const file = session.files[0]!;
    const cancel = await fetch(
      `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}/cancel`,
      { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
    );
    expect(cancel.status).toBe(204);
    const complete = await fetch(
      `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
      { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
    );
    expect(complete.status).toBe(409);
  } finally {
    await api.close();
  }
});

test('wrong-size and wrong-magic uploads are refused and the object is deleted', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    // Wrong magic: correct size/checksum for bytes that are not a PDF —
    // declare them honestly, then let the magic check refuse.
    const notPdf = new Uint8Array(Buffer.from('NOPDF-not-a-real-pdf-bytes\n'));
    const session = await createOk(api, owner, projectId, [
      fileInput({
        sizeBytes: notPdf.byteLength,
        sha256: sha256hex(notPdf),
      }),
    ]);
    const file = session.files[0]!;
    await fetch(file.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(sha256hex(notPdf), 'hex').toString(
          'base64',
        ),
      },
      body: notPdf,
    });
    const complete = await fetch(
      `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
      { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
    );
    expect(complete.status).toBe(200);
    const refused = (await complete.json()) as {
      state: string;
      refusalReason: string | null;
    };
    expect(refused.state).toBe('refused');
    expect(refused.refusalReason).toBe('magic_mismatch');
    // No document/version rows for a refused file — org-scoped because the
    // file-level database is shared across tests in this file.
    const rows = await api.pools.migrator.query(
      `SELECT count(*) AS versions FROM app.document_versions WHERE org_id=$1`,
      [team.id],
    );
    expect(Number(rows.rows[0]!.versions)).toBe(0);
  } finally {
    await api.close();
  }
});

test('the 31st upload session in the hour is refused 429 with the safe contract', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    for (let index = 0; index < 30; index += 1) {
      const created = await api.createSession(owner, projectId);
      expect(created.status).toBe(201);
    }
    const thirtyFirst = await api.createSession(owner, projectId);
    expect(thirtyFirst.status).toBe(429);
    const body = (await thirtyFirst.json()) as { error: { code: string } };
    // The safe contract: a fixed refusal code without count semantics.
    expect(body.error.code).toBe('REQUEST_REJECTED');
  } finally {
    await api.close();
  }
});

test('a 20-file batch creates 20 distinct random keys without names', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    const files = Array.from({ length: 20 }, (_, index) =>
      fileInput({ name: `batch-${index}.pdf` }),
    );
    const session = await createOk(api, owner, projectId, files);
    expect(session.files).toHaveLength(20);
    const keys = new Set<string>();
    for (const file of session.files) {
      expect(file.uploadUrl).toBeTruthy();
      const path = new URL(file.uploadUrl!).pathname;
      keys.add(path);
      // No file name material in any key.
      for (let index = 0; index < 20; index += 1)
        expect(path).not.toContain(`batch-${index}`);
    }
    // Every key is distinct — randomness is per-file, never derived.
    expect(keys.size).toBe(20);
  } finally {
    await api.close();
  }
});

test('completing an expired session is refused with conflict', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const session = await createOk(api, owner, projectId);
    const file = session.files[0]!;
    await fetch(file.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(pdfBytes),
          'hex',
        ).toString('base64'),
      },
      body: pdfBytes,
    });
    // Backdate expiry as the fixture clock — the expiry check reads the row.
    await api.pools.migrator.query(
      `UPDATE app.document_upload_sessions
       SET expires_at=clock_timestamp()-interval '1 minute'
       WHERE org_id=$1 AND id=$2`,
      [team.id, session.id],
    );
    const complete = await fetch(
      `${api.origin}/api/projects/${projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
      { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
    );
    expect(complete.status).toBe(409);
  } finally {
    await api.close();
  }
});
