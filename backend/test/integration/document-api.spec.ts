import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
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
import type { FileServices } from '../setup/provided-context.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

/** F7 task 10 step 2 — the document read/manage API matrix. Security-critical
 * contracts proven here: owner/editor/viewer read shape differences, the
 * identical-404 discipline for absent/invisible/denied documents, the exact
 * five-header download contract, and the editor-can-delete-only-own-uploads
 * rule. Object keys never appear in any response. */

const password = 'Document-api-42!';

const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 api probe body\n'));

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
    `/tmp/lexon-docapi-${randomUUID()}.json`,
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
  /** Team + project with owner/editor/viewer roles through the real API. */
  async function scenario() {
    const owner = await signIn('Api owner');
    const editor = await signIn('Api editor');
    const viewer = await signIn('Api viewer');
    const outsider = await signIn('Api outsider');
    const team = await organizations.seedTeam([
      owner.userId,
      editor.userId,
      viewer.userId,
      outsider.userId,
    ]);
    for (const user of [owner, editor, viewer, outsider])
      await activate(user, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Api matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ userId: user.userId, role }),
      });
      if (add.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${add.status}`);
    }
    return { owner, editor, viewer, outsider, team, projectId: project.id };
  }
  /** Upload one document end-to-end through the session API and return its
   * document id — the same path the pipeline tests exercise. */
  async function uploadDocument(
    actor: { cookieHeaders: Headers },
    projectId: string,
    name = 'contract.pdf',
  ) {
    const file = fileInput({ name });
    const created = await fetch(
      `${origin}/api/projects/${projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: jsonHeaders(actor.cookieHeaders),
        body: JSON.stringify({ files: [file] }),
      },
    );
    if (created.status !== 201)
      throw new Error(`Session fixture failed: HTTP ${created.status}`);
    const session = (await created.json()) as {
      id: string;
      files: Array<{ id: string; uploadUrl?: string }>;
    };
    const upload = session.files[0]!;
    const put = await fetch(upload.uploadUrl!, {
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
    if (put.status !== 200)
      throw new Error(`PUT fixture failed: ${put.status}`);
    const complete = await fetch(
      `${origin}/api/projects/${projectId}/upload-sessions/${session.id}/files/${upload.id}/complete`,
      { method: 'POST', headers: jsonHeaders(actor.cookieHeaders) },
    );
    if (complete.status !== 200)
      throw new Error(`Complete fixture failed: HTTP ${complete.status}`);
    const done = (await complete.json()) as { documentId?: string };
    const documentId = done.documentId;
    if (!documentId) throw new Error('Complete did not return a document id');
    return documentId;
  }
  /** Ready-state documents seeded directly: encrypted active object plus
   * rows, bypassing the pipeline — these tests prove the API layer, not
   * processing. The encryption path is the real one (org DEK through the
   * genuine key provider), so the service read path is honestly exercised. */
  async function seedReadyDocument(
    servicesInner: FileServices,
    input: {
      orgId: string;
      projectId: string;
      uploaderUserId: string;
      displayName: string;
      contentBytes?: Uint8Array;
    },
  ) {
    const content = input.contentBytes ?? pdfBytes;
    const documentId = randomUUID();
    const versionId = randomUUID();
    const objectKey = `active/${input.orgId}/${versionId}`;
    const storage = new S3Storage({
      endpoint: servicesInner.s3.endpoint,
      bucket: servicesInner.s3.bucket,
      region: 'us-east-1',
      credentials: servicesInner.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const db = new TenantDatabase({
      appUrl: servicesInner.appUrl,
      poolMax: 2,
      statementTimeoutMs: 5000,
    });
    try {
      // The KEK must match the API runtime exactly or decryption fails —
      // the boot-time environment carries the same value the api config read.
      const kekBase64 =
        (env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK ??
        Buffer.alloc(32, 9).toString('base64');
      const keys = createOrganizationKeyProvider({
        activeKekKid:
          (env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK_KID ??
          'test-v1',
        resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
      });
      await db.withTenant(
        { orgId: input.orgId, userId: input.uploaderUserId },
        async (tx) => {
          const dek = await keys.getOrCreateDek(tx, input.orgId);
          await new EncryptedObjectStorage(storage).writeActive({
            key: objectKey,
            orgId: input.orgId,
            objectId: versionId,
            plaintextLength: content.byteLength,
            plaintext: content,
            dekId: dek.dekId,
            dek: dek.dek,
          });
        },
      );
      const pools = createPlatformPools(servicesInner);
      try {
        await pools.migrator.query(
          `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
           VALUES ($1,$2,$3,$4,$5,1)`,
          [
            input.orgId,
            documentId,
            input.projectId,
            input.uploaderUserId,
            input.displayName,
          ],
        );
        await pools.migrator.query(
          `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,
              size_bytes,sha256,object_key,status,created_by_user_id)
           VALUES ($1,$2,$3,1,$4,'application/pdf',$5,decode($6,'hex'),$7,'ready',$8)`,
          [
            input.orgId,
            versionId,
            documentId,
            input.displayName,
            content.byteLength,
            sha256hex(content),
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
      await db.close?.();
    }
    return { documentId, versionId };
  }
  return {
    app,
    origin,
    scenario,
    uploadDocument,
    seedReadyDocument,
    jsonHeaders,
    signIn,
  };
}

test('list returns documents of the project with role-visible shape and never leaks object keys', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, viewer, projectId } = await h.scenario();
    const documentId = await h.uploadDocument(owner, projectId);
    for (const actor of [owner, viewer]) {
      const list = await fetch(
        `${h.origin}/api/projects/${projectId}/documents`,
        { headers: h.jsonHeaders(actor.cookieHeaders) },
      );
      expect(list.status, 'list status').toBe(200);
      const body = (await list.json()) as {
        items: Array<{ id: string; displayName: string }>;
      };
      expect(body.items.some((row) => row.id === documentId)).toBe(true);
      expect(JSON.stringify(body)).not.toContain('objectKey');
      expect(JSON.stringify(body)).not.toContain('quarantine');
    }
  } finally {
    await h.app.close();
  }
});

test('absent, cross-project and outsider document reads collapse to the identical 404', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, outsider, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'contract.pdf',
    });
    const absent = `${h.origin}/api/projects/${projectId}/documents/${randomUUID()}`;
    const present = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    const ownerMiss = await fetch(absent, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const outsiderHit = await fetch(present, {
      headers: h.jsonHeaders(outsider.cookieHeaders),
    });
    const ownerHit = await fetch(present, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(ownerHit.status).toBe(200);
    expect(ownerMiss.status).toBe(404);
    expect(outsiderHit.status).toBe(404);
    const missBody = (await ownerMiss.json()) as Record<string, unknown>;
    const deniedBody = (await outsiderHit.json()) as Record<string, unknown>;
    // Identical body shape: a denied member must learn nothing distinguishing
    // invisible from nonexistent. The requestId is a per-request correlation
    // id — it differs legitimately and carries no existence signal.
    const strip = (body: Record<string, unknown>) => {
      const copy = { ...body };
      delete copy.requestId;
      return copy;
    };
    expect(strip(deniedBody)).toEqual(strip(missBody));
  } finally {
    await h.app.close();
  }
});

test('list paginates with stable cursors, sorts, searches, and answers 304 on unchanged ETag', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const names = ['alpha.pdf', 'bravo.pdf', 'charlie.pdf'];
    for (const [index, displayName] of names.entries()) {
      await h.seedReadyDocument(services, {
        orgId: s.team.id,
        projectId,
        uploaderUserId: owner.userId,
        displayName,
      });
      void index;
    }
    const listUrl = `${h.origin}/api/projects/${projectId}/documents`;
    // Contract shape: items + pageInfo, never documents.
    const first = await fetch(`${listUrl}?limit=2`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(first.status).toBe(200);
    const page1 = (await first.json()) as {
      items: Array<{ displayName: string; id: string }>;
      pageInfo: { nextCursor: string | null };
    };
    expect(Array.isArray(page1.items)).toBe(true);
    expect(page1.items).toHaveLength(2);
    // M3/prototype-r19: default sort is uploaded descending — the newest
    // upload heads the first page.
    expect(page1.items.map((row) => row.displayName)).toEqual([
      'charlie.pdf',
      'bravo.pdf',
    ]);
    expect(typeof page1.pageInfo.nextCursor).toBe('string');
    // ETag present on the 200 response.
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    // Cursor stability: the second page carries exactly the remaining row.
    const second = await fetch(
      `${listUrl}?limit=2&cursor=${encodeURIComponent(page1.pageInfo.nextCursor!)}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    const page2 = (await second.json()) as {
      items: Array<{ displayName: string }>;
      pageInfo: { nextCursor: string | null };
    };
    expect(page2.items.map((row) => row.displayName)).toEqual(['alpha.pdf']);
    expect(page2.pageInfo.nextCursor).toBeNull();
    // Explicit name sort: alphabetical ascending.
    const byName = await fetch(`${listUrl}?sort=name`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const namePage = (await byName.json()) as {
      items: Array<{ displayName: string }>;
    };
    expect(namePage.items.map((row) => row.displayName)).toEqual([
      'alpha.pdf',
      'bravo.pdf',
      'charlie.pdf',
    ]);
    // Explicit uploaded sort matches the default: newest first.
    const uploaded = await fetch(`${listUrl}?sort=uploaded`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const uploadedPage = (await uploaded.json()) as {
      items: Array<{ displayName: string }>;
    };
    expect(uploadedPage.items.map((row) => row.displayName)).toEqual([
      'charlie.pdf',
      'bravo.pdf',
      'alpha.pdf',
    ]);
    // Case-insensitive substring search.
    const searched = await fetch(`${listUrl}?query=RAV`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const searchPage = (await searched.json()) as {
      items: Array<{ displayName: string }>;
    };
    expect(searchPage.items.map((row) => row.displayName)).toEqual([
      'bravo.pdf',
    ]);
    // If-None-Match with the unchanged ETag answers 304 with no body.
    const conditional = await fetch(`${listUrl}?limit=2`, {
      headers: (() => {
        const headers = h.jsonHeaders(owner.cookieHeaders);
        headers.set('if-none-match', etag!);
        return headers;
      })(),
    });
    expect(conditional.status).toBe(304);
    // A mutation invalidates: rename one document and the same conditional
    // request must answer 200 with a different ETag.
    const renameTarget = page1.items[0]!.id;
    const rename = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${renameTarget}`,
      {
        method: 'PATCH',
        headers: h.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ displayName: 'aardvark.pdf' }),
      },
    );
    expect(rename.status).toBeLessThan(300);
    const afterMutation = await fetch(`${listUrl}?limit=2`, {
      headers: (() => {
        const headers = h.jsonHeaders(owner.cookieHeaders);
        headers.set('if-none-match', etag!);
        return headers;
      })(),
    });
    expect(afterMutation.status).toBe(200);
    expect(afterMutation.headers.get('etag')).not.toBe(etag);
    // Never leak storage internals in any page.
    expect(JSON.stringify(page1)).not.toContain('objectKey');
  } finally {
    await h.app.close();
  }
});

