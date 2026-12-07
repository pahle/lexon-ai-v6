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

/** F7.1 plan task 12 steps 1–2 — server-resolved content sources and the
 * enrichment retry routes. These tests prove the API resolves artifact,
 * rendition, and converted-PDF object references from the version row through
 * the same segmented decryption/range path as F7 originals; a client-supplied
 * object key is never an accepted source selector. */

const password = 'Document-source-42!';
const ORIGINAL_MEDIA = 'application/pdf';
const DOCX_MEDIA =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

function patterned(length: number, modulus: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1)
    bytes[index] = index % modulus;
  return bytes;
}

const originalBytes = patterned(70_000, 251);
const ocrBytes = patterned(72_000, 241);
const renditionBytes = patterned(68_000, 239);
const convertedBytes = patterned(66_000, 233);

function slice(bytes: Uint8Array, start: number, endInclusive: number) {
  return new Uint8Array(bytes.subarray(start, endInclusive + 1));
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-docsource-${randomUUID()}.json`,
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
    const owner = await signIn('Source owner');
    const editor = await signIn('Source editor');
    const viewer = await signIn('Source viewer');
    const team = await organizations.seedTeam([
      owner.userId,
      editor.userId,
      viewer.userId,
    ]);
    for (const user of [owner, editor, viewer]) await activate(user, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Source matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      const added = await fetch(
        `${origin}/api/projects/${project.id}/members`,
        {
          method: 'POST',
          headers: jsonHeaders(owner.cookieHeaders),
          body: JSON.stringify({ userId: user.userId, role }),
        },
      );
      if (added.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${added.status}`);
    }
    return { owner, editor, viewer, team, projectId: project.id };
  }

  /** Ready-state rows plus real encrypted active objects. The original uses
   * the version id as its encryption binding exactly like the pipeline;
   * artifacts/renditions/converted PDFs use their own object ids under the
   * version-scoped kind prefixes the processors write. */
  async function seedReadyDocument(
    servicesInner: FileServices,
    input: {
      orgId: string;
      projectId: string;
      uploaderUserId: string;
      displayName?: string;
      mediaType?: string;
      original?: Uint8Array;
      ocr?: { bytes: Uint8Array } | null;
      rendition?: { bytes: Uint8Array } | null;
      converted?: { bytes: Uint8Array } | null;
      ocrState?: string;
      ocrFailureReason?: string | null;
      ocrAttempts?: number | null;
      previewState?: string;
      previewFailureReason?: string | null;
      previewAttempts?: number | null;
    },
  ) {
    const original = input.original ?? originalBytes;
    const documentId = randomUUID();
    const versionId = randomUUID();
    const objectKey = `active/${input.orgId}/${documentId}/${versionId}/original/${versionId}`;
    const ocrObjectId = input.ocr ? randomUUID() : null;
    const renditionObjectId = input.rendition ? randomUUID() : null;
    const convertedObjectId = input.converted ? randomUUID() : null;
    const keys = {
      original: objectKey,
      ocr: ocrObjectId
        ? `active/${input.orgId}/${documentId}/${versionId}/ocr-artifact/${ocrObjectId}`
        : null,
      rendition: renditionObjectId
        ? `active/${input.orgId}/${documentId}/${versionId}/preview-rendition/${renditionObjectId}`
        : null,
      converted: convertedObjectId
        ? `active/${input.orgId}/${documentId}/${versionId}/converted-pdf/${convertedObjectId}`
        : null,
    };
    const storage = new S3Storage({
      endpoint: servicesInner.s3.endpoint,
      bucket: servicesInner.s3.bucket,
      region: 'us-east-1',
      credentials: servicesInner.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const encrypted = new EncryptedObjectStorage(storage);
    const db = new TenantDatabase({
      appUrl: servicesInner.appUrl,
      poolMax: 2,
      statementTimeoutMs: 5000,
    });
    try {
      const keyProvider = createOrganizationKeyProvider({
        activeKekKid: 'test-v1',
        resolveKek: () => new Uint8Array(32).fill(9),
      });
      await db.withTenant(
        { orgId: input.orgId, userId: input.uploaderUserId },
        async (tx) => {
          const dek = await keyProvider.getOrCreateDek(tx, input.orgId);
          const write = (
            key: string,
            objectId: string,
            plaintext: Uint8Array,
          ) =>
            encrypted.writeActive({
              key,
              orgId: input.orgId,
              objectId,
              plaintextLength: plaintext.byteLength,
              plaintext,
              dekId: dek.dekId,
              dek: dek.dek,
            });
          await write(objectKey, versionId, original);
          if (input.ocr && ocrObjectId && keys.ocr)
            await write(keys.ocr, ocrObjectId, input.ocr.bytes);
          if (input.rendition && renditionObjectId && keys.rendition)
            await write(
              keys.rendition,
              renditionObjectId,
              input.rendition.bytes,
            );
          if (input.converted && convertedObjectId && keys.converted)
            await write(
              keys.converted,
              convertedObjectId,
              input.converted.bytes,
            );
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
            input.displayName ?? 'source.pdf',
          ],
        );
        await pools.migrator.query(
          `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,
              size_bytes,sha256,object_key,status,created_by_user_id,
              ocr_state,ocr_failure_reason,ocr_attempts,ocr_artifact_object_id,
              converted_pdf_object_id,preview_state,preview_failure_reason,
              preview_rendition_object_id,preview_attempts)
           VALUES ($1,$2,$3,1,$4,$5,$6,decode($7,'hex'),$8,'ready',$9,
             $10,$11,$12,$13,$14,$15,$16,$17,$18)`,
          [
            input.orgId,
            versionId,
            documentId,
            input.displayName ?? 'source.pdf',
            input.mediaType ?? ORIGINAL_MEDIA,
            original.byteLength,
            sha256hex(original),
            objectKey,
            input.uploaderUserId,
            input.ocrState ?? 'not_needed',
            input.ocrFailureReason ?? null,
            input.ocrAttempts ?? null,
            ocrObjectId,
            convertedObjectId,
            input.previewState ?? 'not_needed',
            input.previewFailureReason ?? null,
            renditionObjectId,
            input.previewAttempts ?? null,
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
    return {
      documentId,
      versionId,
      objectKey,
      ocrObjectId,
      renditionObjectId,
      convertedObjectId,
      keys,
      original,
    };
  }

  return {
    app,
    origin,
    jsonHeaders,
    scenario,
    seedReadyDocument,
  };
}

function normalizeEnvelope(body: Record<string, unknown>) {
  const copy = { ...body };
  delete copy.requestId;
  delete copy.request_id;
  return copy;
}

async function expectRange(
  response: Response,
  bytes: Uint8Array,
  start: number,
  endInclusive: number,
  totalLength: number,
) {
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe(
    `bytes ${start}-${endInclusive}/${totalLength}`,
  );
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    slice(bytes, start, endInclusive),
  );
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(response.headers.get('content-security-policy')).toBe('sandbox');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
}

test('source=ocr serves artifact bytes through range decryption while default and download remain original', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      ocr: { bytes: ocrBytes },
      ocrState: 'done',
    });
    const base = `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/1`;
    const withRange = (range: string) => {
      const headersWithRange = h.jsonHeaders(s.owner.cookieHeaders);
      headersWithRange.set('range', range);
      return headersWithRange;
    };

    await expectRange(
      await fetch(`${base}/content?source=ocr`, {
        headers: withRange('bytes=65500-65699'),
      }),
      ocrBytes,
      65500,
      65699,
      ocrBytes.byteLength,
    );

    // No source parameter is the original object — including across the same
    // segment-boundary range shape.
    await expectRange(
      await fetch(`${base}/content`, {
        headers: withRange('bytes=65500-65699'),
      }),
      originalBytes,
      65500,
      65699,
      originalBytes.byteLength,
    );

    // Explicit original is identical to the default.
    await expectRange(
      await fetch(`${base}/content?source=original`, {
        headers: withRange('bytes=0-19'),
      }),
      originalBytes,
      0,
      19,
      originalBytes.byteLength,
    );

    // Download is always the legal original even when a viewer source query
    // is present.
    const download = await fetch(`${base}/download?source=ocr`, {
      headers: h.jsonHeaders(s.owner.cookieHeaders),
    });
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(originalBytes);
    expect(download.headers.get('content-type')).toBe(ORIGINAL_MEDIA);
  } finally {
    await h.app.close();
  }
});

