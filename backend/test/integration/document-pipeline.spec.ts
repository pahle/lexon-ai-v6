// F7 task 8 — end-to-end pipeline proof against real infrastructure:
// clamd in a testcontainer with the offline fixture database, real S3
// storage, real database with the service-lane definers. EICAR bytes go
// blocked and are never opened again; a valid PDF activates — encrypted
// into active storage, quarantine deleted, stage advanced durable.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentProcessingRetryLease0145ForUpgradeTest,
  revertDocumentStageAdvance0058ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  TenantDatabase,
  requireSession,
} from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { readFileSync } from 'node:fs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import {
  ClamdClient,
  ClamdUnavailableError,
} from '../../src/modules/documents/pipeline/clamd-client.js';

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
    // Audit: the block emits document.blocked.v1 inside the completion
    // definer — ids and the fixed malware reason only.
    const blockedAudit = await pools.migrator.query(
      `SELECT metadata, outcome FROM ops.audit_events
       WHERE type='document.blocked.v1' AND metadata->>'documentVersionId'=$1`,
      [infected.versionId],
    );
    expect(blockedAudit.rows).toHaveLength(1);
    expect(blockedAudit.rows[0]?.outcome).toBe('failure');
    expect(blockedAudit.rows[0]?.metadata?.reason).toBe('malware_detected');
    expect(JSON.stringify(blockedAudit.rows[0]?.metadata)).not.toContain(
      'pipe.pdf',
    );

    // Case 1b — invalid PDF: validation fails terminally and audits
    // document.processing_failed.v1 with the stage reason.
    const junk = await seedVersion(pools, {
      bytes: new Uint8Array(Buffer.from('plain text, not a pdf')),
      mediaType: 'application/pdf',
    });
    await storage.put(
      junk.quarantineKey,
      new Uint8Array(Buffer.from('plain text, not a pdf')),
    );
    const junkResult = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: junk.versionId },
    });
    expect(junkResult).toBe('complete');
    const junkRow = await pools.migrator.query(
      'SELECT status, reason_code FROM app.document_versions WHERE org_id=$1 AND id=$2',
      [ORG, junk.versionId],
    );
    expect(junkRow.rows[0]?.status).toBe('failed');
    const failedAudit = await pools.migrator.query(
      `SELECT metadata, outcome FROM ops.audit_events
       WHERE type='document.processing_failed.v1' AND metadata->>'documentVersionId'=$1`,
      [junk.versionId],
    );
    expect(failedAudit.rows).toHaveLength(1);
    expect(failedAudit.rows[0]?.outcome).toBe('failure');
    expect(typeof failedAudit.rows[0]?.metadata?.reason).toBe('string');
    expect(JSON.stringify(failedAudit.rows[0]?.metadata)).not.toContain(
      'pipe.pdf',
    );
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
    expect(cleanRow.rows[0]?.status).toBe('ready');
    // Quarantine is gone after activation.
    expect(await storage.head(clean.quarantineKey)).toBeNull();
    // Extraction metadata is durable mid-pipeline: the generated fixture
    // carries no real text, so coverage flags the page advisory and the
    // language heuristic stays conservative — readiness is never blocked.
    expect(cleanRow.rows[0]?.page_count).toBe(1);
    expect(cleanRow.rows[0]?.low_text_pages).toEqual([1]);
    expect(cleanRow.rows[0]?.language).toBe('unknown');
    const emptyChunks = await pools.migrator.query(
      'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
      [ORG, clean.versionId],
    );
    expect(emptyChunks.rows[0]?.n).toBe(0);
    // Audit: activation created the org DEK — document.dek_created.v1 lands
    // with the dek id only, machine-driven with no actor.
    const dekAudit = await pools.migrator.query(
      `SELECT metadata, outcome, actor_user_id FROM ops.audit_events
       WHERE type='document.dek_created.v1' AND org_id=$1`,
      [ORG],
    );
    expect(dekAudit.rows).toHaveLength(1);
    expect(dekAudit.rows[0]?.outcome).toBe('success');
    expect(dekAudit.rows[0]?.actor_user_id).toBeNull();
    expect(typeof dekAudit.rows[0]?.metadata?.dekId).toBe('string');
  } finally {
    await db.close();
    await storage.close();
    await clamd.stop();
    await pools.close();
  }
});

