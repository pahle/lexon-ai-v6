// F7.2 task 5 — copy-through-quarantine and preset imports. Real API boot,
// real object storage, and SQL assertions for the internal upload session,
// independent document/version rows, outbox enqueue and ids-only audit.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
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
import {
  EncryptedObjectStorage,
  S3Storage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import {
  TenantDatabase,
  type TenantContext,
  type TenantSession,
  type TenantTransactionOptions,
} from '../../src/infrastructure/db/index.js';
import { LibraryCopyService } from '../../src/modules/documents/library-copy.service.js';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';

const password = 'Library-copy-42!';
function minimalPdf(): Uint8Array {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

const pdfBytes = minimalPdf();
const docxType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}
function wrapDek(
  kek: Uint8Array,
  orgId: string,
  dekId: string,
  dek: Uint8Array,
) {
  const nonce = randomBytes(12);
  const aad = Buffer.concat([
    Buffer.from(orgId.replaceAll('-', ''), 'hex'),
    Buffer.from(dekId.replaceAll('-', ''), 'hex'),
  ]);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(kek), nonce);
  cipher.setAAD(aad);
  return Buffer.concat([
    nonce,
    cipher.update(Buffer.from(dek)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
function unwrapDek(
  kek: Uint8Array,
  orgId: string,
  dekId: string,
  wrapped: Uint8Array,
) {
  const nonce = wrapped.subarray(0, 12);
  const tag = wrapped.subarray(wrapped.length - 16);
  const body = wrapped.subarray(12, wrapped.length - 16);
  const aad = Buffer.concat([
    Buffer.from(orgId.replaceAll('-', ''), 'hex'),
    Buffer.from(dekId.replaceAll('-', ''), 'hex'),
  ]);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(kek),
    Buffer.from(nonce),
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(tag));
  return new Uint8Array(
    Buffer.concat([decipher.update(Buffer.from(body)), decipher.final()]),
  );
}
class MeasuringTenantDatabase extends TenantDatabase {
  lastTransactionMs = Number.NaN;
  override async withTenant<T>(
    ctx: TenantContext,
    fn: (tx: TenantSession, signal?: AbortSignal) => Promise<T>,
    options: TenantTransactionOptions = {},
  ): Promise<T> {
    const started = performance.now();
    try {
      return await super.withTenant(ctx, fn, options);
    } finally {
      this.lastTransactionMs = performance.now() - started;
    }
  }
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-library-copy-${randomUUID()}.json`,
  );
  const config = loadRuntimeConfig('api', env);
  const app = await createTestApi(config);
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
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  async function scenario(options: { viewer?: boolean } = {}) {
    const owner = await signIn('Library owner');
    const viewer = options.viewer ? await signIn('Library viewer') : null;
    const memberIds = [owner.userId, ...(viewer ? [viewer.userId] : [])];
    const team = await organizations.seedTeam(memberIds);
    await activate(owner, team.id);
    if (viewer) await activate(viewer, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Copy target matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    if (viewer) {
      const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ userId: viewer.userId, role: 'viewer' }),
      });
      if (add.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${add.status}`);
    }
    return { owner, viewer, team, projectId: project.id };
  }
  async function seedLibraryDocument(
    orgId: string,
    ownerUserId: string,
    overrides: { scope?: string; kind?: string; name?: string } = {},
  ) {
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
    });
    const encrypted = new EncryptedObjectStorage(storage);
    const documentId = randomUUID();
    const versionId = randomUUID();
    const objectId = versionId;
    const key = `active/${orgId}/${documentId}/${versionId}/${randomUUID()}`;
    const existing = await pools.migrator.query(
      'SELECT dek_id,wrapped_dek FROM app.organization_keys WHERE org_id=$1',
      [orgId],
    );
    let dekId: string;
    let dek: Uint8Array;
    if (!existing.rows.length) {
      dekId = randomUUID();
      dek = randomBytes(32);
      await pools.migrator.query(
        'INSERT INTO app.organization_keys(org_id,dek_id,kek_kid,wrapped_dek) VALUES($1,$2,$3,$4)',
        [
          orgId,
          dekId,
          config.documentObjectKeys.kekKid,
          wrapDek(config.documentObjectKeys.kek, orgId, dekId, dek),
        ],
      );
    } else {
      dekId = existing.rows[0]!.dek_id as string;
      dek = unwrapDek(
        config.documentObjectKeys.kek,
        orgId,
        dekId,
        new Uint8Array(existing.rows[0]!.wrapped_dek as Buffer),
      );
    }
    await encrypted.writeActive({
      key,
      orgId,
      objectId,
      plaintextLength: pdfBytes.length,
      plaintext: pdfBytes,
      dekId,
      dek,
    });
    const scope = overrides.scope ?? 'personal';
    const kind = overrides.kind ?? 'files';
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,version_count)
       VALUES($1,$2,NULL,$3,$4,$5,$6,$7,1)`,
      [
        orgId,
        documentId,
        scope,
        kind,
        scope === 'personal' ? ownerUserId : null,
        ownerUserId,
        overrides.name ?? 'Template source.pdf',
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id,activated_at)
       VALUES($1,$2,$3,1,$4,'application/pdf',$5,decode($6,'hex'),$7,'ready',$8,now())`,
      [
        orgId,
        versionId,
        documentId,
        overrides.name ?? 'Template source.pdf',
        pdfBytes.length,
        sha256hex(pdfBytes),
        key,
        ownerUserId,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [orgId, documentId, versionId],
    );
    await storage.close();
    return { documentId, versionId, key };
  }
  return {
    env,
    config,
    origin,
    proof,
    organizations,
    pools,
    scenario,
    signIn,
    activate,
    jsonHeaders,
    seedLibraryDocument,
    async close() {
      await app.close();
      await pools.close();
    },
  };
}

