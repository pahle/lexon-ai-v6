import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  createProjectScenario,
  withAppTenant,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F8 task 2 — migration 0080 language-aware indexing. Rewind/replay stays
// first in file order: CREATE DATABASE TEMPLATE cannot run once the
// pool-heavy behavioral tests below hold connections against the
// file-scoped database clone.
test(
  'migration 0080 rewinds and replays language-aware indexing newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lexon_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      const journal = JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ tag: string; when: number }> };
      expect(
        journal.entries.some(
          (entry) => entry.tag === '0080_language_aware_indexing',
        ),
        '0080 journal entry must exist',
      ).toBe(true);
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertLanguageAwareIndexing0080ForUpgradeTest?: (
            url: string,
          ) => Promise<void>;
        };
      expect(
        typeof provision.revertLanguageAwareIndexing0080ForUpgradeTest,
      ).toBe('function');

      // Seed pre-migration-shaped rows BEFORE the rewind: an Indonesian
      // version whose chunks still carry the pre-0080 'english' default, an
      // English control version, and one OCR page outcome row that the
      // ocr_low_confidence backfill must pick up. Replay then has real
      // backfill work to do and the test proves the machinery is not
      // vacuous even though production data today is (the pre-F8 heuristic
      // never emitted 'ind'). Firm-scope library containers avoid any
      // project/user foreign-key ceremony in this bare clone.
      const seedOrg = randomUUID();
      const seedUser = randomUUID();
      const indDocument = randomUUID();
      const engDocument = randomUUID();
      const indVersion = randomUUID();
      const engVersion = randomUUID();
      const seed = await openBackendClient(migratorUrl);
      try {
        // One transaction: the active-team-needs-an-owner constraint is
        // commit-time checked, so the org, user and owner membership must
        // land atomically.
        await seed.query('BEGIN');
        await seed.query(
          `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
           VALUES ($1,'rewind seed',$2,clock_timestamp(),'team','active')`,
          [seedOrg, `rs-${randomUUID().slice(0, 12)}`],
        );
        await seed.query(
          `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
           VALUES ($1,'rewind seed',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
          [seedUser, `${seedUser}@example.test`],
        );
        await seed.query(
          `INSERT INTO auth.member(organization_id,user_id,role,created_at)
           VALUES ($1,$2,'owner',clock_timestamp())`,
          [seedOrg, seedUser],
        );
        await seed.query(
          `INSERT INTO app.documents
             (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
              uploaded_by_user_id,display_name,version_count)
           VALUES ($1,$2,NULL,'firm','files',NULL,$4,'ind.pdf',1),
                  ($1,$3,NULL,'firm','files',NULL,$4,'eng.pdf',1)`,
          [seedOrg, indDocument, engDocument, seedUser],
        );
        await seed.query(
          `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,
              size_bytes,sha256,object_key,status,created_by_user_id,language)
           VALUES
             ($1,$2,$4,1,'ind.pdf','application/pdf',128,decode(repeat('ab',32),'hex'),'active/x','ready',$6,'ind'),
             ($1,$3,$5,1,'eng.pdf','application/pdf',128,decode(repeat('ab',32),'hex'),'active/y','ready',$6,'eng')`,
          [seedOrg, indVersion, engVersion, indDocument, engDocument, seedUser],
        );
        // Pre-0080 shape: search_config sits at the 'english' default and the
        // vectors are english-configured — exactly what production rows look
        // like before the migration runs.
        await seed.query(
          `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no)
           VALUES
             ($1,$2,0,'perjanjian yang dibuat para pihak','english',to_tsvector('english','perjanjian yang dibuat para pihak'),'{"v":"i"}'::jsonb,1),
             ($1,$3,0,'the agreement of the parties','english',to_tsvector('english','the agreement of the parties'),'{"v":"e"}'::jsonb,NULL)`,
          [seedOrg, indVersion, engVersion],
        );
        await seed.query(
          `INSERT INTO app.document_version_ocr_pages
             (org_id,version_id,page_no,outcome,confidence)
           VALUES ($1,$2,1,'low_confidence',42)`,
          [seedOrg, indVersion],
        );
        await seed.query('COMMIT');
      } catch (error) {
        await seed.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        await seed.end();
      }

      await provision.revertLanguageAwareIndexing0080ForUpgradeTest!(
        migratorUrl,
      );
      const reverted = await openBackendClient(migratorUrl);
      try {
        const shape = (
          await reverted.query<Record<string, unknown>>(
            `SELECT
               (SELECT count(*) FROM pg_ts_config cfg
                   JOIN pg_namespace n ON n.oid=cfg.cfgnamespace
                  WHERE n.nspname='app' AND cfg.cfgname='lexon_indonesian') = 0
                 AS config_gone,
               to_regproc('ops.lexon_search_config_for_language') IS NULL AS helper_gone,
               (SELECT count(*) FROM information_schema.columns
                  WHERE table_schema='app' AND table_name='document_chunks'
                    AND column_name='ocr_low_confidence') = 0 AS column_gone,
               (SELECT count(*) FROM app.document_chunks
                  WHERE search_config <> 'english') = 0 AS configs_reset`,
          )
        ).rows[0]!;
        expect(shape.config_gone, 'rewind drops the configuration').toBe(true);
        expect(shape.helper_gone, 'rewind drops the mapping helper').toBe(true);
        expect(shape.column_gone, 'rewind drops ocr_low_confidence').toBe(true);
        expect(shape.configs_reset, 'rewind resets stamped configs').toBe(true);
      } finally {
        await reverted.end();
      }

      await migrateDatabase(migratorUrl);
      const replayed = await openBackendClient(migratorUrl);
      try {
        const shape = (
          await replayed.query<Record<string, unknown>>(
            `SELECT
               (SELECT count(*) FROM pg_ts_config cfg
                   JOIN pg_namespace n ON n.oid=cfg.cfgnamespace
                  WHERE n.nspname='app' AND cfg.cfgname='lexon_indonesian') = 1
                 AS config_present,
               (SELECT count(*) FROM information_schema.columns
                  WHERE table_schema='app' AND table_name='document_chunks'
                    AND column_name='ocr_low_confidence') = 1 AS column_present`,
          )
        ).rows[0]!;
        expect(shape.config_present, 'replay recreates the configuration').toBe(
          true,
        );
        expect(shape.column_present, 'replay re-adds ocr_low_confidence').toBe(
          true,
        );
        const rows = (
          await replayed.query<Record<string, unknown>>(
            `SELECT document_version_id, search_config,
                    search_vector::text AS vector, ocr_low_confidence
               FROM app.document_chunks WHERE org_id=$1
              ORDER BY document_version_id`,
            [seedOrg],
          )
        ).rows;
        expect(rows.length).toBe(2);
        const indRow = rows.find(
          (row) => row.document_version_id === indVersion,
        )!;
        const engRow = rows.find(
          (row) => row.document_version_id === engVersion,
        )!;
        // Backfill: the Indonesian version's chunks switched configuration.
        expect(indRow.search_config).toBe('lexon_indonesian');
        // Reindex: the vector was recomputed through the Indonesian chain —
        // stopword 'yang' is gone and 'perjanjian' stems to 'janji'.
        expect(indRow.vector).toContain('janji');
        expect(indRow.vector).not.toContain('perjanjian');
        expect(indRow.vector).not.toContain('yang');
        // Low-confidence backfill from the OCR page outcome.
        expect(indRow.ocr_low_confidence).toBe(true);
        // The English control row is untouched in every respect.
        expect(engRow.search_config).toBe('english');
        expect(engRow.vector).toContain('agreement');
        expect(engRow.ocr_low_confidence).toBe(false);
      } finally {
        await replayed.end();
      }
    } finally {
      await dropDatabase(adminConnection, cloneName);
    }
  },
);

/** Worker-primitive invocation lane: the ops.* definers require the org GUC
 * set and the user GUC empty (service lane), so the tenant helper's user
 * binding is cleared again inside the transaction. */
async function callPrimitive<T>(
  pools: { app: import('pg').Pool },
  orgId: string,
  sql: string,
  params: unknown[],
): Promise<T> {
  return withAppTenant(
    pools.app,
    { orgId, userId: null as unknown as string },
    async (client) => {
      await client.query("SELECT set_config('app.user_id','',true)");
      const rows = (await client.query<{ result: T }>(sql, params)).rows;
      return rows[0]!.result;
    },
  );
}

async function seedReadyDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
  language: string | null,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'seed.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id,language)
     VALUES ($1,$2,$3,1,'seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),'active/x','ready',$4,$5)`,
    [scenario.orgId, versionId, documentId, scenario.users.owner, language],
  );
  return { documentId, versionId };
}

