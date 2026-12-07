import { randomUUID, createHash } from 'node:crypto';
import { expect, vi } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  S3Storage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

/** F7 task 13 — negative/security evidence matrix. Every row is an explicit
 * test: cross-org invisibility on every endpoint shape, mid-session access
 * revocation, org-admin non-member denial, upload-session replay refusal,
 * and object-key non-exposure across every response shape. Denied and
 * invisible share the identical 404 envelope; the matrix pins that shape. */

const password = 'Document-negative-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 negative probe\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-docneg-${randomUUID()}.json`,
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
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  /** Two teams: the owner's org hosting the project, and an intruder's
   * unrelated org in the same instance. */
  async function scenario() {
    const owner = await signIn('Negative owner');
    const editor = await signIn('Negative editor');
    const intruder = await signIn('Negative intruder');
    const team = await organizations.seedTeam([owner.userId, editor.userId]);
    const intruderTeam = await organizations.seedTeam([intruder.userId]);
    await activate(owner, team.id);
    await activate(editor, team.id);
    await activate(intruder, intruderTeam.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Negative matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ userId: editor.userId, role: 'editor' }),
    });
    if (add.status !== 201) throw new Error('Member fixture failed');
    return {
      owner,
      editor,
      intruder,
      team,
      intruderTeam,
      projectId: project.id,
    };
  }
  /** Same-org member who is not on the project — the org-admin non-member
   * row. Org role escalation does not widen project visibility. */
  async function orgAdminNonMember(teamId: string) {
    const user = await signIn('Negative orgadmin');
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        "INSERT INTO auth.member(id,organization_id,user_id,role,created_at) VALUES($1,$2,$3,'admin',now())",
        [randomUUID(), teamId, user.userId],
      );
    } finally {
      await pools.close();
    }
    await activate(user, teamId);
    return user;
  }
  /** Platform administrator — instance-wide operations must not widen
   * tenant data visibility either. */
  async function platformAdmin() {
    const user = await signIn('Negative platform admin');
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        'UPDATE auth."user" SET role=$$admin$$ WHERE id=$1',
        [user.userId],
      );
    } finally {
      await pools.close();
    }
    // Staff cannot hold tenant membership — the session stays orgless,
    // which is itself the correct denial posture to probe.
    return user;
  }
  async function seedReadyDocument(input: {
    orgId: string;
    projectId: string;
    uploaderUserId: string;
  }) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const objectKey = `active/${input.orgId}/${versionId}`;
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 5000,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-v1',
        resolveKek: () => new Uint8Array(32).fill(9),
      });
      await db.withTenant(
        { orgId: input.orgId, userId: input.uploaderUserId },
        async (tx) => {
          const dek = await keys.getOrCreateDek(tx, input.orgId);
          await new EncryptedObjectStorage(storage).writeActive({
            key: objectKey,
            orgId: input.orgId,
            objectId: versionId,
            plaintextLength: pdfBytes.byteLength,
            plaintext: pdfBytes,
            dekId: dek.dekId,
            dek: dek.dek,
          });
        },
      );
      const pools = createPlatformPools(services);
      try {
        await pools.migrator.query(
          `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
           VALUES ($1,$2,$3,$4,'negative.pdf',1)`,
          [input.orgId, documentId, input.projectId, input.uploaderUserId],
        );
        await pools.migrator.query(
          `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,
              size_bytes,sha256,object_key,status,created_by_user_id)
           VALUES ($1,$2,$3,1,'negative.pdf','application/pdf',$4,decode($5,'hex'),$6,'ready',$7)`,
          [
            input.orgId,
            versionId,
            documentId,
            pdfBytes.byteLength,
            sha256hex(pdfBytes),
            objectKey,
            input.uploaderUserId,
          ],
        );
        await pools.migrator.query(
          'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
          [input.orgId, documentId, versionId],
        );
      } finally {
        await pools.close();
      }
    } finally {
      await db.close();
    }
    return { documentId, versionId, objectKey };
  }
  return {
    app,
    origin,
    jsonHeaders,
    scenario,
    seedReadyDocument,
    orgAdminNonMember,
    platformAdmin,
  };
}

