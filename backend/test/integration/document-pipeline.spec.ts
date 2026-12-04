// F7 task 8 — end-to-end pipeline proof against real infrastructure:
// clamd in a testcontainer with the offline fixture database, real S3
// storage, real database with the service-lane definers. EICAR bytes go
// blocked and are never opened again; a valid PDF activates — encrypted
// into active storage, quarantine deleted, stage advanced durable.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { Client } from 'pg';
import { GenericContainer, Wait } from 'testcontainers';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  revertDocumentStageAdvance0058ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { readFileSync } from 'node:fs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const EICAR =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** Emit a minimal but structurally valid one-page PDF — correct xref
 * offsets included, since strict parsers reject guessed tables. */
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
       VALUES ($1,'Pipeline',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `pipe-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Pipeline team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'pipeline-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Pipeline matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'pipe.pdf',1)`,
      [ORG, documentId, PROJECT, USER],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id)
       VALUES ($1,$2,$3,1,'pipe.pdf',$4,$5,decode($6,'hex'),'uploaded',$7)`,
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
       VALUES ($1,$2,$3,'pipe.pdf',$4,$5,decode($6,'hex'),'completed',$7,$8,$9)`,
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

test('pipeline blocks EICAR and activates a clean PDF end-to-end', async ({
  services,
}) => {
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
    const processor = new DocumentProcessor({
      database: db,
      storage,
      encrypted: new EncryptedObjectStorage(storage),
      scanPort: new ClamdClient({
        host: clamd.getHost(),
        port: clamd.getMappedPort(3310),
      }),
      keys: createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      }),
    });

    // Case 1 — EICAR: blocked, object retained, never activated.
    const eicarBytes = new Uint8Array(Buffer.from(EICAR));
    const infected = await seedVersion(pools, {
      bytes: eicarBytes,
      mediaType: 'application/pdf',
    });
    await storage.put(infected.quarantineKey, eicarBytes);
    const blockedResult = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: infected.versionId },
    });
    expect(blockedResult).toBe('complete');
    const blockedRow = await pools.migrator.query(
      'SELECT status, reason_code FROM app.document_versions WHERE org_id=$1 AND id=$2',
      [ORG, infected.versionId],
    );
    expect(blockedRow.rows[0]?.status).toBe('blocked');
    // The object remains in quarantine — never deleted, never activated.
    expect(await storage.head(infected.quarantineKey)).not.toBeNull();

    // Case 2 — clean PDF: activates, quarantine deleted, stage advanced.
    const pdfBytes = minimalPdf();
    const clean = await seedVersion(pools, {
      bytes: pdfBytes,
      mediaType: 'application/pdf',
    });
    await storage.put(clean.quarantineKey, pdfBytes);
    const cleanResult = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: clean.versionId },
    });
    expect(cleanResult).toBe('complete');
    const cleanRow = await pools.migrator.query(
      `SELECT status, stage, object_key, page_count, low_text_pages, language
       FROM app.document_versions WHERE org_id=$1 AND id=$2`,
      [ORG, clean.versionId],
    );
    expect(['validating', 'extracting', 'chunking']).toContain(
      cleanRow.rows[0]?.status,
    );
    // Quarantine is gone after activation.
    expect(await storage.head(clean.quarantineKey)).toBeNull();
    // Extraction metadata is durable mid-pipeline: the generated fixture
    // carries no real text, so coverage flags the page advisory and the
    // language heuristic stays conservative — readiness is never blocked.
    expect(cleanRow.rows[0]?.page_count).toBe(1);
    expect(cleanRow.rows[0]?.low_text_pages).toEqual([1]);
    expect(cleanRow.rows[0]?.language).toBe('unknown');
  } finally {
    await db.close();
    await storage.close();
    await clamd.stop();
    await pools.close();
  }
});

// Rewind+remigrate run against a throwaway clone so the file's own services
// stay pristine — the established upgrade-test pattern. Any other session on
// the same database would otherwise see the unwound schema mid-test.
test('migration 0058 rewind drops the definers and replays forward', async ({
  services,
}) => {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const migratorUrl = roleUrl(
    adminConnection,
    'lexon_migrator',
    password,
    dbName,
  );
  await cloneDatabase(adminConnection, services.dbName, dbName);
  try {
    await revertDocumentStageAdvance0058ForUpgradeTest(migratorUrl);
    const probe = new Client({ connectionString: migratorUrl });
    await probe.connect();
    try {
      const count = async () =>
        (
          await probe.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
             WHERE ns.nspname='ops' AND p.proname IN ('document_processing_advance','document_processing_quarantine_key')`,
          )
        ).rows[0]?.n;
      expect(await count()).toBe(0);
      await migrateDatabase(migratorUrl);
      expect(await count()).toBe(2);
    } finally {
      await probe.end();
    }
  } finally {
    await dropDatabase(adminConnection, dbName);
  }
});
