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
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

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
  const [owner, editor, viewer, outsider, orgOwner] = await Promise.all([
    signIn('owner'),
    signIn('editor'),
    signIn('viewer'),
    signIn('outsider'),
    signIn('org-owner'),
  ]);
  const team = await organizations.seedTeam([
    owner.userId,
    editor.userId,
    viewer.userId,
    outsider.userId,
    orgOwner.userId,
  ]);
  const rolePools = createPlatformPools(services);
  try {
    await rolePools.migrator.query(
      `UPDATE auth.member SET role='member'
       WHERE organization_id=$1 AND user_id=ANY($2::uuid[])`,
      [team.id, [editor.userId, viewer.userId, outsider.userId]],
    );
  } finally {
    await rolePools.close();
  }
  for (const user of [owner, editor, viewer, outsider, orgOwner])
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
    orgOwner,
    orgId: team.id,
    projectId: project.id,
    documentId: completed.documentId,
    headers,
    env,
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
    expect(editorLock.leaseToken).toMatch(/^[a-f0-9-]{36}$/i);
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

test('organization owner force-releases a matter lock unless ethically denied', async ({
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

    const organizationalOwner = await fetch(`${base}/force-release`, {
      method: 'POST',
      headers: api.headers(api.orgOwner.cookieHeaders),
      body: '{}',
    });
    expect(organizationalOwner.status).toBe(200);

    const reacquired = await fetch(base, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(reacquired.status).toBe(201);
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.project_denies(org_id,project_id,user_id,set_by_user_id)
         VALUES ($1,$2,$3,$4)`,
        [api.orgId, api.projectId, api.orgOwner.userId, api.owner.userId],
      );
    } finally {
      await pools.close();
    }
    const denied = await fetch(`${base}/force-release`, {
      method: 'POST',
      headers: api.headers(api.orgOwner.cookieHeaders),
      body: '{}',
    });
    expect(denied.status).toBe(404);
  } finally {
    await api.app.close();
  }
});

test('editor open and drafts are exact, encrypted, optimistic, and mutation-gated', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const pools = createPlatformPools(services);
    let versionId = '';
    try {
      const version = await pools.migrator.query(
        `SELECT id::text AS id FROM app.document_versions
         WHERE org_id=$1 AND document_id=$2 ORDER BY version_number DESC LIMIT 1`,
        [api.orgId, api.documentId],
      );
      versionId = version.rows[0].id;
      await pools.migrator.query(
        `UPDATE app.documents SET current_version_id=$3
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, api.documentId, versionId],
      );
    } finally {
      await pools.close();
    }
    const editorBase = `${api.origin}/api/projects/${api.projectId}/documents/${api.documentId}/editor`;
    const binaryHeaders = (cookies: Headers) => {
      const result = api.headers(cookies);
      result.set('content-type', 'application/octet-stream');
      return result;
    };
    const unauthenticated = await fetch(`${editorBase}/draft`, {
      method: 'DELETE',
    });
    expect(unauthenticated.status).toBe(401);

    const open = await fetch(editorBase, {
      headers: api.headers(api.viewer.cookieHeaders),
    });
    expect(open.status).toBe(200);
    expect(await open.json()).toEqual({
      documentId: api.documentId,
      documentName: 'contract.docx',
      currentVersionId: versionId,
      currentVersionNumber: 1,
      mediaType: docxMedia,
      access: 'viewer',
      lock: null,
      draft: null,
    });

    const draftBytes = makeEditorFixtureDocx('Draft recovery text.');
    const sha256 = createHash('sha256').update(draftBytes).digest('hex');
    const query = new URLSearchParams({
      baseVersionId: versionId,
      sha256,
      sizeBytes: String(draftBytes.byteLength),
    });
    const withoutLock = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(withoutLock.status).toBe(409);

    const lockResponse = await fetch(`${editorBase}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(lockResponse.status).toBe(201);

    const mismatchQuery = new URLSearchParams({
      baseVersionId: versionId,
      sha256: '0'.repeat(64),
      sizeBytes: String(draftBytes.byteLength),
    });
    const mismatch = await fetch(`${editorBase}/draft?${mismatchQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(mismatch.status).toBe(400);

    const oversizeQuery = new URLSearchParams({
      baseVersionId: versionId,
      sha256,
      sizeBytes: String(50 * 1024 * 1024 + 1),
    });
    const oversize = await fetch(`${editorBase}/draft?${oversizeQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(oversize.status).toBe(400);

    const invalidDraft = new Uint8Array([1, 2, 3, 4]);
    const invalidQuery = new URLSearchParams({
      baseVersionId: versionId,
      sha256: createHash('sha256').update(invalidDraft).digest('hex'),
      sizeBytes: String(invalidDraft.byteLength),
    });
    const invalidSave = await fetch(`${editorBase}/draft?${invalidQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: invalidDraft,
    });
    expect(invalidSave.status).toBe(400);
    const viewerInvalid = await fetch(`${editorBase}/draft?${invalidQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.viewer.cookieHeaders),
      body: invalidDraft,
    });
    expect(viewerInvalid.status).toBe(403);
    const outsiderInvalid = await fetch(`${editorBase}/draft?${invalidQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.outsider.cookieHeaders),
      body: invalidDraft,
    });
    expect(outsiderInvalid.status).toBe(404);

    const saved = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(saved.status).toBe(200);
    const draft = (await saved.json()) as Record<string, unknown>;
    expect(draft).toMatchObject({
      documentId: api.documentId,
      baseVersionId: versionId,
      sha256,
      sizeBytes: draftBytes.byteLength,
    });
    expect(Object.keys(draft).sort()).toEqual([
      'baseVersionId',
      'documentId',
      'sha256',
      'sizeBytes',
      'updatedAt',
    ]);
    expect(draft).not.toHaveProperty('objectKey');

    const recovered = await fetch(`${editorBase}/draft`, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(recovered.status).toBe(200);
    expect(recovered.headers.get('content-type')).toBe(docxMedia);
    expect(recovered.headers.get('content-security-policy')).toBe('sandbox');
    expect(recovered.headers.get('x-content-type-options')).toBe('nosniff');
    expect(recovered.headers.get('cache-control')).toBe('private, no-store');
    expect(new Uint8Array(await recovered.arrayBuffer())).toEqual(draftBytes);
    const viewerRecovered = await fetch(`${editorBase}/draft`, {
      headers: api.headers(api.viewer.cookieHeaders),
    });
    expect(viewerRecovered.status).toBe(403);
    const outsiderRecovered = await fetch(`${editorBase}/draft`, {
      headers: api.headers(api.outsider.cookieHeaders),
    });
    expect(outsiderRecovered.status).toBe(404);

    const editorDenied = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.editor.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(editorDenied.status).toBe(409);
    const viewerDenied = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.viewer.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(viewerDenied.status).toBe(403);
    const outsiderDenied = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.outsider.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(outsiderDenied.status).toBe(404);

    const db = createPlatformPools(services);
    try {
      const row = await db.migrator.query(
        `SELECT object_key,octet_length(sha256) AS hash_bytes,size_bytes::int
         FROM app.document_working_drafts WHERE org_id=$1 AND document_id=$2 AND user_id=$3`,
        [api.orgId, api.documentId, api.owner.userId],
      );
      expect(row.rows[0].hash_bytes).toBe(32);
      expect(row.rows[0].size_bytes).toBe(draftBytes.byteLength);
      expect(row.rows[0].object_key).toMatch(/^active\//u);
      expect(row.rows[0].object_key).not.toContain('Payment is due');
      const objectKey = row.rows[0].object_key as string;
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      const objectDb = new TenantDatabase({
        appUrl: services.appUrl,
        poolMax: 1,
        statementTimeoutMs: 5000,
      });
      try {
        const kekBase64 =
          (api.env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK ??
          Buffer.alloc(32, 9).toString('base64');
        const keys = createOrganizationKeyProvider({
          activeKekKid:
            (api.env as Record<string, string | undefined>)
              .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
          resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
        });
        const plaintext = await objectDb.withTenant(
          { orgId: api.orgId, userId: api.owner.userId },
          async (tx) => {
            const dek = await keys.getOrCreateDek(tx, api.orgId);
            return new EncryptedObjectStorage(storage).readActive({
              key: objectKey,
              orgId: api.orgId,
              objectId: objectKey.split('/').at(-1)!,
              dekId: dek.dekId,
              dek: dek.dek,
            });
          },
        );
        expect(Buffer.from(plaintext).equals(Buffer.from(draftBytes))).toBe(
          true,
        );
        expect(
          Buffer.from(await storage.get(objectKey)).equals(
            Buffer.from(draftBytes),
          ),
        ).toBe(false);
      } finally {
        await objectDb.close();
        await storage.close();
      }
      await db.migrator.query(
        `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES ($1,$2,'document',$3,$4)`,
        [api.orgId, randomUUID(), api.documentId, api.owner.userId],
      );
    } finally {
      await db.close();
    }
    const held = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(draftBytes),
    });
    expect(held.status).toBe(409);

    const discard = await fetch(`${editorBase}/draft`, {
      method: 'DELETE',
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(discard.status).toBe(409);

    const liftPools = createPlatformPools(services);
    try {
      await liftPools.migrator.query(
        `UPDATE app.legal_holds SET lifted_at=clock_timestamp(),lifted_by_user_id=$3
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
        [api.orgId, api.documentId, api.owner.userId],
      );
    } finally {
      await liftPools.close();
    }
    const discarded = await fetch(`${editorBase}/draft`, {
      method: 'DELETE',
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(discarded.status).toBe(200);
    expect(await discarded.json()).toEqual({ ok: true });
  } finally {
    await api.app.close();
  }
});

test('library editor route uses the existing library container pattern', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const sha = createHash('sha256').update(bytes).digest('hex');
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,current_version_id,version_count)
         VALUES ($1,$2,NULL,'personal','files',$3,$3,'library.docx',NULL,1)`,
        [api.orgId, documentId, api.owner.userId],
      );
      const objectKey = `active/${api.orgId}/${documentId}/${versionId}/original/${versionId}`;
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
         VALUES ($1,$2,$3,1,'library.docx',$4,$5,decode($6,'hex'),$7,'ready',$3)`,
        [
          api.orgId,
          versionId,
          documentId,
          docxMedia,
          bytes.byteLength,
          sha,
          objectKey,
        ],
      );
      await pools.migrator.query(
        `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
        [api.orgId, documentId, versionId],
      );
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      const objectDb = new TenantDatabase({
        appUrl: services.appUrl,
        poolMax: 1,
        statementTimeoutMs: 5000,
      });
      try {
        const kekBase64 =
          (api.env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK ??
          Buffer.alloc(32, 9).toString('base64');
        const keys = createOrganizationKeyProvider({
          activeKekKid:
            (api.env as Record<string, string | undefined>)
              .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
          resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
        });
        await objectDb.withTenant(
          { orgId: api.orgId, userId: api.owner.userId },
          async (tx) => {
            const dek = await keys.getOrCreateDek(tx, api.orgId);
            await new EncryptedObjectStorage(storage).writeActive({
              key: objectKey,
              orgId: api.orgId,
              objectId: versionId,
              plaintextLength: bytes.byteLength,
              plaintext: bytes,
              dekId: dek.dekId,
              dek: dek.dek,
            });
          },
        );
      } finally {
        await objectDb.close();
        await storage.close();
      }
    } finally {
      await pools.close();
    }
    const base = `${api.origin}/api/library/personal/files/documents/${documentId}/editor`;
    const readViewAudit = async <T>(query: string, values: unknown[]) => {
      const auditPools = createPlatformPools(services);
      try {
        const result = await auditPools.migrator.query(query, values);
        return result as { rows: T[] };
      } finally {
        await auditPools.close();
      }
    };
    const open = await fetch(base, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({
      documentId,
      documentName: 'library.docx',
      currentVersionId: versionId,
      currentVersionNumber: 1,
      mediaType: docxMedia,
      access: 'owner',
      lock: null,
      draft: null,
    });
    const outsider = await fetch(base, {
      headers: api.headers(api.outsider.cookieHeaders),
    });
    expect(outsider.status).toBe(404);

    const content = await fetch(`${base}/content`, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(content.status).toBe(200);
    expect(content.headers.get('content-type')).toContain(docxMedia);
    expect(content.headers.get('content-security-policy')).toBe('sandbox');
    expect(content.headers.get('x-content-type-options')).toBe('nosniff');
    expect(content.headers.get('cross-origin-resource-policy')).toBe(
      'same-origin',
    );
    expect(content.headers.get('cache-control')).toBe('private, no-store');
    expect(content.headers.get('content-disposition')).toContain(
      'library.docx',
    );
    expect(new Uint8Array(await content.arrayBuffer())).toEqual(bytes);
    const outsiderContent = await fetch(`${base}/content`, {
      headers: api.headers(api.outsider.cookieHeaders),
    });
    expect(outsiderContent.status).toBe(404);
    const wrongUniverse = await fetch(
      `${api.origin}/api/library/firm/files/documents/${documentId}/editor/content`,
      { headers: api.headers(api.owner.cookieHeaders) },
    );
    expect(wrongUniverse.status).toBe(404);
    const contentAudit = await readViewAudit<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
       WHERE type='document.viewed.v1' AND metadata->>'documentId'=$1`,
      [documentId],
    );
    expect(contentAudit.rows).toHaveLength(1);
    expect(contentAudit.rows[0]?.metadata).toMatchObject({
      libraryScope: 'personal',
      libraryKind: 'files',
      documentId,
      documentVersionId: versionId,
    });
    expect(contentAudit.rows[0]?.metadata).not.toHaveProperty('projectId');
    const serializedAudit = JSON.stringify(contentAudit.rows[0]?.metadata);
    expect(serializedAudit).not.toContain('library.docx');
    expect(serializedAudit).not.toContain('active/');
    const repeat = await fetch(`${base}/content`, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(repeat.status).toBe(200);
    await repeat.arrayBuffer();
    const repeatAudit = await readViewAudit<{ count: number }>(
      `SELECT count(*)::int AS count FROM ops.audit_events
       WHERE type='document.viewed.v1' AND metadata->>'documentId'=$1`,
      [documentId],
    );
    expect(repeatAudit.rows[0]).toMatchObject({ count: 1 });

    const lock = await fetch(`${base}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(lock.status).toBe(201);
    const forced = await fetch(`${base}/lock/force-release`, {
      method: 'POST',
      headers: api.headers(api.orgOwner.cookieHeaders),
      body: '{}',
    });
    expect(forced.status).toBe(200);
    const reacquired = await fetch(`${base}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(reacquired.status).toBe(201);
  } finally {
    await api.app.close();
  }
});
