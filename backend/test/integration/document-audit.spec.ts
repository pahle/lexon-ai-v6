import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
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

/** F7 task 13 — audit completeness evidence. Every document lifecycle event
 * lands exactly one audit row carrying ids/counts/reason codes only; file
 * names, object keys, and checksums never appear in any serialized payload.
 * The matrix drives each operation through the real API or the real
 * pipeline and reads ops.audit_events back through the migrator pool. */

const password = 'Document-audit-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 audit probe body\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

async function auditRows(
  services: FileServices,
  type: string,
  match: Record<string, string>,
) {
  const pools = createPlatformPools(services);
  try {
    const where = Object.keys(match)
      .map((key, index) => `metadata->>'${key}'=$${index + 2}`)
      .join(' AND ');
    const rows = (
      await pools.migrator.query(
        `SELECT type, outcome, metadata FROM ops.audit_events
         WHERE type=$1${where ? ` AND ${where}` : ''}`,
        [type, ...Object.values(match)],
      )
    ).rows as Array<{
      type: string;
      outcome: string;
      metadata: Record<string, unknown>;
    }>;
    return rows;
  } finally {
    await pools.close();
  }
}

async function allDocumentAuditRows(services: FileServices, orgId: string) {
  const pools = createPlatformPools(services);
  try {
    return (
      (await pools.migrator.query(
        `SELECT type, outcome, metadata FROM ops.audit_events
         WHERE org_id=$1 AND type LIKE 'document.%'`,
        [orgId],
      )) as unknown as {
        rows: Array<{
          type: string;
          outcome: string;
          metadata: Record<string, unknown>;
        }>;
      }
    ).rows;
  } finally {
    await pools.close();
  }
}

function fileInput(overrides: Record<string, unknown> = {}) {
  return {
    fileId: randomUUID(),
    name: 'audit-contract.pdf',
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
    `/tmp/lexon-docaudit-${randomUUID()}.json`,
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
  async function scenario() {
    const owner = await signIn('Audit owner');
    const team = await organizations.seedTeam([owner.userId]);
    await activate(owner, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Audit matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    return { owner, team, projectId: project.id };
  }
  async function uploadDocument(
    actor: { cookieHeaders: Headers },
    projectId: string,
    name = 'audit-contract.pdf',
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
    if (!done.documentId) throw new Error('Complete returned no document id');
    return done.documentId;
  }
  async function seedReadyDocument(input: {
    orgId: string;
    projectId: string;
    uploaderUserId: string;
    displayName: string;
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
    proof,
    jsonHeaders,
    scenario,
    uploadDocument,
    seedReadyDocument,
  };
}

test('upload completion emits document.uploaded.v1 — ids and counts only', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const documentId = await h.uploadDocument(s.owner, s.projectId);
    const rows = await auditRows(services, 'document.uploaded.v1', {
      documentId,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.outcome).toBe('success');
    expect(rows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      documentId,
    });
    expect(typeof rows[0]?.metadata?.documentVersionId).toBe('string');
    // K3: the file name never enters audit metadata.
    expect(JSON.stringify(rows[0]?.metadata)).not.toContain(
      'audit-contract.pdf',
    );
    // Completion also emits document.version_created.v1 for the first
    // version — the version lifecycle event distinct from the upload.
    const versions = await auditRows(services, 'document.version_created.v1', {
      documentId,
    });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      documentId,
      versionNumber: 1,
    });
    expect(JSON.stringify(versions[0]?.metadata)).not.toContain(
      'audit-contract.pdf',
    );
  } finally {
    await h.app.close();
  }
});

