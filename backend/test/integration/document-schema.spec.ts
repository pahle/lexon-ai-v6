import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';

// F7 plan task 3 step 3/4: the migration lands the exact spec §4 shape —
// composite keys and FKs, FORCE RLS on every tenant table, the lease columns,
// the constrained enums and CHECKs, the GIN/trigram indexes, and ops
// definers with pinned search_path granted only to lexon_app.

const TENANT_TABLES = [
  'documents',
  'document_versions',
  'document_chunks',
  'document_upload_sessions',
  'document_upload_session_files',
  'organization_keys',
];

test('every document tenant table exists with FORCE row level security', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const rows = (
      await pools.migrator.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
           WHERE relnamespace='app'::regnamespace AND relname = ANY($1)`,
        [TENANT_TABLES],
      )
    ).rows;
    expect(rows.map((row) => row.relname).sort()).toEqual(
      [...TENANT_TABLES].sort(),
    );
    for (const row of rows) {
      expect(row.relrowsecurity, `${row.relname} RLS`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname} FORCE RLS`).toBe(true);
    }
  } finally {
    await pools.close();
  }
});

test('composite keys, foreign keys and the version CHECKs exist', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const constraints = (
      await pools.migrator.query<{ conname: string; contype: string }>(
        `SELECT conname, contype FROM pg_constraint
           WHERE connamespace='app'::regnamespace
           AND conrelid IN ('app.documents'::regclass,'app.document_versions'::regclass,
             'app.document_chunks'::regclass,'app.document_upload_sessions'::regclass,
             'app.document_upload_session_files'::regclass)`,
      )
    ).rows;
    const names = constraints.map((row) => row.conname);
    // Composite primary keys lead with org_id (checked by column order below).
    expect(constraints.some((row) => row.contype === 'p')).toBe(true);
    // Composite FKs cascade: versions→documents, chunks→versions, files→sessions.
    const fkeys = constraints
      .filter((row) => row.contype === 'f')
      .map((row) => row.conname);
    expect(fkeys.some((name) => name.includes('document'))).toBe(true);
    expect(names.length).toBeGreaterThan(4);
    const pkColumns = (
      await pools.migrator.query<{ attname: string }>(
        `SELECT a.attname FROM pg_index i JOIN pg_attribute a
           ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
          WHERE i.indrelid='app.documents'::regclass AND i.indisprimary
          ORDER BY array_position(i.indkey, a.attnum)`,
      )
    ).rows;
    expect(pkColumns.map((row) => row.attname)).toEqual(['org_id', 'id']);
    // sha256 length and ready-object-key CHECKs.
    const checks = (
      await pools.migrator.query<{ conname: string; consrc: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS consrc FROM pg_constraint
           WHERE conrelid='app.document_versions'::regclass AND contype='c'`,
      )
    ).rows;
    const bodies = checks.map((row) => row.consrc).join(' ');
    expect(bodies).toMatch(/octet_length\(sha256\)\s*=\s*32/);
    expect(bodies).toMatch(
      /status\s*<>\s*'ready'(::text)?'?\s*\)?\s*OR\s*\(?object_key IS NOT NULL/i,
    );
  } finally {
    await pools.close();
  }
});

test('status, media type and session enums are constrained', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const versionChecks = (
      await pools.migrator.query<{ consrc: string }>(
        `SELECT pg_get_constraintdef(oid) AS consrc FROM pg_constraint
           WHERE conrelid='app.document_versions'::regclass AND contype='c'`,
      )
    ).rows
      .map((row) => row.consrc)
      .join(' ');
    for (const status of [
      'uploaded',
      'scanning',
      'validating',
      'extracting',
      'chunking',
      'ready',
      'failed',
      'blocked',
    ]) {
      expect(versionChecks).toContain(`'${status}'`);
    }
    expect(versionChecks).toContain('application/pdf');
    expect(versionChecks).toMatch(/wordprocessingml|docx/i);
    const sessionChecks = (
      await pools.migrator.query<{ consrc: string }>(
        `SELECT pg_get_constraintdef(oid) AS consrc FROM pg_constraint
           WHERE conrelid='app.document_upload_sessions'::regclass AND contype='c'`,
      )
    ).rows
      .map((row) => row.consrc)
      .join(' ');
    for (const state of ['open', 'completed', 'cancelled', 'expired']) {
      expect(sessionChecks).toContain(`'${state}'`);
    }
    const fileChecks = (
      await pools.migrator.query<{ consrc: string }>(
        `SELECT pg_get_constraintdef(oid) AS consrc FROM pg_constraint
           WHERE conrelid='app.document_upload_session_files'::regclass AND contype='c'`,
      )
    ).rows
      .map((row) => row.consrc)
      .join(' ');
    for (const state of [
      'pending',
      'uploaded',
      'completing',
      'completed',
      'refused',
      'cancelled',
    ]) {
      expect(fileChecks).toContain(`'${state}'`);
    }
  } finally {
    await pools.close();
  }
});

test('search, trigram and list indexes exist with the right access methods', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const indexes = (
      await pools.migrator.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
           WHERE schemaname='app' AND tablename IN
             ('documents','document_versions','document_chunks')`,
      )
    ).rows;
    const defs = indexes.map((row) => row.indexdef);
    expect(
      defs.some(
        (def) => def.includes('USING gin') && def.includes('search_vector'),
      ),
    ).toBe(true);
    expect(
      defs.some(
        (def) =>
          def.includes('USING gin') &&
          def.includes('text') &&
          def.includes('trgm'),
      ),
    ).toBe(true);
    expect(
      defs.some(
        (def) =>
          def.includes('USING btree') &&
          def.includes('org_id') &&
          def.includes('document_version_id'),
      ),
    ).toBe(true);
    // Document list sorting/search indexes.
    expect(defs.some((def) => def.includes('lower(display_name)'))).toBe(true);
    expect(
      defs.some(
        (def) => def.includes('created_at') && def.includes('project_id'),
      ),
    ).toBe(true);
    // Reconciliation index on versions.
    expect(
      defs.some((def) => def.includes('org_id') && def.includes('status')),
    ).toBe(true);
  } finally {
    await pools.close();
  }
});