test('copying a library document into a matter uses an internal upload session and creates an independent enqueued v1', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const source = await api.seedLibraryDocument(team.id, owner.userId);
    const response = await fetch(
      `${api.origin}/api/library/personal/files/documents/copy`,
      {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({
          documentIds: [source.documentId],
          targetProjectId: projectId,
        }),
      },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      succeeded: {
        documentId: string;
        newDocumentId: string;
        newDocumentVersionId: string;
      }[];
      refused: unknown[];
    };
    expect(body.refused).toEqual([]);
    expect(body.succeeded).toHaveLength(1);
    const copied = body.succeeded[0]!;
    expect(copied.documentId).toBe(source.documentId);
    expect(copied.newDocumentId).not.toBe(source.documentId);
    expect(copied.newDocumentVersionId).not.toBe(source.versionId);
    const rows = await api.pools.migrator.query(
      `SELECT d.project_id,d.library_scope,d.version_count,v.version_number,v.size_bytes,v.object_key,v.status,
              (SELECT count(*) FROM app.document_upload_sessions s WHERE s.org_id=d.org_id AND s.project_id=d.project_id) AS sessions,
              (SELECT count(*) FROM app.document_upload_session_files f JOIN app.document_upload_sessions s ON s.org_id=f.org_id AND s.id=f.session_id WHERE f.org_id=d.org_id AND f.resulting_document_id=d.id AND f.state='completed') AS completed_files,
              (SELECT count(*) FROM ops.outbox o WHERE o.org_id=d.org_id AND o.type='document.process.v1' AND o.payload->>'documentVersionId'=$2) AS outbox
       FROM app.documents d JOIN app.document_versions v ON v.org_id=d.org_id AND v.document_id=d.id
       WHERE d.org_id=$1 AND d.id=$3`,
      [team.id, copied.newDocumentVersionId, copied.newDocumentId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      project_id: projectId,
      library_scope: null,
      version_count: 1,
      version_number: 1,
      status: 'uploaded',
    });
    expect(Number(rows.rows[0]!.size_bytes)).toBe(pdfBytes.length);
    expect(rows.rows[0]!.object_key).toBeNull();
    expect(Number(rows.rows[0]!.sessions)).toBe(1);
    expect(Number(rows.rows[0]!.completed_files)).toBe(1);
    expect(Number(rows.rows[0]!.outbox)).toBe(1);
    const audit = await api.pools.migrator.query(
      `SELECT metadata FROM ops.audit_events WHERE org_id=$1 AND type='document.copied.v1'`,
      [team.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.metadata).toEqual({
      sourceDocumentId: source.documentId,
      documentId: copied.newDocumentId,
      targetProjectId: projectId,
    });
    // The copied v1 is not merely enrolled: running the real scan→validate→
    // activate→extract pipeline against it reaches ready, activates under the
    // copied document's own active prefix, and removes the internal quarantine
    // object exactly like a client-uploaded document.
    const images = readContainerImages(
      new URL('../../../config/container-images.env', import.meta.url).pathname,
    );
    const clamFixture = readFileSync(
      new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
    );
    const clamd = await new GenericContainer(images.clamav)
      .withCommand(['--foreground'])
      .withEnvironment({
        CLAMD_CONF_TCPAddr: '0.0.0.0',
        CLAMD_CONF_DatabaseDirectory: '/fixture-db',
      })
      .withCopyContentToContainer([
        { content: clamFixture, target: '/fixture-db/eicar.hdb', mode: 0o644 },
      ])
      .withExposedPorts(3310)
      .withWaitStrategy(Wait.forListeningPorts())
      .withStartupTimeout(120000)
      .start();
    const database = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 1,
      statementTimeoutMs: 10000,
    });
    const pipelineStorage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
    });
    try {
      const processor = new DocumentProcessor({
        database,
        storage: pipelineStorage,
        encrypted: new EncryptedObjectStorage(pipelineStorage),
        scanPort: new ClamdClient({
          host: clamd.getHost(),
          port: clamd.getMappedPort(3310),
        }),
        keys: createOrganizationKeyProvider({
          activeKekKid: api.config.documentObjectKeys.kekKid,
          resolveKek: () => api.config.documentObjectKeys.kek,
        }),
      });
      const processed = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: team.id, userId: owner.userId },
        payload: { documentVersionId: copied.newDocumentVersionId },
      });
      expect(processed).toBe('complete');
      const ready = await api.pools.migrator.query(
        `SELECT v.status,v.object_key,f.quarantine_object_key
         FROM app.document_versions v
         JOIN app.document_upload_session_files f ON f.org_id=v.org_id AND f.resulting_version_id=v.id
         WHERE v.org_id=$1 AND v.id=$2`,
        [team.id, copied.newDocumentVersionId],
      );
      expect(ready.rows).toHaveLength(1);
      expect(ready.rows[0]!.status).toBe('ready');
      expect(ready.rows[0]!.object_key).toBeTruthy();
      expect(ready.rows[0]!.object_key).not.toBe(source.key);
      expect(String(ready.rows[0]!.object_key)).toContain(
        `active/${team.id}/${copied.newDocumentId}/${copied.newDocumentVersionId}/`,
      );
      expect(
        await pipelineStorage.head(ready.rows[0]!.quarantine_object_key),
      ).toBeNull();
    } finally {
      await database.close();
      await pipelineStorage.close();
      await clamd.stop();
    }

    const untouched = await api.pools.migrator.query(
      'SELECT project_id,library_scope,current_version_id FROM app.documents WHERE org_id=$1 AND id=$2',
      [team.id, source.documentId],
    );
    expect(untouched.rows[0]).toMatchObject({
      project_id: null,
      library_scope: 'personal',
      current_version_id: source.versionId,
    });
  } finally {
    await api.close();
  }
});