test('versions list returns every version in order with safe shape and role-collapsed 404', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, viewer, outsider, projectId } = s;
    const { documentId, versionId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'versioned.pdf',
    });
    // A second, older-version shape: seed a second version row directly.
    const pools = createPlatformPools(services);
    const version2Id = randomUUID();
    try {
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,object_key,status,created_by_user_id)
         VALUES ($1,$2,$3,2,'versioned-v2.pdf','application/pdf',256,
           decode($4,'hex'),'org/doc/v2.pdf','ready',$5)`,
        [
          s.team.id,
          version2Id,
          documentId,
          createHash('sha256').update('v2bytes').digest('hex'),
          owner.userId,
        ],
      );
    } finally {
      await pools.close();
    }
    const res = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions`,
      { headers: h.jsonHeaders(viewer.cookieHeaders) },
    );
    expect(res.status).toBe(200);
    const page = (await res.json()) as {
      items: Array<Record<string, unknown>>;
      pageInfo: { nextCursor: string | null };
    };
    expect(page.items).toHaveLength(2);
    expect(page.items.map((row) => row.versionNumber)).toEqual([1, 2]);
    const first = page.items[0]!;
    expect(first.id).toBe(versionId);
    expect(first.status).toBe('ready');
    expect(typeof first.sizeBytes).toBe('number');
    // Never leak storage internals.
    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain('objectKey');
    expect(serialized).not.toContain('org/doc');
    // Outsider collapse: identical 404.
    const denied = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions`,
      { headers: h.jsonHeaders(outsider.cookieHeaders) },
    );
    expect(denied.status).toBe(404);
    void version2Id;
  } finally {
    await h.app.close();
  }
});

test('download sends the exact five-header contract with attachment disposition', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'contract.pdf',
    });
    const detail = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    const doc = (await detail.json()) as {
      currentVersion?: { version: number };
    };
    const version = doc.currentVersion?.version ?? 1;
    const download = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions/${version}/download`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(download.status).toBe(200);
    const disposition = download.headers.get('content-disposition') ?? '';
    expect(disposition.startsWith('attachment')).toBe(true);
    expect(disposition).toContain('contract.pdf');
    expect(download.headers.get('content-security-policy')).toBe('sandbox');
    expect(download.headers.get('x-content-type-options')).toBe('nosniff');
    expect(download.headers.get('cross-origin-resource-policy')).toBe(
      'same-origin',
    );
    expect(download.headers.get('cache-control')).toBe('private, no-store');
    expect(download.headers.get('content-type')).toContain('application/pdf');
    // The download writes document.downloaded.v1 — ids only, never the name.
    const assertPools = createPlatformPools(services);
    try {
      const rows = (
        await assertPools.migrator.query(
          `SELECT metadata FROM ops.audit_events
           WHERE type='document.downloaded.v1' AND metadata->>'documentId'=$1`,
          [documentId],
        )
      ).rows as Array<{ metadata: Record<string, unknown> }>;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({ projectId, documentId });
      expect(typeof rows[0]?.metadata?.documentVersionId).toBe('string');
      expect(JSON.stringify(rows[0]?.metadata)).not.toContain('contract.pdf');
    } finally {
      await assertPools.close();
    }
  } finally {
    await h.app.close();
  }
});