test('lexon_indonesian config: stopwords drop with position gaps, snowball stems, kecil survives', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const vector = (
      await pools.migrator.query<{ v: string }>(
        `SELECT to_tsvector('app.lexon_indonesian',
           'perjanjian yang dibuat oleh dan antara para pihak')::text AS v`,
      )
    ).rows[0]!.v;
    // Empirically pinned on the pinned postgres image: stemming active
    // (perjanjian -> janji, dibuat -> buat), every function word dropped,
    // positions preserved as gaps (2 and 4..7 missing from the sequence).
    expect(vector).toBe("'buat':3 'janji':1 'pihak':8");
    const citation = (
      await pools.migrator.query<{ v: string }>(
        `SELECT to_tsvector('app.lexon_indonesian',
           'UU No. 13 Tahun 2003 tentang Ketenagakerjaan')::text AS v`,
      )
    ).rows[0]!.v;
    expect(citation).toBe(
      "'13':3 '2003':5 'no':2 'tahun':4 'tenagakerja':7 'undang-undang':1",
    );
    // Legal-register review evidence: 'kecil' was removed from the upstream
    // stopword list because it carries statutory meaning (usaha kecil).
    // With ACCEPT=false a non-stopword lexizes to NULL (passed onward to
    // the stemmer) — kecil surviving as NULL is exactly the proof it was
    // removed from the stopword file, while a real stopword collapses to
    // the empty array.
    const kecil = (
      await pools.migrator.query<{ v: string | null }>(
        `SELECT ts_lexize('app.lexon_indonesian_stop','kecil')::text AS v`,
      )
    ).rows[0]!.v;
    expect(kecil).toBeNull();
    const yang = (
      await pools.migrator.query<{ v: string | null }>(
        `SELECT ts_lexize('app.lexon_indonesian_stop','yang')::text AS v`,
      )
    ).rows[0]!.v;
    expect(yang).toBe('{}');
  } finally {
    await pools.close();
  }
});