test('bulk copy collects per-item existence-hiding refusals while copying accessible sources independently', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const first = await api.seedLibraryDocument(team.id, owner.userId, {
      name: 'First.pdf',
    });
    const missing = randomUUID();
    const response = await fetch(
      `${api.origin}/api/library/personal/files/documents/copy`,
      {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({
          documentIds: [first.documentId, missing, first.documentId],
          targetProjectId: projectId,
        }),
      },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      succeeded: { newDocumentId: string }[];
      refused: { documentId: string; reason: string }[];
    };
    expect(body.succeeded).toHaveLength(2);
    expect(body.succeeded[0]!.newDocumentId).not.toBe(
      body.succeeded[1]!.newDocumentId,
    );
    expect(body.refused).toEqual([
      { documentId: missing, reason: 'not_found' },
    ]);
    const count = await api.pools.migrator.query(
      'SELECT count(*)::int AS count FROM app.documents WHERE org_id=$1 AND project_id=$2',
      [team.id, projectId],
    );
    expect(count.rows[0]!.count).toBe(2);
  } finally {
    await api.close();
  }
});

test('copy refuses a viewer target and an absent target folder without creating rows', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, viewer, team, projectId } = await api.scenario({
      viewer: true,
    });
    // A firm-library source is readable by every org member, so the viewer
    // genuinely passes source-read recheck and then fails only the target
    // matter write-role recheck.
    const source = await api.seedLibraryDocument(team.id, owner.userId, {
      scope: 'firm',
    });
    const asViewer = await fetch(
      `${api.origin}/api/library/firm/files/documents/copy`,
      {
        method: 'POST',
        headers: api.jsonHeaders(viewer!.cookieHeaders),
        body: JSON.stringify({
          documentIds: [source.documentId],
          targetProjectId: projectId,
        }),
      },
    );
    expect(asViewer.status).toBe(201);
    const viewerBody = (await asViewer.json()) as {
      succeeded: unknown[];
      refused: { documentId: string; reason: string }[];
    };
    expect(viewerBody.succeeded).toEqual([]);
    expect(viewerBody.refused).toEqual([
      { documentId: source.documentId, reason: 'target_not_accessible' },
    ]);
    let count = await api.pools.migrator.query(
      'SELECT count(*)::int AS count FROM app.documents WHERE org_id=$1 AND project_id=$2',
      [team.id, projectId],
    );
    expect(count.rows[0]!.count).toBe(0);

    const folderId = randomUUID();
    const missingFolder = await fetch(
      `${api.origin}/api/library/firm/files/documents/copy`,
      {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({
          documentIds: [source.documentId],
          targetProjectId: projectId,
          targetFolderId: folderId,
        }),
      },
    );
    expect(missingFolder.status).toBe(201);
    const body = (await missingFolder.json()) as {
      succeeded: unknown[];
      refused: { documentId: string; reason: string }[];
    };
    expect(body.succeeded).toEqual([]);
    expect(body.refused).toEqual([
      { documentId: source.documentId, reason: 'folder_not_found' },
    ]);
    count = await api.pools.migrator.query(
      'SELECT count(*)::int AS count FROM app.documents WHERE org_id=$1 AND project_id=$2',
      [team.id, projectId],
    );
    expect(count.rows[0]!.count).toBe(0);
  } finally {
    await api.close();
  }
});