test('a long-running execution renews its processing lease', async ({
  services,
}) => {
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
    let renewed = false;
    const processor = new DocumentProcessor({
      database: db,
      storage,
      encrypted: new EncryptedObjectStorage(storage),
      heartbeatIntervalMs: 25,
      scanPort: {
        probe: async () => 'up',
        scan: async (stream) => {
          for await (const chunk of stream) void chunk;
          let baseline: number | null = null;
          for (let attempt = 0; attempt < 40 && !renewed; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 10));
            const row = await pools.migrator.query(
              'SELECT processing_claimed_at FROM app.document_versions WHERE org_id=$1 AND id=$2',
              [ORG, seeded.versionId],
            );
            const claimedAt = row.rows[0]?.processing_claimed_at;
            if (!(claimedAt instanceof Date)) continue;
            const at = claimedAt.getTime();
            if (baseline === null) baseline = at;
            else if (at > baseline) renewed = true;
          }
          if (!renewed) throw new Error('processing lease was not renewed');
          return 'clean' as const;
        },
      },
      keys: createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      }),
    });
    const pdfBytes = minimalPdf();
    const seeded = await seedVersion(pools, {
      bytes: pdfBytes,
      mediaType: 'application/pdf',
    });
    await storage.put(seeded.quarantineKey, pdfBytes);

    const result = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: seeded.versionId },
    });
    expect(result).toBe('complete');
    expect(renewed).toBe(true);
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

test('a graceful scan-unavailable retry can reclaim immediately and finish', async ({
  services,
}) => {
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
    let scans = 0;
    const processor = new DocumentProcessor({
      database: db,
      storage,
      encrypted: new EncryptedObjectStorage(storage),
      scanPort: {
        probe: async () => 'up',
        scan: async (stream) => {
          scans += 1;
          for await (const chunk of stream) void chunk;
          if (scans === 1) throw new ClamdUnavailableError();
          return 'clean' as const;
        },
      },
      keys: createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      }),
    });
    const pdfBytes = minimalPdf();
    const seeded = await seedVersion(pools, {
      bytes: pdfBytes,
      mediaType: 'application/pdf',
    });
    await storage.put(seeded.quarantineKey, pdfBytes);

    await expect(
      processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: ORG, userId: USER },
        payload: { documentVersionId: seeded.versionId },
      }),
    ).rejects.toThrow(ClamdUnavailableError);
    const released = await pools.migrator.query(
      'SELECT processing_claim_token, processing_claimed_at FROM app.document_versions WHERE org_id=$1 AND id=$2',
      [ORG, seeded.versionId],
    );
    expect(released.rows[0]?.processing_claim_token).toBeNull();
    expect(released.rows[0]?.processing_claimed_at).not.toBeNull();

    const retry = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: seeded.versionId },
    });
    expect(retry).toBe('complete');
    expect(scans).toBe(2);
    const row = await pools.migrator.query(
      'SELECT status, processing_attempts FROM app.document_versions WHERE org_id=$1 AND id=$2',
      [ORG, seeded.versionId],
    );
    expect(row.rows[0]?.status).toBe('ready');
    expect(row.rows[0]?.processing_attempts).toBe(2);
  } finally {
    await db.close();
    await storage.close();
    await pools.close();
  }
});

/** One-page PDF drawing real text in a single content operation — enough
 * prose for structure-aware chunking and tsvector phrase search. */