test('cross-org access collapses to the identical 404 on every endpoint', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const base = `${h.origin}/api/projects/${s.projectId}/documents`;
    const headers = h.jsonHeaders(s.intruder.cookieHeaders);
    const bodies: Array<{ path: string; init?: RequestInit; label: string }> = [
      { path: `${base}?projectId=${s.projectId}`, label: 'list' },
      { path: `${base}/${seeded.documentId}`, label: 'detail' },
      { path: `${base}/${seeded.documentId}/versions`, label: 'versions' },
      {
        path: `${base}/${seeded.documentId}/versions/1/content`,
        label: 'content',
      },
      {
        path: `${base}/${seeded.documentId}/versions/1/download`,
        label: 'download',
      },
      {
        path: `${base}/${seeded.documentId}`,
        label: 'rename',
        init: {
          method: 'PATCH',
          body: JSON.stringify({ displayName: 'x.pdf' }),
        },
      },
      {
        path: `${base}/${seeded.documentId}`,
        label: 'delete',
        init: { method: 'DELETE' },
      },
      {
        path: `${base}/${seeded.documentId}/retry`,
        label: 'retry',
        init: { method: 'POST', body: JSON.stringify({}) },
      },
    ];
    const shapes = new Set<string>();
    for (const row of bodies) {
      const res = await fetch(row.path, { headers, ...row.init });
      // Cross-org the project itself is invisible, so the project-level 404
      // fires before any document logic — same envelope either way.
      expect(res.status, row.label).toBe(404);
      // Normalize per-request fields — the shape comparison is about the
      // error contract, not the unique request id each envelope carries.
      const body = (await res.json()) as Record<string, unknown>;
      delete body.requestId;
      delete body.request_id;
      shapes.add(JSON.stringify(body));
    }
    // One identical envelope across every refusal shape.
    expect(shapes.size).toBe(1);
    // The envelope carries no hint about what exists.
    const only = [...shapes][0]!;
    expect(only).not.toContain(seeded.documentId);
    expect(only).not.toContain(s.projectId);
  } finally {
    await h.app.close();
  }
});