test('preset manifest integrity and import into a matter uses the same independent copy construction', async ({
  services,
}) => {
  const root = fileURLToPath(new URL('../../assets/presets/', import.meta.url));
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as {
    id: string;
    title: string;
    fileName: string;
    mediaType: string;
    sizeBytes: number;
    sha256: string;
  }[];
  expect(manifest.length).toBeGreaterThanOrEqual(3);
  for (const entry of manifest) {
    const bytes = readFileSync(join(root, entry.fileName));
    expect(bytes.byteLength).toBe(entry.sizeBytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
    expect(entry.mediaType).toBe(docxType);
  }
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const list = await fetch(`${api.origin}/api/library/presets`, {
      headers: api.jsonHeaders(owner.cookieHeaders),
    });
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { items: typeof manifest };
    expect(listed.items).toEqual(manifest);
    const response = await fetch(
      `${api.origin}/api/library/presets/${manifest[0]!.id}/import`,
      {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ targetProjectId: projectId }),
      },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      documentId: string;
      documentVersionId: string;
    };
    expect(body.documentId).toBeTruthy();
    const rows = await api.pools.migrator.query(
      `SELECT d.project_id,v.media_type,v.size_bytes FROM app.documents d JOIN app.document_versions v ON v.org_id=d.org_id AND v.document_id=d.id WHERE d.org_id=$1 AND d.id=$2`,
      [team.id, body.documentId],
    );
    expect(rows.rows[0]).toMatchObject({
      project_id: projectId,
      media_type: docxType,
    });
    expect(Number(rows.rows[0]!.size_bytes)).toBe(manifest[0]!.sizeBytes);
  } finally {
    await api.close();
  }
});