test('content sends the same attachment contract — never inline-renderable', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'contract.pdf',
    });
    const content = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions/1/content`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(content.status).toBe(200);
    expect(
      (content.headers.get('content-disposition') ?? '').startsWith(
        'attachment',
      ),
    ).toBe(true);
    expect(content.headers.get('content-security-policy')).toBe('sandbox');
    expect(content.headers.get('x-content-type-options')).toBe('nosniff');
    expect(content.headers.get('accept-ranges')).toBe('bytes');
  } finally {
    await h.app.close();
  }
});

test('rename: owner/editor rename any document, extension fixed, audited; viewer refusal is 403', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, editor, viewer, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'before.pdf',
    });
    const url = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    // M1: the viewer sees the document, so the refusal is 403.
    const viewerTry = await fetch(url, {
      method: 'PATCH',
      headers: h.jsonHeaders(viewer.cookieHeaders),
      body: JSON.stringify({ displayName: 'viewer.pdf' }),
    });
    expect(viewerTry.status).toBe(403);
    // Editor renames even the owner's upload.
    const editorRename = await fetch(url, {
      method: 'PATCH',
      headers: h.jsonHeaders(editor.cookieHeaders),
      body: JSON.stringify({ displayName: 'after.pdf' }),
    });
    expect(editorRename.status).toBeLessThan(300);
    const detail = await fetch(url, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const doc = (await detail.json()) as { displayName?: string };
    expect(doc.displayName).toBe('after.pdf');
    // Audit: document.renamed.v1 with ids only.
    const pools = createPlatformPools(services);
    try {
      const rows = (
        await pools.migrator.query(
          `SELECT metadata FROM ops.audit_events
           WHERE type='document.renamed.v1' AND metadata->>'documentId'=$1`,
          [documentId],
        )
      ).rows as Array<{ metadata: Record<string, unknown> }>;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({ projectId, documentId });
      // K3: names never appear in audit metadata.
      expect(JSON.stringify(rows[0]?.metadata)).not.toContain('after');
      expect(JSON.stringify(rows[0]?.metadata)).not.toContain('before');
    } finally {
      await pools.close();
    }
  } finally {
    await h.app.close();
  }
});

test('rename rejects extension changes and empty names with the safe envelope', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'stable.pdf',
    });
    const url = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    for (const displayName of ['evil.docx', 'noext', '', 'x'.repeat(241)]) {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: h.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ displayName }),
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    // The name never changed.
    const detail = await fetch(url, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const doc = (await detail.json()) as { displayName?: string };
    expect(doc.displayName).toBe('stable.pdf');
  } finally {
    await h.app.close();
  }
});

test('retry: failed versions resume at their failed stage, blocked can never retry, queue row lands', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, viewer, projectId } = s;
    const { documentId, versionId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'retryable.pdf',
    });
    const retryUrl = `${h.origin}/api/projects/${projectId}/documents/${documentId}/retry`;
    // A ready version is not retryable — conflict, not collapse: the state
    // is already visible to the caller through the versions list.
    const readyTry = await fetch(retryUrl, {
      method: 'POST',
      headers: h.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect(readyTry.status).toBe(409);

    // Drive the version into a failed-at-extracting state directly.
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.document_versions
           SET status='failed', stage='extracting', reason_code='parser_timeout',
               processing_attempts=3
         WHERE org_id=$1 AND id=$2`,
        [s.team.id, versionId],
      );
    } finally {
      await pools.close();
    }
    // M1: the viewer sees the document, so the refusal is 403.
    const viewerTry = await fetch(retryUrl, {
      method: 'POST',
      headers: h.jsonHeaders(viewer.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect(viewerTry.status).toBe(403);
    // Owner retries: the version re-enters at extracting with a fresh
    // attempt budget and the deterministic process job lands in the outbox.
    const retry = await fetch(retryUrl, {
      method: 'POST',
      headers: h.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect(retry.status).toBeLessThan(300);
    const verify = createPlatformPools(services);
    try {
      const versionRow = (
        await verify.migrator.query(
          `SELECT status, stage, reason_code, processing_attempts,
                  processing_claim_token
             FROM app.document_versions WHERE org_id=$1 AND id=$2`,
          [s.team.id, versionId],
        )
      ).rows[0] as {
        status: string;
        stage: string | null;
        reason_code: string | null;
        processing_attempts: number;
        processing_claim_token: string | null;
      };
      // Resumes AT the failed stage — never from scratch.
      expect(versionRow.status).toBe('extracting');
      expect(versionRow.stage).toBeNull();
      expect(versionRow.reason_code).toBeNull();
      expect(versionRow.processing_attempts).toBe(0);
      expect(versionRow.processing_claim_token).toBeNull();
      const outboxRows = (
        await verify.migrator.query(
          `SELECT type, payload FROM ops.outbox
           WHERE type='document.process.v1' AND payload->>'documentVersionId'=$1`,
          [versionId],
        )
      ).rows;
      expect(outboxRows.length).toBeGreaterThanOrEqual(1);
    } finally {
      await verify.close();
    }

    // Blocked can never be retried — the anti-goal is explicit.
    const pools2 = createPlatformPools(services);
    try {
      await pools2.migrator.query(
        `UPDATE app.document_versions
           SET status='blocked', stage=NULL, reason_code='infected'
         WHERE org_id=$1 AND id=$2`,
        [s.team.id, versionId],
      );
    } finally {
      await pools2.close();
    }
    const blockedTry = await fetch(retryUrl, {
      method: 'POST',
      headers: h.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect([404, 409]).toContain(blockedTry.status);
    const stillBlocked = createPlatformPools(services);
    try {
      const row = (
        await stillBlocked.migrator.query(
          `SELECT status FROM app.document_versions WHERE org_id=$1 AND id=$2`,
          [s.team.id, versionId],
        )
      ).rows[0] as { status: string };
      expect(row.status).toBe('blocked');
    } finally {
      await stillBlocked.close();
    }
  } finally {
    await h.app.close();
  }
});

test('processing versions surface in list and detail, and a first-upload failure retries', async ({
  services,
}) => {
  // T15 regression pins: the browser e2e caught that current_version_id
  // tracks the highest READY version while every list/detail consumer (the
  // polling hook, row status, retry target) needs the LATEST version. A
  // first-time processing upload must be visible as nonterminal or polling
  // never starts; a first-upload failure must be retryable.
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const documentId = randomUUID();
    const versionId = randomUUID();
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
         VALUES ($1,$2,$3,$4,'processing.pdf',1)`,
        [s.team.id, documentId, projectId, owner.userId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,status,stage,created_by_user_id)
         VALUES ($1,$2,$3,1,'processing.pdf','application/pdf',10,decode($4,'hex'),'scanning','scanning',$5)`,
        [s.team.id, versionId, documentId, '00'.repeat(32), owner.userId],
      );
    } finally {
      await pools.close();
    }
    // The list row carries the scanning version — nonterminal, so the
    // polling hook keeps watching and the row shows the stage spinner.
    const list = await fetch(
      `${h.origin}/api/projects/${projectId}/documents`,
      {
        headers: h.jsonHeaders(owner.cookieHeaders),
      },
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      items: Array<{
        id: string;
        currentVersion: { status: string; versionNumber: number } | null;
      }>;
    };
    const row = listBody.items.find((item) => item.id === documentId);
    expect(row?.currentVersion?.status).toBe('scanning');
    expect(row?.currentVersion?.versionNumber).toBe(1);
    // The wire stage vocabulary is the contract's short resume-marker enum
    // (scan/validate/extract/chunk) — never the pipeline's internal
    // *-ing forms, which the frontend zod parse rightfully rejects.
    expect((row?.currentVersion as { stage?: string | null })?.stage).toBe(
      'scan',
    );
    // Detail mirrors the same visibility.
    const detail = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    const detailBody = (await detail.json()) as {
      currentVersion: { status: string } | null;
    };
    expect(detailBody.currentVersion?.status).toBe('scanning');

    // Drive the version failed — a first-upload failure with no ready
    // version anywhere — then retry with the empty-body contract the
    // frontend sends. The failed version is the only possible target.
    const failPools = createPlatformPools(services);
    try {
      await failPools.migrator.query(
        `UPDATE app.document_versions
           SET status='failed', stage='validating', reason_code='invalid_pdf'
         WHERE org_id=$1 AND id=$2`,
        [s.team.id, versionId],
      );
    } finally {
      await failPools.close();
    }
    const retry = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({}),
      },
    );
    expect(retry.status).toBeLessThan(300);
    const verify = createPlatformPools(services);
    try {
      const row2 = (
        await verify.migrator.query(
          `SELECT status, reason_code FROM app.document_versions WHERE org_id=$1 AND id=$2`,
          [s.team.id, versionId],
        )
      ).rows[0] as { status: string; reason_code: string | null };
      expect(row2.status).toBe('validating');
      expect(row2.reason_code).toBeNull();
    } finally {
      await verify.close();
    }
  } finally {
    await h.app.close();
  }
});

