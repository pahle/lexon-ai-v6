import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';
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
import {
  TenantDatabase,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import { OBJECT_MAGIC } from '../../src/infrastructure/storage/object-format.js';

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
    env,
  };
}

test('editor versions save, branch, restore, rename, delete, and audit without content', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const binaryHeaders = (cookies: Headers) => {
      const result = api.headers(cookies);
      result.set('content-type', 'application/octet-stream');
      return result;
    };
    const editorBase = `${api.origin}/api/projects/${api.projectId}/documents/${api.documentId}/editor`;
    const pools = createPlatformPools(services);
    let baseVersionId = '';
    let pdfObjectId = '';
    try {
      const version = await pools.migrator.query(
        `SELECT id::text AS id FROM app.document_versions
         WHERE org_id=$1 AND document_id=$2 ORDER BY version_number DESC LIMIT 1`,
        [api.orgId, api.documentId],
      );
      baseVersionId = version.rows[0].id;
      const objectKey = `active/${api.orgId}/${baseVersionId}`;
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
            const encryptedObjects = new EncryptedObjectStorage(storage);
            await encryptedObjects.writeActive({
              key: objectKey,
              orgId: api.orgId,
              objectId: baseVersionId,
              plaintextLength: bytes.byteLength,
              plaintext: bytes,
              dekId: dek.dekId,
              dek: dek.dek,
            });
            pdfObjectId = randomUUID();
            const pdfBytes = new Uint8Array(
              Buffer.from('%PDF-1.4\n%test\n%%EOF\n'),
            );
            await encryptedObjects.writeActive({
              key: `active/${api.orgId}/${api.documentId}/${baseVersionId}/converted-pdf/${pdfObjectId}`,
              orgId: api.orgId,
              objectId: pdfObjectId,
              plaintextLength: pdfBytes.byteLength,
              plaintext: pdfBytes,
              dekId: dek.dekId,
              dek: dek.dek,
            });
          },
        );
      } finally {
        await objectDb.close();
        await storage.close();
      }
      await pools.migrator.query(
        `UPDATE app.document_versions SET object_key=$4,status='ready',converted_pdf_object_id=$5
         WHERE org_id=$1 AND id=$2 AND document_id=$3`,
        [api.orgId, baseVersionId, api.documentId, objectKey, pdfObjectId],
      );
      await pools.migrator.query(
        `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
        [api.orgId, api.documentId, baseVersionId],
      );
    } finally {
      await pools.close();
    }
    const lock = await fetch(`${editorBase}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(lock.status).toBe(201);
    const leaseToken = ((await lock.json()) as { leaseToken: string })
      .leaseToken;

    const exportDocx = await fetch(`${editorBase}/export?format=docx`, {
      headers: api.headers(api.viewer.cookieHeaders),
    });
    expect(exportDocx.status).toBe(200);
    expect(exportDocx.headers.get('content-type')).toBe(docxMedia);
    expect(exportDocx.headers.get('content-security-policy')).toBe('sandbox');
    expect(exportDocx.headers.get('x-content-type-options')).toBe('nosniff');
    expect(exportDocx.headers.get('content-disposition')).toContain(
      'attachment',
    );
    expect(new Uint8Array(await exportDocx.arrayBuffer())).toEqual(bytes);
    const outsiderExport = await fetch(`${editorBase}/export?format=docx`, {
      headers: api.headers(api.outsider.cookieHeaders),
    });
    expect(outsiderExport.status).toBe(404);
    const exportPdf = await fetch(`${editorBase}/export?format=pdf`, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(exportPdf.status).toBe(200);
    expect(exportPdf.headers.get('content-type')).toBe('application/pdf');
    const exportedPdf = new Uint8Array(await exportPdf.arrayBuffer());
    expect(Buffer.from(exportedPdf).toString()).toBe(
      '%PDF-1.4\n%test\n%%EOF\n',
    );
    const exportAuditPools = createPlatformPools(services);
    try {
      const exportAudit = await exportAuditPools.migrator.query(
        `SELECT metadata->>'format' AS format,metadata::text AS metadata FROM ops.audit_events
         WHERE org_id=$1 AND metadata->>'documentId'=$2
           AND type='document.exported.v1' ORDER BY metadata->>'format'`,
        [api.orgId, api.documentId],
      );
      expect(exportAudit.rows.map((row) => ({ format: row.format }))).toEqual([
        { format: 'docx' },
        { format: 'pdf' },
      ]);
      for (const row of exportAudit.rows) {
        expect(row.metadata).not.toContain('Payment is due');
        expect(row.metadata).not.toContain('contract.docx');
      }
      await exportAuditPools.migrator.query(
        `UPDATE app.document_versions SET converted_pdf_object_id=NULL
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, baseVersionId],
      );
    } finally {
      await exportAuditPools.close();
    }
    const stalePdf = await fetch(`${editorBase}/export?format=pdf`, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(stalePdf.status).toBe(409);

    const docx = makeEditorFixtureDocx();
    const sha256 = createHash('sha256').update(docx).digest('hex');
    const query = new URLSearchParams({
      baseVersionId,
      sha256,
      sizeBytes: String(docx.byteLength),
    });
    const viewerSave = await fetch(`${editorBase}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.viewer.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(viewerSave.status).toBe(403);
    const outsiderSave = await fetch(`${editorBase}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.outsider.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(outsiderSave.status).toBe(404);

    const invalid = new Uint8Array([1, 2, 3, 4]);
    const invalidQuery = new URLSearchParams({
      baseVersionId,
      sha256: createHash('sha256').update(invalid).digest('hex'),
      sizeBytes: String(invalid.byteLength),
    });
    const invalidSave = await fetch(`${editorBase}/versions?${invalidQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(invalid),
    });
    expect(invalidSave.status).toBe(400);
    const viewerInvalid = await fetch(
      `${editorBase}/versions?${invalidQuery}`,
      {
        method: 'PUT',
        headers: binaryHeaders(api.viewer.cookieHeaders),
        body: Buffer.from(invalid),
      },
    );
    expect(viewerInvalid.status).toBe(403);
    const outsiderInvalid = await fetch(
      `${editorBase}/versions?${invalidQuery}`,
      {
        method: 'PUT',
        headers: binaryHeaders(api.outsider.cookieHeaders),
        body: Buffer.from(invalid),
      },
    );
    expect(outsiderInvalid.status).toBe(404);
    const mismatchQuery = new URLSearchParams({
      baseVersionId,
      sha256: '0'.repeat(64),
      sizeBytes: String(docx.byteLength),
    });
    const mismatchSave = await fetch(
      `${editorBase}/versions?${mismatchQuery}`,
      {
        method: 'PUT',
        headers: binaryHeaders(api.owner.cookieHeaders),
        body: Buffer.from(docx),
      },
    );
    expect(mismatchSave.status).toBe(400);

    const draftSave = await fetch(`${editorBase}/draft?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(draftSave.status).toBe(200);

    const saved = await fetch(`${editorBase}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(saved.status).toBe(201);
    const savedBody = (await saved.json()) as Record<string, unknown>;
    expect(savedBody).toMatchObject({ sha256, sizeBytes: docx.byteLength });
    expect(Object.keys(savedBody).sort()).toEqual([
      'createdAt',
      'sha256',
      'sizeBytes',
      'versionId',
    ]);
    const savedVersionId = savedBody.versionId as string;

    const db = createPlatformPools(services);
    try {
      const row = await db.migrator.query(
        `SELECT origin,parent_version_id::text,object_key,editor_quarantine_object_key,status
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [api.orgId, savedVersionId],
      );
      expect(row.rows[0]).toMatchObject({
        origin: 'user_edit',
        parent_version_id: baseVersionId,
        object_key: null,
        status: 'uploaded',
      });
      expect(row.rows[0].editor_quarantine_object_key).toMatch(
        /^quarantine\//u,
      );
      const outbox = await db.migrator.query(
        `SELECT type,payload->>'documentVersionId' AS version_id
         FROM ops.outbox WHERE org_id=$1 AND type='document.process.v1'
           AND payload->>'documentVersionId'=$2`,
        [api.orgId, savedVersionId],
      );
      expect(outbox.rows).toHaveLength(1);
      const claimToken = randomUUID();
      await db.migrator.query(
        `UPDATE app.document_versions SET processing_claim_token=$3
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, savedVersionId, claimToken],
      );
      const machineDb = new TenantDatabase({
        appUrl: services.appUrl,
        poolMax: 1,
        statementTimeoutMs: 5000,
      });
      const quarantineStorage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      const encryptedQuarantine = new EncryptedObjectStorage(quarantineStorage);
      try {
        await machineDb.withTenant({ orgId: api.orgId }, async (tx) => {
          const session = requireSession(tx).client;
          const resolved = await session.query(
            `SELECT (ops.document_processing_quarantine_key($1,$2,$3))->>'quarantineKey' AS key`,
            [api.orgId, savedVersionId, claimToken],
          );
          const quarantineKey = resolved.rows[0]!.key;
          expect(quarantineKey).toBe(row.rows[0].editor_quarantine_object_key);
          const stored = await quarantineStorage.get(quarantineKey);
          expect(Buffer.from(stored.subarray(0, 8)).toString('latin1')).toBe(
            OBJECT_MAGIC,
          );
          const kekBase64 =
            (api.env as Record<string, string | undefined>)
              .DOCUMENT_OBJECT_KEK ?? Buffer.alloc(32, 9).toString('base64');
          const keys = createOrganizationKeyProvider({
            activeKekKid:
              (api.env as Record<string, string | undefined>)
                .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
            resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
          });
          const dek = await keys.getOrCreateDek(tx, api.orgId);
          await expect(
            encryptedQuarantine.readActive({
              key: quarantineKey,
              orgId: api.orgId,
              objectId: savedVersionId,
              dekId: dek.dekId,
              dek: dek.dek,
            }),
          ).resolves.toEqual(docx);
          const activated = await session.query(
            `SELECT (ops.document_processing_record_activation($1,$2,$3,$4))->>'recorded' AS recorded`,
            [
              api.orgId,
              savedVersionId,
              claimToken,
              `active/${api.orgId}/${savedVersionId}`,
            ],
          );
          expect(activated.rows[0]!.recorded).toBe('true');
        });
      } finally {
        await machineDb.close();
        await quarantineStorage.close();
      }
      const cleared = await db.migrator.query(
        `SELECT editor_quarantine_object_key,object_key FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, savedVersionId],
      );
      expect(cleared.rows[0].editor_quarantine_object_key).toBeNull();
      expect(cleared.rows[0].object_key).toBe(
        `active/${api.orgId}/${savedVersionId}`,
      );
      const draft = await db.migrator.query(
        `SELECT 1 FROM app.document_working_drafts
         WHERE org_id=$1 AND document_id=$2 AND user_id=$3`,
        [api.orgId, api.documentId, api.owner.userId],
      );
      expect(draft.rows).toEqual([]);
    } finally {
      await db.close();
    }
    const reopened = await fetch(editorBase, {
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect((await reopened.json()).draft).toBeNull();

    const secondSave = await fetch(`${editorBase}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(secondSave.status).toBe(201);
    const secondVersionId = ((await secondSave.json()) as { versionId: string })
      .versionId;

    const secondObjectKey = `active/${api.orgId}/${secondVersionId}`;
    const derivedIds = {
      converted: randomUUID(),
      preview: randomUUID(),
      ocr: randomUUID(),
    };
    const derivedKeys = [
      `active/${api.orgId}/${api.documentId}/${secondVersionId}/converted-pdf/${derivedIds.converted}`,
      `active/${api.orgId}/${api.documentId}/${secondVersionId}/preview-rendition/${derivedIds.preview}`,
      `active/${api.orgId}/${api.documentId}/${secondVersionId}/ocr-artifact/${derivedIds.ocr}`,
    ];
    const versionObjectStorage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const currentPools = createPlatformPools(services);
    try {
      for (const key of [secondObjectKey, ...derivedKeys])
        await versionObjectStorage.put(key, new Uint8Array([1]));
      await currentPools.migrator.query(
        `UPDATE app.document_versions SET status='ready',object_key=$4,
           converted_pdf_object_id=$5,preview_rendition_object_id=$6,
           ocr_artifact_object_id=$7
         WHERE org_id=$1 AND id=$2 AND document_id=$3`,
        [
          api.orgId,
          secondVersionId,
          api.documentId,
          secondObjectKey,
          derivedIds.converted,
          derivedIds.preview,
          derivedIds.ocr,
        ],
      );
      await currentPools.migrator.query(
        `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
        [api.orgId, api.documentId, secondVersionId],
      );
    } finally {
      await currentPools.close();
      await versionObjectStorage.close();
    }
    const stale = await fetch(`${editorBase}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(stale.status).toBe(409);

    const branchQuery = new URLSearchParams({
      baseVersionId,
      sha256,
      sizeBytes: String(docx.byteLength),
      conflictBranch: 'true',
      branchLabel: 'Conflict branch',
    });
    const branch = await fetch(`${editorBase}/versions?${branchQuery}`, {
      method: 'PUT',
      headers: binaryHeaders(api.owner.cookieHeaders),
      body: Buffer.from(docx),
    });
    expect(branch.status).toBe(201);
    const branchId = ((await branch.json()) as { versionId: string }).versionId;

    // Version management is independent of the editing lock: restoring,
    // renaming, and deleting immutable versions must remain possible while
    // nobody is in an edit session (and therefore must not be blocked by the
    // edit-session lock requirement that applies to explicit byte saves).
    const release = await fetch(`${editorBase}/lock/release`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: JSON.stringify({ leaseToken }),
    });
    expect(release.status).toBe(200);

    const restore = await fetch(
      `${editorBase}/versions/${baseVersionId}/restore`,
      {
        method: 'POST',
        headers: api.headers(api.owner.cookieHeaders),
        body: '{}',
      },
    );
    expect(restore.status).toBe(201);
    const restoredId = ((await restore.json()) as { versionId: string })
      .versionId;

    const restorePools = createPlatformPools(services);
    const restoreStorage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const encryptedRestore = new EncryptedObjectStorage(restoreStorage);
    const restoreMachineDb = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 1,
      statementTimeoutMs: 5000,
    });
    try {
      const restoreRow = await restorePools.migrator.query(
        `SELECT editor_quarantine_object_key FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, restoredId],
      );
      const restoreQuarantineKey = restoreRow.rows[0]
        .editor_quarantine_object_key as string;
      expect(restoreQuarantineKey).toMatch(/^quarantine\//u);
      const restoreStored = await restoreStorage.get(restoreQuarantineKey);
      expect(Buffer.from(restoreStored.subarray(0, 8)).toString('latin1')).toBe(
        OBJECT_MAGIC,
      );
      await restoreMachineDb.withTenant({ orgId: api.orgId }, async (tx) => {
        const kekBase64 =
          (api.env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK ??
          Buffer.alloc(32, 9).toString('base64');
        const keys = createOrganizationKeyProvider({
          activeKekKid:
            (api.env as Record<string, string | undefined>)
              .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
          resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
        });
        const dek = await keys.getOrCreateDek(tx, api.orgId);
        await expect(
          encryptedRestore.readActive({
            key: restoreQuarantineKey,
            orgId: api.orgId,
            objectId: restoredId,
            dekId: dek.dekId,
            dek: dek.dek,
          }),
        ).resolves.toEqual(bytes);
      });
    } finally {
      await restoreMachineDb.close();
      await restoreStorage.close();
      await restorePools.close();
    }

    const renamed = await fetch(
      `${editorBase}/versions/${baseVersionId}/rename`,
      {
        method: 'POST',
        headers: api.headers(api.owner.cookieHeaders),
        body: JSON.stringify({ originalFileName: 'renamed-contract.docx' }),
      },
    );
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({ ok: true });

    const deletePools = createPlatformPools(services);
    try {
      const beforeDelete = await deletePools.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_versions
         WHERE org_id=$1 AND document_id=$2`,
        [api.orgId, api.documentId],
      );
      expect(beforeDelete.rows[0].count).toBeGreaterThan(2);
      await deletePools.migrator.query(
        `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES ($1,$2,'document',$3,$4)`,
        [api.orgId, randomUUID(), api.documentId, api.owner.userId],
      );
    } finally {
      await deletePools.close();
    }
    const heldDelete = await fetch(`${editorBase}/versions/${branchId}`, {
      method: 'DELETE',
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(heldDelete.status).toBe(409);

    const liftPools = createPlatformPools(services);
    try {
      await liftPools.migrator.query(
        `UPDATE app.legal_holds SET lifted_at=clock_timestamp(),lifted_by_user_id=$3
         WHERE org_id=$1 AND resource_type='document' AND resource_id=$2`,
        [api.orgId, api.documentId, api.owner.userId],
      );
      const audit = await liftPools.migrator.query(
        `SELECT type,metadata::text AS metadata FROM ops.audit_events
         WHERE org_id=$1 AND metadata->>'documentId'=$2
           AND type IN ('document.version.saved.v1','document.version.restored.v1','document.version.renamed.v1',
          'document.version.deleted.v1','document.version.deleted.v1')`,
        [api.orgId, api.documentId],
      );
      expect(audit.rows.map((row) => row.type)).toEqual(
        expect.arrayContaining([
          'document.version.saved.v1',
          'document.version.restored.v1',
          'document.version.renamed.v1',
        ]),
      );
      for (const row of audit.rows) {
        expect(row.metadata).not.toContain('Payment is due');
        expect(row.metadata).not.toContain('renamed-contract.docx');
      }
    } finally {
      await liftPools.close();
    }

    const deletedBranch = await fetch(`${editorBase}/versions/${branchId}`, {
      method: 'DELETE',
      headers: api.headers(api.owner.cookieHeaders),
    });
    expect(deletedBranch.status).toBe(200);
    expect(await deletedBranch.json()).toEqual({ ok: true });
    const deletedCurrent = await fetch(
      `${editorBase}/versions/${secondVersionId}`,
      {
        method: 'DELETE',
        headers: api.headers(api.owner.cookieHeaders),
      },
    );
    expect(deletedCurrent.status).toBe(200);
    const deletedObjectStorage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      for (const key of [secondObjectKey, ...derivedKeys])
        expect(await deletedObjectStorage.head(key), key).toBeNull();
    } finally {
      await deletedObjectStorage.close();
    }

    const promotionPools = createPlatformPools(services);
    let remainingIds: string[] = [];
    try {
      const current = await promotionPools.migrator.query(
        `SELECT current_version_id::text AS current FROM app.documents
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, api.documentId],
      );
      expect(current.rows[0].current).toBe(baseVersionId);
      const remaining = await promotionPools.migrator.query(
        `SELECT id::text AS id FROM app.document_versions
         WHERE org_id=$1 AND document_id=$2 ORDER BY version_number DESC`,
        [api.orgId, api.documentId],
      );
      remainingIds = remaining.rows.map((row) => row.id);
    } finally {
      await promotionPools.close();
    }
    for (const id of remainingIds.slice(0, -1)) {
      const response = await fetch(`${editorBase}/versions/${id}`, {
        method: 'DELETE',
        headers: api.headers(api.owner.cookieHeaders),
      });
      expect(response.status).toBe(200);
    }
    const lastDelete = await fetch(
      `${editorBase}/versions/${remainingIds.at(-1)}`,
      {
        method: 'DELETE',
        headers: api.headers(api.owner.cookieHeaders),
      },
    );
    expect(lastDelete.status).toBe(409);

    const deletedAuditPools = createPlatformPools(services);
    try {
      const deletedAudit = await deletedAuditPools.migrator.query(
        `SELECT type,metadata::text AS metadata FROM ops.audit_events
         WHERE org_id=$1 AND metadata->>'documentId'=$2
           AND type='document.version.deleted.v1'`,
        [api.orgId, api.documentId],
      );
      expect(deletedAudit.rows.length).toBeGreaterThan(0);
      for (const row of deletedAudit.rows)
        expect(row.metadata).not.toContain('Payment is due');
    } finally {
      await deletedAuditPools.close();
    }
    expect(restoredId).not.toBe(savedVersionId);
  } finally {
    await api.app.close();
  }
});

test('library editor version save follows the library container route', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const documentId = randomUUID();
    const baseVersionId = randomUUID();
    const sha = createHash('sha256').update(bytes).digest('hex');
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,current_version_id,version_count)
         VALUES ($1,$2,NULL,'personal','files',$3,$3,'library.docx',NULL,1)`,
        [api.orgId, documentId, api.owner.userId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,status,created_by_user_id)
         VALUES ($1,$2,$3,1,'library.docx',$4,$5,decode($6,'hex'),'uploaded',$3)`,
        [
          api.orgId,
          baseVersionId,
          documentId,
          docxMedia,
          bytes.byteLength,
          sha,
        ],
      );
      await pools.migrator.query(
        `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
        [api.orgId, documentId, baseVersionId],
      );
    } finally {
      await pools.close();
    }
    const base = `${api.origin}/api/library/personal/files/documents/${documentId}/editor`;
    const lock = await fetch(`${base}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(lock.status).toBe(201);
    const docx = makeEditorFixtureDocx();
    const sha256 = createHash('sha256').update(docx).digest('hex');
    const query = new URLSearchParams({
      baseVersionId,
      sha256,
      sizeBytes: String(docx.byteLength),
    });
    const binaryHeaders = api.headers(api.owner.cookieHeaders);
    binaryHeaders.set('content-type', 'application/octet-stream');
    const saved = await fetch(`${base}/versions?${query}`, {
      method: 'PUT',
      headers: binaryHeaders,
      body: Buffer.from(docx),
    });
    expect(saved.status).toBe(201);
    const versionId = ((await saved.json()) as { versionId: string }).versionId;
    const verify = createPlatformPools(services);
    try {
      const row = await verify.migrator.query(
        `SELECT origin,parent_version_id::text,status,editor_quarantine_object_key
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [api.orgId, versionId],
      );
      expect(row.rows[0]).toMatchObject({
        origin: 'user_edit',
        parent_version_id: baseVersionId,
        status: 'uploaded',
      });
      expect(row.rows[0].editor_quarantine_object_key).toMatch(
        /^quarantine\//u,
      );
    } finally {
      await verify.close();
    }
  } finally {
    await api.app.close();
  }
});
