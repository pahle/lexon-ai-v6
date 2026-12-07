// F7.1 plan task 9 steps 3-4 — OCR chunk integration proofs. A real version
// goes through the real pipeline (clamd testcontainer, real S3, real
// definers) to ready with its digital page chunked; OCR then runs on the
// scanned pages through the exact pinned toolchain and the integration step
// rebuilds exactly those pages' chunks from the artifact's text layer.
// Assertions per spec §4.3 step 4: OCR chunks carry page anchors and bounding
// boxes, re-running replaces exactly the same rows (count invariant, never
// duplicates), non-OCR'd pages' chunks are untouched, the re-detected
// language updates, and page outcome rows land idempotently.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  revertDocumentOcrIntegration0068ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import { OcrRunner } from '../../src/modules/documents/pipeline/ocr-runner.js';
import { integrateOcrResult } from '../../src/modules/documents/pipeline/ocr-integrate.js';

const execFileAsync = promisify(execFile);
const OCR_DIR = new URL('./ocr/', import.meta.url).pathname;
const DRIVER = new URL('../../ocr-driver/ocr_driver.py', import.meta.url)
  .pathname;
const PLUGIN_DIR = new URL('../../ocr-driver/', import.meta.url).pathname;
const REQUIREMENTS = new URL(
  '../../ocr-driver/requirements.txt',
  import.meta.url,
).pathname;
const INSTALL_TESSDATA = new URL(
  '../../ocr-driver/install_tessdata.py',
  import.meta.url,
).pathname;

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function ensureExactOcrPython(): Promise<string> {
  async function exact(python: string): Promise<boolean> {
    try {
      const probe = await execFileAsync(python, [
        '-c',
        'import ocrmypdf, pikepdf; print(ocrmypdf.__version__, pikepdf.__version__)',
      ]);
      return probe.stdout.trim().startsWith('17.14.2 10.18.3');
    } catch {
      return false;
    }
  }
  const production = '/opt/lexon/ocr-venv/bin/python';
  if (existsSync(production) && (await exact(production))) return production;
  const python = '/tmp/lexon-ocr-test-venv/bin/python';
  if (await exact(python)) return python;
  await rm('/tmp/lexon-ocr-test-venv', { recursive: true, force: true });
  await execFileAsync('python3', ['-m', 'venv', '/tmp/lexon-ocr-test-venv']);
  await execFileAsync(
    '/tmp/lexon-ocr-test-venv/bin/pip',
    ['install', '--require-hashes', '--no-deps', '-r', REQUIREMENTS],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  if (!(await exact(python)))
    throw new Error('Exact OCR test toolchain installation failed');
  return python;
}

async function ensureTessdata(python: string): Promise<string> {
  const directory = '/tmp/lexon-tessdata';
  if (existsSync(join(directory, 'eng.traineddata'))) return directory;
  await execFileAsync(python, [
    INSTALL_TESSDATA,
    '--manifest',
    new URL('../../ocr-driver/tessdata-pins.json', import.meta.url).pathname,
    '--tier',
    'fast',
    '--output',
    directory,
  ]);
  return directory;
}

async function seedVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: { bytes: Uint8Array; mediaType: string },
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
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'OcrChunks',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `ocrchunks-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'OcrChunks team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'ocrchunks-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'OcrChunks matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'chunks.pdf',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id)
       VALUES ($1,$2,$3,1,'chunks.pdf',$4,$5,decode($6,'hex'),'uploaded',$7)`,
      [
        ORG,
        versionId,
        documentId,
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
       VALUES ($1,$2,$3,'chunks.pdf',$4,$5,decode($6,'hex'),'completed',$7,$8,$9)`,
      [
        ORG,
        sessionId,
        fileId,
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

test(
  'migration 0068 rewind and replay restores the OCR integration definers',
  {
    timeout: 240000,
  },
  async ({ services }) => {
    const cloneName = `ocr_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
           ('document_ocr_integrate','document_ocr_chunk_texts')`,
        );
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(2);
      const column = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema='app' AND table_name='document_chunks'
         AND column_name='page_no'`,
      );
      expect(column.rows[0]?.count).toBe(1);

      await revertDocumentOcrIntegration0068ForUpgradeTest(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(0);
      const columnAfter = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema='app' AND table_name='document_chunks'
         AND column_name='page_no'`,
      );
      expect(columnAfter.rows[0]?.count).toBe(0);

      await migrateDatabase(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(2);
    } finally {
      await dropDatabase(adminUrl.toString(), cloneName).catch(() => undefined);
    }
  },
);

test(
  'OCR chunk integration — positioned chunks, idempotent replacement, language re-detection',
  {
    timeout: 600000,
  },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    const fixtureDir = await mkdtemp(join(tmpdir(), 'lexon-ocr-t9chunks-'));
    await execFileAsync(
      python,
      [join(OCR_DIR, 'fixture_factory.py'), fixtureDir],
      { timeout: 120000 },
    );
    const chunksPdf = new Uint8Array(
      await readFile(join(fixtureDir, 'chunks.pdf')),
    );

    const pools = createPlatformPools(services);
    const images = readContainerImages(
      new URL('../../../config/container-images.env', import.meta.url).pathname,
    );
    const fixture = readFileSync(
      new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
    );
    const clamd = await new GenericContainer(images.clamav)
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
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const processor = new DocumentProcessor({
        database: db,
        storage,
        encrypted,
        scanPort: new ClamdClient({
          host: clamd.getHost(),
          port: clamd.getMappedPort(3310),
        }),
        keys,
      });

      // The real pipeline to ready: page 1 (digital Indonesian) chunks, pages
      // 2-3 are scans with no extractable text.
      const seeded = await seedVersion(pools, {
        bytes: chunksPdf,
        mediaType: 'application/pdf',
      });
      await storage.put(seeded.quarantineKey, chunksPdf);
      const processed = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: ORG, userId: USER },
        payload: { documentVersionId: seeded.versionId },
      });
      expect(processed).toBe('complete');
      const versionRow = await pools.migrator.query(
        `SELECT status, language, page_count FROM app.document_versions
       WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(versionRow.rows[0]?.status).toBe('ready');
      const pipelineLanguage = versionRow.rows[0]?.language as string;

      const pipelineChunks = await pools.migrator.query(
        `SELECT chunk_index, text, anchor, page_no FROM app.document_chunks
       WHERE org_id=$1 AND document_version_id=$2 ORDER BY chunk_index`,
        [ORG, seeded.versionId],
      );
      expect(pipelineChunks.rows.length).toBeGreaterThan(0);
      for (const row of pipelineChunks.rows) expect(row.page_no).toBeNull();

      // OCR pages 2-3 through the exact toolchain on the original plaintext.
      const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot,
        timeoutMs: 240000,
        jobs: 2,
        tesseractTimeoutSec: 60,
        skipBigMp: 50,
        env: {
          TESSDATA_PREFIX: tessdata,
          PYTHONPATH: PLUGIN_DIR,
          PATH: process.env.PATH ?? '',
        },
      });
      let artifact: Uint8Array | null = null;
      const ocrResult = await runner.run({
        plaintext: chunksPdf,
        pages: [2, 3],
        sink: {
          storeArtifact: (bytes) => {
            artifact = bytes;
            return Promise.resolve();
          },
        },
      });
      expect(ocrResult.outcome).toBe('success');
      if (ocrResult.outcome !== 'success') throw new Error('unreachable');
      expect(artifact).not.toBeNull();

      const integrate = () =>
        integrateOcrResult(
          { database: db },
          {
            orgId: ORG,
            versionId: seeded.versionId,
            artifact: artifact!,
            pages: ocrResult.pages.map((page) => ({
              page: page.page,
              outcome: page.outcome,
              confidence: page.confidence,
            })),
            artifactObjectId: null,
          },
        );

      const first = await integrate();
      expect(first.integrated).toBe(true);
      expect(first.chunksWritten).toBeGreaterThan(0);
      expect(first.language).toBe('eng');

      // Version language re-detected: the pipeline saw Indonesian digital prose
      // (unknown); the OCR'd English scan text flips the combined corpus.
      const afterFirst = await pools.migrator.query(
        `SELECT language FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(afterFirst.rows[0]?.language).toBe('eng');
      expect(pipelineLanguage).not.toBe('eng');

      // Chunks: OCR'd pages carry page_no, page anchors, and bounding boxes;
      // the pipeline chunks of page 1 are untouched.
      const afterChunks = await pools.migrator.query(
        `SELECT chunk_index, text, anchor, page_no FROM app.document_chunks
       WHERE org_id=$1 AND document_version_id=$2 ORDER BY chunk_index`,
        [ORG, seeded.versionId],
      );
      const ocrChunks = afterChunks.rows.filter((row) => row.page_no !== null);
      const untouched = afterChunks.rows.filter((row) => row.page_no === null);
      expect(ocrChunks.length).toBe(first.chunksWritten);
      expect(untouched.length).toBe(pipelineChunks.rows.length);
      expect(untouched.map((row) => row.text)).toEqual(
        pipelineChunks.rows.map((row) => row.text),
      );
      for (const row of ocrChunks) {
        expect([2, 3]).toContain(row.page_no);
        const anchor = row.anchor as {
          pageStart: number | null;
          pageEnd: number | null;
          bbox: { x: number; width: number } | null;
        };
        expect(anchor.pageStart).toBe(row.page_no);
        expect(anchor.pageEnd).toBe(row.page_no);
        expect(anchor.bbox).not.toBeNull();
        expect(anchor.bbox!.width).toBeGreaterThan(0);
      }
      // The recognized scan content is in the chunks (fixture-facts lines).
      const ocrText = ocrChunks.map((row) => row.text).join(' ');
      expect(ocrText).toContain('REPUBLIK');
      expect(ocrText).toContain('UNDANG');

      // Page rows: outcomes for exactly the selected pages, idempotent.
      const pageRows = await pools.migrator.query(
        `SELECT page_no, outcome, confidence FROM app.document_version_ocr_pages
       WHERE org_id=$1 AND version_id=$2 ORDER BY page_no`,
        [ORG, seeded.versionId],
      );
      expect(pageRows.rows.map((row) => row.page_no)).toEqual([2, 3]);
      for (const row of pageRows.rows) expect(row.outcome).toBe('text');

      // Re-run: exactly the same rows replace — count invariant, no duplicates,
      // pipeline chunks still untouched.
      const second = await integrate();
      expect(second.integrated).toBe(true);
      expect(second.chunksWritten).toBe(first.chunksWritten);
      const afterSecond = await pools.migrator.query(
        `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE page_no IS NOT NULL)::int AS ocr
       FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2`,
        [ORG, seeded.versionId],
      );
      expect(afterSecond.rows[0]?.total).toBe(afterChunks.rows.length);
      expect(afterSecond.rows[0]?.ocr).toBe(first.chunksWritten);
      const pageRowsAfter = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_version_ocr_pages
       WHERE org_id=$1 AND version_id=$2`,
        [ORG, seeded.versionId],
      );
      expect(pageRowsAfter.rows[0]?.count).toBe(2);
    } finally {
      await clamd.stop().catch(() => undefined);
      await db.close().catch(() => undefined);
      await rm(fixtureDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  },
);