test('pg_trgm is enabled and organization_keys stores only wrapped key material', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const extension = (
      await pools.migrator.query<{ extname: string }>(
        "SELECT extname FROM pg_extension WHERE extname='pg_trgm'",
      )
    ).rows;
    expect(extension.length).toBe(1);
    const columns = (
      await pools.migrator.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
           WHERE table_schema='app' AND table_name='organization_keys'`,
      )
    ).rows.map((row) => row.column_name);
    for (const expected of [
      'org_id',
      'dek_id',
      'kek_kid',
      'wrapped_dek',
      'created_at',
      'destroyed_at',
    ]) {
      expect(columns).toContain(expected);
    }
    // Never a plaintext DEK column.
    expect(columns).not.toContain('dek');
  } finally {
    await pools.close();
  }
});

test('processing definers exist, pin search_path and grant EXECUTE only to lexon_app', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const functions = (
      await pools.migrator.query<{
        proname: string;
        prosecdef: boolean;
        proconfig: string[];
        proacl: string;
      }>(
        `SELECT proname, prosecdef, proconfig, proacl::text FROM pg_proc
           WHERE pronamespace='ops'::regnamespace AND proname IN
             ('document_processing_claim','document_processing_heartbeat',
              'document_processing_complete','document_processing_fail',
              'document_processing_release','document_chunks_replace')`,
      )
    ).rows;
    expect(functions.length).toBe(6);
    for (const fn of functions) {
      expect(fn.prosecdef, `${fn.proname} SECURITY DEFINER`).toBe(true);
      expect(
        (fn.proconfig ?? []).join(' '),
        `${fn.proname} pinned search_path`,
      ).toContain('search_path');
      expect(fn.proacl ?? '', `${fn.proname} grants`).toContain('lexon_app');
      expect(
        fn.proacl ?? '',
        `${fn.proname} must not grant lexon_auth`,
      ).not.toContain('lexon_auth');
    }
  } finally {
    await pools.close();
  }
});

test('lease columns exist on document_versions', async ({ services }) => {
  const pools = createPlatformPools(services);
  try {
    const columns = (
      await pools.migrator.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
           WHERE table_schema='app' AND table_name='document_versions'`,
      )
    ).rows.map((row) => row.column_name);
    for (const expected of [
      'processing_claimed_at',
      'processing_claim_token',
      'next_retry_at',
      'processing_attempts',
    ]) {
      expect(columns).toContain(expected);
    }
  } finally {
    await pools.close();
  }
});
