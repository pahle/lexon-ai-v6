// F7.1 plan task 11 — DOCX preview: rendition job, states, retry. The
// trigger (pipeline completion writes exactly one preview outbox row
// atomically for DOCX only), the state machine (not_needed/preparing/ready/
//unavailable), the encrypted per-version rendition object, the failure
// classification (busy waits, everything else is terminal with a fixed
// reason), the editor-retry requeue generation, the deletion boundaries,
// decision 13 (rendition bytes are never re-extracted for text), and the
// document-worker composition proof on the doc-convert lane.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { zipSync, strToU8 } from 'fflate';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  revertDocumentPreview0070ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  TenantDatabase,
  OutboxRepository,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import { extractPdfContent } from '../../src/modules/documents/pipeline/extract-stage.js';
import {
  LibreOfficeClient,
  LibreOfficeUnavailableError,
  type LibreOfficeConversionPort,
} from '../../src/modules/documents/pipeline/libreoffice-client.js';
import { PreviewProcessor } from '../../src/modules/documents/preview-processor.js';
import {
  documentPreviewJobId,
  documentPreviewRetryJobId,
} from '../../src/infrastructure/db/index.js';
import type { JobEnvelope } from '../../src/infrastructure/db/index.js';
import { QueueProducer } from '../../src/infrastructure/queue/index.js';
import { createRuntimeContext } from '../../src/bootstrap/context.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { runtimeEnvironment } from '../setup/runtime-environment.js';

const execFileAsync = promisify(execFile);

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DOCX_MEDIA =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FIXTURE_TEXT = 'Lexon preview rendition proof sentence';

// Migration rewind/replay comes FIRST in file order — CREATE DATABASE
// TEMPLATE fails while connections are open on the template, and the
// pool-heavy tests below hold theirs.
test(
  'migration 0070 rewind and replay restores the preview definers',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `pv70_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      const probe = async (url: string) =>
        createPlatformPools({ ...services, migratorUrl: url }).migrator.query(
          `SELECT count(*)::int AS count FROM pg_proc p
         JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname='ops' AND p.proname IN
           ('document_preview_mark_preparing','document_preview_facts','document_preview_finish','document_preview_requeue')`,
        );
      const column = async (url: string) =>
        createPlatformPools({ ...services, migratorUrl: url }).migrator.query(
          `SELECT count(*)::int AS count FROM information_schema.columns
           WHERE table_schema='app' AND table_name='document_versions'
             AND column_name='preview_attempts'`,
        );
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(4);
      expect((await column(migratorUrl)).rows[0]?.count).toBe(1);

      await revertDocumentPreview0070ForUpgradeTest(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(0);
      expect((await column(migratorUrl)).rows[0]?.count).toBe(0);
      const rewound = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT max(created_at)::text AS tip FROM drizzle.__drizzle_migrations`,
      );
      expect(Number(rewound.rows[0]?.tip)).toBeLessThan(1793808000070);

      await migrateDatabase(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(4);
      expect((await column(migratorUrl)).rows[0]?.count).toBe(1);
      const replayed = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT max(created_at)::text AS tip FROM drizzle.__drizzle_migrations`,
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
      expect(replayed.rows[0]?.tip).toBe(String(newestJournalWhen));
    } finally {
      await dropDatabase(adminUrl.toString(), cloneName).catch(() => undefined);
    }
  },
);

function xmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Minimal but structurally valid DOCX — the same shape the task-7 sandbox
 * smoke converts, valid through the pipeline's OOXML boundary checks and the
 * F7 paragraph extractor. */
function makeDocx(paragraphs: readonly string[]): Uint8Array {
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t>${xmlEscape(text)}</w:t></w:r></w:p>`)
    .join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(documentXml),
    },
    { level: 6 },
  );
}

/** Emit a minimal but structurally valid one-page PDF — correct xref offsets
 * included, since strict parsers reject guessed tables. */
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

const PNG_30 =
  'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAYCAIAAABiC9roAAAAM0lEQVR4nGO8IyLHQBvARCNzGUaNxgCjYY0GRgMEDYwGCBoYDRA0MBogaGA0QNAADQMEANPhAT4/1uiDAAAAAElFTkSuQmCC';