function pdfWithProse(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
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

test('chunks persist with anchors, phrase and trigram search hit, idempotent re-execution', async ({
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
    const prose =
      'The parties agree that liability limitation clauses survive termination of this agreement. ' +
      'Indonesian contract law requires good faith performance of contractual obligations. ' +
      'Payment terms are net thirty days from the invoice date unless otherwise specified in writing. ';
    const pdfBytes = pdfWithProse(prose.repeat(4).slice(0, 1000));
    const seeded = await seedVersion(pools, {
      bytes: pdfBytes,
      mediaType: 'application/pdf',
    });
    await storage.put(seeded.quarantineKey, pdfBytes);
    const result = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: seeded.versionId },
    });
    expect(result).toBe('complete');

    const row = await pools.migrator.query(
      'SELECT status, language FROM app.document_versions WHERE org_id=$1 AND id=$2',
      [ORG, seeded.versionId],
    );
    expect(row.rows[0]?.status).toBe('ready');
    expect(row.rows[0]?.language).toBe('eng');

    const chunks = await pools.migrator.query(
      `SELECT chunk_index, text, anchor, search_vector IS NOT NULL AS has_vector
       FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2
       ORDER BY chunk_index`,
      [ORG, seeded.versionId],
    );
    expect(chunks.rows.length).toBeGreaterThan(0);
    const anchor = chunks.rows[0]?.anchor as Record<string, unknown>;
    expect(anchor.versionId).toBe(seeded.versionId);
    expect(anchor.pageStart).toBe(1);
    expect(typeof anchor.charStart).toBe('number');
    expect(anchor.bbox).not.toBeNull();
    expect(JSON.stringify(anchor)).not.toContain('.pdf');
    expect(chunks.rows[0]?.has_vector).toBe(true);

    // Phrase search through the tenant lane now uses the controlled
    // retrieval boundary; direct chunk reads are intentionally unavailable to
    // lexon_app. The separate F8 A1 proof owns the GIN planner evidence.
    const phraseHits = await db.withTenant(
      { orgId: ORG, userId: USER },
      async (tx) => {
        const client = requireSession(tx).client;
        const result = await client.query<{
          result: { matches: { documentVersionId: string }[] };
        }>(
          `SELECT ops.document_retrieval_search(
             websearch_to_tsquery('pg_catalog.english',$1),
             websearch_to_tsquery('app.lexon_indonesian',$1),
             $1,NULL,NULL,NULL,10,NULL,$2,'document',true,0.5
           ) AS result`,
          ['liability limitation clauses', seeded.documentId],
        );
        return result.rows[0]!.result.matches;
      },
    );
    expect(
      phraseHits.some((hit) => hit.documentVersionId === seeded.versionId),
    ).toBe(true);

    // Trigram fallback: a typo'd term hits through word similarity — the
    // fragment measured against contiguous words inside the chunk text,
    // which is what the pg_trgm GIN index accelerates. Whole-string % would
    // dilute a short term against the full chunk and is the wrong operator
    // for document search.
    const typoHits = await pools.migrator.query(
      `SELECT chunk_index FROM app.document_chunks
       WHERE org_id=$1 AND document_version_id=$2 AND 'liabilty' <% text`,
      [ORG, seeded.versionId],
    );
    expect(typoHits.rows.length).toBeGreaterThan(0);

    // Idempotent re-execution: the version is already ready, so a duplicate
    // execution cannot double-write chunks.
    const again = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId: ORG, userId: USER },
      payload: { documentVersionId: seeded.versionId },
    });
    expect(['complete', 'redundant']).toContain(again);
    const after = await pools.migrator.query(
      'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
      [ORG, seeded.versionId],
    );
    expect(after.rows[0]?.n).toBe(chunks.rows.length);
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
    const probe = await openBackendClient(migratorUrl);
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

test('migration 0145 rewind drops the retry lease release definer and replays forward', async ({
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
    await revertDocumentProcessingRetryLease0145ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const count = async () =>
        (
          await probe.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
             WHERE ns.nspname='ops' AND p.proname='document_processing_release'`,
          )
        ).rows[0]?.n;
      expect(await count()).toBe(0);
      await migrateDatabase(migratorUrl);
      expect(await count()).toBe(1);
    } finally {
      await probe.end();
    }
  } finally {
    await dropDatabase(adminConnection, dbName);
  }
});
