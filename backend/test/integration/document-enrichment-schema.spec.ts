import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import type { FileServices } from '../setup/provided-context.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentRetryLatestTarget0064ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';

// F7.1 task 3 (spec §4.1): additive enrichment state on document_versions,
// the per-page OCR outcome table, FORCE RLS with the fail-closed NULLIF form,
// and the newest-first rewind chain through 0065.

const VERSION_COLUMN_NAMES = [
  'ocr_state',
  'ocr_pages_done',
  'ocr_pages_total',
  'ocr_page_limit_total',
  'ocr_failure_reason',
  'ocr_attempts',
  'ocr_artifact_object_id',
  'converted_pdf_object_id',
  'preview_state',
  'preview_failure_reason',
  'preview_rendition_object_id',
];

const OCR_PAGE_COLUMN_NAMES = [
  'org_id',
  'version_id',
  'page_no',
  'outcome',
  'confidence',
];

type ColumnRow = {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
};

function columnShape(rows: ColumnRow[]) {
  return Object.fromEntries(
    rows.map((row) => [
      row.column_name,
      {
        type: row.data_type,
        nullable: row.is_nullable,
        defaultValue: row.column_default,
      },
    ]),
  );
}

async function cloneUpgradeDb(services: FileServices) {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const cloned: FileServices = {
    ...services,
    dbName,
    appUrl: roleUrl(adminConnection, 'lexon_app', password, dbName),
    authUrl: roleUrl(adminConnection, 'lexon_auth', password, dbName),
    migratorUrl: roleUrl(adminConnection, 'lexon_migrator', password, dbName),
    queuePrefix: `${services.queuePrefix}_${id}`,
  };
  await cloneDatabase(adminConnection, services.dbName, dbName);
  return {
    services: cloned,
    drop: () => dropDatabase(adminConnection, dbName),
  };
}

test('document_versions carries enrichment columns with spec nullability and defaults', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const columns = (
      await pools.migrator.query<ColumnRow>(
        `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema='app' AND table_name='document_versions'
            AND column_name = ANY($1)`,
        [VERSION_COLUMN_NAMES],
      )
    ).rows;
    expect(columnShape(columns)).toEqual({
      ocr_state: {
        type: 'text',
        nullable: 'NO',
        defaultValue: `'not_needed'::text`,
      },
      ocr_pages_done: {
        type: 'integer',
        nullable: 'YES',
        defaultValue: null,
      },
      ocr_pages_total: {
        type: 'integer',
        nullable: 'YES',
        defaultValue: null,
      },
      ocr_page_limit_total: {
        type: 'integer',
        nullable: 'YES',
        defaultValue: null,
      },
      ocr_failure_reason: {
        type: 'text',
        nullable: 'YES',
        defaultValue: null,
      },
      ocr_attempts: {
        type: 'integer',
        nullable: 'YES',
        defaultValue: null,
      },
      ocr_artifact_object_id: {
        type: 'uuid',
        nullable: 'YES',
        defaultValue: null,
      },
      converted_pdf_object_id: {
        type: 'uuid',
        nullable: 'YES',
        defaultValue: null,
      },
      preview_state: {
        type: 'text',
        nullable: 'NO',
        defaultValue: `'not_needed'::text`,
      },
      preview_failure_reason: {
        type: 'text',
        nullable: 'YES',
        defaultValue: null,
      },
      preview_rendition_object_id: {
        type: 'uuid',
        nullable: 'YES',
        defaultValue: null,
      },
    });

    const checks = (
      await pools.migrator.query<{ consrc: string }>(
        `SELECT pg_get_constraintdef(oid) AS consrc FROM pg_constraint
          WHERE conrelid='app.document_versions'::regclass AND contype='c'`,
      )
    ).rows
      .map((row) => row.consrc)
      .join(' ');
    for (const state of [
      'not_needed',
      'queued',
      'waiting_capacity',
      'running',
      'done',
      'done_partial',
      'failed',
      'preparing',
      'ready',
      'unavailable',
    ])
      expect(checks).toContain(`'${state}'`);
  } finally {
    await pools.close();
  }
});