function previewEnvelope(versionId: string, orgId: string = ORG): JobEnvelope {
  return {
    outboxId: documentPreviewJobId(versionId),
    type: 'document.preview.v1',
    ctx: { orgId },
    payload: { documentVersionId: versionId },
  };
}

async function seedOrg(
  pools: ReturnType<typeof createPlatformPools>,
  orgId: string = ORG,
  projectId: string = PROJECT,
): Promise<void> {
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'PreviewJob',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `previewjob-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'PreviewJob team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [orgId, 'previewjob-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [orgId, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'PreviewJob matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [orgId, projectId, USER],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Seed a version already at ready — the post-pipeline state a preview job
 * expects — with the original object key recorded exactly as activation
 * would have written it. */
async function seedReadyVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    bytes: Uint8Array;
    mediaType?: string;
    previewState?: string;
    lowTextPages?: number[];
  },
  orgId: string = ORG,
  projectId: string = PROJECT,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'memo.docx',1)`,
      [orgId, documentId, projectId, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id,object_key,low_text_pages,preview_state)
       VALUES ($1,$2,$3,1,'memo.docx',$4,$5,decode($6,'hex'),'ready',$7,$8,$9,$10)`,
      [
        orgId,
        versionId,
        documentId,
        input.mediaType ?? DOCX_MEDIA,
        input.bytes.length,
        sha,
        USER,
        `active/${orgId}/${documentId}/${versionId}/original/${versionId}`,
        JSON.stringify(input.lowTextPages ?? []),
        input.previewState ?? 'not_needed',
      ],
    );
    await client.query(
      `UPDATE app.documents SET current_version_id=$3
       WHERE org_id=$1 AND id=$2`,
      [orgId, documentId, versionId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { documentId, versionId };
}

async function seedQuarantined(
  pools: ReturnType<typeof createPlatformPools>,
  input: { bytes: Uint8Array; mediaType: string; name: string },
): Promise<{ documentId: string; versionId: string; quarantineKey: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const sessionId = randomUUID();
  const fileId = randomUUID();
  const quarantineKey = `quarantine/${ORG}/${sessionId}/${fileId}/${randomUUID()}`;
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,$5,1)`,
      [ORG, documentId, PROJECT, USER, input.name],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id)
       VALUES ($1,$2,$3,1,$4,$5,$6,decode($7,'hex'),'uploaded',$8)`,
      [
        ORG,
        versionId,
        documentId,
        input.name,
        input.mediaType,
        input.bytes.length,
        sha,
        USER,
      ],
    );
    await client.query(
      `INSERT INTO app.document_upload_sessions(org_id,id,project_id,owner_user_id,state,file_count,total_bytes,expires_at)
       VALUES ($1,$2,$3,$4,'completed',1,$5,clock_timestamp()-interval '1 hour')`,
      [ORG, sessionId, PROJECT, USER, input.bytes.length],
    );
    await client.query(
      `INSERT INTO app.document_upload_session_files(
         org_id,session_id,id,declared_name,media_type,size_bytes,sha256,state,
         quarantine_object_key,resulting_document_id,resulting_version_id)
       VALUES ($1,$2,$3,$4,$5,$6,decode($7,'hex'),'completed',$8,$9,$10)`,
      [
        ORG,
        sessionId,
        fileId,
        input.name,
        input.mediaType,
        input.bytes.length,
        sha,
        quarantineKey,
        documentId,
        versionId,
      ],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { documentId, versionId, quarantineKey };
}

function testKeys() {
  return createOrganizationKeyProvider({
    activeKekKid: 'test-kek',
    resolveKek: () => new Uint8Array(32).fill(7),
  });
}

async function writeOriginal(
  db: TenantDatabase,
  encrypted: EncryptedObjectStorage,
  keys: ReturnType<typeof testKeys>,
  input: {
    documentId: string;
    versionId: string;
    bytes: Uint8Array;
  },
  orgId: string = ORG,
): Promise<string> {
  const key = `active/${orgId}/${input.documentId}/${input.versionId}/original/${input.versionId}`;
  await db.withTenant({ orgId }, async (tx) => {
    const dek = await keys.getOrCreateDek(tx, orgId);
    await encrypted.writeActive({
      key,
      orgId,
      objectId: input.versionId,
      dekId: dek.dekId,
      dek: dek.dek,
      plaintext: input.bytes,
      plaintextLength: input.bytes.length,
    });
  });
  return key;
}

// The sandbox image is built once per file through the docker CLI with a
// stable tag and shared across the tests that need it: the testcontainers
// builder re-tags per invocation and its exists-check does not survive a
// build→start→stop→build sequence inside one file, while the image content
// is identical for every consumer. BuildKit is the default docker builder
// on the pinned toolchain, so the Dockerfile's cache mounts work as written.
let sandboxImageBuild: Promise<string> | undefined;
function sandboxImage(): Promise<string> {
  sandboxImageBuild ??= (async () => {
    const images = readContainerImages(
      new URL('../../../config/container-images.env', import.meta.url).pathname,
    );
    const context = new URL(
      '../../../infra/libreoffice-sandbox',
      import.meta.url,
    ).pathname;
    const tag = 'lexon-t11-preview-sandbox:latest';
    await execFileAsync('docker', [
      'build',
      '--build-arg',
      `DEBIAN_IMAGE=${images.debian}`,
      '--tag',
      tag,
      '--file',
      join(context, 'Dockerfile'),
      context,
    ]);
    return tag;
  })();
  return sandboxImageBuild;
}

async function startSandbox(killTimeoutMs: number) {
  const image = await sandboxImage();
  return new GenericContainer(image)
    .withEnvironment({
      SANDBOX_KILL_TIMEOUT_MS: String(killTimeoutMs),
      SANDBOX_QUEUE_TIMEOUT_MS: '250',
      SANDBOX_MAX_CONCURRENCY: '1',
    })
    .withExposedPorts(8080)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(300000)
    .start();
}

async function startClamd() {
  const images = readContainerImages(
    new URL('../../../config/container-images.env', import.meta.url).pathname,
  );
  const fixture = readFileSync(
    new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
  );
  return new GenericContainer(images.clamav)
    .withCommand(['--foreground'])
    .withEnvironment({
      CLAMD_CONF_TCPAddr: '0.0.0.0',
      CLAMD_CONF_DatabaseDirectory: '/fixture-db',
    })
    .withCopyContentToContainer([
      { content: fixture, target: '/fixture-db/eicar.hdb', mode: 0o644 },
    ])
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120000)
    .start();
}

test(
  'pipeline completion enqueues exactly one document.preview.v1 for DOCX atomically; PDF and PNG never enqueue',
  { timeout: 600000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const clamd = await startClamd();
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const outbox = new OutboxRepository(db);
      const scanPort = new ClamdClient({
        host: clamd.getHost(),
        port: clamd.getMappedPort(3310),
      });
      const buildProcessor = () =>
        new DocumentProcessor({
          database: db,
          storage,
          encrypted,
          scanPort,
          keys,
          outbox,
          ocrPageCap: 500,
          // The PNG negative converts through a double — the trigger rule
          // keys on the version media type, not on converter output, and the
          // conversion toolchain itself is task 6/7 evidence.
          imageConverter: {
            convertImageToPdf: async (input: { defaultDpi: number }) => ({
              bytes: minimalPdf(),
              dpiFallbackUsed: true,
              dpiDefault: input.defaultDpi,
              frames: 1,
            }),
          },
        });
      const runPipeline = async (seeded: {
        versionId: string;
        quarantineKey: string;
      }) => {
        const job: JobEnvelope = {
          outboxId: randomUUID(),
          type: 'document.process.v1',
          ctx: { orgId: ORG, userId: USER },
          payload: { documentVersionId: seeded.versionId },
        };
        return buildProcessor().execute(job);
      };

      // --- DOCX: the positive trigger case.
      const docxBytes = makeDocx([FIXTURE_TEXT, 'Second memo paragraph']);
      const docx = await seedQuarantined(pools, {
        bytes: docxBytes,
        mediaType: DOCX_MEDIA,
        name: 'memo.docx',
      });
      await storage.put(docx.quarantineKey, Buffer.from(docxBytes));
      expect(await runPipeline(docx)).toBe('complete');
      const docxRow = await pools.migrator.query(
        `SELECT status, preview_state FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, docx.versionId],
      );
      expect(docxRow.rows[0]?.status).toBe('ready');
      expect(docxRow.rows[0]?.preview_state).toBe('preparing');
      const docxJobs = await pools.migrator.query(
        `SELECT id, type, queue_name, payload FROM ops.outbox
         WHERE org_id=$1 AND type='document.preview.v1'`,
        [ORG],
      );
      expect(docxJobs.rows.length).toBe(1);
      expect(docxJobs.rows[0]?.queue_name).toBe('doc-convert');
      expect(docxJobs.rows[0]?.id).toBe(documentPreviewJobId(docx.versionId));
      expect(docxJobs.rows[0]?.payload).toEqual({
        documentVersionId: docx.versionId,
      });

      // --- PDF: never a preview candidate (the viewer reads it directly).
      const pdfBytes = minimalPdf();
      const pdf = await seedQuarantined(pools, {
        bytes: pdfBytes,
        mediaType: 'application/pdf',
        name: 'scan.pdf',
      });
      await storage.put(pdf.quarantineKey, Buffer.from(pdfBytes));
      expect(await runPipeline(pdf)).toBe('complete');
      const pdfRow = await pools.migrator.query(
        `SELECT status, preview_state FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, pdf.versionId],
      );
      expect(pdfRow.rows[0]?.status).toBe('ready');
      expect(pdfRow.rows[0]?.preview_state).toBe('not_needed');

      // --- PNG: the converted PDF is the reading copy; no rendition either.
      const pngBytes = new Uint8Array(Buffer.from(PNG_30, 'base64'));
      const png = await seedQuarantined(pools, {
        bytes: pngBytes,
        mediaType: 'image/png',
        name: 'photo.png',
      });
      await storage.put(png.quarantineKey, Buffer.from(pngBytes));
      expect(await runPipeline(png)).toBe('complete');
      const pngRow = await pools.migrator.query(
        `SELECT status, preview_state FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, png.versionId],
      );
      expect(pngRow.rows[0]?.status).toBe('ready');
      expect(pngRow.rows[0]?.preview_state).toBe('not_needed');

      // Exactly one preview job exists across all three completions.
      const allJobs = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM ops.outbox
         WHERE org_id=$1 AND type='document.preview.v1'`,
        [ORG],
      );
      expect(allJobs.rows[0]?.count).toBe(1);
    } finally {
      await db.close();
      await clamd.stop();
      pools.close();
    }
  },
);

test(
  'preview job end-to-end: preparing → ready, rendition stored encrypted per version, bytes never re-extracted (decision 13)',
  { timeout: 600000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const sandbox = await startSandbox(8000);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const docxBytes = makeDocx([FIXTURE_TEXT, 'A second memo paragraph']);
      const seeded = await seedReadyVersion(pools, {
        bytes: docxBytes,
        previewState: 'preparing',
      });
      const originalKey = await writeOriginal(db, encrypted, keys, {
        documentId: seeded.documentId,
        versionId: seeded.versionId,
        bytes: docxBytes,
      });
      void originalKey;
      // The F7 pipeline extraction state for a DOCX: paragraphs chunked with
      // page-less anchors, no page count, no low-text pages. Seed one chunk
      // exactly as the pipeline would have written it so decision 13 is
      // proven against real pre-existing chunks.
      await pools.migrator.query(
        `INSERT INTO app.document_chunks(org_id,document_version_id,chunk_index,text,search_vector,anchor)
         VALUES ($1,$2,0,$3,to_tsvector('english',$3),$4)`,
        [
          ORG,
          seeded.versionId,
          FIXTURE_TEXT,
          JSON.stringify({ paragraphIndex: 0, start: 0, end: 10 }),
        ],
      );
      const before = await pools.migrator.query(
        `SELECT count(*)::int AS chunks,
                count(*) FILTER (WHERE (anchor->>'page') IS NOT NULL)::int AS page_chunks
           FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2`,
        [ORG, seeded.versionId],
      );

      const processor = new PreviewProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        conversion: new LibreOfficeClient({
          host: sandbox.getHost(),
          port: sandbox.getMappedPort(8080),
          killTimeoutMs: 8000,
          clientTimeoutMs: 38000,
        }),
      });
      expect(await processor.execute(previewEnvelope(seeded.versionId))).toBe(
        'complete',
      );

      const row = await pools.migrator.query(
        `SELECT preview_state, preview_failure_reason, preview_rendition_object_id
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.preview_state).toBe('ready');
      expect(row.rows[0]?.preview_failure_reason).toBeNull();
      const renditionObjectId = row.rows[0]?.preview_rendition_object_id;
      expect(typeof renditionObjectId).toBe('string');

      // The rendition object lives under the version's own kind prefix and
      // is ciphertext at rest — never the plaintext PDF.
      const renditionKey = `active/${ORG}/${seeded.documentId}/${seeded.versionId}/preview-rendition/${renditionObjectId}`;
      const raw = await storage.get(renditionKey);
      expect(raw.length).toBeGreaterThan(0);
      expect(Buffer.from(raw.subarray(0, 5)).toString('latin1')).not.toBe(
        '%PDF-',
      );
      // Decrypts back through the F7 active-object path byte-for-byte, and
      // the plaintext is a real PDF rendering of the DOCX — the fixture
      // sentence is extractable, proving the sandbox conversion ran.
      const decrypted = await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        return encrypted.readActive({
          key: renditionKey,
          orgId: ORG,
          objectId: renditionObjectId as string,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      });
      expect(Buffer.from(decrypted.subarray(0, 5)).toString('latin1')).toBe(
        '%PDF-',
      );
      const extraction = await extractPdfContent(decrypted.slice());
      const renditionText = extraction.pages
        .flatMap((page) => page.items.map((item) => item.str))
        .join(' ');
      expect(renditionText).toContain('Lexon preview rendition proof');

      // Decision 13: nothing about the version's extraction truth moved —
      // the rendition is a viewing copy only. Chunk rows are exactly what
      // they were before the job (no new chunks, no page-bearing anchors),
      // and the version still carries no page count or low-text pages.
      const after = await pools.migrator.query(
        `SELECT count(*)::int AS chunks,
                count(*) FILTER (WHERE (anchor->>'page') IS NOT NULL)::int AS page_chunks
           FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2`,
        [ORG, seeded.versionId],
      );
      expect(after.rows[0]?.chunks).toBe(before.rows[0]?.chunks);
      expect(after.rows[0]?.page_chunks).toBe(0);
      const versionTruth = await pools.migrator.query(
        `SELECT page_count, low_text_pages FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(versionTruth.rows[0]?.page_count).toBeNull();
      expect(versionTruth.rows[0]?.low_text_pages).toEqual([]);
    } finally {
      await db.close();
      await sandbox.stop();
      pools.close();
    }
  },
);

test(
  'failure classification: conversion failure, kill timeout, and transport are terminal unavailable with fixed reasons; busy waits in preparing',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const docxBytes = makeDocx([FIXTURE_TEXT]);

      const build = (conversion: LibreOfficeConversionPort) =>
        new PreviewProcessor({
          database: db,
          storage,
          encrypted,
          keys,
          conversion,
        });
      const stateOf = async (versionId: string) =>
        (
          await pools.migrator.query(
            `SELECT preview_state, preview_failure_reason, preview_rendition_object_id
               FROM app.document_versions WHERE org_id=$1 AND id=$2`,
            [ORG, versionId],
          )
        ).rows[0]!;
      const seedWithObject = async () => {
        const seeded = await seedReadyVersion(pools, {
          bytes: docxBytes,
          previewState: 'preparing',
        });
        await writeOriginal(db, encrypted, keys, {
          documentId: seeded.documentId,
          versionId: seeded.versionId,
          bytes: docxBytes,
        });
        return seeded;
      };

      // --- conversion_failed: terminal after exactly one conversion — the
      // same bytes would fail the same way and the document is fully
      // readable without the rendition, so no automatic retry exists.
      let failedCalls = 0;
      const failedSeed = await seedWithObject();
      expect(
        await build({
          convertToPdf: async () => {
            failedCalls += 1;
            return { status: 'conversion_failed' };
          },
        }).execute(previewEnvelope(failedSeed.versionId)),
      ).toBe('complete');
      expect(failedCalls).toBe(1);
      expect((await stateOf(failedSeed.versionId)).preview_state).toBe(
        'unavailable',
      );
      expect((await stateOf(failedSeed.versionId)).preview_failure_reason).toBe(
        'conversion_failed',
      );
      expect(
        (await stateOf(failedSeed.versionId)).preview_rendition_object_id,
      ).toBeNull();

      // --- timeout: the killed conversion is terminal with its own reason.
      const timeoutSeed = await seedWithObject();
      expect(
        await build({
          convertToPdf: async () => ({ status: 'timeout' }),
        }).execute(previewEnvelope(timeoutSeed.versionId)),
      ).toBe('complete');
      expect((await stateOf(timeoutSeed.versionId)).preview_state).toBe(
        'unavailable',
      );
      expect(
        (await stateOf(timeoutSeed.versionId)).preview_failure_reason,
      ).toBe('conversion_timeout');

      // --- transport/protocol failure: the sandbox never answered.
      const transportSeed = await seedWithObject();
      expect(
        await build({
          convertToPdf: async () => {
            throw new LibreOfficeUnavailableError();
          },
        }).execute(previewEnvelope(transportSeed.versionId)),
      ).toBe('complete');
      expect((await stateOf(transportSeed.versionId)).preview_state).toBe(
        'unavailable',
      );
      expect(
        (await stateOf(transportSeed.versionId)).preview_failure_reason,
      ).toBe('conversion_unavailable');

      // --- busy: not a failure at all. The job re-enters pending with no
      // worker slot held, the state stays preparing, no reason is recorded,
      // and the next execution proceeds normally.
      const busySeed = await seedWithObject();
      const busyOutcome = await build({
        convertToPdf: async () => ({ status: 'busy' }),
      }).execute(previewEnvelope(busySeed.versionId));
      expect(busyOutcome).toBe('pending');
      expect((await stateOf(busySeed.versionId)).preview_state).toBe(
        'preparing',
      );
      expect(
        (await stateOf(busySeed.versionId)).preview_failure_reason,
      ).toBeNull();
      const pdf = minimalPdf();
      expect(
        await build({
          convertToPdf: async () => ({ status: 'converted', pdf }),
        }).execute(previewEnvelope(busySeed.versionId)),
      ).toBe('complete');
      expect((await stateOf(busySeed.versionId)).preview_state).toBe('ready');

      // --- missing source object: terminal with its fixed reason.
      const missingSeed = await seedReadyVersion(pools, {
        bytes: docxBytes,
        previewState: 'preparing',
      });
      expect(
        await build({
          convertToPdf: async () => ({ status: 'converted', pdf }),
        }).execute(previewEnvelope(missingSeed.versionId)),
      ).toBe('complete');
      expect((await stateOf(missingSeed.versionId)).preview_state).toBe(
        'unavailable',
      );
      expect(
        (await stateOf(missingSeed.versionId)).preview_failure_reason,
      ).toBe('source_missing');
    } finally {
      await db.close();
      pools.close();
    }
  },
);

test(
  'editor retry re-queues: generation-distinct deterministic ids, the rerun converges to ready, double requeue refuses',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const docxBytes = makeDocx([FIXTURE_TEXT]);
      const seeded = await seedReadyVersion(pools, {
        bytes: docxBytes,
        previewState: 'preparing',
      });
      await writeOriginal(db, encrypted, keys, {
        documentId: seeded.documentId,
        versionId: seeded.versionId,
        bytes: docxBytes,
      });
      const build = (conversion: LibreOfficeConversionPort) =>
        new PreviewProcessor({
          database: db,
          storage,
          encrypted,
          keys,
          conversion,
        });

      // Fail the first run terminally.
      expect(
        await build({
          convertToPdf: async () => ({ status: 'conversion_failed' }),
        }).execute(previewEnvelope(seeded.versionId)),
      ).toBe('complete');
      const failedRow = await pools.migrator.query(
        `SELECT preview_state FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(failedRow.rows[0]?.preview_state).toBe('unavailable');

      // Editor requeue: unavailable → preparing, generation 1. The retry job
      // id is deterministic per generation, distinct from the initial id and
      // across generations.
      const requeue = await db.withTenant({ orgId: ORG }, async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query(
          'SELECT ops.document_preview_requeue($1,$2) AS r',
          [ORG, seeded.versionId],
        );
        return (result.rows[0] as { r: unknown } | undefined)?.r as {
          requeued: boolean;
          generation: number;
        };
      });
      expect(requeue).toMatchObject({ requeued: true, generation: 1 });
      const retryId = documentPreviewRetryJobId(seeded.versionId, 1);
      expect(retryId).not.toBe(documentPreviewJobId(seeded.versionId));
      expect(retryId).toBe(documentPreviewRetryJobId(seeded.versionId, 1));
      expect(retryId).not.toBe(documentPreviewRetryJobId(seeded.versionId, 2));

      // A second requeue while preparing refuses — the double-click converges
      // without a second outbox row.
      const second = await db.withTenant({ orgId: ORG }, async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query(
          'SELECT ops.document_preview_requeue($1,$2) AS r',
          [ORG, seeded.versionId],
        );
        return (result.rows[0] as { r: unknown } | undefined)?.r as {
          requeued: boolean;
        };
      });
      expect(second.requeued).toBe(false);

      // The retried run converges to ready with a fresh rendition.
      const pdf = minimalPdf();
      expect(
        await build({
          convertToPdf: async () => ({ status: 'converted', pdf }),
        }).execute({
          ...previewEnvelope(seeded.versionId),
          outboxId: retryId,
        }),
      ).toBe('complete');
      const row = await pools.migrator.query(
        `SELECT preview_state, preview_failure_reason, preview_rendition_object_id
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.preview_state).toBe('ready');
      expect(row.rows[0]?.preview_failure_reason).toBeNull();
      expect(typeof row.rows[0]?.preview_rendition_object_id).toBe('string');
    } finally {
      await db.close();
      pools.close();
    }
  },
);

test(
  'deletion stops the job at the boundary — before conversion and before the finish write',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const docxBytes = makeDocx([FIXTURE_TEXT]);

      // --- deleted before the job starts: the conversion port is never
      // consulted and the state machine never moves.
      let conversions = 0;
      const earlySeed = await seedReadyVersion(pools, {
        bytes: docxBytes,
        previewState: 'preparing',
      });
      await writeOriginal(db, encrypted, keys, {
        documentId: earlySeed.documentId,
        versionId: earlySeed.versionId,
        bytes: docxBytes,
      });
      await pools.migrator.query(
        `UPDATE app.documents SET deleted_at=clock_timestamp()
         WHERE org_id=$1 AND id=$2`,
        [ORG, earlySeed.documentId],
      );
      const earlyProcessor = new PreviewProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        conversion: {
          convertToPdf: async () => {
            conversions += 1;
            return { status: 'converted', pdf: minimalPdf() };
          },
        },
      });
      expect(
        await earlyProcessor.execute(previewEnvelope(earlySeed.versionId)),
      ).toBe('complete');
      expect(conversions).toBe(0);
      const earlyRow = await pools.migrator.query(
        `SELECT preview_state, preview_rendition_object_id FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, earlySeed.versionId],
      );
      expect(earlyRow.rows[0]?.preview_state).toBe('preparing');
      expect(earlyRow.rows[0]?.preview_rendition_object_id).toBeNull();

      // --- deleted mid-conversion: the conversion finishes but nothing is
      // stored and no terminal state is written.
      const lateSeed = await seedReadyVersion(pools, {
        bytes: docxBytes,
        previewState: 'preparing',
      });
      await writeOriginal(db, encrypted, keys, {
        documentId: lateSeed.documentId,
        versionId: lateSeed.versionId,
        bytes: docxBytes,
      });
      let releaseConversion!: () => void;
      const conversionGate = new Promise<void>((resolve) => {
        releaseConversion = resolve;
      });
      const lateProcessor = new PreviewProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        conversion: {
          convertToPdf: async () => {
            await conversionGate;
            return { status: 'converted', pdf: minimalPdf() };
          },
        },
      });
      const execution = lateProcessor.execute(
        previewEnvelope(lateSeed.versionId),
      );
      await new Promise((done) => setTimeout(done, 300));
      await pools.migrator.query(
        `UPDATE app.documents SET deleted_at=clock_timestamp()
         WHERE org_id=$1 AND id=$2`,
        [ORG, lateSeed.documentId],
      );
      releaseConversion();
      expect(await execution).toBe('complete');
      const lateRow = await pools.migrator.query(
        `SELECT preview_state, preview_rendition_object_id FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, lateSeed.versionId],
      );
      expect(lateRow.rows[0]?.preview_state).toBe('preparing');
      expect(lateRow.rows[0]?.preview_rendition_object_id).toBeNull();
    } finally {
      await db.close();
      pools.close();
    }
  },
);

test(
  'a non-DOCX version never converts even when seeded into preparing',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    try {
      await seedOrg(pools);
      const keys = testKeys();
      const encrypted = new EncryptedObjectStorage(storage);
      const pdfBytes = minimalPdf();
      const seeded = await seedReadyVersion(pools, {
        bytes: pdfBytes,
        mediaType: 'application/pdf',
        previewState: 'preparing',
      });
      await writeOriginal(db, encrypted, keys, {
        documentId: seeded.documentId,
        versionId: seeded.versionId,
        bytes: pdfBytes,
      });
      let conversions = 0;
      const processor = new PreviewProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        conversion: {
          convertToPdf: async () => {
            conversions += 1;
            return { status: 'converted', pdf: minimalPdf() };
          },
        },
      });
      expect(await processor.execute(previewEnvelope(seeded.versionId))).toBe(
        'complete',
      );
      expect(conversions).toBe(0);
      const row = await pools.migrator.query(
        `SELECT preview_state, preview_rendition_object_id FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.preview_rendition_object_id).toBeNull();
    } finally {
      await db.close();
      pools.close();
    }
  },
);