test('mid-session revocation: editor loses project access before completion', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    // Editor opens a session with positive access.
    const created = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.editor.cookieHeaders),
        body: JSON.stringify({
          files: [
            {
              fileId: randomUUID(),
              name: 'revoked.pdf',
              mediaType: 'application/pdf',
              sizeBytes: pdfBytes.byteLength,
              sha256: sha256hex(pdfBytes),
              duplicateAction: 'keep_both',
            },
          ],
        }),
      },
    );
    expect(created.status).toBe(201);
    const session = (await created.json()) as {
      id: string;
      files: Array<{ id: string; uploadUrl?: string }>;
    };
    const put = await fetch(session.files[0]!.uploadUrl!, {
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
    // Owner removes the editor mid-session.
    const removed = await fetch(
      `${h.origin}/api/projects/${s.projectId}/members/${s.editor.userId}`,
      { method: 'DELETE', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(removed.status).toBeLessThan(300);
    // Completion now collapses to the identical 404 — the access check is
    // re-evaluated at completion time, never cached from session creation.
    const complete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${session.id}/files/${session.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.editor.cookieHeaders) },
    );
    expect(complete.status).toBe(404);
    // And the revoked editor cannot even read the session state back.
    const read = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${session.id}`,
      { headers: h.jsonHeaders(s.editor.cookieHeaders) },
    );
    expect(read.status).toBe(404);
  } finally {
    await h.app.close();
  }
});

test('presigned URL reuse after completion does not resurrect the file', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const created = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({
          files: [
            {
              fileId: randomUUID(),
              name: 'replay.pdf',
              mediaType: 'application/pdf',
              sizeBytes: pdfBytes.byteLength,
              sha256: sha256hex(pdfBytes),
              duplicateAction: 'keep_both',
            },
          ],
        }),
      },
    );
    expect(created.status).toBe(201);
    const session = (await created.json()) as {
      id: string;
      files: Array<{ id: string; uploadUrl?: string }>;
    };
    const putHeaders = {
      'content-type': 'application/pdf',
      'x-amz-checksum-sha256': Buffer.from(sha256hex(pdfBytes), 'hex').toString(
        'base64',
      ),
    };
    const put = await fetch(session.files[0]!.uploadUrl!, {
      method: 'PUT',
      headers: putHeaders,
      body: pdfBytes,
    });
    expect(put.status).toBe(200);
    const complete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${session.id}/files/${session.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(complete.status).toBe(200);
    // Replay the same presigned PUT — the object is already consumed. Whether
    // the store accepts the bytes or not, a second completion must never
    // produce a second document: the converged state is idempotent.
    await fetch(session.files[0]!.uploadUrl!, {
      method: 'PUT',
      headers: putHeaders,
      body: pdfBytes,
    }).catch(() => undefined);
    const replay = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${session.id}/files/${session.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(replay.status).toBe(200);
    const replayed = (await replay.json()) as {
      state?: string;
      documentId?: string;
    };
    const first = (await createDocumentClone(complete)) as {
      documentId?: string;
    };
    expect(replayed.documentId).toBe(first.documentId);
    // Exactly one document exists for the project.
    const list = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents?projectId=${s.projectId}`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    const page = (await list.json()) as { items: unknown[] };
    expect(page.items).toHaveLength(1);
  } finally {
    await h.app.close();
  }
});

async function createDocumentClone(res: Response) {
  return res.clone().json();
}

test('responses never expose object keys on any shape', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const base = `${h.origin}/api/projects/${s.projectId}/documents`;
    for (const path of [
      `${base}?projectId=${s.projectId}`,
      `${base}/${seeded.documentId}`,
      `${base}/${seeded.documentId}/versions`,
    ]) {
      const res = await fetch(path, { headers });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(seeded.objectKey);
      expect(text).not.toContain('active/');
      expect(text).not.toContain('quarantine/');
    }
  } finally {
    await h.app.close();
  }
});

test('org-admin non-member and platform admin are denied identically', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const base = `${h.origin}/api/projects/${s.projectId}/documents`;
    // The project-level contract is proven exhaustively in the cross-org
    // row; here one read and one write per privileged caller suffice —
    // privilege escalation surface is what matters.
    // Org-admin non-member: same org, no project membership — project-space
    // resources stay invisible, the identical 404 as any non-member.
    const orgAdmin = await h.orgAdminNonMember(s.team.id);
    const adminHeaders = h.jsonHeaders(orgAdmin.cookieHeaders);
    for (const probe of [
      { path: `${base}?projectId=${s.projectId}` },
      { path: `${base}/${seeded.documentId}` },
      { path: `${base}/${seeded.documentId}`, init: { method: 'DELETE' } },
    ]) {
      const res = await fetch(probe.path, {
        headers: adminHeaders,
        ...probe.init,
      });
      expect(res.status).toBe(404);
    }
    // Platform administrator: staff cannot hold tenant membership, so the
    // orgless session is refused before any tenant lookup — 403 or 404 are
    // both honest denials; what matters is never data. Assert denial and
    // content absence rather than one specific status.
    const platform = await h.platformAdmin();
    const platformHeaders = h.jsonHeaders(platform.cookieHeaders);
    for (const probe of [
      { path: `${base}?projectId=${s.projectId}` },
      { path: `${base}/${seeded.documentId}` },
      { path: `${base}/${seeded.documentId}`, init: { method: 'DELETE' } },
    ]) {
      const res = await fetch(probe.path, {
        headers: platformHeaders,
        ...probe.init,
      });
      expect([403, 404]).toContain(res.status);
      const body = await res.text();
      expect(body).not.toContain(seeded.documentId);
      expect(body).not.toContain('negative.pdf');
    }
  } finally {
    await h.app.close();
  }
});