test('refused upload emits document.upload_refused.v1 with the reason code only', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    // Magic mismatch: declared as PDF but the bytes are plain text — the
    // completion-time structural check refuses the file honestly.
    const junk = new Uint8Array(Buffer.from('plain text, not a pdf'));
    const file = fileInput({
      sizeBytes: junk.byteLength,
      sha256: sha256hex(junk),
    });
    const created = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ files: [file] }),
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
        'x-amz-checksum-sha256': Buffer.from(sha256hex(junk), 'hex').toString(
          'base64',
        ),
      },
      body: junk,
    });
    expect(put.status).toBe(200);
    const complete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/upload-sessions/${session.id}/files/${session.files[0]!.id}/complete`,
      { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    // Refusal is a business outcome, not an HTTP error: the completion
    // answers 200 with the file in state refused.
    expect(complete.status).toBe(200);
    const completed = (await complete.json()) as { state?: string };
    expect(completed.state).toBe('refused');
    const rows = await auditRows(services, 'document.upload_refused.v1', {
      projectId: s.projectId,
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]?.outcome).toBe('refused');
    expect(typeof rows[0]?.metadata?.reason).toBe('string');
    expect(JSON.stringify(rows[0]?.metadata)).not.toContain(
      'audit-contract.pdf',
    );
  } finally {
    await h.app.close();
  }
});

test('content view emits document.viewed.v1 — ids only, never the object key', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      displayName: 'audit-contract.pdf',
    });
    const content = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/1/content`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(content.status).toBe(200);
    await content.arrayBuffer();
    const rows = await auditRows(services, 'document.viewed.v1', {
      documentId: seeded.documentId,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      documentId: seeded.documentId,
    });
    const serialized = JSON.stringify(rows[0]?.metadata);
    expect(serialized).not.toContain('audit-contract.pdf');
    expect(serialized).not.toContain(seeded.objectKey);
  } finally {
    await h.app.close();
  }
});

