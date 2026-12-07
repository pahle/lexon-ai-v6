// F7.1 plan task 10 steps 6-7-7b — OCR job orchestration proofs. The trigger
// (pipeline completion writes exactly one enrichment outbox row atomically),
// the state machine (queued/waiting_capacity/running/done/done_partial/
// failed), the capacity gate (consume-all-or-nothing, self-resume), the
// 500-page cap, the retry contract (environmental bounded 3, corrupt never,
// editor requeue), the deletion/supersession boundaries, and the invalidation
// throttle as a backend property.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  revertDocumentOcrBatching0072ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  TenantDatabase,
  OutboxRepository,
} from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import { OcrRunner } from '../../src/modules/documents/pipeline/ocr-runner.js';
import {
  OcrProcessor,
  ocrArtifactObjectKey,
  type OcrProcessorRunner,
} from '../../src/modules/documents/ocr-processor.js';
import { OcrAllowance } from '../../src/modules/documents/ocr-allowance.js';
import { OcrProgressThrottle } from '../../src/modules/documents/ocr-progress-throttle.js';
import { documentOcrJobId } from '../../src/infrastructure/db/index.js';
import type { JobEnvelope } from '../../src/infrastructure/db/index.js';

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

// Migration rewind/replay comes FIRST in file order — CREATE DATABASE
// TEMPLATE fails while connections are open on the template, and the
// pool-heavy tests below hold theirs.
test(
  'migration 0072 rewind and replay restores the batched OCR definers newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `ocr72_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
           ('document_ocr_mark_queued','document_ocr_begin','document_ocr_finish','document_ocr_requeue','document_ocr_backfill_scan')`,
        );
      const factsBody = async (url: string) =>
        (
          await createPlatformPools({
            ...services,
            migratorUrl: url,
          }).migrator.query(
            `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
               JOIN pg_namespace n ON n.oid=p.pronamespace
               WHERE n.nspname='ops' AND p.proname='document_ocr_facts'`,
          )
        ).rows[0]?.def as string | undefined;
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(5);
      expect(await factsBody(migratorUrl)).toContain('completedPages');
      const constraint = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname='outbox_queue_name_check'`,
      );
      expect(constraint.rows[0]?.def).toContain('doc-ocr');

      await revertDocumentOcrBatching0072ForUpgradeTest(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(5);
      expect(await factsBody(migratorUrl)).not.toContain('completedPages');
      const reverted = await createPlatformPools({
        ...services,
        migratorUrl,
      }).migrator.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname='outbox_queue_name_check'`,
      );
      expect(reverted.rows[0]?.def).toContain('doc-ocr');

      await migrateDatabase(migratorUrl);
      expect((await probe(migratorUrl)).rows[0]?.count).toBe(5);
      expect(await factsBody(migratorUrl)).toContain('completedPages');
    } finally {
      await dropDatabase(adminUrl.toString(), cloneName).catch(() => undefined);
    }
  },
);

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

async function seedReadyVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    bytes: Uint8Array;
    lowTextPages: number[];
    pageCount: number;
    ocrState?: string;
    suffix?: string;
  },
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const tag = input.suffix ?? randomUUID().slice(0, 8);
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'OcrJob',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `ocrjob-${tag}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'OcrJob team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'ocrjob-' + tag],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'OcrJob matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'ocr.pdf',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id,object_key,page_count,low_text_pages,ocr_state)
       VALUES ($1,$2,$3,1,'ocr.pdf','application/pdf',$4,decode($5,'hex'),'ready',$6,$7,$8,$9,$10)`,
      [
        ORG,
        versionId,
        documentId,
        input.bytes.length,
        sha,
        USER,
        `active/${ORG}/${documentId}/${versionId}/original/${versionId}`,
        input.pageCount,
        JSON.stringify(input.lowTextPages),
        input.ocrState ?? 'not_needed',
      ],
    );
    await client.query(
      `UPDATE app.documents SET current_version_id=$3
       WHERE org_id=$1 AND id=$2`,
      [ORG, documentId, versionId],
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

function ocrEnvelope(versionId: string): JobEnvelope {
  return {
    outboxId: documentOcrJobId(versionId),
    type: 'document.ocr.v1',
    ctx: { orgId: ORG },
    payload: { documentVersionId: versionId },
  };
}

test(
  'pipeline completion enqueues exactly one document.ocr.v1 atomically; clean versions stay not_needed',
  { timeout: 600000 },
  async ({ services }) => {
    const fixtureDir = await mkdtemp(join(tmpdir(), 'lexon-ocr-t10trigger-'));
    const python = await ensureExactOcrPython();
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
      const outbox = new OutboxRepository(db);
      const processor = new DocumentProcessor({
        database: db,
        storage,
        encrypted,
        scanPort: new ClamdClient({
          host: clamd.getHost(),
          port: clamd.getMappedPort(3310),
        }),
        keys,
        outbox,
        ocrPageCap: 500,
      });
      // Seed through the quarantine path like ocr-chunks does, then run the
      // real pipeline — chunks.pdf has scanned pages 2-3, so low_text_pages
      // is non-empty and the trigger must fire exactly once.
      const seeded = await seedQuarantined(pools, {
        bytes: chunksPdf,
        mediaType: 'application/pdf',
      });
      await storage.put(seeded.quarantineKey, Buffer.from(chunksPdf));
      const job: JobEnvelope = {
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: ORG, userId: USER },
        payload: { documentVersionId: seeded.versionId },
      };
      expect(await processor.execute(job)).toBe('complete');

      const versionRow = await pools.migrator.query(
        `SELECT status, ocr_state, ocr_pages_total, ocr_pages_done, ocr_page_limit_total
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(versionRow.rows[0]?.status).toBe('ready');
      expect(versionRow.rows[0]?.ocr_state).toBe('queued');
      // chunks.pdf: two scanned low-text pages — total 2, cap exclusion 0.
      expect(versionRow.rows[0]?.ocr_pages_total).toBe(2);
      expect(versionRow.rows[0]?.ocr_pages_done).toBe(0);
      expect(versionRow.rows[0]?.ocr_page_limit_total).toBe(0);

      const rows = await pools.migrator.query(
        `SELECT id, type, queue_name, payload FROM ops.outbox
         WHERE org_id=$1 AND type='document.ocr.v1'`,
        [ORG],
      );
      expect(rows.rows.length).toBe(1);
      expect(rows.rows[0]?.queue_name).toBe('doc-ocr');
      expect(rows.rows[0]?.id).toBe(documentOcrJobId(seeded.versionId));
      expect(rows.rows[0]?.payload).toEqual({
        documentVersionId: seeded.versionId,
      });
    } finally {
      await db.close();
      await clamd.stop();
      pools.close();
    }
  },
);