test('UU recall matrix documents the honest one-way synonym asymmetry', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const cell = async (content: string, query: string): Promise<boolean> =>
      (
        await pools.migrator.query<{ hit: boolean }>(
          `SELECT to_tsvector('app.lexon_indonesian',$1)
             @@ to_tsquery('app.lexon_indonesian',$2) AS hit`,
          [content, query],
        )
      ).rows[0]!.hit;
    // The synonym dictionary expands content-side 'UU' to the verbatim
    // lexeme undang-undang — an abbreviation query hits expanded content.
    expect(await cell('UU mengatur ketenagakerjaan', 'uu')).toBe(true);
    // Content written with the full form indexes the hyphenated whole plus
    // its parts — an abbreviation query still hits through the same lexeme.
    expect(await cell('undang-undang mengatur ketenagakerjaan', 'uu')).toBe(
      true,
    );
    expect(
      await cell('undang-undang mengatur ketenagakerjaan', 'undang-undang'),
    ).toBe(true);
    // The asymmetry, verified on the pinned image and documented in the spec
    // as accepted indexing-side behavior: a full-form query parses as a
    // hyphenated phrase needing the part lexemes, which synonym-expanded
    // content never stores. Closing this direction is task 4's query-side
    // expansion layer, not something the indexer may fake.
    expect(await cell('UU mengatur ketenagakerjaan', 'undang-undang')).toBe(
      false,
    );
  } finally {
    await pools.close();
  }
});

test('born-digital write path stamps search_config and indexes through it', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const run = async (language: string | null, text: string) => {
      const seed = await seedReadyDocument(pools, scenario, language);
      const token = randomUUID();
      await pools.migrator.query(
        `UPDATE app.document_versions SET status='chunking',
           processing_claim_token=$3, processing_claimed_at=clock_timestamp()
         WHERE org_id=$1 AND id=$2`,
        [scenario.orgId, seed.versionId, token],
      );
      const result = await callPrimitive<{ replaced: boolean }>(
        pools,
        scenario.orgId,
        'SELECT ops.document_chunks_replace($1,$2,$3,$4::jsonb) AS result',
        [
          scenario.orgId,
          seed.versionId,
          token,
          JSON.stringify([
            { chunk_index: 0, text, anchor: { versionId: seed.versionId } },
          ]),
        ],
      );
      expect(result.replaced).toBe(true);
      return (
        await pools.migrator.query<Record<string, unknown>>(
          `SELECT search_config, search_vector::text AS vector, ocr_low_confidence
             FROM app.document_chunks
            WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=0`,
          [scenario.orgId, seed.versionId],
        )
      ).rows[0]!;
    };
    const indonesian = await run('ind', 'perjanjian yang dibuat para pihak');
    expect(indonesian.search_config).toBe('lexon_indonesian');
    expect(indonesian.vector).toContain('janji');
    expect(indonesian.vector).not.toContain('yang');
    // Born-digital chunks never carry OCR provenance.
    expect(indonesian.ocr_low_confidence).toBe(false);
    const english = await run('eng', 'perjanjian yang dibuat para pihak');
    expect(english.search_config).toBe('english');
    // The stock english stemmer does not know Indonesian morphology and the
    // english config has no Indonesian stopwords — the honest contrast.
    expect(english.vector).toContain('perjanjian');
    expect(english.vector).toContain('yang');
    // Unknown or absent language falls back to english, preserving pre-F8
    // behavior for unclassifiable content.
    const unknown = await run(null, 'the agreement of the parties');
    expect(unknown.search_config).toBe('english');
  } finally {
    await pools.close();
  }
});