test('the full lifecycle audit trail carries no names, keys, or checksums', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const documentId = await h.uploadDocument(s.owner, s.projectId);
    // Rename and delete through the API so their rows land too.
    const rename = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${documentId}`,
      {
        method: 'PATCH',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ displayName: 'renamed-contract.pdf' }),
      },
    );
    expect(rename.status).toBe(200);
    const rows = await allDocumentAuditRows(services, s.team.id);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const forbidden = [
      'audit-contract.pdf',
      'renamed-contract.pdf',
      sha256hex(pdfBytes),
      'active/',
      'quarantine/',
    ];
    for (const row of rows) {
      const serialized = JSON.stringify(row.metadata);
      for (const needle of forbidden) {
        expect(
          serialized.includes(needle),
          `${row.type} metadata must not contain ${needle}`,
        ).toBe(false);
      }
    }
  } finally {
    await h.app.close();
  }
});

async function seedAuditVersion(
  services: FileServices,
  input: {
    orgId: string;
    projectId: string;
    userId: string;
    ocrState?: string;
    previewState?: string;
    status?: string;
    pagesTotal?: number;
    pageLimitTotal?: number;
  },
) {
  const pools = createPlatformPools(services);
  const documentId = randomUUID();
  const versionId = randomUUID();
  try {
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'secret-enrichment-name.pdf',1)`,
      [input.orgId, documentId, input.projectId, input.userId],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         object_key,status,created_by_user_id,ocr_state,ocr_pages_total,ocr_pages_done,
         ocr_page_limit_total,preview_state)
       VALUES ($1,$2,$3,1,'secret-enrichment-name.pdf','application/pdf',3,decode($4,'hex'),
         'active/secret-object-key','ready',$5,$6,$7,0,$8,$9)`,
      [
        input.orgId,
        versionId,
        documentId,
        'ab'.repeat(32),
        input.userId,
        input.ocrState ?? 'not_needed',
        input.pagesTotal ?? 0,
        input.pageLimitTotal ?? 0,
        input.previewState ?? 'not_needed',
      ],
    );
  } finally {
    await pools.close();
  }
  return { documentId, versionId };
}

async function machineCall(
  services: FileServices,
  orgId: string,
  sql: string,
  params: unknown[],
) {
  const lane = await openBackendClient(services.appUrl);
  try {
    await lane.query('BEGIN');
    await lane.query(`SELECT set_config('app.org_id',$1,true)`, [orgId]);
    const result = await lane.query(sql, params);
    await lane.query('COMMIT');
    return result.rows[0]?.r;
  } catch (error) {
    await lane.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await lane.end().catch(() => undefined);
  }
}

test('OCR terminal transitions emit completion, failure, and cap audit events with counts/reasons only', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const completed = await seedAuditVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      userId: s.owner.userId,
      ocrState: 'running',
      pagesTotal: 2,
    });
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `INSERT INTO app.document_version_ocr_pages(org_id,version_id,page_no,outcome,confidence)
         VALUES ($1,$2,1,'text',92),($1,$2,2,'low_confidence',41)`,
        [s.team.id, completed.versionId],
      );
    } finally {
      await pools.close();
    }
    await machineCall(
      services,
      s.team.id,
      'SELECT ops.document_ocr_finish($1,$2,$3,$4) AS r',
      [s.team.id, completed.versionId, 'done', null],
    );
    const rows = await auditRows(services, 'document.ocr_completed.v1', {
      documentId: completed.documentId,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.outcome).toBe('success');
    expect(rows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      documentId: completed.documentId,
      documentVersionId: completed.versionId,
      pagesDone: 2,
      pagesTotal: 2,
      lowConfidencePages: 1,
    });
    const serialized = JSON.stringify(rows[0]?.metadata);
    expect(serialized).not.toContain('secret-enrichment-name.pdf');
    expect(serialized).not.toContain('secret-object-key');

    const failed = await seedAuditVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      userId: s.owner.userId,
      ocrState: 'running',
      pagesTotal: 1,
    });
    await machineCall(
      services,
      s.team.id,
      'SELECT ops.document_ocr_finish($1,$2,$3,$4) AS r',
      [s.team.id, failed.versionId, 'failed', 'source_missing'],
    );
    const failureRows = await auditRows(services, 'document.ocr_failed.v1', {
      documentId: failed.documentId,
    });
    expect(failureRows).toHaveLength(1);
    expect(failureRows[0]?.metadata).toMatchObject({
      documentVersionId: failed.versionId,
      reason: 'source_missing',
    });

    const limited = await seedAuditVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      userId: s.owner.userId,
      ocrState: 'running',
      pagesTotal: 500,
      pageLimitTotal: 140,
    });
    await machineCall(
      services,
      s.team.id,
      'SELECT ops.document_ocr_finish($1,$2,$3,$4) AS r',
      [s.team.id, limited.versionId, 'done_partial', null],
    );
    const limitRows = await auditRows(
      services,
      'document.ocr_limit_reached.v1',
      { documentId: limited.documentId },
    );
    expect(limitRows).toHaveLength(1);
    expect(limitRows[0]?.metadata).toMatchObject({
      documentVersionId: limited.versionId,
      pagesTotal: 500,
      pagesOverLimit: 140,
    });
    for (const row of [...failureRows, ...limitRows]) {
      const payload = JSON.stringify(row.metadata);
      expect(payload).not.toContain('secret-enrichment-name.pdf');
      expect(payload).not.toContain('secret-object-key');
    }
  } finally {
    await h.app.close();
  }
});

test('preview and conversion failures emit reason-coded audit events without K1', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const preview = await seedAuditVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      userId: s.owner.userId,
      previewState: 'preparing',
    });
    await machineCall(
      services,
      s.team.id,
      'SELECT ops.document_preview_finish($1,$2,$3,$4,$5) AS r',
      [s.team.id, preview.versionId, 'unavailable', 'conversion_failed', null],
    );
    const previewRows = await auditRows(
      services,
      'document.preview_failed.v1',
      {
        documentId: preview.documentId,
      },
    );
    expect(previewRows).toHaveLength(1);
    expect(previewRows[0]?.outcome).toBe('failure');
    expect(previewRows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      documentId: preview.documentId,
      documentVersionId: preview.versionId,
      reason: 'conversion_failed',
    });

    // Conversion failure at the pipeline's converting stage is the existing
    // F7 in-SQL choke point: document.processing_failed.v1 with the fixed
    // conversion_failed reason. This audit row is the conversion-failure
    // event required by the brief — no duplicate event family.
    const conversion = await seedAuditVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      userId: s.owner.userId,
    });
    const token = randomUUID();
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.document_versions SET status='converting', processing_claim_token=$3
         WHERE org_id=$1 AND id=$2`,
        [s.team.id, conversion.versionId, token],
      );
    } finally {
      await pools.close();
    }
    await machineCall(
      services,
      s.team.id,
      'SELECT ops.document_processing_fail($1,$2,$3,$4,$5) AS r',
      [
        s.team.id,
        conversion.versionId,
        token,
        'converting',
        'conversion_failed',
      ],
    );
    const conversionRows = await auditRows(
      services,
      'document.processing_failed.v1',
      { documentId: conversion.documentId },
    );
    expect(conversionRows).toHaveLength(1);
    expect(conversionRows[0]?.metadata).toMatchObject({
      documentVersionId: conversion.versionId,
      reason: 'conversion_failed',
    });
    for (const row of [...previewRows, ...conversionRows]) {
      const payload = JSON.stringify(row.metadata);
      expect(payload).not.toContain('secret-enrichment-name.pdf');
      expect(payload).not.toContain('secret-object-key');
    }
  } finally {
    await h.app.close();
  }
});