async function seedQuarantined(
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
       VALUES ($1,'OcrJob',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `ocrjob-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'OcrJob team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'ocrjob-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'OcrJob matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'ocr.pdf',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id)
       VALUES ($1,$2,$3,1,'ocr.pdf',$4,$5,decode($6,'hex'),'uploaded',$7)`,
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
       VALUES ($1,$2,$3,'ocr.pdf',$4,$5,decode($6,'hex'),'completed',$7,$8,$9)`,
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

test('the progress throttle coalesces rapid reports into a bounded emission count', () => {
  let now = 100000;
  const writes: number[] = [];
  const throttle = new OcrProgressThrottle({
    intervalMs: 2000,
    now: () => now,
    write: (done) => {
      writes.push(done);
      return Promise.resolve();
    },
  });
  // A 500-page OCR emits progress rapidly; with a 2s interval the writes are
  // interval-spaced and every write carries the latest count — the count cap
  // is ceil-driven, never one-write-per-page.
  const total = 40;
  for (let page = 1; page <= total; page++) {
    now += 500; // two pages per second — four reports per interval window
    throttle.report(page);
  }
  expect(writes.length).toBeGreaterThanOrEqual(1);
  expect(writes.length).toBeLessThanOrEqual(Math.ceil((total * 500) / 2000));
  // Coalescing: intermediate values are dropped, the write always carries
  // the newest count at emission time.
  for (let index = 1; index < writes.length; index++)
    expect(writes[index]!).toBeGreaterThan(writes[index - 1]!);
  // The terminal flush always lands the final count exactly once.
  throttle.report(total);
  return throttle.flush().then(() => {
    expect(writes[writes.length - 1]).toBe(total);
    const before = writes.length;
    return throttle.flush().then(() => {
      expect(writes.length).toBe(before);
    });
  });
});

test(
  'OCR job end-to-end: capacity gate, run, integration, terminal done — artifact attaches to its own version',
  { timeout: 600000 },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    const fixtureDir = await mkdtemp(join(tmpdir(), 'lexon-ocr-t10job-'));
    await execFileAsync(
      python,
      [join(OCR_DIR, 'fixture_factory.py'), fixtureDir],
      { timeout: 120000 },
    );
    const chunksPdf = new Uint8Array(
      await readFile(join(fixtureDir, 'chunks.pdf')),
    );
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
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix: `rl:test-ocrjob:${randomUUID()}:`,
      capacityPages: 2000,
      windowSeconds: 3600,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const workdir = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 300000,
        env: {
          TESSDATA_PREFIX: tessdata,
          PYTHONPATH: PLUGIN_DIR,
          PATH: process.env.PATH ?? '',
        },
      });
      const processor = new OcrProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        allowance,
        runner,
        pageCap: 500,
        progressIntervalMs: 500,
      });
      // Seed a ready version whose original object is chunks.pdf, encrypted
      // exactly as the pipeline would have written it.
      const seeded = await seedReadyVersion(pools, {
        bytes: chunksPdf,
        lowTextPages: [2, 3],
        pageCount: 3,
        ocrState: 'queued',
      });
      const key = `active/${ORG}/${seeded.documentId}/${seeded.versionId}/original/${seeded.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key,
          orgId: ORG,
          objectId: seeded.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: chunksPdf,
          plaintextLength: chunksPdf.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=2, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );

      const outcome = await processor.execute(ocrEnvelope(seeded.versionId));
      expect(outcome).toBe('complete');
      const row = await pools.migrator.query(
        `SELECT ocr_state, ocr_pages_done, ocr_pages_total, ocr_attempts, ocr_artifact_object_id, ocr_failure_reason
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.ocr_state).toBe('done');
      expect(row.rows[0]?.ocr_pages_done).toBe(2);
      expect(row.rows[0]?.ocr_pages_total).toBe(2);
      expect(row.rows[0]?.ocr_attempts).toBe(1);
      expect(row.rows[0]?.ocr_failure_reason).toBeNull();
      expect(row.rows[0]?.ocr_artifact_object_id).not.toBeNull();
      // The integration wrote page outcome rows and OCR chunks keyed per page.
      const pages = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_version_ocr_pages
         WHERE org_id=$1 AND version_id=$2`,
        [ORG, seeded.versionId],
      );
      expect(pages.rows[0]?.count).toBe(2);
      const chunks = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_chunks
         WHERE org_id=$1 AND document_version_id=$2 AND page_no IS NOT NULL`,
        [ORG, seeded.versionId],
      );
      expect(chunks.rows[0]?.count).toBeGreaterThanOrEqual(1);
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'batched OCR checkpoints resume after a mid-batch crash without re-OCRing or mutating the original',
  { timeout: 600000 },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    const fixtureDir = await mkdtemp(join(tmpdir(), 'lexon-ocr-t10b-'));
    await execFileAsync(
      python,
      [join(OCR_DIR, 'fixture_factory.py'), fixtureDir],
      { timeout: 120000 },
    );
    const chunksPdf = new Uint8Array(
      await readFile(join(fixtureDir, 'chunks.pdf')),
    );
    const originalSha256 = createHash('sha256').update(chunksPdf).digest('hex');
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
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix: `rl:test-ocrjob:${randomUUID()}:`,
      capacityPages: 2000,
      windowSeconds: 3600,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const workdir = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runnerEnv = {
        TESSDATA_PREFIX: tessdata,
        PYTHONPATH: PLUGIN_DIR,
        PATH: process.env.PATH ?? '',
      };
      const realRunner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 300000,
        env: runnerEnv,
      });
      const crashRunner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 1,
        env: runnerEnv,
      });
      const calls: Array<{ pages: number[]; plaintext: Uint8Array }> = [];
      const runner: OcrProcessorRunner = {
        run: async (input) => {
          // Production streams large sources through writeInput. Capture those
          // bytes once, then hand the real runner a replayable writer so the
          // assertion compares the exact input PDF regardless of transport.
          let plaintext: Uint8Array;
          if (input.writeInput) {
            const capture = join(
              workdir,
              `runner-capture-${calls.length + 1}.pdf`,
            );
            await input.writeInput(capture);
            plaintext = new Uint8Array(await readFile(capture));
            await rm(capture, { force: true });
            const replay = plaintext;
            input.writeInput = async (path) => {
              await writeFile(path, replay, { mode: 0o600 });
            };
          } else {
            plaintext = new Uint8Array(input.plaintext ?? new Uint8Array());
          }
          calls.push({
            pages: [...input.pages],
            plaintext,
          });
          // The second batch really starts and is then killed by the child-process
          // timeout — a crash mid-batch, after batch one's checkpoint commit.
          if (calls.length === 2) return crashRunner.run(input);
          return realRunner.run(input);
        },
      };
      const processor = new OcrProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        allowance,
        runner,
        pageCap: 500,
        batchPages: 1,
        progressIntervalMs: 500,
      });
      const seeded = await seedReadyVersion(pools, {
        bytes: chunksPdf,
        lowTextPages: [2, 3],
        pageCount: 3,
        ocrState: 'queued',
      });
      const originalKey = `active/${ORG}/${seeded.documentId}/${seeded.versionId}/original/${seeded.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key: originalKey,
          orgId: ORG,
          objectId: seeded.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: chunksPdf,
          plaintextLength: chunksPdf.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=2, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );

      await expect(
        processor.execute(ocrEnvelope(seeded.versionId)),
      ).rejects.toThrow('Job execution failed');
      expect(calls.map((call) => call.pages)).toEqual([[2], [3]]);
      const midway = await pools.migrator.query(
        `SELECT ocr_state, ocr_pages_done, ocr_artifact_object_id
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(midway.rows[0]?.ocr_state).toBe('running');
      expect(midway.rows[0]?.ocr_pages_done).toBe(1);
      const firstCheckpointId = midway.rows[0]
        ?.ocr_artifact_object_id as string;
      expect(firstCheckpointId).toMatch(/^[0-9a-f-]{36}$/);
      const midwayPages = await pools.migrator.query(
        `SELECT page_no, outcome FROM app.document_version_ocr_pages
         WHERE org_id=$1 AND version_id=$2 ORDER BY page_no`,
        [ORG, seeded.versionId],
      );
      expect(midwayPages.rows.map((row) => row.page_no)).toEqual([2]);
      const midwayChunks = await pools.migrator.query(
        `SELECT DISTINCT page_no FROM app.document_chunks
         WHERE org_id=$1 AND document_version_id=$2 AND page_no IS NOT NULL`,
        [ORG, seeded.versionId],
      );
      expect(midwayChunks.rows.map((row) => row.page_no)).toEqual([2]);

      const checkpointKey = ocrArtifactObjectKey({
        orgId: ORG,
        documentId: seeded.documentId,
        versionId: seeded.versionId,
        objectId: firstCheckpointId,
      });
      const checkpointPlaintext = await db.withTenant(
        { orgId: ORG },
        async (tx) => {
          const dek = await keys.getOrCreateDek(tx, ORG);
          return encrypted.readActive({
            key: checkpointKey,
            orgId: ORG,
            objectId: firstCheckpointId,
            dekId: dek.dekId,
            dek: dek.dek,
          });
        },
      );

      expect(await processor.execute(ocrEnvelope(seeded.versionId))).toBe(
        'complete',
      );
      expect(calls.map((call) => call.pages)).toEqual([[2], [3], [3]]);
      // Resume input is byte-for-byte the first checkpoint artifact: page 2 was
      // not re-OCRed and the original was not used as the batch-2 input.
      expect(
        Buffer.from(calls[2]!.plaintext).equals(
          Buffer.from(checkpointPlaintext),
        ),
      ).toBe(true);

      const finalRow = await pools.migrator.query(
        `SELECT ocr_state, ocr_pages_done, ocr_pages_total, ocr_artifact_object_id
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(finalRow.rows[0]?.ocr_state).toBe('done');
      expect(finalRow.rows[0]?.ocr_pages_done).toBe(2);
      expect(finalRow.rows[0]?.ocr_pages_total).toBe(2);
      expect(finalRow.rows[0]?.ocr_artifact_object_id).not.toBe(
        firstCheckpointId,
      );
      const finalPages = await pools.migrator.query(
        `SELECT page_no, outcome FROM app.document_version_ocr_pages
         WHERE org_id=$1 AND version_id=$2 ORDER BY page_no`,
        [ORG, seeded.versionId],
      );
      expect(finalPages.rows.map((row) => row.page_no)).toEqual([2, 3]);
      const finalChunks = await pools.migrator.query(
        `SELECT DISTINCT page_no FROM app.document_chunks
         WHERE org_id=$1 AND document_version_id=$2 AND page_no IS NOT NULL
         ORDER BY page_no`,
        [ORG, seeded.versionId],
      );
      expect(finalChunks.rows.map((row) => row.page_no)).toEqual([2, 3]);
      // A running resume does not consume the M6 allowance a second time: the
      // original two-page charge is still the only charge in the window.
      expect(await allowance.consumePages(ORG, 1998)).toEqual({
        consumed: true,
      });
      expect(await allowance.consumePages(ORG, 1)).toMatchObject({
        consumed: false,
      });

      const originalAfter = await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        return encrypted.readActive({
          key: originalKey,
          orgId: ORG,
          objectId: seeded.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      });
      expect(createHash('sha256').update(originalAfter).digest('hex')).toBe(
        originalSha256,
      );
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'capacity gate: insufficient allowance waits consuming nothing, then resumes at full count',
  { timeout: 120000 },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const prefix = `rl:test-ocrjob:${randomUUID()}:`;
    // A short window lets the test watch the bucket free in real time.
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix,
      capacityPages: 10,
      windowSeconds: 4,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const workdir = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 60000,
        env: { PYTHONPATH: PLUGIN_DIR, PATH: process.env.PATH ?? '' },
      });
      const processor = new OcrProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        allowance,
        runner,
        pageCap: 500,
      });
      const bytes = new Uint8Array(100).fill(1);
      const seeded = await seedReadyVersion(pools, {
        bytes,
        lowTextPages: [1, 2, 3, 4],
        pageCount: 4,
        ocrState: 'queued',
      });
      const seedKey = `active/${ORG}/${seeded.documentId}/${seeded.versionId}/original/${seeded.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key: seedKey,
          orgId: ORG,
          objectId: seeded.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: bytes,
          plaintextLength: bytes.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=4, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      // Fill the bucket so only 2 of the needed 4 pages fit.
      expect(await allowance.consumePages(ORG, 8)).toEqual({ consumed: true });
      const first = await processor.execute(ocrEnvelope(seeded.versionId));
      expect(typeof first).toBe('object');
      if (typeof first === 'object') {
        expect(first.kind).toBe('pending');
        expect(first.retryAtMs).toBeGreaterThan(Date.now());
      }
      const waiting = await pools.migrator.query(
        `SELECT ocr_state, ocr_attempts FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(waiting.rows[0]?.ocr_state).toBe('waiting_capacity');
      expect(waiting.rows[0]?.ocr_attempts).toBeNull();
      // NOTHING was consumed for the waiting job: exactly 2 pages remain —
      // proven by consuming them exactly.
      expect(await allowance.consumePages(ORG, 2)).toEqual({ consumed: true });
      expect(await allowance.consumePages(ORG, 1)).toMatchObject({
        consumed: false,
      });
      // The window is short: after it slides, capacity frees and the same job
      // resumes by itself at its full count — the driver then fails fast on
      // the invalid bytes, but the state machine must have left waiting and
      // begun the run exactly once.
      await new Promise((done) => setTimeout(done, 4200));
      const second = await processor.execute(ocrEnvelope(seeded.versionId));
      expect(second).toBe('complete');
      const resumed = await pools.migrator.query(
        `SELECT ocr_state, ocr_attempts FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(resumed.rows[0]?.ocr_attempts).toBe(1);
      expect(['failed', 'running', 'done']).toContain(
        resumed.rows[0]?.ocr_state,
      );
      // The full remaining count (4 pages) was consumed atomically.
      expect(await allowance.consumePages(ORG, 7)).toMatchObject({
        consumed: false,
      });
      expect(await allowance.consumePages(ORG, 6)).toEqual({ consumed: true });
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'the page cap excludes further pages — done_partial records their count and not_read rows',
  { timeout: 600000 },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    const fixtureDir = await mkdtemp(join(tmpdir(), 'lexon-ocr-t10cap-'));
    await execFileAsync(
      python,
      [join(OCR_DIR, 'fixture_factory.py'), fixtureDir],
      { timeout: 120000 },
    );
    const chunksPdf = new Uint8Array(
      await readFile(join(fixtureDir, 'chunks.pdf')),
    );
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
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix: `rl:test-ocrjob:${randomUUID()}:`,
      capacityPages: 2000,
      windowSeconds: 3600,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const workdir = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 300000,
        env: {
          TESSDATA_PREFIX: tessdata,
          PYTHONPATH: PLUGIN_DIR,
          PATH: process.env.PATH ?? '',
        },
      });
      // Cap at one page: of the two low-text pages (2,3) only page 2 is
      // OCRed; page 3 is recorded unread with the exclusion count.
      const processor = new OcrProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        allowance,
        runner,
        pageCap: 1,
      });
      const seeded = await seedReadyVersion(pools, {
        bytes: chunksPdf,
        lowTextPages: [2, 3],
        pageCount: 3,
        ocrState: 'queued',
      });
      const key = `active/${ORG}/${seeded.documentId}/${seeded.versionId}/original/${seeded.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key,
          orgId: ORG,
          objectId: seeded.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: chunksPdf,
          plaintextLength: chunksPdf.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=1, ocr_pages_done=0, ocr_page_limit_total=1
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(await processor.execute(ocrEnvelope(seeded.versionId))).toBe(
        'complete',
      );
      const row = await pools.migrator.query(
        `SELECT ocr_state, ocr_pages_done, ocr_pages_total, ocr_page_limit_total
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.ocr_state).toBe('done_partial');
      expect(row.rows[0]?.ocr_pages_total).toBe(1);
      expect(row.rows[0]?.ocr_page_limit_total).toBe(1);
      const pageRows = await pools.migrator.query(
        `SELECT page_no, outcome FROM app.document_version_ocr_pages
         WHERE org_id=$1 AND version_id=$2 ORDER BY page_no`,
        [ORG, seeded.versionId],
      );
      expect(pageRows.rows.length).toBe(2);
      const notRead = pageRows.rows.filter((r) => r.outcome === 'not_read');
      expect(notRead.length).toBe(1);
      expect(notRead[0]?.page_no).toBe(3);
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'retry contract: corrupt input fails once with no retry; environmental retries bounded then fails; editor requeue re-queues',
  { timeout: 300000 },
  async ({ services }) => {
    const python = await ensureExactOcrPython();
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
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix: `rl:test-ocrjob:${randomUUID()}:`,
      capacityPages: 2000,
      windowSeconds: 3600,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const encrypted = new EncryptedObjectStorage(storage);
      const workdir = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      // A tiny whole-job timeout forces the environmental path
      // deterministically; the corrupt path uses a garbage input the driver
      // classifies corrupt_input without any timeout.
      const environmentalRunner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 1,
      });
      const corruptRunner = new OcrRunner({
        pythonPath: python,
        driverPath: DRIVER,
        workdirRoot: workdir,
        timeoutMs: 60000,
      });
      const build = (runner: OcrRunner) =>
        new OcrProcessor({
          database: db,
          storage,
          encrypted,
          keys,
          allowance,
          runner,
          pageCap: 500,
        });

      // --- corrupt input: exactly one attempt, terminal failed, no throw.
      const corruptBytes = new Uint8Array(
        Buffer.from('this is not a pdf at all, just garbage bytes'),
      );
      const corrupt = await seedReadyVersion(pools, {
        bytes: corruptBytes,
        lowTextPages: [1],
        pageCount: 1,
        ocrState: 'queued',
      });
      const corruptKey = `active/${ORG}/${corrupt.documentId}/${corrupt.versionId}/original/${corrupt.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key: corruptKey,
          orgId: ORG,
          objectId: corrupt.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: corruptBytes,
          plaintextLength: corruptBytes.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=1, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, corrupt.versionId],
      );
      expect(
        await build(corruptRunner).execute(ocrEnvelope(corrupt.versionId)),
      ).toBe('complete');
      const corruptRow = await pools.migrator.query(
        `SELECT ocr_state, ocr_attempts, ocr_failure_reason FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, corrupt.versionId],
      );
      expect(corruptRow.rows[0]?.ocr_state).toBe('failed');
      expect(corruptRow.rows[0]?.ocr_attempts).toBe(1);
      expect(typeof corruptRow.rows[0]?.ocr_failure_reason).toBe('string');

      // --- environmental: attempts 1-2 throw for the queue retry, attempt 3
      // terminates failed without throwing.
      const environmental = await seedReadyVersion(pools, {
        bytes: corruptBytes,
        lowTextPages: [1],
        pageCount: 1,
        ocrState: 'queued',
      });
      const environmentalKey = `active/${ORG}/${environmental.documentId}/${environmental.versionId}/original/${environmental.versionId}`;
      await db.withTenant({ orgId: ORG }, async (tx) => {
        const dek = await keys.getOrCreateDek(tx, ORG);
        await encrypted.writeActive({
          key: environmentalKey,
          orgId: ORG,
          objectId: environmental.versionId,
          dekId: dek.dekId,
          dek: dek.dek,
          plaintext: corruptBytes,
          plaintextLength: corruptBytes.length,
        });
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=1, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, environmental.versionId],
      );
      const envProcessor = build(environmentalRunner);
      await expect(
        envProcessor.execute(ocrEnvelope(environmental.versionId)),
      ).rejects.toThrow('Job execution failed');
      await expect(
        envProcessor.execute(ocrEnvelope(environmental.versionId)),
      ).rejects.toThrow('Job execution failed');
      expect(
        await envProcessor.execute(ocrEnvelope(environmental.versionId)),
      ).toBe('complete');
      const envRow = await pools.migrator.query(
        `SELECT ocr_state, ocr_attempts, ocr_failure_reason FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, environmental.versionId],
      );
      expect(envRow.rows[0]?.ocr_state).toBe('failed');
      expect(envRow.rows[0]?.ocr_attempts).toBe(3);
      expect(envRow.rows[0]?.ocr_failure_reason).toBe('timeout');

      // --- editor requeue: failed → queued, distinct deterministic retry
      // job id per generation, idempotent within one generation.
      const requeue = await db.withTenant(
        { orgId: ORG },
        async (tx) =>
          (
            await (
              await import('../../src/infrastructure/db/index.js')
            )
              .requireSession(tx)
              .client.query('SELECT ops.document_ocr_requeue($1,$2) AS r', [
                ORG,
                environmental.versionId,
              ])
          ).rows[0]?.r,
      );
      expect(requeue).toMatchObject({ requeued: true, generation: 3 });
      const state = await pools.migrator.query(
        `SELECT ocr_state, ocr_failure_reason FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, environmental.versionId],
      );
      expect(state.rows[0]?.ocr_state).toBe('queued');
      expect(state.rows[0]?.ocr_failure_reason).toBeNull();
      const { documentOcrRetryJobId } =
        await import('../../src/infrastructure/db/index.js');
      const retryId = documentOcrRetryJobId(environmental.versionId, 3);
      expect(retryId).not.toBe(documentOcrJobId(environmental.versionId));
      expect(retryId).toBe(documentOcrRetryJobId(environmental.versionId, 3));
      expect(retryId).not.toBe(
        documentOcrRetryJobId(environmental.versionId, 4),
      );
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'deletion stops the job at the boundary — no artifact, no state machine progress',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const allowance = await OcrAllowance.create({
      url: services.valkey.limiterUrl,
      prefix: `rl:test-ocrjob:${randomUUID()}:`,
      capacityPages: 2000,
      windowSeconds: 3600,
    });
    try {
      const keys = createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      });
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      const encrypted = new EncryptedObjectStorage(storage);
      // A runner double that never runs anything observable — the deletion
      // boundary must stop the job before the runner is even consulted.
      let runnerInvocations = 0;
      const runner = {
        run: async () => {
          runnerInvocations += 1;
          return {
            outcome: 'failed' as const,
            classification: 'environmental' as const,
            detail: 'should_never_run',
          };
        },
      };
      const processor = new OcrProcessor({
        database: db,
        storage,
        encrypted,
        keys,
        allowance,
        runner,
        pageCap: 500,
      });
      const bytes = new Uint8Array(100).fill(1);
      const seeded = await seedReadyVersion(pools, {
        bytes,
        lowTextPages: [1],
        pageCount: 1,
        ocrState: 'queued',
      });
      await pools.migrator.query(
        `UPDATE app.document_versions
         SET ocr_pages_total=1, ocr_pages_done=0, ocr_page_limit_total=0
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      // The document is deleted before the job reaches the first boundary.
      await pools.migrator.query(
        `UPDATE app.documents SET deleted_at=clock_timestamp()
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.documentId],
      );
      expect(await processor.execute(ocrEnvelope(seeded.versionId))).toBe(
        'complete',
      );
      expect(runnerInvocations).toBe(0);
      // The state machine never advanced and no capacity was consumed.
      const row = await pools.migrator.query(
        `SELECT ocr_state, ocr_attempts FROM app.document_versions
         WHERE org_id=$1 AND id=$2`,
        [ORG, seeded.versionId],
      );
      expect(row.rows[0]?.ocr_state).toBe('queued');
      expect(row.rows[0]?.ocr_attempts).toBeNull();
      expect(await allowance.consumePages(ORG, 2000)).toEqual({
        consumed: true,
      });
    } finally {
      await allowance.close();
      await db.close();
      pools.close();
    }
  },
);