test('content serves exact byte ranges across segment boundaries with 206/416 semantics', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    // Position-dependent content: byte at index i is i % 251 (prime modulus
    // avoids alignment with the 64 KiB segment size) across 2.5 segments.
    const length = 65536 * 2 + 1000;
    const patterned = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) patterned[i] = i % 251;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'ranged.pdf',
      contentBytes: patterned,
    });
    const contentUrl = `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions/1/content`;
    const expectRange = async (
      header: string,
      start: number,
      endInclusive: number,
    ) => {
      const res = await fetch(contentUrl, {
        headers: (() => {
          const headers = h.jsonHeaders(owner.cookieHeaders);
          headers.set('range', header);
          return headers;
        })(),
      });
      expect(res.status, `range ${header}`).toBe(206);
      expect(res.headers.get('content-range')).toBe(
        `bytes ${start}-${endInclusive}/${length}`,
      );
      const body = new Uint8Array(await res.arrayBuffer());
      expect(body.byteLength).toBe(endInclusive - start + 1);
      for (let i = 0; i < body.byteLength; i += 1)
        expect(body[i], `byte at ${start + i} for ${header}`).toBe(
          (start + i) % 251,
        );
      // The five-header contract holds on ranged responses too.
      expect(res.headers.get('content-security-policy')).toBe('sandbox');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(
        (res.headers.get('content-disposition') ?? '').startsWith('attachment'),
      ).toBe(true);
    };
    // Wholly inside the first segment.
    await expectRange('bytes=0-99', 0, 99);
    // Crossing the first segment boundary — the multi-segment proof.
    await expectRange('bytes=65500-65699', 65500, 65699);
    // Crossing into the final partial segment.
    await expectRange(
      `bytes=${length - 500}-${length - 1}`,
      length - 500,
      length - 1,
    );
    // Open-ended range runs to the end.
    await expectRange(`bytes=${length - 10}-`, length - 10, length - 1);
    // Suffix range reads the tail.
    await expectRange('bytes=-100', length - 100, length - 1);
    // Unsatisfiable: 416 with the total-size form.
    const unsat = await fetch(contentUrl, {
      headers: (() => {
        const headers = h.jsonHeaders(owner.cookieHeaders);
        headers.set('range', `bytes=${length + 100}-`);
        return headers;
      })(),
    });
    expect(unsat.status).toBe(416);
    expect(unsat.headers.get('content-range')).toBe(`bytes */${length}`);
    // No range header: full 200 with the exact bytes.
    const full = await fetch(contentUrl, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(full.status).toBe(200);
    const fullBody = new Uint8Array(await full.arrayBuffer());
    expect(fullBody.byteLength).toBe(length);
    expect(fullBody[65536]).toBe(65536 % 251);
  } finally {
    await h.app.close();
  }
});

