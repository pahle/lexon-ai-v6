import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import {
  documentOcrRetryJobId,
  documentPreviewRetryJobId,
} from '../../src/infrastructure/db/index.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  revertDocumentEnrichmentRetry0071ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import type { FileServices } from '../setup/provided-context.js';

/** F7.1 plan task 12 step 2 — enrichment retry routes. The version in the
 * route path is the version UUID (`:vid` in the design); the body is an empty
 * strict contract. The SQL composition is the authorization choke point, and
 * the outbox row must carry the generation-distinct deterministic retry id. */

const password = 'Enrichment-retry-42!';
const DOCX_MEDIA =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-enrich-retry-${randomUUID()}.json`,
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
    const owner = await signIn('Retry owner');
    const editor = await signIn('Retry editor');
    const viewer = await signIn('Retry viewer');
    const team = await organizations.seedTeam([
      owner.userId,
      editor.userId,
      viewer.userId,
    ]);
    for (const user of [owner, editor, viewer]) await activate(user, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Retry matter' }),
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

  async function seedVersion(
    servicesInner: FileServices,
    input: {
      orgId: string;
      projectId: string;
      uploaderUserId: string;
      mediaType?: string;
      ocrState?: string;
      ocrFailureReason?: string | null;
      ocrAttempts?: number | null;
      previewState?: string;
      previewFailureReason?: string | null;
      previewAttempts?: number | null;
    },
  ) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const plaintext = new Uint8Array([1, 2, 3]);
    const pools = createPlatformPools(servicesInner);
    try {
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
         VALUES ($1,$2,$3,$4,'retry-source.pdf',1)`,
        [input.orgId, documentId, input.projectId, input.uploaderUserId],
      );
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,object_key,status,created_by_user_id,
            ocr_state,ocr_failure_reason,ocr_attempts,
            preview_state,preview_failure_reason,preview_attempts)
         VALUES ($1,$2,$3,1,'retry-source.pdf',$4,$5,decode($6,'hex'),$7,'ready',$8,$9,$10,$11,$12,$13,$14)`,
        [
          input.orgId,
          versionId,
          documentId,
          input.mediaType ?? 'application/pdf',
          plaintext.byteLength,
          createHash('sha256').update(plaintext).digest('hex'),
          `active/${input.orgId}/${documentId}/${versionId}/original/${versionId}`,
          input.uploaderUserId,
          input.ocrState ?? 'not_needed',
          input.ocrFailureReason ?? null,
          input.ocrAttempts ?? null,
          input.previewState ?? 'not_needed',
          input.previewFailureReason ?? null,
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
    return { documentId, versionId };
  }

  return { app, origin, jsonHeaders, scenario, seedVersion };
}

function normalizeEnvelope(body: Record<string, unknown>) {
  const copy = { ...body };
  delete copy.requestId;
  delete copy.request_id;
  return copy;
}

// Migration ordering discipline: this rewind/replay probe stays before the
// pool-heavy API tests so a broken migration chain fails fast and clearly.
test('0071 enrichment retry migration rewinds and replays newest-first', async ({
  services,
}) => {
  const cloneName = `enr71_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  await cloneDatabase(adminConnection, services.dbName, cloneName);
  try {
    const migratorUrl = roleUrl(
      adminConnection,
      'lexon_migrator',
      password,
      cloneName,
    );
    await migrateDatabase(migratorUrl);
    const probe = async () =>
      createPlatformPools({ ...services, migratorUrl }).migrator.query<{
        count: number;
      }>(
        `SELECT count(*)::int AS count FROM pg_proc p
         JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname='ops' AND p.proname IN
           ('document_ocr_user_requeue','document_preview_user_requeue')`,
      );
    expect((await probe()).rows[0]?.count).toBe(2);

    await revertDocumentEnrichmentRetry0071ForUpgradeTest(migratorUrl);
    expect((await probe()).rows[0]?.count).toBe(0);
    const rewound = await createPlatformPools({
      ...services,
      migratorUrl,
    }).migrator.query<{ tip: string }>(
      'SELECT max(created_at)::text AS tip FROM drizzle.__drizzle_migrations',
    );
    expect(Number(rewound.rows[0]?.tip)).toBeLessThan(1793808000071);

    await migrateDatabase(migratorUrl);
    expect((await probe()).rows[0]?.count).toBe(2);
    const replayed = await createPlatformPools({
      ...services,
      migratorUrl,
    }).migrator.query<{ tip: string }>(
      'SELECT max(created_at)::text AS tip FROM drizzle.__drizzle_migrations',
    );
    // The final tip is the newest journal entry by construction — newer
    // migrations shift it, so read it rather than hardcoding.
    const newestJournalWhen = Math.max(
      ...(
        JSON.parse(
          readFileSync(
            new URL('../../drizzle/meta/_journal.json', import.meta.url),
            'utf8',
          ),
        ) as { entries: Array<{ when: number }> }
      ).entries.map((entry) => entry.when),
    );
    expect(Number(replayed.rows[0]?.tip)).toBe(newestJournalWhen);
  } finally {
    await dropDatabase(adminConnection, cloneName).catch(() => undefined);
  }
});