test('ocr write path stamps per-page low-confidence flags and follows input language', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedReadyDocument(pools, scenario, null);
    const integrate = async (
      language: string | null,
    ): Promise<Record<string, unknown>[]> => {
      const result = await callPrimitive<{
        integrated: boolean;
        chunksWritten: number;
      }>(
        pools,
        scenario.orgId,
        'SELECT ops.document_ocr_integrate($1,$2,$3::jsonb,$4::jsonb,$5,$6) AS result',
        [
          scenario.orgId,
          seed.versionId,
          JSON.stringify([
            { page: 1, outcome: 'low_confidence', confidence: 42 },
            { page: 2, outcome: 'text', confidence: 91 },
          ]),
          JSON.stringify([
            {
              text: 'perjanjian yang dibuat para pihak',
              anchor: { versionId: seed.versionId },
              page: 1,
            },
            {
              text: 'ketentuan umum dalam perjanjian',
              anchor: { versionId: seed.versionId },
              page: 2,
            },
          ]),
          language,
          null,
        ],
      );
      expect(result.integrated).toBe(true);
      return (
        await pools.migrator.query<Record<string, unknown>>(
          `SELECT page_no, search_config, search_vector::text AS vector,
                  ocr_low_confidence
             FROM app.document_chunks
            WHERE org_id=$1 AND document_version_id=$2 ORDER BY page_no`,
          [scenario.orgId, seed.versionId],
        )
      ).rows;
    };
    const rows = await integrate('ind');
    expect(rows.length).toBe(2);
    // The low-confidence page's chunk is flagged; the clean page's is not.
    expect(rows[0]!.ocr_low_confidence).toBe(true);
    expect(rows[1]!.ocr_low_confidence).toBe(false);
    expect(rows[0]!.search_config).toBe('lexon_indonesian');
    expect(rows[0]!.vector).toContain('janji');
    // Idempotent batch-scoped re-integration replaces rather than duplicates.
    const again = await integrate(null);
    expect(again.length).toBe(2);
    // Null input language falls back to the stored version language — which
    // the first integration just wrote — so the configuration persists.
    expect(again[0]!.search_config).toBe('lexon_indonesian');
    const stored = (
      await pools.migrator.query<{ language: string | null }>(
        'SELECT language FROM app.document_versions WHERE org_id=$1 AND id=$2',
        [scenario.orgId, seed.versionId],
      )
    ).rows[0]!;
    expect(stored.language).toBe('ind');
  } finally {
    await pools.close();
  }
});

test('chunk RLS carries both project and library arms with the 0074 disjunction', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    // Shape verification: the spec asked to add library arms to the chunk
    // policies, but recon proved 0074 (F7.2) already shipped them — this
    // assertion pins the empirical fact so the deviation is test-backed.
    const policies = (
      await pools.migrator.query<{ policyname: string; qual: string }>(
        `SELECT policyname, qual FROM pg_policies
          WHERE schemaname='app' AND tablename='document_chunks'
          ORDER BY policyname`,
      )
    ).rows;
    const names = policies.map((row) => row.policyname);
    expect(names).toContain('document_chunks_project_access_select');
    expect(names).toContain('document_chunks_library_access_select');
    const libraryArm = policies.find(
      (row) => row.policyname === 'document_chunks_library_access_select',
    )!;
    expect(libraryArm.qual).toContain('lexon_library_access');

    // Behavioral verification: a firm-scope library document's chunks are
    // readable by a plain org member through the library arm — the member
    // has no project role at all — and invisible to an outsider.
    const scenario = await createProjectScenario(pools);
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,NULL,'firm','files',NULL,$3,'lib.pdf',1)`,
      [scenario.orgId, documentId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES ($1,$2,$3,1,'lib.pdf','application/pdf',128,
         decode(repeat('ab',32),'hex'),'active/x','ready',$4)`,
      [scenario.orgId, versionId, documentId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_vector,anchor)
       VALUES ($1,$2,0,'library text',to_tsvector('english','library text'),
         '{"v":"l"}'::jsonb)`,
      [scenario.orgId, versionId],
    );
    const countAs = async (userId: string): Promise<number> =>
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId },
        async (client) =>
          Number(
            (
              await client.query<{ n: string }>(
                'SELECT count(*) AS n FROM app.document_chunks WHERE document_version_id=$1',
                [versionId],
              )
            ).rows[0]!.n,
          ),
      );
    expect(await countAs(scenario.users.member)).toBe(1);
    expect(await countAs(scenario.users.outsider)).toBe(0);
  } finally {
    await pools.close();
  }
});