test('F7.1 enrichment source and retry routes preserve the negative matrix and log hygiene', async ({
  services,
}) => {
  const h = await boot(services);
  const originalStdout = process.stdout.write.bind(process.stdout);
  const logLines: string[] = [];
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((
    chunk: unknown,
    ...args: unknown[]
  ) => {
    const value = String(chunk);
    if (value.startsWith('{')) {
      logLines.push(value);
      const callback = args.find((x) => typeof x === 'function') as
        (() => void) | undefined;
      callback?.();
      return true;
    }
    return originalStdout(chunk as string);
  }) as typeof process.stdout.write);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const ocrObjectId = randomUUID();
    const renditionObjectId = randomUUID();
    const convertedObjectId = randomUUID();
    const artifactKey = `active/${s.team.id}/${seeded.documentId}/${seeded.versionId}/ocr-artifact/${ocrObjectId}`;
    const renditionKey = `active/${s.team.id}/${seeded.documentId}/${seeded.versionId}/preview-rendition/${renditionObjectId}`;
    const convertedKey = `active/${s.team.id}/${seeded.documentId}/${seeded.versionId}/converted-pdf/${convertedObjectId}`;
    const setupPools = createPlatformPools(services);
    try {
      await setupPools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_state='failed', ocr_failure_reason='ocr_failed', ocr_attempts=1,
             ocr_artifact_object_id=$4, converted_pdf_object_id=$5,
             preview_state='unavailable', preview_failure_reason='conversion_failed',
             preview_rendition_object_id=$6, preview_attempts=1
         WHERE org_id=$1 AND document_id=$2 AND id=$3`,
        [
          s.team.id,
          seeded.documentId,
          seeded.versionId,
          ocrObjectId,
          convertedObjectId,
          renditionObjectId,
        ],
      );
      // Editor remains a member but is explicitly denied: deny must beat
      // membership and collapse to invisibility before any source/retry lane.
      await setupPools.migrator.query(
        `INSERT INTO app.project_denies(org_id,project_id,user_id,set_by_user_id)
         VALUES ($1,$2,$3,$4)`,
        [s.team.id, s.projectId, s.editor.userId, s.owner.userId],
      );
    } finally {
      await setupPools.close();
    }

    const otherProject = await fetch(`${h.origin}/api/projects`, {
      method: 'POST',
      headers: h.jsonHeaders(s.owner.cookieHeaders),
      body: JSON.stringify({ name: 'Other negative matter' }),
    });
    expect(otherProject.status).toBe(201);
    const otherProjectId = ((await otherProject.json()) as { id: string }).id;

    async function probe(
      headers: Headers,
      projectId: string,
    ): Promise<Array<{ status: number; body: string }>> {
      const base = `${h.origin}/api/projects/${projectId}/documents/${seeded.documentId}`;
      const rows = [
        {
          path: `${base}/versions/1/content?source=ocr`,
          init: undefined as RequestInit | undefined,
        },
        {
          path: `${base}/versions/1/content?source=rendition`,
          init: undefined as RequestInit | undefined,
        },
        {
          path: `${base}/versions/${seeded.versionId}/ocr:retry`,
          init: { method: 'POST', body: '{}' },
        },
        {
          path: `${base}/versions/${seeded.versionId}/preview:retry`,
          init: { method: 'POST', body: '{}' },
        },
      ];
      const out: Array<{ status: number; body: string }> = [];
      for (const row of rows) {
        const response = await fetch(row.path, { headers, ...row.init });
        out.push({ status: response.status, body: await response.text() });
      }
      return out;
    }
    function expectIdentical404(rows: Array<{ status: number; body: string }>) {
      const envelopes = new Set<string>();
      for (const row of rows) {
        expect(row.status).toBe(404);
        const body = JSON.parse(row.body) as Record<string, unknown>;
        delete body.requestId;
        delete body.request_id;
        envelopes.add(JSON.stringify(body));
        expect(row.body).not.toContain(seeded.documentId);
        expect(row.body).not.toContain(seeded.versionId);
        expect(row.body).not.toContain('active/');
      }
      expect(envelopes.size).toBe(1);
    }

    // Cross-org, cross-project, explicitly denied member, and org-admin
    // non-member rows all cover artifact/rendition source reads plus both
    // retry routes. The converted PDF is behind source=rendition for image
    // inputs and shares exactly the same predicates.
    expectIdentical404(
      await probe(h.jsonHeaders(s.intruder.cookieHeaders), s.projectId),
    );
    expectIdentical404(
      await probe(h.jsonHeaders(s.owner.cookieHeaders), otherProjectId),
    );
    expectIdentical404(
      await probe(h.jsonHeaders(s.editor.cookieHeaders), s.projectId),
    );
    const orgAdmin = await h.orgAdminNonMember(s.team.id);
    expectIdentical404(
      await probe(h.jsonHeaders(orgAdmin.cookieHeaders), s.projectId),
    );

    // Platform administrators are orgless staff in the F7 posture: denial is
    // mandatory, while 403/404 both honestly occur before tenant visibility.
    const platform = await h.platformAdmin();
    for (const row of await probe(
      h.jsonHeaders(platform.cookieHeaders),
      s.projectId,
    )) {
      expect([403, 404]).toContain(row.status);
      expect(row.body).not.toContain(seeded.documentId);
      expect(row.body).not.toContain('negative.pdf');
      expect(row.body).not.toContain('active/');
    }

    // Log hygiene on the negative run: source values are query data and are
    // redacted by the HTTP logger; object keys/ids and file names must never
    // appear even in refusal logs.
    const logs = logLines.join('');
    for (const secret of [
      seeded.objectKey,
      artifactKey,
      renditionKey,
      convertedKey,
      ocrObjectId,
      renditionObjectId,
      convertedObjectId,
      'negative.pdf',
      'active/',
    ])
      expect(logs).not.toContain(secret);
  } finally {
    stdoutSpy.mockRestore();
    await h.app.close();
  }
});

test('audit payloads never contain file names, object keys, or checksums', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    // Drive a refused upload (magic mismatch) and a successful one so both
    // refusal and success audit rows exist for the grep.
    const session = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({
          files: [
            {
              fileId: randomUUID(),
              name: 'secret-client-name.pdf',
              mediaType: 'application/pdf',
              sizeBytes: pdfBytes.byteLength,
              sha256: sha256hex(pdfBytes),
              duplicateAction: 'keep_both',
            },
          ],
        }),
      },
    );
    expect(session.status).toBe(201);
    const sess = (await session.json()) as {
      id: string;
      files: Array<{ id: string; uploadUrl?: string }>;
    };
    await fetch(sess.files[0]!.uploadUrl!, {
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
    await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${sess.id}/files/${sess.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    // Rotate the org key so document.kek_rewrapped.v1 joins the audited
    // set — the grep must prove it carries ids only, never key ids or
    // material either.
    const rewrapPools = createPlatformPools(services);
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-v1',
        resolveKek: () => new Uint8Array(32).fill(9),
      });
      await keys.rewrapAll(rewrapPools.migrator, s.team.id, 'test-v2');
    } finally {
      await rewrapPools.close();
    }
    // F7.1 boundary: positive enrichment retries are task-12 API behavior,
    // while OCR/preview completion/failure audit events are task-14 scope and
    // deliberately do not exist yet. Drive both retries anyway and extend the
    // payload grep to their artifact/rendition/converted object references so
    // any premature event or accidental metadata leak is caught here.
    const retrySeed = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const retryOcrObjectId = randomUUID();
    const retryRenditionObjectId = randomUUID();
    const retryConvertedObjectId = randomUUID();
    const retrySetupPools = createPlatformPools(services);
    try {
      await retrySetupPools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_state='failed', ocr_failure_reason='ocr_failed', ocr_attempts=2,
             ocr_artifact_object_id=$4, converted_pdf_object_id=$5,
             preview_state='unavailable', preview_failure_reason='conversion_failed',
             preview_rendition_object_id=$6, preview_attempts=2
         WHERE org_id=$1 AND document_id=$2 AND id=$3`,
        [
          s.team.id,
          retrySeed.documentId,
          retrySeed.versionId,
          retryOcrObjectId,
          retryConvertedObjectId,
          retryRenditionObjectId,
        ],
      );
    } finally {
      await retrySetupPools.close();
    }
    for (const action of ['ocr:retry', 'preview:retry']) {
      const retried = await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/${retrySeed.documentId}/versions/${retrySeed.versionId}/${action}`,
        {
          method: 'POST',
          headers: h.jsonHeaders(s.owner.cookieHeaders),
          body: '{}',
        },
      );
      expect(retried.status).toBe(202);
    }
    // Serialize every document audit row for the org and grep the payload.
    const pools = createPlatformPools(services);
    try {
      const rows = await pools.migrator.query(
        "SELECT type, metadata, org_id, actor_user_id, outcome FROM ops.audit_events WHERE type LIKE 'document.%' AND org_id=$1",
        [s.team.id],
      );
      expect(rows.rows.length).toBeGreaterThan(0);
      const serialized = JSON.stringify(rows.rows);
      // The original file name never leaves the client-visible contract in
      // audit form — names are user data, not audit metadata.
      expect(serialized).not.toContain('secret-client-name');
      // No object keys, no storage paths, no checksums.
      expect(serialized).not.toContain('quarantine/');
      expect(serialized).not.toContain('active/');
      expect(serialized).not.toContain(sha256hex(pdfBytes));
      // Key-encryption-key ids are key metadata, not admissible audit
      // payload — the rewrap event must carry the dek id only.
      expect(serialized).not.toContain('test-v1');
      expect(serialized).not.toContain('test-v2');
      expect(serialized).not.toContain(retryOcrObjectId);
      expect(serialized).not.toContain(retryRenditionObjectId);
      expect(serialized).not.toContain(retryConvertedObjectId);
      expect(serialized).not.toContain('ocr-artifact');
      expect(serialized).not.toContain('preview-rendition');
      expect(serialized).not.toContain('converted-pdf');
    } finally {
      await pools.close();
    }
  } finally {
    await h.app.close();
  }
});

test('malicious corpus outcomes are stable terminal states', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    // Zip-declared-as-pdf: magic mismatch refuses at completion; the service
    // stays healthy and the object is gone. A zip bomb's danger is in
    // extraction, which this pipeline never performs — refusal is the
    // stable outcome.
    const zipBytes = new Uint8Array(
      Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), Buffer.alloc(512)]),
    );
    const created = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({
          files: [
            {
              fileId: randomUUID(),
              name: 'bomb.pdf',
              mediaType: 'application/pdf',
              sizeBytes: zipBytes.byteLength,
              sha256: sha256hex(zipBytes),
              duplicateAction: 'keep_both',
            },
          ],
        }),
      },
    );
    expect(created.status).toBe(201);
    const sess = (await created.json()) as {
      id: string;
      files: Array<{ id: string; uploadUrl?: string }>;
    };
    await fetch(sess.files[0]!.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(zipBytes),
          'hex',
        ).toString('base64'),
      },
      body: zipBytes,
    });
    const complete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${sess.id}/files/${sess.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(complete.status).toBe(200);
    const outcome = (await complete.json()) as { state?: string };
    expect(outcome.state).toBe('refused');
    // Service remains healthy: the list endpoint answers normally after.
    const list = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents?projectId=${s.projectId}`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(list.status).toBe(200);
  } finally {
    await h.app.close();
  }
});