test('owner OCR retry requeues a failed version and appends the generation-distinct deterministic doc-ocr job', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      ocrState: 'failed',
      ocrFailureReason: 'ocr_failed',
      ocrAttempts: 3,
    });
    const response = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/${seeded.versionId}/ocr:retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: '{}',
      },
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true });

    const pools = createPlatformPools(services);
    try {
      const version = await pools.migrator.query<{
        ocr_state: string;
        ocr_failure_reason: string | null;
        ocr_pages_done: number | null;
      }>(
        `SELECT ocr_state,ocr_failure_reason,ocr_pages_done
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [s.team.id, seeded.versionId],
      );
      expect(version.rows[0]).toEqual({
        ocr_state: 'queued',
        ocr_failure_reason: null,
        ocr_pages_done: 0,
      });
      const jobId = documentOcrRetryJobId(seeded.versionId, 3);
      const outbox = await pools.migrator.query<{
        id: string;
        type: string;
        org_id: string;
        user_id: string;
        queue_name: string;
        payload: { documentVersionId: string };
      }>(
        `SELECT id,type,org_id,user_id,queue_name,payload
         FROM ops.outbox WHERE id=$1`,
        [jobId],
      );
      expect(outbox.rows).toEqual([
        {
          id: jobId,
          type: 'document.ocr.v1',
          org_id: s.team.id,
          user_id: s.owner.userId,
          queue_name: 'doc-ocr',
          payload: { documentVersionId: seeded.versionId },
        },
      ]);
    } finally {
      await pools.close();
    }
  } finally {
    await h.app.close();
  }
});

test('editor preview retry requeues an unavailable DOCX rendition with a fresh generation job id', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      mediaType: DOCX_MEDIA,
      previewState: 'unavailable',
      previewFailureReason: 'conversion_failed',
      previewAttempts: 1,
    });
    const response = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/${seeded.versionId}/preview:retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.editor.cookieHeaders),
        body: '{}',
      },
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true });

    const pools = createPlatformPools(services);
    try {
      const version = await pools.migrator.query<{
        preview_state: string;
        preview_failure_reason: string | null;
        preview_attempts: number;
      }>(
        `SELECT preview_state,preview_failure_reason,preview_attempts
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [s.team.id, seeded.versionId],
      );
      expect(version.rows[0]).toEqual({
        preview_state: 'preparing',
        preview_failure_reason: null,
        preview_attempts: 2,
      });
      const jobId = documentPreviewRetryJobId(seeded.versionId, 2);
      const outbox = await pools.migrator.query<{
        id: string;
        type: string;
        org_id: string;
        user_id: string;
        queue_name: string;
        payload: { documentVersionId: string };
      }>(
        `SELECT id,type,org_id,user_id,queue_name,payload
         FROM ops.outbox WHERE id=$1`,
        [jobId],
      );
      expect(outbox.rows).toEqual([
        {
          id: jobId,
          type: 'document.preview.v1',
          org_id: s.team.id,
          user_id: s.editor.userId,
          queue_name: 'doc-convert',
          payload: { documentVersionId: seeded.versionId },
        },
      ]);
    } finally {
      await pools.close();
    }
  } finally {
    await h.app.close();
  }
});

test('viewer receives the same refusal envelope as the F7 retry write action', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      ocrState: 'failed',
      ocrFailureReason: 'ocr_failed',
      ocrAttempts: 1,
    });
    const f7Retry = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.viewer.cookieHeaders),
        body: '{}',
      },
    );
    const ocrRetry = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/${seeded.versionId}/ocr:retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.viewer.cookieHeaders),
        body: '{}',
      },
    );
    const previewRetry = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/${seeded.versionId}/preview:retry`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.viewer.cookieHeaders),
        body: '{}',
      },
    );
    expect(f7Retry.status).toBe(403);
    expect(ocrRetry.status).toBe(403);
    expect(previewRetry.status).toBe(403);
    const expected = normalizeEnvelope(
      (await f7Retry.json()) as Record<string, unknown>,
    );
    expect(
      normalizeEnvelope((await ocrRetry.json()) as Record<string, unknown>),
    ).toEqual(expected);
    expect(
      normalizeEnvelope((await previewRetry.json()) as Record<string, unknown>),
    ).toEqual(expected);
  } finally {
    await h.app.close();
  }
});

test('retry on a non-failed enrichment state is the contract-correct 409 refusal', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedVersion(services, {
      orgId: s.team.id,
      projectId: s.projectId,
      uploaderUserId: s.owner.userId,
      mediaType: DOCX_MEDIA,
      ocrState: 'done',
      previewState: 'ready',
    });
    for (const action of ['ocr:retry', 'preview:retry']) {
      const response = await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}/versions/${seeded.versionId}/${action}`,
        {
          method: 'POST',
          headers: h.jsonHeaders(s.owner.cookieHeaders),
          body: '{}',
        },
      );
      expect(response.status).toBe(409);
      const body = (await response.json()) as Record<string, unknown>;
      expect(JSON.stringify(body)).not.toContain('ocr_state');
      expect(JSON.stringify(body)).not.toContain('preview_state');
    }
  } finally {
    await h.app.close();
  }
});