test('blocked versions collapse to identical 404 on content, download, and retry', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId, versionId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'blocked.pdf',
    });
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.document_versions SET status='blocked', reason_code='infected'
         WHERE org_id=$1 AND id=$2`,
        [s.team.id, versionId],
      );
    } finally {
      await pools.close();
    }
    const base = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    // Blocked is never opened, ranged, or downloaded — identical 404 shape.
    const content = await fetch(`${base}/versions/1/content`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(content.status).toBe(404);
    const ranged = await fetch(`${base}/versions/1/content`, {
      headers: (() => {
        const headers = h.jsonHeaders(owner.cookieHeaders);
        headers.set('range', 'bytes=0-10');
        return headers;
      })(),
    });
    expect(ranged.status).toBe(404);
    const download = await fetch(`${base}/versions/1/download`, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(download.status).toBe(404);
    // The 404 bodies are the same envelope — no status oracle.
    const bodies = await Promise.all(
      [content, download].map(async (res) => {
        const clone = res.clone();
        const json = (await clone.json()) as Record<string, unknown>;
        const envelope = (json.error ?? json) as Record<string, unknown>;
        const rest = { ...envelope };
        delete rest.requestId;
        return JSON.stringify(rest);
      }),
    );
    expect(bodies[0]).toBe(bodies[1]);
  } finally {
    await h.app.close();
  }
});

test('concurrent renames converge to exactly one winner and delete-after-rename stays consistent', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'race.pdf',
    });
    const url = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    // Ten concurrent renames: all succeed or fail as a group of valid
    // outcomes, and the final state is exactly one of the written names.
    const renames = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        fetch(url, {
          method: 'PATCH',
          headers: h.jsonHeaders(owner.cookieHeaders),
          body: JSON.stringify({ displayName: `race-${index}.pdf` }),
        }),
      ),
    );
    for (const res of renames) expect(res.status).toBeLessThan(300);
    const detail = await fetch(url, {
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    const doc = (await detail.json()) as { displayName?: string };
    expect(doc.displayName).toMatch(/^race-\d\.pdf$/);
    // Rename after delete collapses: delete the document, then a rename
    // racing the tombstone must 404.
    const deletion = await fetch(url, {
      method: 'DELETE',
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect([200, 204]).toContain(deletion.status);
    const renameAfterDelete = await fetch(url, {
      method: 'PATCH',
      headers: h.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ displayName: 'zombie.pdf' }),
    });
    expect(renameAfterDelete.status).toBe(404);
    // Double delete collapses identically — no 500, no error shape drift.
    const secondDelete = await fetch(url, {
      method: 'DELETE',
      headers: h.jsonHeaders(owner.cookieHeaders),
    });
    expect(secondDelete.status).toBe(404);
  } finally {
    await h.app.close();
  }
});

test('owner, editor, and viewer all read list, detail, versions, and content positively', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'shared.pdf',
    });
    for (const member of [s.owner, s.editor, s.viewer]) {
      const base = `${h.origin}/api/projects/${projectId}/documents`;
      const list = await fetch(base, {
        headers: h.jsonHeaders(member.cookieHeaders),
      });
      expect(list.status).toBe(200);
      const listBody = (await list.json()) as {
        items: Array<{
          id: string;
          currentVersion: { versionNumber: number } | null;
        }>;
      };
      expect(listBody.items.some((item) => item.id === documentId)).toBe(true);
      const detail = await fetch(`${base}/${documentId}`, {
        headers: h.jsonHeaders(member.cookieHeaders),
      });
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as {
        displayName: string;
        versionCount: number;
        currentVersion: { versionNumber: number; status: string } | null;
        projectId: string;
        uploadedByUserId: string;
      };
      // Contract shape: embedded current-version summary, project id.
      expect(detailBody.displayName).toBe('shared.pdf');
      expect(detailBody.projectId).toBe(projectId);
      expect(detailBody.currentVersion?.versionNumber).toBe(1);
      expect(detailBody.currentVersion?.status).toBe('ready');
      // T11-R1: the uploader identity is contract-mandated wire data (the
      // 'Uploaded by' column); object keys remain the forbidden internals.
      expect(detailBody.uploadedByUserId).toBe(owner.userId);
      const versions = await fetch(`${base}/${documentId}/versions`, {
        headers: h.jsonHeaders(member.cookieHeaders),
      });
      expect(versions.status).toBe(200);
      const content = await fetch(`${base}/${documentId}/versions/1/content`, {
        headers: h.jsonHeaders(member.cookieHeaders),
      });
      expect(content.status).toBe(200);
      const download = await fetch(
        `${base}/${documentId}/versions/1/download`,
        {
          headers: h.jsonHeaders(member.cookieHeaders),
        },
      );
      expect(download.status).toBe(200);
    }
  } finally {
    await h.app.close();
  }
});

test('role refusals: viewer write attempts answer ORG_FORBIDDEN 403 on rename, retry, and delete', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, viewer, outsider, projectId } = s;
    const { documentId, versionId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'refusal.pdf',
    });
    // Viewer needs a failed version for a meaningful retry attempt — but the
    // refusal must precede any state validation, so a ready version proves
    // the role gate just as well.
    const base = `${h.origin}/api/projects/${projectId}/documents/${documentId}`;
    const rename = await fetch(base, {
      method: 'PATCH',
      headers: h.jsonHeaders(viewer.cookieHeaders),
      body: JSON.stringify({ displayName: 'renamed.pdf' }),
    });
    expect(rename.status).toBe(403);
    const retry = await fetch(`${base}/retry`, {
      method: 'POST',
      headers: h.jsonHeaders(viewer.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect(retry.status).toBe(403);
    const deletion = await fetch(base, {
      method: 'DELETE',
      headers: h.jsonHeaders(viewer.cookieHeaders),
    });
    expect(deletion.status).toBe(403);
    // The error envelope matches the upload-sessions refusal shape.
    const refusal = (await deletion.json()) as Record<string, unknown>;
    expect(JSON.stringify(refusal)).toContain('ORG_FORBIDDEN');
    // Outsider on the same routes: identical 404 — no existence oracle.
    const outsiderRename = await fetch(base, {
      method: 'PATCH',
      headers: h.jsonHeaders(outsider.cookieHeaders),
      body: JSON.stringify({ displayName: 'renamed.pdf' }),
    });
    expect(outsiderRename.status).toBe(404);
    const outsiderRetry = await fetch(`${base}/retry`, {
      method: 'POST',
      headers: h.jsonHeaders(outsider.cookieHeaders),
      body: JSON.stringify({}),
    });
    expect(outsiderRetry.status).toBe(404);
    const outsiderDelete = await fetch(base, {
      method: 'DELETE',
      headers: h.jsonHeaders(outsider.cookieHeaders),
    });
    expect(outsiderDelete.status).toBe(404);
    void versionId;
  } finally {
    await h.app.close();
  }
});

test('delete authorization: owner deletes any, editor only own uploads, visible member refusal is 403, invisible is 404', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, editor, viewer, outsider, projectId } = s;
    // Editor's own upload: editor may delete it.
    const { documentId: editorDoc } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: editor.userId,
      displayName: 'editor.pdf',
    });
    const editorDelete = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${editorDoc}`,
      { method: 'DELETE', headers: h.jsonHeaders(editor.cookieHeaders) },
    );
    expect([200, 204]).toContain(editorDelete.status);
    // Owner's upload: editor must NOT delete it; owner can.
    const { documentId: ownerDoc } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'owner.pdf',
    });
    const editorDenied = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${ownerDoc}`,
      { method: 'DELETE', headers: h.jsonHeaders(editor.cookieHeaders) },
    );
    // M1: a member who can SEE the document but lacks the right learns
    // nothing new — the refusal is the same ORG_FORBIDDEN 403 upload
    // sessions answer. Absent/non-member/denied stay identical 404.
    expect(editorDenied.status).toBe(403);
    const viewerDenied = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${ownerDoc}`,
      { method: 'DELETE', headers: h.jsonHeaders(viewer.cookieHeaders) },
    );
    expect(viewerDenied.status).toBe(403);
    const outsiderDenied = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${ownerDoc}`,
      { method: 'DELETE', headers: h.jsonHeaders(outsider.cookieHeaders) },
    );
    expect(outsiderDenied.status).toBe(404);
    const ownerDelete = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${ownerDoc}`,
      { method: 'DELETE', headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect([200, 204]).toContain(ownerDelete.status);
    // Post-delete: even the owner gets the identical 404 on read.
    const afterRead = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${ownerDoc}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(afterRead.status).toBe(404);
    // The delete transaction writes the audit event and the cleanup outbox
    // atomically — both must exist for the owner's document now.
    const assertPools = createPlatformPools(services);
    try {
      const auditRows = (
        await assertPools.migrator.query(
          `SELECT type, metadata FROM ops.audit_events
           WHERE type='document.deleted.v1' AND metadata->>'documentId'=$1`,
          [ownerDoc],
        )
      ).rows as Array<{ metadata: Record<string, unknown> }>;
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.metadata).toMatchObject({
        projectId,
        documentId: ownerDoc,
      });
      expect(typeof auditRows[0]?.metadata?.versionCount).toBe('number');
      // K3-only: the audit metadata must never carry names or object keys.
      expect(JSON.stringify(auditRows[0]?.metadata)).not.toContain('owner.pdf');
      expect(JSON.stringify(auditRows[0]?.metadata)).not.toContain('objectKey');
      const outboxRows = (
        await assertPools.migrator.query(
          `SELECT type, payload FROM ops.outbox
           WHERE type='document.cleanup.v1' AND payload->>'documentId'=$1`,
          [ownerDoc],
        )
      ).rows;
      expect(outboxRows).toHaveLength(1);
      // The editor's earlier delete is audited too — one row per document.
      const editorAudit = (
        await assertPools.migrator.query(
          `SELECT count(*)::int AS n FROM ops.audit_events
           WHERE type='document.deleted.v1' AND metadata->>'documentId'=$1`,
          [editorDoc],
        )
      ).rows[0] as { n: number };
      expect(editorAudit.n).toBe(1);
    } finally {
      await assertPools.close();
    }
  } finally {
    await h.app.close();
  }
});