test('document_version_ocr_pages has the spec shape, constraints, and FORCE RLS policies', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const columns = (
      await pools.migrator.query<ColumnRow>(
        `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema='app' AND table_name='document_version_ocr_pages'
            AND column_name = ANY($1)`,
        [OCR_PAGE_COLUMN_NAMES],
      )
    ).rows;
    expect(columnShape(columns)).toEqual({
      org_id: { type: 'uuid', nullable: 'NO', defaultValue: null },
      version_id: { type: 'uuid', nullable: 'NO', defaultValue: null },
      page_no: { type: 'integer', nullable: 'NO', defaultValue: null },
      outcome: { type: 'text', nullable: 'NO', defaultValue: null },
      confidence: { type: 'integer', nullable: 'YES', defaultValue: null },
    });

    const pkColumns = (
      await pools.migrator.query<{ attname: string }>(
        `SELECT a.attname FROM pg_index i JOIN pg_attribute a
           ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
          WHERE i.indrelid='app.document_version_ocr_pages'::regclass
            AND i.indisprimary
          ORDER BY array_position(i.indkey, a.attnum)`,
      )
    ).rows;
    expect(pkColumns.map((row) => row.attname)).toEqual([
      'version_id',
      'page_no',
    ]);

    const constraints = (
      await pools.migrator.query<{ contype: string; consrc: string }>(
        `SELECT contype, pg_get_constraintdef(oid) AS consrc FROM pg_constraint
          WHERE conrelid='app.document_version_ocr_pages'::regclass`,
      )
    ).rows;
    const bodies = constraints.map((row) => row.consrc).join(' ');
    for (const outcome of [
      'text',
      'low_confidence',
      'blank',
      'unavailable',
      'not_read',
    ])
      expect(bodies).toContain(`'${outcome}'`);
    expect(bodies).toMatch(/confidence\s*>=\s*0/);
    expect(bodies).toMatch(/confidence\s*<=\s*100/);
    expect(bodies).toMatch(/page_no\s*>=\s*1/);
    expect(
      constraints.some(
        (row) =>
          row.contype === 'f' &&
          row.consrc.includes('REFERENCES app.document_versions') &&
          row.consrc.includes('ON DELETE CASCADE'),
      ),
    ).toBe(true);

    const table = (
      await pools.migrator.query<{
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
          WHERE relnamespace='app'::regnamespace
            AND relname='document_version_ocr_pages'`,
      )
    ).rows[0];
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });

    const policies = (
      await pools.migrator.query<{
        policyname: string;
        cmd: string;
        roles: string[];
        qual: string | null;
        with_check: string | null;
      }>(
        `SELECT policyname, cmd, roles, qual, with_check FROM pg_policies
          WHERE schemaname='app' AND tablename='document_version_ocr_pages'`,
      )
    ).rows;
    expect(policies.map((row) => row.policyname).sort()).toEqual([
      'document_version_ocr_pages_internal',
      'document_version_ocr_pages_library_access_select',
      'document_version_ocr_pages_project_access_select',
    ]);
    const projectAccess = policies.find(
      (row) =>
        row.policyname === 'document_version_ocr_pages_project_access_select',
    );
    expect(projectAccess?.cmd).toBe('SELECT');
    expect(projectAccess?.roles).toContain('lexon_app');
    expect(projectAccess?.qual?.toLowerCase()).toContain(
      `nullif(current_setting('app.org_id'`,
    );
    expect(projectAccess?.qual).toContain('ops.lexon_project_access');
    expect(projectAccess?.qual?.toLowerCase()).toContain(
      'd.project_id is not null',
    );
    const libraryAccess = policies.find(
      (row) =>
        row.policyname === 'document_version_ocr_pages_library_access_select',
    );
    expect(libraryAccess?.cmd).toBe('SELECT');
    expect(libraryAccess?.roles).toContain('lexon_app');
    expect(libraryAccess?.qual?.toLowerCase()).toContain(
      `nullif(current_setting('app.org_id'`,
    );
    expect(libraryAccess?.qual).toContain('ops.lexon_library_access');
    expect(libraryAccess?.qual?.toLowerCase()).toContain(
      'd.library_scope is not null',
    );
    const internal = policies.find(
      (row) => row.policyname === 'document_version_ocr_pages_internal',
    );
    expect(internal?.cmd).toBe('ALL');
    expect(internal?.roles).toContain('lexon_migrator');
  } finally {
    await pools.close();
  }
});

test('migration rewind converges newest-first through 0065 and replays forward to the migration tip', async ({
  services,
}) => {
  const cloned = await cloneUpgradeDb(services);
  const migratorUrl = cloned.services.migratorUrl;
  const when0063 = 1793438400063;
  const when0064 = 1793438400064;
  const when0065 = 1793438400065;
  // The final tip is the newest journal entry by construction, not a
  // hardcoded when — every newer migration shifts it.
  const newestJournalWhen = Math.max(
    ...(
      JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ when: number }> }
    ).entries.map((entry) => entry.when),
  );
  try {
    // Calling the 0064 rewind must first unwind 0065; otherwise drizzle sees
    // 0065 as the journal tip and replays neither migration.
    await revertDocumentRetryLatestTarget0064ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const journalTip = async () =>
        (
          await probe.query<{ tip: string }>(
            'SELECT max(created_at)::text AS tip FROM drizzle.__drizzle_migrations',
          )
        ).rows[0]?.tip;
      const objectCounts = async () =>
        (
          await probe.query<{
            tables: number;
            columns: number;
            migration0064: number;
            migration0065: number;
          }>(
            `SELECT
               (SELECT count(*)::int FROM information_schema.tables
                 WHERE table_schema='app' AND table_name='document_version_ocr_pages') AS tables,
               (SELECT count(*)::int FROM information_schema.columns
                 WHERE table_schema='app' AND table_name='document_versions'
                   AND column_name='ocr_state') AS columns,
               (SELECT count(*)::int FROM drizzle.__drizzle_migrations
                 WHERE created_at=${when0064}) AS "migration0064",
               (SELECT count(*)::int FROM drizzle.__drizzle_migrations
                 WHERE created_at=${when0065}) AS "migration0065"`,
          )
        ).rows[0];

      expect(await journalTip()).toBe(String(when0063));
      expect(await objectCounts()).toEqual({
        tables: 0,
        columns: 0,
        migration0064: 0,
        migration0065: 0,
      });

      await migrateDatabase(migratorUrl);
      expect(await journalTip()).toBe(String(newestJournalWhen));
      expect(await objectCounts()).toEqual({
        tables: 1,
        columns: 1,
        migration0064: 1,
        migration0065: 1,
      });
    } finally {
      await probe.end().catch(() => undefined);
    }
  } finally {
    await cloned.drop();
  }
});