test('preset import into personal and firm template collections creates library-bound independent documents', async ({
  services,
}) => {
  const root = fileURLToPath(new URL('../../assets/presets/', import.meta.url));
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as { id: string; fileName: string; sizeBytes: number }[];
  const api = await boot(services);
  try {
    const { owner, viewer, team } = await api.scenario({ viewer: true });
    const presetId = manifest[0]!.id;
    for (const targetLibraryScope of ['personal', 'firm'] as const) {
      const response = await fetch(
        `${api.origin}/api/library/presets/${presetId}/import`,
        {
          method: 'POST',
          headers: api.jsonHeaders(owner.cookieHeaders),
          body: JSON.stringify({
            targetLibraryScope,
            targetLibraryKind: 'templates',
          }),
        },
      );
      expect(response.status).toBe(201);
      const body = (await response.json()) as {
        documentId: string;
        documentVersionId: string;
      };
      const rows = await api.pools.migrator.query(
        `SELECT d.project_id,d.library_scope,d.library_kind,d.library_owner_user_id,d.uploaded_by_user_id,
                v.media_type,v.size_bytes,
                (SELECT count(*) FROM app.document_upload_sessions s
                  WHERE s.org_id=d.org_id AND s.library_scope=d.library_scope
                    AND s.library_kind=d.library_kind AND s.owner_user_id=d.uploaded_by_user_id) AS sessions,
                (SELECT count(*) FROM ops.outbox o WHERE o.org_id=d.org_id AND o.type='document.process.v1'
                  AND o.payload->>'documentVersionId'=$2) AS outbox
         FROM app.documents d JOIN app.document_versions v ON v.org_id=d.org_id AND v.document_id=d.id
         WHERE d.org_id=$1 AND d.id=$3`,
        [team.id, body.documentVersionId, body.documentId],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        project_id: null,
        library_scope: targetLibraryScope,
        library_kind: 'templates',
        library_owner_user_id:
          targetLibraryScope === 'personal' ? owner.userId : null,
        uploaded_by_user_id: owner.userId,
        media_type: docxType,
      });
      expect(Number(rows.rows[0]!.size_bytes)).toBe(manifest[0]!.sizeBytes);
      expect(Number(rows.rows[0]!.sessions)).toBe(1);
      expect(Number(rows.rows[0]!.outbox)).toBe(1);
    }

    // Firm-template import is management, not mere org membership: a member
    // without owner/admin org role receives the same existence-hiding 404 as
    // an unknown preset or inaccessible target.
    const member = team.members.find(
      (entry) => entry.userId === viewer!.userId,
    );
    expect(member).toBeTruthy();
    await api.pools.migrator.query(
      "UPDATE auth.member SET role='member' WHERE id=$1",
      [member!.id],
    );
    const refused = await fetch(
      `${api.origin}/api/library/presets/${presetId}/import`,
      {
        method: 'POST',
        headers: api.jsonHeaders(viewer!.cookieHeaders),
        body: JSON.stringify({
          targetLibraryScope: 'firm',
          targetLibraryKind: 'templates',
        }),
      },
    );
    expect(refused.status).toBe(404);
    const firmCount = await api.pools.migrator.query(
      "SELECT count(*)::int AS count FROM app.documents WHERE org_id=$1 AND library_scope='firm' AND library_kind='templates'",
      [team.id],
    );
    expect(firmCount.rows[0]!.count).toBe(1);
  } finally {
    await api.close();
  }
});

test('largest preset copy transaction duration is measured end-to-end inside withTenant', async ({
  services,
}) => {
  const root = fileURLToPath(new URL('../../assets/presets/', import.meta.url));
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as { id: string; sizeBytes: number }[];
  const largest = manifest.reduce((best, entry) =>
    entry.sizeBytes > best.sizeBytes ? entry : best,
  );
  const api = await boot(services);
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
  });
  const database = new MeasuringTenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const { owner, team, projectId } = await api.scenario();
    const service = new LibraryCopyService(
      database,
      storage,
      new EncryptedObjectStorage(storage),
      createOrganizationKeyProvider({
        activeKekKid: api.config.documentObjectKeys.kekKid,
        resolveKek: () => api.config.documentObjectKeys.kek,
      }),
    );
    const result = await service.importPreset(
      { orgId: team.id, userId: owner.userId, role: 'owner' },
      largest.id,
      { targetProjectId: projectId },
    );
    expect(result.documentId).toBeTruthy();
    expect(database.lastTransactionMs).toBeGreaterThan(0);
    console.log(
      `library-copy-largest-preset-transaction ${JSON.stringify({ presetId: largest.id, sizeBytes: largest.sizeBytes, transactionMs: database.lastTransactionMs })}`,
    );
  } finally {
    await database.close();
    await storage.close();
    await api.close();
  }
});