test(
  'the document-worker runtime consumes document.preview.v1 on doc-convert end-to-end',
  { timeout: 600000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const sandbox = await startSandbox(8000);
    const directory = await mkdtemp(join(tmpdir(), 'lexon-t11-worker-'));
    const env = runtimeEnvironment(services, join(directory, 'health.json'));
    env.LIBREOFFICE_SANDBOX_HOST = sandbox.getHost();
    env.LIBREOFFICE_SANDBOX_PORT = String(sandbox.getMappedPort(8080));
    const app = await createRuntimeContext(
      'document-worker',
      loadRuntimeConfig('document-worker', env),
    );
    const producer = new QueueProducer({
      url: services.valkey.queueUrl,
      prefix: services.queuePrefix,
    });
    try {
      // A dedicated org: the worker runtime derives its keys from the fixed
      // harness KEK, so the org's DEK must be created under that key — the
      // direct-processor tests above share the other fixture org's DEK under
      // their own test key, and a DEK row is created once per org.
      const runtimeOrg = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const runtimeProject = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      await seedOrg(pools, runtimeOrg, runtimeProject);
      const docxBytes = makeDocx([FIXTURE_TEXT]);
      const seeded = await seedReadyVersion(
        pools,
        {
          bytes: docxBytes,
          previewState: 'preparing',
        },
        runtimeOrg,
        runtimeProject,
      );
      const db = new TenantDatabase({
        appUrl: services.appUrl,
        poolMax: 2,
        statementTimeoutMs: 10000,
      });
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      try {
        // The original is encrypted through exactly the key material the
        // booted worker is configured with — the fixed test-only harness KEK.
        const runtimeKeys = createOrganizationKeyProvider({
          activeKekKid: 'test-v1',
          resolveKek: () => new Uint8Array(Buffer.alloc(32, 9)),
        });
        const encrypted = new EncryptedObjectStorage(storage);
        await writeOriginal(
          db,
          encrypted,
          runtimeKeys,
          {
            documentId: seeded.documentId,
            versionId: seeded.versionId,
            bytes: docxBytes,
          },
          runtimeOrg,
        );
        await producer.enqueue(previewEnvelope(seeded.versionId, runtimeOrg), {
          queue: 'doc-convert',
          timeoutMs: 2000,
        });
        await expect
          .poll(
            async () =>
              (
                await pools.migrator.query(
                  `SELECT preview_state FROM app.document_versions
                   WHERE org_id=$1 AND id=$2`,
                  [runtimeOrg, seeded.versionId],
                )
              ).rows[0]?.preview_state,
            { timeout: 120000, interval: 1000 },
          )
          .toBe('ready');
        const row = await pools.migrator.query(
          `SELECT preview_rendition_object_id FROM app.document_versions
           WHERE org_id=$1 AND id=$2`,
          [runtimeOrg, seeded.versionId],
        );
        expect(typeof row.rows[0]?.preview_rendition_object_id).toBe('string');
      } finally {
        await db.close();
        await storage.close();
      }
    } finally {
      await producer.close();
      await app.close();
      await sandbox.stop();
      pools.close();
    }
  },
);