test('source=rendition serves the DOCX preview rendition and the converted PDF rendition through range decryption', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const docx = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      displayName: 'memo.docx',
      mediaType: DOCX_MEDIA,
      rendition: { bytes: renditionBytes },
      previewState: 'ready',
    });
    const image = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      displayName: 'photo.png',
      mediaType: 'image/png',
      converted: { bytes: convertedBytes },
    });
    const rangeHeaders = () => {
      const headers = h.jsonHeaders(s.owner.cookieHeaders);
      headers.set('range', 'bytes=65500-65699');
      return headers;
    };

    await expectRange(
      await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/${docx.documentId}/versions/1/content?source=rendition`,
        { headers: rangeHeaders() },
      ),
      renditionBytes,
      65500,
      65699,
      renditionBytes.byteLength,
    );
    await expectRange(
      await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/${image.documentId}/versions/1/content?source=rendition`,
        { headers: rangeHeaders() },
      ),
      convertedBytes,
      65500,
      Math.min(65699, convertedBytes.byteLength - 1),
      convertedBytes.byteLength,
    );
  } finally {
    await h.app.close();
  }
});

test('missing OCR and rendition sources answer the identical 404 envelope', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
    });
    const base = `${h.origin}/api/projects/${s.projectId}/documents`;
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const missingDocument = await fetch(
      `${base}/${randomUUID()}/versions/1/content`,
      { headers },
    );
    const missingOcr = await fetch(
      `${base}/${seeded.documentId}/versions/1/content?source=ocr`,
      { headers },
    );
    const missingRendition = await fetch(
      `${base}/${seeded.documentId}/versions/1/content?source=rendition`,
      { headers },
    );
    expect(missingDocument.status).toBe(404);
    expect(missingOcr.status).toBe(404);
    expect(missingRendition.status).toBe(404);
    const expected = normalizeEnvelope(
      (await missingDocument.json()) as Record<string, unknown>,
    );
    expect(
      normalizeEnvelope((await missingOcr.json()) as Record<string, unknown>),
    ).toEqual(expected);
    expect(
      normalizeEnvelope(
        (await missingRendition.json()) as Record<string, unknown>,
      ),
    ).toEqual(expected);
  } finally {
    await h.app.close();
  }
});

test('source accepts only the server enum and never echoes an object key', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedReadyDocument(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      ocr: { bytes: ocrBytes },
      ocrState: 'done',
    });
    const objectKey = seeded.keys.ocr;
    if (!objectKey) throw new Error('fixture missing ocr key');
    const response = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/1/content?source=${encodeURIComponent(objectKey)}`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(response.status).toBe(400);
    const body = await response.text();
    expect(body).not.toContain(objectKey);
    expect(body).not.toContain('active/');
    expect(body).not.toContain(seeded.ocrObjectId ?? 'missing');
  } finally {
    await h.app.close();
  }
});