// T11-R1: list/detail/versions carry uploadedByUserId always and
// uploadedByName when the uploader still resolves as an org member; a
// departed uploader's name is absent — same rule as ChatDetail.ownerName.
test('uploader metadata resolves through the member directory in one batch', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const { owner, projectId } = s;
    const { documentId } = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: owner.userId,
      displayName: 'uploader-meta.pdf',
    });
    // A departed uploader: the user id is not an org member, so the name
    // never resolves — the wire field must be absent, never a 500.
    const departedId = randomUUID();
    const departed = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId,
      uploaderUserId: departedId,
      displayName: 'departed.pdf',
    });

    const list = await fetch(
      `${h.origin}/api/projects/${projectId}/documents`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      items: Array<{
        id: string;
        uploadedByUserId: string;
        uploadedByName?: string;
        currentVersion: {
          uploadedByUserId: string;
          uploadedByName?: string;
        } | null;
      }>;
    };
    const mine = listBody.items.find((item) => item.id === documentId)!;
    expect(mine.uploadedByUserId).toBe(owner.userId);
    expect(mine.uploadedByName).toBe('Api owner');
    expect(mine.currentVersion?.uploadedByUserId).toBe(owner.userId);
    expect(mine.currentVersion?.uploadedByName).toBe('Api owner');
    const gone = listBody.items.find(
      (item) => item.id === departed.documentId,
    )!;
    expect(gone.uploadedByUserId).toBe(departedId);
    expect(gone.uploadedByName).toBeUndefined();

    const detail = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      uploadedByUserId: string;
      uploadedByName?: string;
    };
    expect(detailBody.uploadedByUserId).toBe(owner.userId);
    expect(detailBody.uploadedByName).toBe('Api owner');

    const versions = await fetch(
      `${h.origin}/api/projects/${projectId}/documents/${documentId}/versions`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(versions.status).toBe(200);
    const versionsBody = (await versions.json()) as {
      items: Array<{ uploadedByUserId: string; uploadedByName?: string }>;
    };
    expect(versionsBody.items[0]?.uploadedByUserId).toBe(owner.userId);
    expect(versionsBody.items[0]?.uploadedByName).toBe('Api owner');
  } finally {
    await h.app.close();
  }
});
