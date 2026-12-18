import { Client, type Pool } from 'pg';
import { readFile } from 'node:fs/promises';
export {
  bootstrapDatabase,
  configureRuntimeRolePasswords,
} from '../bootstrap.js';
export { migrateDatabase } from '../migrate.js';

export function roleUrl(
  base: string,
  role: string,
  password: string,
  database: string,
): string {
  const url = new URL(base);
  url.username = role;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
}
export async function cloneDatabase(
  adminUrl: string,
  template: string,
  database: string,
): Promise<void> {
  if (
    ![template, database].every((name) => /^[a-z][a-z0-9_]{0,62}$/.test(name))
  )
    throw new Error('Invalid fixture database name');
  const client = new Client({ connectionString: adminUrl });
  try {
    await client.connect();
    await client.query(
      `CREATE DATABASE "${database}" TEMPLATE "${template}" OWNER lexon_migrator`,
    );
  } finally {
    await client.end();
  }
}
export async function dropDatabase(
  adminUrl: string,
  database: string,
): Promise<void> {
  if (!/^lexon_test_[a-f0-9]+$/.test(database))
    throw new Error('Refusing to drop an unowned database');
  const client = new Client({ connectionString: adminUrl });
  try {
    await client.connect();
    // Pool.end() counts a client released while its socket close is still in
    // flight, so a forced drop reaches the backend first and delivers FATAL
    // 57P01 to that half-closed client as an uncaught socket error. Give
    // surviving backends a bounded window to exit on their own; a genuinely
    // leaked session is still removed by the forced drop below.
    const deadline = Date.now() + 10_000;
    for (;;) {
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname=$1 AND pid<>pg_backend_pid()`,
        [database],
      );
      if (rows[0]!.n === 0 || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  } finally {
    await client.end();
  }
}

/** A pool whose database is dropped during teardown must not crash the
 * process when a force-killed backend delivers FATAL 57P01 to a
 * half-closed client socket. Only the termination code is ignored; every
 * other client error still throws. */
export function ignoreTeardownTermination(pool: Pool): void {
  pool.on('connect', (client) => {
    client.on('error', (error: Error & { code?: string }) => {
      if (error.code !== '57P01') throw error;
    });
  });
}

/** A raw client held open across a drop, e.g. to assert the forced drop
 * drains its backend. Carries the same 57P01-tolerant socket handler as
 * pooled clients; a kill still surfaces as a query rejection. */
// Test-only session factory: unit tests that drive code paths requiring a
// registered tenant session wrap their fake clients here instead of reaching
// into the private tenant-session module — the boundary-sanctioned surface.
export { beginSession as beginTestSession } from '../tenant-session.js';

export async function openBackendClient(
  connectionString: string,
  onError?: (error: Error & { code?: string }) => void,
): Promise<Client> {
  const client = new Client({ connectionString });
  // The default surfaces unexpected deaths loudly; callers that deliberately
  // kill a connection pass their own scoped handler — never a global swallow.
  client.on(
    'error',
    onError ??
      ((error: Error & { code?: string }) => {
        if (error.code !== '57P01') throw error;
      }),
  );
  await client.connect();
  return client;
}

// Diagnostics on lock wait: a claim-lane writer stalled client-side leaves its
// followers in pg_stat_activity wait_event_type='Lock' until test timeout —
// which is exactly the 30s-hang signature CI showed. Poll the spec database so
// a hanging run reports its blocker instead of just failing late.
const LOCK_WAIT_POLL_MS = 1000;
const LOCK_WAIT_THRESHOLD_S = 2;

export function startLockWaitMonitor(
  postgresAdminUrl: string,
  dbName: string,
): () => Promise<void> {
  const client = new Client({ connectionString: postgresAdminUrl });
  let stopped = false;
  let poll: ReturnType<typeof setInterval> | undefined;
  const query = `
    SELECT a.pid, a.wait_event, a.state,
           round(extract(epoch from now()-a.query_start)::numeric,1) AS wait_s,
           pg_blocking_pids(a.pid) AS blockers,
           left(regexp_replace(a.query,'[[:space:]]+',' ','g'),180) AS query
    FROM pg_stat_activity a
    WHERE a.datname=$1 AND a.wait_event_type='Lock'
      AND now()-a.query_start > interval '${LOCK_WAIT_THRESHOLD_S} seconds'
    ORDER BY a.query_start`;
  const blockers = `
    SELECT b.pid, b.wait_event_type, b.wait_event, b.state,
           left(regexp_replace(b.query,'[[:space:]]+',' ','g'),180) AS query
    FROM pg_stat_activity b
    WHERE b.datname=$1 AND b.pid IN (
      SELECT unnest(pg_blocking_pids(a.pid))
      FROM pg_stat_activity a
      WHERE a.datname=$1 AND a.wait_event_type='Lock'
        AND now()-a.query_start > interval '${LOCK_WAIT_THRESHOLD_S} seconds'
    )`;
  void client
    .connect()
    .then(() => {
      poll = setInterval(() => {
        void (async () => {
          const waiters = await client.query(query, [dbName]);
          if (!waiters.rows.length) return;
          const holders = await client.query(blockers, [dbName]);
          console.error(
            `[lock-wait monitor] ${dbName} waits >${LOCK_WAIT_THRESHOLD_S}s:`,
            JSON.stringify({ waiters: waiters.rows, blockers: holders.rows }),
          );
        })().catch(() => undefined);
      }, LOCK_WAIT_POLL_MS);
      poll.unref();
    })
    .catch(() => undefined);
  return async () => {
    if (stopped) return;
    stopped = true;
    if (poll) clearInterval(poll);
    await client.end().catch(() => undefined);
  };
}

export async function revertProjectActorFacts0044ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0045 fix batch re-OR-REPLACE'd this migration's settle definers and
  // deny definers, so it unwinds first — newest-to-oldest, same rule the
  // 0043 caller documents below.
  await revertFixBatch0045ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0044_project_actor_facts',
    );
    if (!migration) throw new Error('Migration 0044 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0044_project_actor_facts so migrateDatabase replays it through
    // the real drizzle path: the access-loss definer family drops first, then
    // ai_mark_chat_deleted regains its 0026 body (the 0044 rewrite added
    // the lexon_project_access clause the 0043 rewind would orphan). The
    // drop+create — not CREATE OR REPLACE — mirrors the migration: the 0026
    // REVOKE stripped lexon_migrator's EXECUTE grant, which makes OR REPLACE
    // fail the function ACL check under PG 17.
    await client.query(`
      DROP FUNCTION auth.lexon_ai_actor_facts(uuid,uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_ai_access_loss_facts(uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_ai_finalize_access_loss(uuid,uuid,uuid,integer,integer,uuid,bigint);
      DROP FUNCTION ops.lexon_ai_access_loss_decide(uuid,uuid,uuid,uuid,text);
      DROP FUNCTION ops.lexon_ai_terminal_stream_proof(uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_ai_expire_access_loss(uuid,uuid,uuid,uuid);
      DROP FUNCTION ops.ai_mark_chat_deleted(uuid,uuid,uuid);
      CREATE FUNCTION ops.ai_mark_chat_deleted(input_org_id uuid,input_user_id uuid,input_chat_id uuid) RETURNS boolean
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $restore$
      DECLARE context_org uuid; context_user uuid; locked_chat app.chats%ROWTYPE;
      BEGIN
        context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
        context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
        IF context_org IS NULL OR context_user IS NULL OR input_chat_id IS NULL
          OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id THEN
          RETURN false;
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
        SELECT * INTO locked_chat FROM app.chats
          WHERE org_id=context_org AND id=input_chat_id AND owner_user_id=context_user
            AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN RETURN false; END IF;
        UPDATE app.chats SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
          WHERE org_id=context_org AND id=input_chat_id;
        RETURN true;
      END $restore$;
      REVOKE ALL ON FUNCTION ops.ai_mark_chat_deleted(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
      GRANT EXECUTE ON FUNCTION ops.ai_mark_chat_deleted(uuid,uuid,uuid) TO lexon_app;
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0044 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** Replays the statement chunks that define `names` from a migration file —
 * each `--> statement-breakpoint` chunk carries the CREATE plus its REVOKE/
 * GRANT lines, so replaying the chunk restores body and grants atomically.
 * Used by the fix-batch revert to hand the pre-0045 bodies back before the
 * journal row drops. Callers DROP first when the target was OR REPLACE'd. */
async function replayMigrationFunctions(
  client: Client,
  file: string,
  names: readonly string[],
): Promise<void> {
  const sql = await readFile(
    new URL(`../../../../drizzle/${file}`, import.meta.url),
    'utf8',
  );
  const statements = sql.split(/-->\s*statement-breakpoint/);
  for (const name of names) {
    const pattern = new RegExp(
      `CREATE( OR REPLACE)? FUNCTION ${name.replace('.', '\\.')}\\s*\\(`,
    );
    const statement = statements.find((chunk) => pattern.test(chunk));
    if (!statement) throw new Error(`Migration body for ${name} missing`);
    await client.query(statement);
  }
}

/** Replays one semicolon-terminated statement (used for policies, whose
 * migration chunks are interleaved with sibling policies and grants). */
async function replayMigrationStatement(
  client: Client,
  file: string,
  statementStart: RegExp,
): Promise<void> {
  const sql = await readFile(
    new URL(`../../../../drizzle/${file}`, import.meta.url),
    'utf8',
  );
  const match = statementStart.exec(sql);
  if (!match) throw new Error(`Migration statement missing in ${file}`);
  const end = sql.indexOf(';', match.index);
  if (end < 0) throw new Error(`Migration statement unterminated in ${file}`);
  await client.query(sql.slice(match.index, end + 1));
}

export async function revertDocumentActivationDurability0067ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0068 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentOcrIntegration0068ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0067_document_activation_durability',
    );
    if (!migration) throw new Error('Migration 0067 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_record_activation(uuid,uuid,uuid,text)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0067 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentOcrIntegration0068ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0069 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentOcrOrchestration0069ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0068_document_ocr_integration',
    );
    if (!migration) throw new Error('Migration 0068 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_chunk_texts(uuid,uuid)',
    );
    await client.query(
      'ALTER TABLE app.document_chunks DROP COLUMN IF EXISTS page_no',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0068 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentOcrOrchestration0069ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0070 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentPreview0070ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0069_document_ocr_orchestration',
    );
    if (!migration) throw new Error('Migration 0069 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_mark_queued(uuid,uuid,integer,integer)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_facts(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_wait(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_begin(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_progress(uuid,uuid,integer)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_finish(uuid,uuid,text,text)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_requeue(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_backfill_scan(integer)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_backfill_record(integer,integer)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_backfill_complete()',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_backfill_status()',
    );
    await client.query('DROP TABLE IF EXISTS ops.document_ocr_backfill');
    await client.query(
      'ALTER TABLE ops.outbox DROP CONSTRAINT IF EXISTS outbox_queue_name_check',
    );
    await client.query(
      "ALTER TABLE ops.outbox ADD CONSTRAINT outbox_queue_name_check CHECK (queue_name IS NULL OR queue_name IN ('ai-interactive','ai-batch','document'))",
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0069 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

function originalOcrFunctionBlock(
  migrationSql: string,
  functionPrefix: string,
): string {
  const marker = `CREATE FUNCTION ops.${functionPrefix}`;
  const start = migrationSql.indexOf(marker);
  if (start < 0)
    throw new Error(`Original OCR function ${functionPrefix} missing`);
  const end = migrationSql.indexOf('--> statement-breakpoint', start);
  if (end < 0)
    throw new Error(`Original OCR function ${functionPrefix} unterminated`);
  return migrationSql
    .slice(start, end)
    .trim()
    .replace('CREATE FUNCTION ops.', 'CREATE OR REPLACE FUNCTION ops.');
}

export async function revertLibraryCopyAudit0077ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0078 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertFolderCascade0078ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0077_library_copy_audit',
    );
    if (!migration) throw new Error('Migration 0077 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0077(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0077 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLibraryMove0076ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0077 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertLibraryCopyAudit0077ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0076_library_move',
    );
    if (!migration) throw new Error('Migration 0076 journal entry missing');
    await client.query('BEGIN');
    // 0076 adds the two move definers and the capture-delegate dispatcher.
    // Rewinding drops the definers, restores the captured predecessor and
    // removes the newest journal row so the drizzle migrator replays 0076 in
    // upgrade order.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.folder_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid)',
    );
    // Capture-delegate: the canonical name is a dispatcher and the
    // predecessor definition lives under the pre_0076 name. Rewinding drops
    // the dispatcher and restores the predecessor — correct in any landing
    // order because the capture is dynamic.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0076(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0076 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertFolderAudit0075ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0076 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertLibraryMove0076ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0075_folder_audit',
    );
    if (!migration) throw new Error('Migration 0075 journal entry missing');
    await client.query('BEGIN');
    // 0075 only replaces the audit validator. Rewinding restores the exact
    // 0073/0074-era body, then removes the newest journal row so the real
    // drizzle migrator replays 0075 in upgrade order.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await replayMigrationFunctions(client, '0073_document_lifecycle.sql', [
      'auth.lexon_validate_audit',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0075 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertFolderCascade0078ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0079 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertUploadDirectoryAudit0079ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0078_folder_cascade_delete',
    );
    if (!migration) throw new Error('Migration 0078 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.folder_delete_cascade(uuid,uuid,uuid,integer,integer)',
    );
    // 0078 granted the migrator execute on the two definer-internal helpers;
    // rewinding restores the exact 0074 privilege state.
    await client.query(
      'REVOKE EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) FROM lexon_migrator',
    );
    await client.query(
      'REVOKE EXECUTE ON FUNCTION ops.lexon_library_access(uuid,text,text,uuid,uuid) FROM lexon_migrator',
    );
    // 0078 drops the session folder FK so in-flight sessions survive a
    // cascade; rewinding restores the exact 0074 constraint shape.
    await client.query(
      'ALTER TABLE app.document_upload_sessions ADD CONSTRAINT upload_sessions_folder_fk FOREIGN KEY (org_id,folder_id) REFERENCES app.folders(org_id,id) ON DELETE RESTRICT',
    );
    // The audit validator is capture-delegate: the canonical name is a
    // dispatcher and the predecessor definition lives under the pre_0078
    // name. Rewinding drops the dispatcher and restores the predecessor —
    // correct in any landing order because the capture is dynamic.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0078(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0078 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMessageCitations0084ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0085/0086 are newer — the rewind chain is a linked list, each revert
  // first rewinds the migration one step newer so replay re-applies in order.
  await revertMemory0085ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0084_message_citations',
    );
    if (!migration) throw new Error('Migration 0084 journal entry missing');
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.message_search_activity');
    await client.query('DROP TABLE IF EXISTS app.message_citations');
    await client.query(
      'ALTER TABLE app.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_org_id_id_key',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0084 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMemory0085ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0086 is newer — rewind the actor-facts extension first so replay
  // re-applies the table migration and the definer extension in order.
  await revertMemoryActorFacts0086ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0085_memory',
    );
    if (!migration) throw new Error('Migration 0085 journal entry missing');
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.memory_settings');
    await client.query('DROP TABLE IF EXISTS app.memory_items');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0085 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMemoryActorFacts0086ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0087 is newer — rewind the memory audit validator extension first so
  // replay re-applies the actor-facts extension and audit admission in order.
  await revertMemoryAudit0087ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0086_memory_actor_facts',
    );
    if (!migration) throw new Error('Migration 0086 journal entry missing');
    await client.query('BEGIN');
    // The memory extension adds OUT columns, so its forward migration had to
    // DROP+CREATE the definer. Rewind restores the exact 0044 body and grants
    // by replaying the original migration chunk rather than hand-copying it.
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_ai_actor_facts(uuid,uuid,uuid,uuid)',
    );
    await replayMigrationFunctions(client, '0044_project_actor_facts.sql', [
      'auth.lexon_ai_actor_facts',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0086 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMemoryAudit0087ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0088 is newer — rewind the workflows migration first so replay re-applies
  // the memory audit validator and the workflow tables in order.
  await revertWorkflows0088ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0087_memory_audit',
    );
    if (!migration) throw new Error('Migration 0087 journal entry missing');
    await client.query('BEGIN');
    // Capture-delegate audit validator: dropping the 0087 dispatcher and
    // restoring the predecessor name returns admission to the exact post-0084
    // vocabulary until replay re-applies 0087.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0087(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0087 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertWorkflows0088ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0089 is newer — rewind quick actions first so replay re-applies the
  // workflow tables and the quick-action bindings in order.
  await revertQuickActions0089ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0088_workflows',
    );
    if (!migration) throw new Error('Migration 0088 journal entry missing');
    await client.query('BEGIN');
    // Tables first: their RLS policies reference the access definer, so the
    // function can only drop after the tables (and their policies) are gone.
    await client.query('DROP TABLE IF EXISTS app.workflow_shares');
    await client.query('DROP TABLE IF EXISTS app.workflows');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_workflow_access(uuid,uuid,uuid)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0088 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertQuickActions0089ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0090 is newer — rewind the audit vocabulary first so replay re-applies
  // the quick-action tables and audit admission in order.
  await revertWorkflowsAudit0090ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0089_quick_actions',
    );
    if (!migration) throw new Error('Migration 0089 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP TABLE IF EXISTS app.message_workflow_applications',
    );
    await client.query('DROP TABLE IF EXISTS app.quick_actions');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0089 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function migrationWhen(client: Client, tag: string): Promise<number> {
  const journal = JSON.parse(
    await readFile(
      new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
      'utf8',
    ),
  ) as { entries: Array<{ tag: string; when: number }> };
  const migration = journal.entries.find((entry) => entry.tag === tag);
  if (!migration) throw new Error(`Migration ${tag} journal entry missing`);
  return migration.when;
}

async function removeMigrationRow(client: Client, tag: string): Promise<void> {
  const removed = await client.query(
    'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
    [await migrationWhen(client, tag)],
  );
  if ((removed.rowCount ?? 0) !== 1)
    throw new Error(`Expected to remove the ${tag} migration journal row`);
}

/** Test-only newest-first inverse for the F17 migration block. The inverse is
 * deliberately explicit: replay is the authoritative forward migration, while
 * upgrade tests need the journal tip and dependent validator names restored
 * exactly before older migration replay can be proved. */
export async function revertUsageReconciliation0101ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertUsageQuotas0102ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.usage_reconciliation_candidates(timestamptz,integer);
      DROP FUNCTION IF EXISTS ops.usage_reconciliation_claim(timestamptz,integer,timestamptz);
      DROP FUNCTION IF EXISTS ops.usage_reconciliation_apply(uuid,uuid,uuid,text,integer,integer,integer,integer,text);
      DROP FUNCTION IF EXISTS ops.usage_reconciliation_mark_failure(uuid,uuid,uuid,text,timestamptz);
      DROP POLICY IF EXISTS usage_reconciliation_service_lane ON app.usage_events;
      DROP POLICY IF EXISTS usage_reconciliation_update_service_lane ON app.usage_events;
      DROP INDEX IF EXISTS app.usage_events_reconciliation_candidates;
      ALTER TABLE app.usage_events
        DROP CONSTRAINT IF EXISTS usage_events_reconciliation_attempts_check,
        DROP CONSTRAINT IF EXISTS usage_events_reconciliation_error_code_check,
        DROP COLUMN IF EXISTS reconciled_at,
        DROP COLUMN IF EXISTS reconciliation_attempts,
        DROP COLUMN IF EXISTS reconciliation_error_code,
        DROP COLUMN IF EXISTS reconciliation_next_attempt_at;
    `);
    await removeMigrationRow(client, '0101_usage_reconciliation');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertUsageQuotas0102ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertAuditReadModel0103ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.organization_usage_quotas');
    await removeMigrationRow(client, '0102_usage_quotas');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAuditReadModel0103ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertAuditExports0104ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP TRIGGER IF EXISTS lexon_deny_audit_update ON ops.audit_events;
      DROP TRIGGER IF EXISTS lexon_deny_audit_delete ON ops.audit_events;
      DROP TRIGGER IF EXISTS lexon_deny_audit_truncate ON ops.audit_events;
      DROP FUNCTION IF EXISTS auth.lexon_deny_audit_mutation();
      DROP FUNCTION IF EXISTS ops.lexon_audit_actor_search(uuid,uuid,text,integer);
      DROP POLICY IF EXISTS audit_actor_subject_select ON ops.audit_events;
      DROP POLICY IF EXISTS audit_insert_trusted_writer ON ops.audit_events;
      DROP POLICY IF EXISTS audit_migration_service_select ON ops.audit_events;
      DROP INDEX IF EXISTS ops.audit_events_org_time;
      DROP INDEX IF EXISTS ops.audit_events_org_type_time;
      DROP INDEX IF EXISTS ops.audit_events_actor_time;
      DROP INDEX IF EXISTS ops.audit_events_subject_time;
      ALTER TABLE ops.audit_events NO FORCE ROW LEVEL SECURITY;
      ALTER TABLE ops.audit_events DISABLE ROW LEVEL SECURITY;
      REVOKE SELECT ON ops.audit_events FROM lexon_app;
    `);
    await removeMigrationRow(client, '0103_audit_read_model');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAuditExports0104ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertF17AuditTaxonomy0105ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.audit_export_claim_next(timestamptz);
      DROP FUNCTION IF EXISTS ops.audit_expired_exports(timestamptz);
      DROP TABLE IF EXISTS app.audit_export_jobs;
    `);
    await removeMigrationRow(client, '0104_audit_exports');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertF17AuditTaxonomy0105ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleDeletion0106ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0105(jsonb) RENAME TO lexon_validate_audit',
    );
    await removeMigrationRow(client, '0105_f17_audit_taxonomy');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleDeletion0106ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleHold0107ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP TABLE IF EXISTS app.personal_export_jobs;
      DROP TABLE IF EXISTS app.lifecycle_deletion_work;
      DROP TABLE IF EXISTS app.retention_warning_items;
      DROP TABLE IF EXISTS app.retention_warning_batches;
      DROP TABLE IF EXISTS app.legal_holds;
      DROP TABLE IF EXISTS app.organization_retention_policies;
      DROP TRIGGER IF EXISTS deletion_ledger_no_update_delete ON ops.deletion_ledger;
      DROP TRIGGER IF EXISTS deletion_ledger_no_truncate ON ops.deletion_ledger;
      UPDATE ops.deletion_ledger
        SET document_id=resource_id
        WHERE document_id IS NULL AND resource_type='document';
      DELETE FROM ops.deletion_ledger WHERE document_id IS NULL;
      ALTER TABLE ops.deletion_ledger
        DROP CONSTRAINT IF EXISTS deletion_ledger_schema_version_check,
        DROP CONSTRAINT IF EXISTS deletion_ledger_resource_type_check,
        DROP CONSTRAINT IF EXISTS deletion_ledger_cause_check,
        DROP CONSTRAINT IF EXISTS deletion_ledger_version_shape_check,
        DROP CONSTRAINT IF EXISTS deletion_ledger_key_arrays_check,
        DROP COLUMN IF EXISTS schema_version,
        DROP COLUMN IF EXISTS resource_type,
        DROP COLUMN IF EXISTS resource_id,
        DROP COLUMN IF EXISTS stream_keys,
        DROP COLUMN IF EXISTS cache_keys;
      ALTER TABLE ops.deletion_ledger ALTER COLUMN document_id SET NOT NULL;
      ALTER TABLE ops.deletion_ledger
        ADD CONSTRAINT deletion_ledger_cause_check CHECK (cause IN ('document_delete','project_cascade'));
      CREATE TRIGGER deletion_ledger_no_update_delete
        BEFORE UPDATE OR DELETE ON ops.deletion_ledger
        FOR EACH ROW EXECUTE FUNCTION ops.deletion_ledger_append_only();
      CREATE TRIGGER deletion_ledger_no_truncate
        BEFORE TRUNCATE ON ops.deletion_ledger
        FOR EACH STATEMENT EXECUTE FUNCTION ops.deletion_ledger_append_only();
    `);
    await removeMigrationRow(client, '0106_lifecycle_deletion');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleHold0107ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleLegalHold0108ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lifecycle_assert_no_legal_hold(uuid,text,uuid)',
    );
    await removeMigrationRow(client, '0107_lifecycle_hold_enforcement');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleLegalHold0108ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleLedgerAppend0109ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP POLICY IF EXISTS legal_holds_select_tenant ON app.legal_holds;
      DROP POLICY IF EXISTS legal_holds_insert_manage ON app.legal_holds;
      DROP POLICY IF EXISTS legal_holds_update_manage ON app.legal_holds;
      DROP FUNCTION IF EXISTS ops.lexon_legal_hold_manage(uuid,uuid,text,uuid);
      DROP FUNCTION IF EXISTS ops.legal_hold_lift(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.legal_hold_set(uuid,uuid,text,uuid,text);
      CREATE POLICY legal_holds_tenant ON app.legal_holds FOR ALL TO lexon_app
        USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
        WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0108(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0108_lifecycle_legal_hold');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleLedgerAppend0109ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertProjectCascadeLifecycle0110ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lifecycle_ledger_append_v2(uuid,uuid,text,uuid,text,jsonb,jsonb,jsonb)',
    );
    await removeMigrationRow(client, '0109_lifecycle_ledger_append');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertProjectCascadeLifecycle0110ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertRetentionPolicyAudit0111ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await removeMigrationRow(client, '0110_project_cascade_lifecycle');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertRetentionPolicyAudit0111ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertRetentionSweep0112ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0111(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0111_retention_policy_audit');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertRetentionSweep0112ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertPersonalExport0113ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.retention_sweep_all(timestamptz,text,integer);
      DROP FUNCTION IF EXISTS ops.retention_sweep_org(uuid,timestamptz,text,integer);
      DROP FUNCTION IF EXISTS ops.lifecycle_ledger_append_v2(uuid,uuid,text,uuid,text,jsonb,jsonb,jsonb);
    `);
    await removeMigrationRow(client, '0112_retention_sweep');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertPersonalExport0113ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertPersonalExportContent0114ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.personal_export_expired(timestamptz);
      DROP FUNCTION IF EXISTS ops.personal_export_profile(uuid);
      DROP FUNCTION IF EXISTS ops.personal_export_claim_next(timestamptz);
    `);
    await removeMigrationRow(client, '0113_personal_export');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertPersonalExportContent0114ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertOrganizationDeletion0115ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.personal_export_message_batch(uuid,uuid,uuid,timestamptz,timestamptz,uuid,integer);
      DROP FUNCTION IF EXISTS ops.personal_export_resource_batch(uuid,text,uuid,uuid,uuid,integer);
    `);
    await removeMigrationRow(client, '0114_personal_export_content');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOrganizationDeletion0115ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertOrganizationDeletionExecution0116ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.organization_deletion_jobs');
    await removeMigrationRow(client, '0115_organization_deletion');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOrganizationDeletionExecution0116ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertOrganizationDeletionFinish0117ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.organization_deletion_initialize(uuid,uuid,timestamptz,text);
      DROP FUNCTION IF EXISTS ops.organization_deletion_claim_next(timestamptz);
    `);
    await removeMigrationRow(client, '0116_organization_deletion_execution');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOrganizationDeletionFinish0117ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertAccountDeletion0118ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.organization_deletion_complete(uuid,uuid,timestamptz);
      DROP FUNCTION IF EXISTS ops.organization_deletion_cleanup(uuid);
      DROP FUNCTION IF EXISTS ops.organization_deletion_destroy_key(uuid);
      DROP FUNCTION IF EXISTS ops.organization_deletion_set_error(uuid,text);
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0117(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0117_organization_deletion_finish');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAccountDeletion0118ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertAccountDeletionJobs0119ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await removeMigrationRow(client, '0118_account_deletion');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAccountDeletionJobs0119ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleDeletionAudit0120ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.account_deletion_finalize(uuid,uuid,timestamptz);
      DROP FUNCTION IF EXISTS ops.account_deletion_begin(uuid,timestamptz,text);
      DROP FUNCTION IF EXISTS ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text);
      DROP FUNCTION IF EXISTS ops.account_deletion_set_error(uuid,text);
      DROP FUNCTION IF EXISTS ops.account_deletion_claim_next(timestamptz);
      DROP FUNCTION IF EXISTS ops.account_deletion_revoke_sessions(uuid);
      DROP FUNCTION IF EXISTS ops.account_deletion_request(uuid,uuid);
      DROP TABLE IF EXISTS app.account_deletion_jobs;
    `);
    await removeMigrationRow(client, '0119_account_deletion_jobs');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertPlatformOrganizationDeletionVisibility0121ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertProjectCascadeQueueKeys0122ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_platform_organization(uuid)',
    );
    await replayMigrationFunctions(client, '0040_platform_console.sql', [
      'auth.lexon_platform_organization',
    ]);
    await client.query(`
      REVOKE ALL ON FUNCTION auth.lexon_platform_organization(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION auth.lexon_platform_organization(uuid) TO lexon_auth;
    `);
    await removeMigrationRow(
      client,
      '0121_platform_organization_deletion_visibility',
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertTabularReviewChatRead0183ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP POLICY chats_access_select ON app.chats;
      CREATE POLICY chats_access_select ON app.chats FOR SELECT TO lexon_app
      USING (
        org_id = NULLIF(current_setting('app.org_id',true),'')::uuid
        AND deleted_at IS NULL
        AND ops.lexon_org_member(org_id, NULLIF(current_setting('app.user_id',true),'')::uuid)
        AND ( (project_id IS NULL AND (
                 owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
                 OR EXISTS (SELECT 1 FROM app.chat_shares s
                      WHERE s.org_id=chats.org_id AND s.chat_id=chats.id
                        AND s.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)))
           OR (project_id IS NOT NULL
                AND ops.lexon_project_access(org_id, project_id,
                     NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
    `);
    await removeMigrationRow(client, '0183_tabular_review_chat_read');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertTabularLifecycle0182ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertTabularReviewChatRead0183ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.lexon_tabular_review_share_list(uuid,uuid);
      DROP FUNCTION IF EXISTS ops.tabular_review_activity_moment(uuid,uuid);
      DROP FUNCTION IF EXISTS ops.tabular_review_capture_deletion(uuid,uuid,uuid,text,text,boolean);
      DROP FUNCTION IF EXISTS ops.lexon_tabular_review_delete(uuid,uuid,text);
      DROP FUNCTION IF EXISTS ops.tabular_cleanup_pending();
      DROP FUNCTION IF EXISTS ops.tabular_cleanup_finish(uuid,uuid);
      DROP FUNCTION IF EXISTS ops.tabular_reviews_delete_for_document(uuid,uuid,uuid,text);
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0182(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0182_tabular_lifecycle');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertTabularAudit0181ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertTabularLifecycle0182ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0181(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0181_tabular_audit');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertTabularReviewCore0180ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertTabularAudit0181ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP TABLE IF EXISTS app.tabular_cells CASCADE;
      DROP TABLE IF EXISTS app.tabular_runs CASCADE;
      DROP TABLE IF EXISTS app.tabular_exports CASCADE;
      DROP TABLE IF EXISTS app.tabular_review_chats CASCADE;
      DROP TABLE IF EXISTS app.tabular_review_shares CASCADE;
      DROP TABLE IF EXISTS app.tabular_columns CASCADE;
      DROP TABLE IF EXISTS app.tabular_rows CASCADE;
      DROP TABLE IF EXISTS app.tabular_reviews CASCADE;
      DROP FUNCTION IF EXISTS ops.lexon_tabular_review_access(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.lexon_tabular_review_access_including_deleted(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.lexon_tabular_review_soft_delete(uuid,uuid);
    `);
    await removeMigrationRow(client, '0180_tabular_review_core');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** F19 word-add-in migrations 0200-0206 sit after the F13 tabular chain in
 * the merged journal. Rewinding any earlier migration must unwind this chain
 * first, newest-first exactly — the validator rename layers (0206 over 0203
 * over 0201 over 0200 over the pre-F19 chain) and the deletion-convergence
 * layers reverse in order so replay re-applies every layer forward. */
export async function revertWordAddinMigrations0200To0206ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const when = (tag: string) => {
      const migration = journal.entries.find((entry) => entry.tag === tag);
      if (!migration) throw new Error(`Migration ${tag} journal entry missing`);
      return migration.when;
    };
    const remove = async (tag: string) => {
      const removed = await client.query(
        'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
        [when(tag)],
      );
      if ((removed.rowCount ?? 0) !== 1)
        throw new Error(`Expected to remove the ${tag} migration journal row`);
    };
    await client.query('BEGIN');

    // F19 migrations 0200-0206 sit after the editor chain. Unwind them
    // newest-first exactly — the validator rename layers (0203 over 0201
    // over 0200 over the pre-F19 chain) and the deletion-convergence layers
    // must reverse in order so replay re-applies every layer forward.
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0206(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0206_word_addin_insertion_outcome_audit');

    await client.query(
      'DROP FUNCTION IF EXISTS ops.account_deletion_begin(uuid,timestamptz,text)',
    );
    await client.query(
      'ALTER FUNCTION ops.account_deletion_begin_pre_0205(uuid,timestamptz,text) RENAME TO account_deletion_begin',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) TO lexon_app',
    );
    await remove('0205_word_addin_account_deletion_convergence');

    await client.query(
      'DROP FUNCTION IF EXISTS ops.organization_deletion_cleanup(uuid)',
    );
    await client.query(
      'ALTER FUNCTION ops.organization_deletion_cleanup_pre_0204(uuid) RENAME TO organization_deletion_cleanup',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.organization_deletion_cleanup(uuid) TO lexon_app',
    );
    await remove('0204_word_addin_org_deletion_convergence');

    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0203(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0203_word_addin_insertion_audit');

    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_addin_purge_expired_handoff_tickets()',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_addin_purge_expired_refresh_grants()',
    );
    await remove('0202_word_addin_security_purge');

    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_addin_rotate_refresh_grant(bytea,bytea)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_addin_revoke_refresh_family(uuid,uuid,bytea)',
    );
    await client.query('DROP TABLE IF EXISTS app.word_addin_refresh_grants');
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0201(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0201_word_addin_refresh_grants');

    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_addin_consume_handoff_ticket(bytea)',
    );
    await client.query('DROP TABLE IF EXISTS app.word_addin_handoff_tickets');
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0200(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0200_word_addin_handoff_tickets');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** F14 editor migrations sit after the historical document chain. The
 * upgrade rewind tests exercise drizzle's newest-journal-row semantics, so
 * rewinding 0058 must first unwind these later migrations exactly; replay
 * then applies both the historical chain and the editor migrations forward. */

export async function revertEditorMigrations0160To0173ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const when = (tag: string) => {
      const migration = journal.entries.find((entry) => entry.tag === tag);
      if (!migration) throw new Error(`Migration ${tag} journal entry missing`);
      return migration.when;
    };
    const remove = async (tag: string) => {
      const removed = await client.query(
        'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
        [when(tag)],
      );
      if ((removed.rowCount ?? 0) !== 1)
        throw new Error(`Expected to remove the ${tag} migration journal row`);
    };
    await client.query('BEGIN');

    // 0173 layered the audit validator and added the container-aware
    // first-view definer. Reverse that layer before the editor-chain rewind
    // can reach 0164's validator layering.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid,text,text)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0173(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0173_library_document_first_view');

    // 0172 is self-contained: drop the draft reconciliation definer before
    // the working-draft table it classifies is rewound.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_editor_draft_object_live(text,text,text,text)',
    );
    await remove('0172_document_editor_draft_reconciliation');

    // 0171 is self-contained: drop the force-release definer before the lock
    // table/access definers it depends on are rewound.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_editor_force_release_lock(uuid,uuid,text,text,uuid,uuid)',
    );
    await remove('0171_document_editor_force_release');

    // 0170 layered lifecycle deletion convergence by renaming the prior
    // definers. Reverse newest-first exactly so the 0160-0169 table/column
    // rewind cannot strand references to editor tables or columns.
    for (const pair of [
      [
        'ops.document_deletion_object_keys(uuid,uuid)',
        'ops.document_deletion_object_keys_pre_0170(uuid,uuid)',
        'document_deletion_object_keys',
      ],
      [
        'ops.document_cleanup_finish(uuid,uuid)',
        'ops.document_cleanup_finish_pre_0170(uuid,uuid)',
        'document_cleanup_finish',
      ],
      [
        'ops.document_reconcile_delete_tombstone(uuid,uuid)',
        'ops.document_reconcile_delete_tombstone_pre_0170(uuid,uuid)',
        'document_reconcile_delete_tombstone',
      ],
      [
        'ops.organization_deletion_cleanup(uuid)',
        'ops.organization_deletion_cleanup_pre_0170(uuid)',
        'organization_deletion_cleanup',
      ],
      [
        'ops.project_delete(uuid,uuid,uuid,integer,text)',
        'ops.project_delete_pre_0170(uuid,uuid,uuid,integer,text)',
        'project_delete',
      ],
    ] as const) {
      await client.query(`DROP FUNCTION IF EXISTS ${pair[0]}`);
      await client.query(`ALTER FUNCTION ${pair[1]} RENAME TO ${pair[2]}`);
    }
    for (const signature of [
      'ops.document_cleanup_finish(uuid,uuid)',
      'ops.document_reconcile_delete_tombstone(uuid,uuid)',
      'ops.organization_deletion_cleanup(uuid)',
      'ops.project_delete(uuid,uuid,uuid,integer,text)',
    ])
      await client.query(`GRANT EXECUTE ON FUNCTION ${signature} TO lexon_app`);
    await remove('0170_document_editor_lifecycle_convergence');

    // 0169: constraint-helper execution grant is removed by dropping the function in 0163 rewind.
    await remove('0169_document_editor_anchor_execute');

    // 0168: exact-current-user attribution definer.
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_current_user_display_name(uuid,uuid)',
    );
    await remove('0168_document_editor_actor_name');

    // 0167: lifecycle write policies and grants.
    for (const policy of [
      'document_versions_project_access_update',
      'document_versions_library_access_update',
      'document_versions_project_access_delete',
      'document_versions_library_access_delete',
    ])
      await client.query(
        `DROP POLICY IF EXISTS ${policy} ON app.document_versions`,
      );
    await client.query(
      'REVOKE UPDATE,DELETE ON app.document_versions FROM lexon_app',
    );
    await remove('0167_document_editor_version_lifecycle');

    // 0166: quarantine fallback definers and temporary object-key column.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_quarantine_key(uuid,uuid,uuid)',
    );
    await client.query(
      'ALTER FUNCTION ops.document_processing_quarantine_key_pre_0166(uuid,uuid,uuid) RENAME TO document_processing_quarantine_key',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_record_activation(uuid,uuid,uuid,text)',
    );
    await client.query(
      'ALTER FUNCTION ops.document_processing_record_activation_pre_0166(uuid,uuid,uuid,text) RENAME TO document_processing_record_activation',
    );
    await client.query(
      'DROP INDEX IF EXISTS app.document_versions_editor_quarantine_key',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP COLUMN IF EXISTS editor_quarantine_object_key',
    );
    await remove('0166_document_editor_version_quarantine');

    // 0165 replaced exactly one lock delete policy; restore the 0162 body.
    await client.query(
      'DROP POLICY IF EXISTS document_editor_locks_delete ON app.document_editor_locks',
    );
    await replayMigrationStatement(
      client,
      '0162_document_editor_locks.sql',
      /CREATE POLICY document_editor_locks_delete\s/,
    );
    await remove('0165_document_editor_lock_expiry');

    // 0164 layered the audit validator by rename; reverse that layering.
    await client.query(
      'DROP FUNCTION IF EXISTS auth.lexon_validate_audit(jsonb)',
    );
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0164(jsonb) RENAME TO lexon_validate_audit',
    );
    await remove('0164_document_editor_audit');

    // 0163/0162/0161 introduce self-contained editor tables plus one shared
    // access definer. Drop newest-first so their version/document FKs vanish
    // before the lineage columns they reference.
    await client.query('DROP TABLE IF EXISTS app.document_edits CASCADE');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_editor_revision_anchor_valid(jsonb)',
    );
    await remove('0163_document_edits');
    await client.query(
      'DROP TABLE IF EXISTS app.document_editor_locks CASCADE',
    );
    await remove('0162_document_editor_locks');
    await client.query(
      'DROP TABLE IF EXISTS app.document_working_drafts CASCADE',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_document_access(uuid,uuid,uuid)',
    );
    await remove('0161_document_working_drafts');

    // 0160 lineage metadata.
    await client.query('DROP INDEX IF EXISTS app.document_versions_parent');
    await client.query(
      'DROP INDEX IF EXISTS app.document_versions_document_created',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP CONSTRAINT IF EXISTS document_versions_parent_fk',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP CONSTRAINT IF EXISTS document_versions_branch_label_shape',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP CONSTRAINT IF EXISTS document_versions_origin_check',
    );
    for (const column of ['branch_label', 'parent_version_id', 'origin'])
      await client.query(
        `ALTER TABLE app.document_versions DROP COLUMN IF EXISTS ${column}`,
      );
    await remove('0160_document_editor_versions');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentReconcileConverting0146ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The merged linear successors are F19's 0200 word-add-in block, then
  // F13's 0180 tabular block, then F14's 0160 editor block. Unwind all three
  // newest-first before direct 0145/0146 probes reach their own rows; nested
  // callers converge here exactly once.
  await revertWordAddinMigrations0200To0206ForUpgradeTest(migratorUrl);
  await revertTabularReviewCore0180ForUpgradeTest(migratorUrl);
  await revertEditorMigrations0160To0173ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`CREATE OR REPLACE FUNCTION ops.document_reconcile_stuck_versions(lease_before timestamptz)
RETURNS TABLE(org_id uuid, id uuid, created_by_user_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT v.org_id, v.id, v.created_by_user_id
  FROM app.document_versions v
  WHERE v.status IN ('scanning','validating','extracting','chunking')
    AND v.processing_claimed_at IS NOT NULL
    AND v.processing_claimed_at < lease_before;
$$`);
    await removeMigrationRow(client, '0146_document_reconcile_converting');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentProcessingRetryLease0145ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertDocumentReconcileConverting0146ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_release(uuid,uuid,uuid)',
    );
    await removeMigrationRow(client, '0145_document_processing_retry_lease');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSubagentRunHierarchy0140ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertDocumentProcessingRetryLease0145ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    // Rewind 0144 first: it only replaces lifecycle definers, so the exact
    // pre-F12 bodies are restored from their owning migrations before the
    // journal row is removed. The cancellation facts grant lives in a sibling
    // grant chunk in 0033, so it is restated explicitly after replay.
    await client.query(`
      DROP FUNCTION IF EXISTS ops.lifecycle_run_key_inventory(uuid,uuid[],text);
      DROP FUNCTION IF EXISTS ops.project_delete(uuid,uuid,uuid,integer,text);
      DROP FUNCTION IF EXISTS ops.organization_deletion_initialize(uuid,uuid,timestamptz,text);
      DROP FUNCTION IF EXISTS ops.retention_sweep_org(uuid,timestamptz,text,integer);
      DROP FUNCTION IF EXISTS ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text);
      DROP FUNCTION IF EXISTS ops.ai_chat_begin_delete_cancel(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.ai_chat_deleted_cancel_facts(uuid,uuid,uuid,integer,integer,uuid,bigint);
      DROP FUNCTION IF EXISTS ops.ai_chat_terminalize_deleted_runs(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.ai_purge_deleted_chat(uuid,uuid,uuid);
    `);
    await replayMigrationFunctions(client, '0033_chat_cleanup.sql', [
      'ops.ai_chat_begin_delete_cancel',
      'ops.ai_chat_deleted_cancel_facts',
      'ops.ai_chat_terminalize_deleted_runs',
      'ops.ai_purge_deleted_chat',
    ]);
    await replayMigrationFunctions(
      client,
      '0122_project_cascade_queue_keys.sql',
      ['ops.project_delete'],
    );
    await replayMigrationFunctions(
      client,
      '0116_organization_deletion_execution.sql',
      ['ops.organization_deletion_initialize'],
    );
    await replayMigrationFunctions(client, '0112_retention_sweep.sql', [
      'ops.retention_sweep_org',
    ]);
    await replayMigrationFunctions(client, '0119_account_deletion_jobs.sql', [
      'ops.lifecycle_chat_delete_service',
    ]);
    await client.query(`
      REVOKE ALL ON FUNCTION ops.ai_chat_deleted_cancel_facts(uuid,uuid,uuid,integer,integer,uuid,bigint) FROM PUBLIC,lexon_auth;
      GRANT EXECUTE ON FUNCTION ops.ai_chat_deleted_cancel_facts(uuid,uuid,uuid,integer,integer,uuid,bigint) TO lexon_app;
    `);
    await removeMigrationRow(client, '0144_subagent_lifecycle_chat_cleanup');
    // Rewind the complete F12 migration block newest-first. The retrieval
    // overloads are additive beside their F8 signatures, while the activity
    // table depends on the delegations table and the audit validator depends
    // on its immediately prior rename chain.
    await client.query(`
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0143(jsonb) RENAME TO lexon_validate_audit;
      DROP TABLE IF EXISTS app.message_subagent_activity;
      DROP FUNCTION IF EXISTS ops.document_chunk_read(uuid,integer,uuid[]);
      DROP FUNCTION IF EXISTS ops.document_retrieval_search(tsquery,tsquery,text,numeric,uuid,integer,integer,uuid,uuid,text,boolean,double precision,uuid[]);
      DROP FUNCTION IF EXISTS ops.document_context_read(uuid,integer,uuid[]);
    `);
    await removeMigrationRow(client, '0143_subagent_audit_taxonomy');
    await removeMigrationRow(client, '0142_subagent_message_activity');
    await removeMigrationRow(client, '0141_subagent_retrieval_scope');
    // The delegations table references the hierarchy columns through composite
    // foreign keys, so it drops first; dropping it also drops its indexes and
    // policies. The restrictive child-run policy and hierarchy constraints are
    // explicit because column drops alone must never be the only proof.
    await client.query(`
      DROP TABLE IF EXISTS app.ai_delegations;
      DROP POLICY IF EXISTS ai_runs_child_owner_only ON app.ai_runs;
      ALTER TABLE app.ai_runs
        DROP CONSTRAINT IF EXISTS ai_runs_root_fk,
        DROP CONSTRAINT IF EXISTS ai_runs_parent_fk,
        DROP CONSTRAINT IF EXISTS ai_runs_hierarchy_shape,
        DROP CONSTRAINT IF EXISTS ai_runs_subagent_child_only,
        DROP CONSTRAINT IF EXISTS ai_runs_depth_range;
      ALTER TABLE app.ai_runs
        DROP COLUMN IF EXISTS parent_run_id,
        DROP COLUMN IF EXISTS root_run_id,
        DROP COLUMN IF EXISTS depth;
    `);
    await removeMigrationRow(client, '0140_subagent_run_hierarchy');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAccountDeletionSkills0132ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0140-0183 have already been rewound by the 0124 entry point; this helper
  // rewinds only its own 0132 layer inside the established newest-first chain.
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    // CREATE OR REPLACE restores the pre-F21 sweep: the exact 0119 body
    // without the five skill DELETE statements.
    await client.query(`
CREATE OR REPLACE FUNCTION ops.account_deletion_begin(
  p_user uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  personal_org uuid;
  user_email text;
  chat app.chats%ROWTYPE;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT email INTO user_email FROM auth."user" WHERE id=p_user FOR UPDATE;
  IF user_email IS NULL THEN RAISE EXCEPTION 'account missing' USING ERRCODE='22023'; END IF;
  IF EXISTS (
    SELECT 1 FROM auth.member m
    JOIN auth.organization o ON o.id=m.organization_id
    WHERE m.user_id=p_user AND m.role='owner' AND o.kind='team' AND o.state='active'
      AND NOT EXISTS (SELECT 1 FROM auth.member other WHERE other.organization_id=m.organization_id
        AND other.role='owner' AND other.user_id<>p_user)
  ) THEN
    RAISE EXCEPTION 'sole team owner' USING ERRCODE='SLO01';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  IF personal_org IS NULL THEN RAISE EXCEPTION 'personal organization missing' USING ERRCODE='22023'; END IF;
  PERFORM ops.organization_deletion_initialize(personal_org,p_user,p_now,p_queue_prefix);
  FOR chat IN SELECT * FROM app.chats
    WHERE owner_user_id=p_user AND project_id IS NULL AND org_id<>personal_org
      AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    PERFORM ops.lifecycle_chat_delete_service(chat.org_id,chat.id,p_user,p_now,p_queue_prefix,'account_delete');
  END LOOP;
  DELETE FROM app.memory_items WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.memory_settings WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.quick_actions WHERE user_id=p_user;
  DELETE FROM app.workflow_shares WHERE user_id=p_user;
  DELETE FROM app.workflow_shares ws USING app.workflows w
   WHERE ws.org_id=w.org_id AND ws.workflow_id=w.id
     AND w.scope='personal' AND w.created_by=p_user;
  DELETE FROM app.workflows WHERE scope='personal' AND created_by=p_user;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) TO lexon_app;
    `);
    await removeMigrationRow(client, '0132_account_deletion_skills');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSkillDeletionLane0131ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0132 is newer — the account-deletion sweep unwinds first so replay
  // re-applies it after the lane vocabulary in journal order.
  await revertAccountDeletionSkills0132ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    // The lane vocabulary reverts to the pre-skill lists in lockstep with
    // the migration's three extension points.
    await client.query(
      `ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_resource_type_check`,
    );
    await client.query(
      `ALTER TABLE ops.deletion_ledger
         ADD CONSTRAINT deletion_ledger_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts'))`,
    );
    await client.query(
      `ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_cause_check`,
    );
    await client.query(
      `ALTER TABLE ops.deletion_ledger
         ADD CONSTRAINT deletion_ledger_cause_check CHECK (cause IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention'))`,
    );
    await client.query(
      `ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_resource_type_check`,
    );
    await client.query(
      `ALTER TABLE app.lifecycle_deletion_work
         ADD CONSTRAINT lifecycle_deletion_work_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts'))`,
    );
    await client.query(
      `ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_basis_check`,
    );
    await client.query(
      `ALTER TABLE app.lifecycle_deletion_work
         ADD CONSTRAINT lifecycle_deletion_work_basis_check CHECK (basis IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention'))`,
    );
    await client.query(
      `CREATE OR REPLACE FUNCTION ops.lifecycle_ledger_append_v2(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis text,p_object_keys jsonb,p_stream_keys jsonb,p_cache_keys jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $func$
DECLARE ledger_id uuid := gen_random_uuid();
BEGIN
  IF p_org IS NULL OR p_resource_id IS NULL
    OR p_resource_type NOT IN ('chat','workflow','project','account','organization','ai_run_artifacts','document')
    OR p_basis NOT IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention') THEN
    RETURN NULL;
  END IF;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
    VALUES (p_org,ledger_id,2,p_resource_type,p_resource_id,'[]'::jsonb,coalesce(p_object_keys,'[]'::jsonb),coalesce(p_stream_keys,'[]'::jsonb),coalesce(p_cache_keys,'[]'::jsonb),p_actor,p_basis);
  RETURN ledger_id;
END $func$`,
    );
    await removeMigrationRow(client, '0131_skill_deletion_lane');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMessageSkillActivity0130ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0131 is newer — the deletion-lane vocabulary unwinds first so replay
  // re-applies it after the activity table in journal order.
  await revertSkillDeletionLane0131ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.message_skill_activity');
    await removeMigrationRow(client, '0130_message_skill_activity');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSkillAudit0129ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0130 is newer — the skill activity receipts unwind first so replay
  // re-applies the audit admission and the activity table in journal order.
  await revertMessageSkillActivity0130ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0129(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0129_skill_audit');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertMatterPinnedSkills0128ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0129 is newer — the audit-vocabulary admission unwinds first so the
  // validator chain is whole when the pinned-skills table drops.
  await revertSkillAudit0129ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.matter_pinned_skills');
    await removeMigrationRow(client, '0128_matter_pinned_skills');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSkillUserPreferences0127ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertMatterPinnedSkills0128ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.skill_user_preferences');
    await removeMigrationRow(client, '0127_skill_user_preferences');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSkillReferences0126ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertSkillUserPreferences0127ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.skill_references');
    await removeMigrationRow(client, '0126_skill_references');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertSkills0125ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // F21 rewind chain head: the linked list is newest-first, so the skill
  // tables unwind before any migration they could FK-reference (projects,
  // users) is rewound deeper in the chain. Tables die before the access
  // definer because their policies reference it (0088 precedent).
  await revertSkillReferences0126ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.skill_shares');
    await client.query('DROP TABLE IF EXISTS app.skills');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_skill_access(uuid,uuid,uuid)',
    );
    await removeMigrationRow(client, '0125_skills');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleExportObjectCleanup0124ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The unified linear successors are F13's 0180 tabular block, F14's 0160
  // editor block, and then F12's 0140 block, even though 0125-0139 belong to
  // F21. Rewind them first so every older migration probe converges to its own
  // pre-image and forward replay re-applies the complete merged chain.
  await revertSubagentRunHierarchy0140ForUpgradeTest(migratorUrl);
  // 0125 is newer — the skills schema unwinds first so replay re-applies
  // the export-object cleanup and the skills tables in journal order.
  await revertSkills0125ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.organization_deletion_cleanup_ready(uuid);
      DROP FUNCTION IF EXISTS ops.organization_export_object_keys(uuid);
      DROP FUNCTION IF EXISTS ops.account_deletion_ready(uuid);
      DROP FUNCTION IF EXISTS ops.account_export_object_keys(uuid);
      DROP FUNCTION IF EXISTS ops.account_deletion_delete_export_rows(uuid);
    `);
    await removeMigrationRow(client, '0124_lifecycle_export_object_cleanup');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertRetentionAiArtifactKeyCleanup0123ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertLifecycleExportObjectCleanup0124ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.retention_ai_artifact_key_cleanup_batch(integer);
      DROP FUNCTION IF EXISTS ops.retention_ai_artifact_key_cleanup_complete(uuid,uuid);
    `);
    await removeMigrationRow(client, '0123_retention_ai_artifact_key_cleanup');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertProjectCascadeQueueKeys0122ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertRetentionAiArtifactKeyCleanup0123ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.project_delete(uuid,uuid,uuid,integer,text)',
    );
    await replayMigrationFunctions(
      client,
      '0110_project_cascade_lifecycle.sql',
      ['ops.project_delete'],
    );
    await removeMigrationRow(client, '0122_project_cascade_queue_keys');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLifecycleDeletionAudit0120ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertPlatformOrganizationDeletionVisibility0121ForUpgradeTest(
    migratorUrl,
  );
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`
      DROP FUNCTION IF EXISTS ops.lifecycle_deletion_failed_audit(uuid,uuid,text,timestamptz);
      DROP FUNCTION auth.lexon_validate_audit(jsonb);
      ALTER FUNCTION auth.lexon_validate_audit_pre_0120(jsonb) RENAME TO lexon_validate_audit;
    `);
    await removeMigrationRow(client, '0120_lifecycle_deletion_audit');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertWorkflowsAudit0090ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The merged chain carries F11's 0091-0092 and F17's 0101-0105 blocks after
  // 0090. Rewind follows the linear chain linkage — each revert cascades only
  // to the immediately-newer migration — so every migration rewinds exactly
  // once in newest-first order and replay re-applies the whole chain.
  await revertMessageWebActivity0091ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0090_workflows_audit',
    );
    if (!migration) throw new Error('Migration 0090 journal entry missing');
    await client.query('BEGIN');
    // Capture-delegate audit validator: dropping the 0090 dispatcher and
    // restoring the predecessor name returns admission to the exact post-0087
    // vocabulary until replay re-applies 0090.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0090(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0090 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertUserFeatureSettings0092ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0101 is the immediately-newer migration in the merged chain — cascade
  // to it so replay re-applies the whole chain in order. The
  // table carries no foreign keys; its RLS policies drop with the table.
  await revertUsageReconciliation0101ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0092_user_feature_settings',
    );
    if (!migration) throw new Error('Migration 0092 journal entry missing');
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.user_feature_settings');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0092 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
export async function revertMessageWebActivity0091ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0092 is the immediately-newer migration — the linear cascade through it
  // reaches F17's 0101-0105 block exactly once. The receipts table references
  // app.chat_messages(org_id,id), so this rewind must complete before the
  // 0084 revert can drop that unique constraint.
  await revertUserFeatureSettings0092ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0091_message_web_activity',
    );
    if (!migration) throw new Error('Migration 0091 journal entry missing');
    await client.query('BEGIN');
    await client.query('DROP TABLE IF EXISTS app.message_web_activity');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0091 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
export async function revertDocumentContextRead0083ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0084 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertMessageCitations0084ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0083_document_context_read',
    );
    if (!migration) throw new Error('Migration 0083 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_context_read(uuid,integer)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0083 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOcrPagesLibraryRls0082ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0083 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertDocumentContextRead0083ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0082_document_ocr_pages_library_rls',
    );
    if (!migration) throw new Error('Migration 0082 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP POLICY IF EXISTS document_version_ocr_pages_project_access_select ON app.document_version_ocr_pages',
    );
    await client.query(
      'DROP POLICY IF EXISTS document_version_ocr_pages_library_access_select ON app.document_version_ocr_pages',
    );
    // Restore the exact pre-0082 project-only policy body from 0065. Replaying
    // the migration statement avoids a hand-copied drift point in the rewind.
    await replayMigrationStatement(
      client,
      '0065_document_enrichment.sql',
      /CREATE POLICY document_version_ocr_pages_access_select/,
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0082 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertControlledRetrieval0081ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0082 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertOcrPagesLibraryRls0082ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0081_document_controlled_retrieval',
    );
    if (!migration) throw new Error('Migration 0081 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_retrieval_search(tsquery,tsquery,text,numeric,uuid,integer,integer,uuid,uuid,text,boolean,double precision)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_chunk_read(uuid,integer)',
    );
    await client.query('GRANT SELECT ON app.document_chunks TO lexon_app');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0081 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLanguageAwareIndexing0080ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0081 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertControlledRetrieval0081ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0080_language_aware_indexing',
    );
    if (!migration) throw new Error('Migration 0080 journal entry missing');
    await client.query('BEGIN');
    // Restore the pre-0080 write-path definers first so nothing references
    // the config objects or helper while they are dropped. The bodies come
    // straight out of the migration files that last defined them (0053 for
    // the born-digital path — 0063 only mentions it in a comment — and 0072
    // for the OCR path), so the rewind cannot drift from what replay expects.
    await replayMigrationFunctions(client, '0053_documents.sql', [
      'ops.document_chunks_replace',
    ]);
    await replayMigrationFunctions(client, '0072_document_ocr_batching.sql', [
      'ops.document_ocr_integrate',
    ]);
    await client.query(
      'DROP FUNCTION IF EXISTS ops.lexon_search_config_for_language(text)',
    );
    await client.query(
      'ALTER TABLE app.document_chunks DROP COLUMN IF EXISTS ocr_low_confidence',
    );
    // Restore the pre-0080 data shape: every row sat at the 'english' default
    // because no write path ever stamped anything else. Replay re-derives the
    // language-aware values through the backfill, so rewound rows must not
    // carry migrated values forward or the backfill verification becomes
    // vacuous.
    await client.query(
      "UPDATE app.document_chunks SET search_config='english' WHERE search_config<>'english'",
    );
    await client.query(
      'DROP TEXT SEARCH CONFIGURATION IF EXISTS app.lexon_indonesian',
    );
    await client.query(
      'DROP TEXT SEARCH DICTIONARY IF EXISTS app.lexon_indonesian_stop',
    );
    await client.query(
      'DROP TEXT SEARCH DICTIONARY IF EXISTS app.lexon_legal_syn',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0080 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertUploadDirectoryAudit0079ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0080 is newer — the rewind chain is a linked list, each revert first
  // rewinds the migration one step newer so replay re-applies in order.
  await revertLanguageAwareIndexing0080ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0079_upload_directory_audit',
    );
    if (!migration) throw new Error('Migration 0079 journal entry missing');
    await client.query('BEGIN');
    // The folder foreign-key drop is owned by 0078, which is always older in
    // the final ordering — rewinding 0079 restores the post-0078 state, so the
    // constraint stays dropped here; 0078's own rewind restores it.
    // Capture-delegate: the canonical name is a dispatcher and the
    // predecessor definition lives under the pre_0079 name. Rewinding drops
    // the dispatcher and restores the predecessor — correct in any landing
    // order because the capture is dynamic.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb)');
    await client.query(
      'ALTER FUNCTION auth.lexon_validate_audit_pre_0079(jsonb) RENAME TO lexon_validate_audit',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0079 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertLibrary0074ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0075 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertFolderAudit0075ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0074_library',
    );
    if (!migration) throw new Error('Migration 0074 journal entry missing');
    await client.query('BEGIN');
    // Policies depend on the new columns/functions; restore-order reversal
    // therefore drops them before the container columns disappear.
    for (const [table, policy] of [
      ['documents', 'documents_project_access_select'],
      ['documents', 'documents_library_access_select'],
      ['documents', 'documents_project_access_insert'],
      ['documents', 'documents_library_access_insert'],
      ['documents', 'documents_project_access_update'],
      ['documents', 'documents_library_access_update'],
      ['document_versions', 'document_versions_project_access_select'],
      ['document_versions', 'document_versions_library_access_select'],
      ['document_versions', 'document_versions_project_access_insert'],
      ['document_versions', 'document_versions_library_access_insert'],
      ['document_chunks', 'document_chunks_project_access_select'],
      ['document_chunks', 'document_chunks_library_access_select'],
      ['document_upload_sessions', 'upload_sessions_project_access_select'],
      ['document_upload_sessions', 'upload_sessions_library_access_select'],
      ['document_upload_sessions', 'upload_sessions_project_access_insert'],
      ['document_upload_sessions', 'upload_sessions_library_access_insert'],
      ['document_upload_sessions', 'upload_sessions_project_access_update'],
      ['document_upload_sessions', 'upload_sessions_library_access_update'],
      [
        'document_upload_session_files',
        'upload_session_files_project_access_select',
      ],
      [
        'document_upload_session_files',
        'upload_session_files_library_access_select',
      ],
      [
        'document_upload_session_files',
        'upload_session_files_project_access_insert',
      ],
      [
        'document_upload_session_files',
        'upload_session_files_library_access_insert',
      ],
      [
        'document_upload_session_files',
        'upload_session_files_project_access_update',
      ],
      [
        'document_upload_session_files',
        'upload_session_files_library_access_update',
      ],
    ] as const)
      await client.query(`DROP POLICY IF EXISTS ${policy} ON app.${table}`);
    await client.query(
      'DROP TRIGGER IF EXISTS documents_folder_reference_validate ON app.documents',
    );
    await client.query(
      'DROP TRIGGER IF EXISTS upload_sessions_folder_reference_validate ON app.document_upload_sessions',
    );
    // Dropping folders cascades only the two inbound folder FKs. Project FKs,
    // document rows and upload rows remain because they predate the migration.
    await client.query('DROP TABLE IF EXISTS app.folders CASCADE');
    await client.query('DROP TABLE IF EXISTS ops.deletion_ledger CASCADE');
    for (const table of ['documents', 'document_upload_sessions'] as const) {
      await client.query(
        `ALTER TABLE app.${table} DROP CONSTRAINT IF EXISTS ${table === 'documents' ? 'documents' : 'upload_sessions'}_container_check`,
      );
      for (const column of [
        'folder_id',
        'library_owner_user_id',
        'library_kind',
        'library_scope',
      ])
        await client.query(
          `ALTER TABLE app.${table} DROP COLUMN IF EXISTS ${column}`,
        );
      await client.query(
        `ALTER TABLE app.${table} ALTER COLUMN project_id SET NOT NULL`,
      );
    }
    await client.query(
      'ALTER TABLE app.document_upload_session_files DROP COLUMN IF EXISTS relative_path',
    );
    for (const fn of [
      'ops.folder_validate_write()',
      'ops.folder_reference_validate()',
      'ops.lexon_library_access(uuid,text,text,uuid,uuid)',
      'ops.deletion_ledger_append_only()',
      'ops.document_deletion_object_keys(uuid,uuid)',
      'ops.document_deletion_version_ids(uuid,uuid)',
    ])
      await client.query(`DROP FUNCTION IF EXISTS ${fn}`);
    // 0074 replaces the 0073 deletion definers only to add ledger capture.
    // Rewinding restores the exact 0073 bodies and their terminal grants.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_mark_deleted(uuid,uuid,uuid)',
    );
    await replayMigrationFunctions(client, '0073_document_lifecycle.sql', [
      'ops.document_mark_deleted',
    ]);
    await client.query(
      'DROP FUNCTION IF EXISTS ops.project_delete(uuid,uuid,uuid,integer)',
    );
    await replayMigrationFunctions(client, '0073_document_lifecycle.sql', [
      'ops.project_delete',
    ]);
    for (const policy of [
      'documents_access_select',
      'documents_access_insert',
      'documents_access_update',
      'document_versions_access_select',
      'document_versions_access_insert',
      'document_chunks_access_select',
      'upload_sessions_access_select',
      'upload_sessions_access_insert',
      'upload_sessions_access_update',
      'upload_session_files_access_select',
      'upload_session_files_access_insert',
      'upload_session_files_access_update',
    ])
      await replayMigrationStatement(
        client,
        '0053_documents.sql',
        new RegExp(`CREATE POLICY ${policy}\\s`),
      );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0074 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentLifecycle0073ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0074 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertLibrary0074ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0073_document_lifecycle',
    );
    if (!migration) throw new Error('Migration 0073 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_derived_object_state(uuid,uuid,uuid,text,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_finish(uuid,uuid,text,text)',
    );
    await replayMigrationFunctions(
      client,
      '0069_document_ocr_orchestration.sql',
      ['ops.document_ocr_finish'],
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_ocr_finish(uuid,uuid,text,text) TO lexon_app',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_finish(uuid,uuid,text,text,uuid)',
    );
    await replayMigrationFunctions(client, '0070_document_preview.sql', [
      'ops.document_preview_finish',
    ]);
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid) TO lexon_app',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_cleanup_finish(uuid,uuid)',
    );
    await replayMigrationFunctions(client, '0060_document_cleanup.sql', [
      'ops.document_cleanup_finish',
    ]);
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_cleanup_finish(uuid,uuid) TO lexon_app',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_reconcile_delete_tombstone(uuid,uuid)',
    );
    await replayMigrationFunctions(client, '0057_document_reconcile.sql', [
      'ops.document_reconcile_delete_tombstone',
    ]);
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_reconcile_delete_tombstone(uuid,uuid) TO lexon_app',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_mark_deleted(uuid,uuid,uuid)',
    );
    await replayMigrationFunctions(client, '0060_document_cleanup.sql', [
      'ops.document_mark_deleted',
    ]);
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) TO lexon_app',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.project_delete(uuid,uuid,uuid,integer)',
    );
    await replayMigrationFunctions(client, '0060_document_cleanup.sql', [
      'ops.project_delete',
    ]);
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) TO lexon_app',
    );
    await replayMigrationFunctions(client, '0066_document_accepted_types.sql', [
      'auth.lexon_validate_audit',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0073 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentOcrBatching0072ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0073 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentLifecycle0073ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0072_document_ocr_batching',
    );
    if (!migration) throw new Error('Migration 0072 journal entry missing');
    const integration0068 = await readFile(
      new URL(
        '../../../../drizzle/0068_document_ocr_integration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const orchestration0069 = await readFile(
      new URL(
        '../../../../drizzle/0069_document_ocr_orchestration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const restores = [
      originalOcrFunctionBlock(integration0068, 'document_ocr_chunk_texts('),
      originalOcrFunctionBlock(integration0068, 'document_ocr_integrate('),
      originalOcrFunctionBlock(orchestration0069, 'document_ocr_facts('),
      originalOcrFunctionBlock(orchestration0069, 'document_ocr_begin('),
      originalOcrFunctionBlock(orchestration0069, 'document_ocr_requeue('),
    ];
    await client.query('BEGIN');
    for (const sql of restores) await client.query(sql);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0072 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentEnrichmentRetry0071ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0072 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentOcrBatching0072ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0071_document_enrichment_retry',
    );
    if (!migration) throw new Error('Migration 0071 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_ocr_user_requeue(uuid,uuid,uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_user_requeue(uuid,uuid,uuid,uuid)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0071 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentPreview0070ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // Newest-first rewind chain: rewinding 0070 must first remove the 0071
  // user-facing retry lane (whose own rewind first removes 0072), then
  // replay reaches both newer migrations.
  await revertDocumentEnrichmentRetry0071ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0070_document_preview',
    );
    if (!migration) throw new Error('Migration 0070 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_mark_preparing(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_facts(uuid,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_finish(uuid,uuid,text,text,uuid)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_preview_requeue(uuid,uuid)',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP COLUMN IF EXISTS preview_attempts',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0070 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentAcceptedTypes0066ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0067 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentActivationDurability0067ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0066_document_accepted_types',
    );
    if (!migration) throw new Error('Migration 0066 journal entry missing');
    await client.query('BEGIN');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_converted(uuid,uuid,uuid,uuid,jsonb)',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP COLUMN IF EXISTS processing_metadata',
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP CONSTRAINT IF EXISTS document_versions_media_type_check',
    );
    await client.query(
      "ALTER TABLE app.document_versions ADD CONSTRAINT document_versions_media_type_check CHECK (media_type IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'))",
    );
    await client.query(
      'ALTER TABLE app.document_versions DROP CONSTRAINT IF EXISTS document_versions_status_check',
    );
    await client.query(
      "ALTER TABLE app.document_versions ADD CONSTRAINT document_versions_status_check CHECK (status IN ('uploaded','scanning','validating','extracting','chunking','ready','failed','blocked'))",
    );
    await replayMigrationFunctions(client, '0053_documents.sql', [
      'ops.document_processing_claim',
    ]);
    await replayMigrationFunctions(client, '0058_document_stage_advance.sql', [
      'ops.document_processing_advance',
    ]);
    await client.query('DROP FUNCTION ops.document_retry(uuid,uuid,uuid,uuid)');
    await replayMigrationFunctions(
      client,
      '0064_document_retry_latest_target.sql',
      ['ops.document_retry'],
    );
    await replayMigrationFunctions(client, '0056_document_audit_events.sql', [
      'auth.lexon_validate_audit',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0066 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocumentEnrichment0065ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  await revertDocumentAcceptedTypes0066ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0065_document_enrichment',
    );
    if (!migration) throw new Error('Migration 0065 journal entry missing');
    // Reverses 0065 exactly: the OCR page table is new and dropped outright;
    // every enrichment column is additive on document_versions and dropped in
    // reverse declaration order. No existing table or function body changes.
    await client.query('DROP TABLE IF EXISTS app.document_version_ocr_pages');
    for (const column of [
      'preview_rendition_object_id',
      'preview_failure_reason',
      'preview_state',
      'converted_pdf_object_id',
      'ocr_artifact_object_id',
      'ocr_attempts',
      'ocr_failure_reason',
      'ocr_page_limit_total',
      'ocr_pages_total',
      'ocr_pages_done',
      'ocr_state',
    ])
      await client.query(
        `ALTER TABLE app.document_versions DROP COLUMN IF EXISTS ${column}`,
      );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0065 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentRetryLatestTarget0064ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0065 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentEnrichment0065ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0064_document_retry_latest_target',
    );
    if (!migration) throw new Error('Migration 0064 journal entry missing');
    // 0064 replaced the retry definer in place. The rewind restores the
    // 0061 body so replay re-applies 0064 cleanly — the same discipline as
    // the processing-definer restoration in the 0063 rewind.
    await client.query('DROP FUNCTION ops.document_retry(uuid,uuid,uuid,uuid)');
    await client.query(`
CREATE FUNCTION ops.document_retry(input_org_id uuid,input_user_id uuid,input_document_id uuid,input_version_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  row_version app.document_versions%ROWTYPE;
  target uuid;
  access text;
  resume_stage text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_document_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  IF access='none' THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  IF access NOT IN ('owner','editor') THEN
    RETURN jsonb_build_object('result','forbidden');
  END IF;
  target:=COALESCE(input_version_id,locked_document.current_version_id);
  IF target IS NULL THEN RETURN jsonb_build_object('result','not_found'); END IF;
  SELECT * INTO row_version FROM app.document_versions
    WHERE org_id=context_org AND id=target AND document_id=input_document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  IF row_version.status IS DISTINCT FROM 'failed' THEN
    RETURN jsonb_build_object('result','not_retryable');
  END IF;
  resume_stage:=COALESCE(row_version.stage,'scanning');
  IF resume_stage NOT IN ('scanning','validating','extracting','chunking') THEN
    resume_stage:='scanning';
  END IF;
  UPDATE app.document_versions SET
    status=resume_stage,
    stage=NULL,
    reason_code=NULL,
    processing_attempts=0,
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
    WHERE org_id=context_org AND id=target;
  RETURN jsonb_build_object('result','retried','versionId',target);
END $$;
`);
    await client.query(
      'REVOKE ALL ON FUNCTION ops.document_retry(uuid,uuid,uuid,uuid) FROM PUBLIC,lexon_auth',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_retry(uuid,uuid,uuid,uuid) TO lexon_app',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0064 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentPipelineAudit0063ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0064 is newer — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentRetryLatestTarget0064ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0063_document_pipeline_audit',
    );
    if (!migration) throw new Error('Migration 0063 journal entry missing');
    // 0063 dropped and recreated the processing definers. The rewind must
    // restore the pre-0063 (0053) bodies, not merely drop: replay re-applies
    // 0063 whose first statements DROP the pair, and a plain DROP errors when
    // nothing exists — the same discipline as project_delete in the 0060
    // rewind.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text)',
    );
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_fail(uuid,uuid,uuid,text,text)',
    );
    await client.query(`
CREATE OR REPLACE FUNCTION ops.document_processing_complete(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_status text, input_object_key text, input_page_count integer,
  input_low_text_pages jsonb, input_language text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; owner_document uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_status NOT IN ('ready','blocked') THEN
    RETURN jsonb_build_object('completed',false); END IF;
  UPDATE app.document_versions SET
    status=input_status,
    object_key=COALESCE(input_object_key,object_key),
    page_count=COALESCE(input_page_count,page_count),
    low_text_pages=COALESCE(input_low_text_pages,low_text_pages),
    language=COALESCE(input_language,language),
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
   RETURNING document_id INTO owner_document;
  IF NOT FOUND THEN RETURN jsonb_build_object('completed',false); END IF;
  -- Highest ready version becomes current in the same transaction, so a
  -- version is never promoted before its chunks exist (chunks are written
  -- first through document_chunks_replace inside the claim).
  UPDATE app.documents d SET current_version_id=(
    SELECT v.id FROM app.document_versions v
     WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
     ORDER BY v.version_number DESC LIMIT 1), updated_at=clock_timestamp()
   WHERE d.org_id=input_org_id AND d.id=owner_document;
  RETURN jsonb_build_object('completed',true);
END $$;
`);
    await client.query(`
CREATE OR REPLACE FUNCTION ops.document_processing_fail(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_stage text, input_reason_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('failed',false); END IF;
  UPDATE app.document_versions SET
    status='failed',
    stage=input_stage,
    reason_code=input_reason_code,
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('failed',false); END IF;
  RETURN jsonb_build_object('failed',true);
END $$;
`);
    // 0053's grant posture must be restored or the recreated definers keep
    // default PUBLIC EXECUTE — same REVOKE/GRANT the migration applies.
    await client.query(
      'REVOKE ALL ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) FROM PUBLIC,lexon_auth',
    );
    await client.query(
      'REVOKE ALL ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) FROM PUBLIC,lexon_auth',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) TO lexon_app',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) TO lexon_app',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0063 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentFirstView0062ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0063 is newer and drizzle's migrator applies only entries newer than the
  // journal tip — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentPipelineAudit0063ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0062_document_first_view',
    );
    if (!migration) throw new Error('Migration 0062 journal entry missing');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0062 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentRetry0061ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0062 is newer and drizzle's migrator applies only entries newer than the
  // journal tip — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentFirstView0062ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0061_document_retry',
    );
    if (!migration) throw new Error('Migration 0061 journal entry missing');
    // Reverses 0061 exactly: the retry definer is new and dropped outright;
    // nothing else in the migration mutates existing objects.
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_retry(uuid,uuid,uuid,uuid)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0061 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentCleanup0060ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0061 is newer and drizzle's migrator applies only entries newer than the
  // journal tip — rewind newest-first so replay re-applies the whole chain.
  await revertDocumentRetry0061ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0060_document_cleanup',
    );
    if (!migration) throw new Error('Migration 0060 journal entry missing');
    // Reverses 0060 exactly: the cleanup functions are new and dropped
    // outright; project_delete reverts to its 0049 shape (the document
    // fanout lines are the only delta, so dropping and recreating from the
    // original body would be equivalent — simplest honest rewind is the
    // fanout-free original signature recreated verbatim).
    for (const fn of [
      'ops.document_cleanup_pending(timestamptz)',
      'ops.document_cleanup_finish(uuid,uuid)',
      'ops.document_mark_deleted(uuid,uuid,uuid)',
    ])
      await client.query(`DROP FUNCTION IF EXISTS ${fn}`);
    await client.query('DROP TABLE IF EXISTS app.document_deletion_work');
    await client.query(
      'DROP FUNCTION ops.project_delete(uuid,uuid,uuid,integer)',
    );
    await client.query(
      `CREATE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_project app.projects%ROWTYPE;
  chat_row app.chats%ROWTYPE;
  chat_run_ids uuid[];
  chat_permit_refs jsonb;
  run_id uuid;
  chats jsonb := '[]'::jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_project_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR input_grace_ms IS NULL OR input_grace_ms < 1
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
  SELECT * INTO locked_project FROM app.projects
    WHERE org_id=context_org AND id=input_project_id FOR UPDATE;
  IF NOT FOUND OR locked_project.owner_user_id IS DISTINCT FROM context_user THEN
    RETURN NULL;
  END IF;
  FOR chat_row IN
    SELECT * FROM app.chats
      WHERE org_id=context_org AND project_id=input_project_id AND deleted_at IS NULL
      ORDER BY id FOR UPDATE
  LOOP
    UPDATE app.chats SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE org_id=chat_row.org_id AND id=chat_row.id;
    SELECT array_agg(cr.run_id ORDER BY cr.run_id) INTO chat_run_ids
      FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id AND cr.chat_id=chat_row.id;
    chat_run_ids:=COALESCE(chat_run_ids,'{}'::uuid[]);
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'orgId',p.org_id,'runId',p.run_id,'sequence',p.sequence,
        'expectedVersion',p.expected_version,'stepId',p.step_id,
        'fence',p.fence,'slot',p.slot,'ownerToken',p.owner_token)
        ORDER BY p.run_id,p.sequence),'[]'::jsonb) INTO chat_permit_refs
      FROM app.ai_step_permit_references p
      WHERE p.org_id=chat_row.org_id AND p.user_id=chat_row.owner_user_id
        AND p.run_id=ANY(chat_run_ids);
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES (chat_row.org_id,chat_row.owner_user_id,chat_row.id,'grace',
        chat_run_ids,chat_permit_refs,clock_timestamp()+input_grace_ms*interval '1 millisecond');
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=clock_timestamp()
      WHERE r.org_id=chat_row.org_id AND r.initiating_user_id=chat_row.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
          AND cr.chat_id=chat_row.id AND cr.run_id=r.id AND cr.kind='answer');
    FOREACH run_id IN ARRAY chat_run_ids LOOP
      PERFORM pg_notify('lexon_chat_deleted',run_id::text);
    END LOOP;
    chats:=chats || jsonb_build_object(
      'chatId',chat_row.id,'ownerUserId',chat_row.owner_user_id,'runIds',chat_run_ids);
  END LOOP;
  DELETE FROM app.projects WHERE org_id=context_org AND id=input_project_id;
  RETURN jsonb_build_object('chatCount',jsonb_array_length(chats),'chats',chats);
END $$;`,
    );
    // 0049's grant posture must be restored or the recreated definer keeps
    // default PUBLIC EXECUTE — same REVOKE/GRANT the migration applies.
    await client.query(
      'REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) FROM PUBLIC,lexon_auth,lexon_migrator',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) TO lexon_app',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0060 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentExtraction0059ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0060 is newer and drizzle's migrator applies only entries newer
  // than the last recorded migration, so the cleanup lane must be unwound
  // first or the extraction replay would be skipped entirely.
  await revertDocumentCleanup0060ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0059_document_extraction',
    );
    if (!migration) throw new Error('Migration 0059 journal entry missing');
    await client.query(
      'DROP FUNCTION IF EXISTS ops.document_processing_extracted(uuid,uuid,uuid,integer,jsonb,text)',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0059 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentStageAdvance0058ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0060 is newer and drizzle's migrator applies only entries newer than the
  // last recorded migration, so the cleanup lane must be unwound first or
  // the stage-advance replay would be skipped entirely.
  await revertDocumentExtraction0059ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0058_document_stage_advance',
    );
    if (!migration) throw new Error('Migration 0058 journal entry missing');
    // Reverses 0058 exactly: both functions are new in 0058, so rewinding
    // drops them outright; the journal row is removed so the forward
    // migration replays cleanly.
    for (const fn of [
      'ops.document_processing_advance(uuid,uuid,uuid,text)',
      'ops.document_processing_quarantine_key(uuid,uuid,uuid)',
    ])
      await client.query(`DROP FUNCTION IF EXISTS ${fn}`);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0058 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentReconcile0057ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0058 is newer and drizzle's migrator applies only entries newer than the
  // last recorded migration, so the stage-advance lane must be unwound first
  // or the reconcile replay would be skipped entirely.
  await revertDocumentStageAdvance0058ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: { tag: string }[] };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0057_document_reconcile',
    );
    if (!migration) throw new Error('Migration 0057 journal entry missing');
    // Reverses 0057_document_reconcile exactly: the functions are new in
    // 0057, so rewinding drops them outright; the journal row is removed so
    // the forward migration replays cleanly.
    for (const fn of [
      'ops.document_reconcile_dead_files(timestamptz)',
      'ops.document_reconcile_object_live(text)',
      'ops.document_reconcile_cancel_file(uuid,uuid,uuid)',
      'ops.document_reconcile_stuck_versions(timestamptz)',
      'ops.document_reconcile_tombstones(timestamptz)',
      'ops.document_reconcile_tombstone_keys(uuid,uuid)',
      'ops.document_reconcile_delete_tombstone(uuid,uuid)',
    ])
      await client.query(`DROP FUNCTION IF EXISTS ${fn}`);
    const removed = await client.query(
      `DELETE FROM drizzle.__drizzle_migrations
       WHERE hash=(SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1)
       RETURNING hash`,
    );
    if ((removed.rowCount ?? 0) !== 1)
      throw new Error('Expected to remove the 0057 migration journal row');
  } finally {
    await client.end();
  }
}

export async function revertDocumentAuditEvents0056ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // 0057 is newer and drizzle's migrator applies only entries newer than the
  // last recorded migration, so the reconcile lane must be unwound first or
  // the audit-validator replay would be skipped entirely.
  await revertDocumentReconcile0057ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0056_document_audit_events',
    );
    if (!migration) throw new Error('Migration 0056 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0056_document_audit_events exactly: the document-extended
    // validator drops and the 0049 body returns so migrateDatabase replays
    // 0056 cleanly.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await replayMigrationFunctions(client, '0049_project_delete.sql', [
      'auth.lexon_validate_audit',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0056 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOutboxDocumentQueue0055ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0056 document-audit validator rewrite is newest — it unwinds first,
  // same newest-to-oldest rule the rest of the chain follows.
  await revertDocumentAuditEvents0056ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0055_outbox_document_queue',
    );
    if (!migration) throw new Error('Migration 0055 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0055_outbox_document_queue exactly: the widened constraint
    // drops and the 0015 two-queue check returns, restoring the pre-F7
    // routing surface.
    await client.query(`
      ALTER TABLE ops.outbox DROP CONSTRAINT IF EXISTS outbox_queue_name_check;
      ALTER TABLE ops.outbox ADD CONSTRAINT outbox_queue_name_check
        CHECK (queue_name IS NULL OR queue_name IN ('ai-interactive','ai-batch'));
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0055 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertOrganizationKeysApp0054ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0054_organization_keys_app',
    );
    if (!migration) throw new Error('Migration 0054 journal entry missing');
    // The 0055 document-queue widening unwinds before this migration so the
    // replay reaches it after 0054 — newest-to-oldest, same as every link.
    await revertOutboxDocumentQueue0055ForUpgradeTest(migratorUrl);
    await client.query('BEGIN');
    // Reverses 0054_organization_keys_app exactly: the policies drop and
    // the 0000 default privileges the migration subtracted are restored,
    // returning the table to its post-0053 state (full default grants, no
    // lexon_app policies). The table itself belongs to 0053 and stays.
    await client.query(`
      DROP POLICY IF EXISTS organization_keys_app_select ON app.organization_keys;
      DROP POLICY IF EXISTS organization_keys_app_insert ON app.organization_keys;
      GRANT UPDATE, DELETE ON app.organization_keys TO lexon_app;
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0054 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertDocuments0053ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0053_documents',
    );
    if (!migration) throw new Error('Migration 0053 journal entry missing');
    // The 0054 organization-keys access path unwinds before this migration
    // so the replay reaches it after 0053 — the same newest-to-oldest rule
    // the 0052 caller documents.
    await revertOrganizationKeysApp0054ForUpgradeTest(migratorUrl);
    await client.query('BEGIN');
    // Reverses 0053_documents: the tables drop with their policies, indexes
    // and constraints; the processing definers drop by signature. The
    // pg_trgm extension predates 0053 in shared use and stays.
    await client.query(`
      DROP TABLE IF EXISTS app.document_upload_session_files;
      DROP TABLE IF EXISTS app.document_upload_sessions;
      DROP TABLE IF EXISTS app.document_chunks;
      ALTER TABLE IF EXISTS app.documents
        DROP CONSTRAINT IF EXISTS documents_current_version_fk;
      DROP TABLE IF EXISTS app.document_versions;
      DROP TABLE IF EXISTS app.documents;
      DROP TABLE IF EXISTS app.organization_keys;
      DROP FUNCTION IF EXISTS ops.document_processing_claim(uuid,uuid,uuid,integer);
      DROP FUNCTION IF EXISTS ops.document_processing_heartbeat(uuid,uuid,uuid);
      DROP FUNCTION IF EXISTS ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text);
      DROP FUNCTION IF EXISTS ops.document_processing_fail(uuid,uuid,uuid,text,text);
      DROP FUNCTION IF EXISTS ops.document_chunks_replace(uuid,uuid,uuid,jsonb);
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0053 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertChatMutationAssistantUnique0052ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0052_chat_mutation_assistant_unique',
    );
    if (!migration) throw new Error('Migration 0052 journal entry missing');
    // The 0053 document schema unwinds before this migration so the replay
    // reaches it after 0052 — same newest-to-oldest rule the 0042 caller
    // documents. Without this link drizzle sees 0053 as the last recorded
    // migration and skips replaying 0042..0052 entirely.
    await revertDocuments0053ForUpgradeTest(migratorUrl);
    await client.query('BEGIN');
    // Reverses 0052_chat_mutation_assistant_unique: the unique index drops;
    // the duplicate-proof DO block creates no persistent object.
    await client.query(
      'DROP INDEX IF EXISTS app.chat_mutation_requests_assistant_unique;',
    );
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0052 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertFixBatch20051ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0052 chat-mutation unique index unwinds first so the replay below
  // reaches it after the older entries — same newest-to-oldest rule the
  // 0042 caller documents. Without this link drizzle sees 0052 as the last
  // recorded migration and skips replaying 0042..0051 entirely. The 0052
  // helper itself unwinds 0053 first; the chain is 0051 -> 0052 -> 0053.
  await revertChatMutationAssistantUnique0052ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0051_fix_batch2',
    );
    if (!migration) throw new Error('Migration 0051 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0051_fix_batch2: the internal level evaluator drops and the
    // three wrappers/definers regain their 0043/0050/0047 bodies so
    // migrateDatabase replays 0051 cleanly. lexon_project_access is
    // policy-referenced, so OR REPLACE keeps the oid rather than dropping
    // under RLS bindings.
    await client.query(`
      CREATE OR REPLACE FUNCTION ops.lexon_project_access(input_org_id uuid, input_project_id uuid, input_user_id uuid)
      RETURNS text
      LANGUAGE plpgsql STABLE SECURITY DEFINER
      SET search_path=pg_catalog,app,auth,pg_temp AS $restore$
      DECLARE context_org uuid; context_user uuid; owner_id uuid; member_role text;
      BEGIN
        context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
        context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
        IF context_org IS NULL OR context_user IS NULL
          OR input_org_id IS DISTINCT FROM context_org
          OR input_user_id IS DISTINCT FROM context_user
          OR input_project_id IS NULL THEN RETURN 'none'; END IF;
        IF NOT ops.lexon_org_member(input_org_id,input_user_id) THEN RETURN 'none'; END IF;
        IF ops.lexon_project_denied(input_org_id,input_project_id,input_user_id)
          THEN RETURN 'none'; END IF;
        SELECT p.owner_user_id INTO owner_id FROM app.projects p
          WHERE p.org_id=input_org_id AND p.id=input_project_id;
        IF NOT FOUND THEN RETURN 'none'; END IF;
        IF owner_id=input_user_id THEN RETURN 'owner'; END IF;
        SELECT m.role INTO member_role FROM app.project_members m
          WHERE m.org_id=input_org_id AND m.project_id=input_project_id
            AND m.user_id=input_user_id;
        RETURN COALESCE(member_role,'none');
      END $restore$;
      REVOKE ALL ON FUNCTION ops.lexon_project_access(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
      GRANT EXECUTE ON FUNCTION ops.lexon_project_access(uuid,uuid,uuid) TO lexon_app;
    `);
    await client.query(
      'DROP FUNCTION ops.lexon_project_access_for(uuid,uuid,uuid);',
    );
    await client.query(
      'DROP FUNCTION ops.lexon_project_access_level(uuid,uuid,uuid);',
    );
    await replayMigrationFunctions(client, '0050_chat_audience_access.sql', [
      'ops.lexon_project_access_for',
    ]);
    await replayMigrationFunctions(client, '0047_ethical_wall_audit.sql', [
      'ops.lexon_project_deny_add',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0051 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertChatAudienceAccess0050ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0051 fix-batch guard is newest — it unwinds first, same
  // newest-to-oldest rule the rest of the chain follows.
  await revertFixBatch20051ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0050_chat_audience_access',
    );
    if (!migration) throw new Error('Migration 0050 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0050_chat_audience_access: the service-claims access oracle
    // drops and the audience function regains its 0045 body so
    // migrateDatabase replays 0050 cleanly.
    await client.query(
      'DROP FUNCTION ops.lexon_project_access_for(uuid,uuid,uuid);',
    );
    await client.query(
      'DROP FUNCTION ops.lexon_chat_notification_audience(uuid,uuid);',
    );
    await replayMigrationFunctions(client, '0045_fix_batch.sql', [
      'ops.lexon_chat_notification_audience',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0050 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertProjectDelete0049ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0050 audience-access rewrite is newest — it unwinds first, same
  // newest-to-oldest rule the rest of the chain follows.
  await revertChatAudienceAccess0050ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0049_project_delete',
    );
    if (!migration) throw new Error('Migration 0049 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0049_project_delete: the definer drops and the validator +
    // row-trigger dispatch return to their 0048 bodies so migrateDatabase
    // replays 0049 cleanly.
    await client.query(
      'DROP FUNCTION ops.project_delete(uuid,uuid,uuid,integer);',
    );
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await replayMigrationFunctions(client, '0048_chat_share_audit.sql', [
      'auth.lexon_validate_audit',
      'auth.lexon_validate_audit_row',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0049 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertChatShareAudit0048ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0049 project-delete validator/definer rewrite is newest — it unwinds
  // first, same newest-to-oldest rule the rest of the chain follows.
  await revertProjectDelete0049ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0048_chat_share_audit',
    );
    if (!migration) throw new Error('Migration 0048 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0048_chat_share_audit: the validator regains its 0047 body
    // (the share arms drop) and the row trigger returns to its 0037 dispatch
    // (chat.% back to the AI validator) so migrateDatabase replays 0048.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await replayMigrationFunctions(client, '0047_ethical_wall_audit.sql', [
      'auth.lexon_validate_audit',
    ]);
    // The audit-row trigger binds by name and is never re-created after 0005:
    // OR REPLACE restores the 0037 dispatch, no drop needed.
    await replayMigrationFunctions(client, '0037_chat_mutation_audit.sql', [
      'auth.lexon_validate_audit_row',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0048 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertEthicalWallAudit0047ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0048 share-arm validator rewrite is newest — it unwinds first, same
  // newest-to-oldest rule the rest of the chain follows.
  await revertChatShareAudit0048ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0047_ethical_wall_audit',
    );
    if (!migration) throw new Error('Migration 0047 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0047_ethical_wall_audit: the validator regains its 0046 body
    // (the deny arms and member_removed reason drop) and deny_add returns to
    // its 0045 boolean shape so migrateDatabase replays 0047 cleanly.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await client.query(
      'DROP FUNCTION ops.lexon_project_deny_add(uuid,uuid,uuid,uuid);',
    );
    await replayMigrationFunctions(client, '0046_project_audit.sql', [
      'auth.lexon_validate_audit',
    ]);
    await replayMigrationFunctions(client, '0045_fix_batch.sql', [
      'ops.lexon_project_deny_add',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0047 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertProjectAudit0046ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0047 deny-arm validator rewrite is newest — it unwinds first, same
  // newest-to-oldest rule the rest of the chain follows.
  await revertEthicalWallAudit0047ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0046_project_audit',
    );
    if (!migration) throw new Error('Migration 0046 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0046_project_audit: the validator regains its 0040 body (the
    // six project event arms drop) so migrateDatabase replays 0046 cleanly.
    // DROP first — OR REPLACE keeps grants, but the revert mirrors the
    // migration shape the way the 0045 chain does.
    await client.query('DROP FUNCTION auth.lexon_validate_audit(jsonb);');
    await replayMigrationFunctions(client, '0040_platform_console.sql', [
      'auth.lexon_validate_audit',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0046 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertFixBatch0045ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0046 audit-validator rewrite is newest — it unwinds first, same
  // newest-to-oldest rule this chain already follows.
  await revertProjectAudit0046ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0045_fix_batch',
    );
    if (!migration) throw new Error('Migration 0045 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0045_fix_batch so migrateDatabase replays it through the real
    // drizzle path: the notification-audience definer drops outright, the
    // settle definers regain their 0044 bodies, the activity trigger and the
    // deny definers regain their 0043 bodies (no threshold, no pg_notify),
    // and the projects column grant widens back to the 0043 column set.
    await client.query(`
      DROP FUNCTION ops.lexon_chat_notification_audience(uuid,uuid);
      DROP FUNCTION ops.lexon_ai_access_loss_facts(uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_ai_finalize_access_loss(uuid,uuid,uuid,integer,integer,uuid,bigint);
      DROP FUNCTION ops.lexon_ai_access_loss_decide(uuid,uuid,uuid,uuid,text);
      DROP FUNCTION ops.lexon_ai_expire_access_loss(uuid,uuid,uuid,uuid);
      DROP TRIGGER chat_messages_project_activity ON app.chat_messages;
      DROP FUNCTION ops.lexon_project_chat_activity();
      DROP FUNCTION ops.lexon_project_deny_add(uuid,uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_project_deny_lift(uuid,uuid,uuid,uuid);
      REVOKE UPDATE ON app.projects FROM lexon_app;
      GRANT UPDATE (id,org_id,owner_user_id,name,matter_number,practice_area,created_at,updated_at) ON app.projects TO lexon_app;
    `);
    await replayMigrationFunctions(client, '0044_project_actor_facts.sql', [
      'ops.lexon_ai_access_loss_facts',
      'ops.lexon_ai_finalize_access_loss',
      'ops.lexon_ai_access_loss_decide',
      'ops.lexon_ai_expire_access_loss',
    ]);
    await replayMigrationFunctions(client, '0043_projects.sql', [
      'ops.lexon_project_chat_activity',
      'ops.lexon_project_deny_add',
      'ops.lexon_project_deny_lift',
    ]);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0045 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertProjects0043ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // The 0044 access-loss definers (and its ai_mark_chat_deleted rewrite)
  // unwind first so the 0043 rewind below never orphans a function body that
  // references ops.lexon_project_access — same newest-to-oldest rule the
  // 0042 caller documents. The 0045 fix batch rides inside that call.
  await revertProjectActorFacts0044ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0043_projects',
    );
    if (!migration) throw new Error('Migration 0043 journal entry missing');
    await client.query('BEGIN');
    // Reverses 0043_projects so migrateDatabase can replay it (and any older
    // rewound migration) through the real drizzle path. Order matters:
    // policies referencing ops.* definers die before the functions, triggers
    // before their functions, referencing tables before the parents.
    await client.query(`
      DROP POLICY chats_access_select ON app.chats;
      DROP POLICY owner_live_chat_insert ON app.chats;
      CREATE POLICY owner_live_chat_select ON app.chats FOR SELECT TO lexon_app
        USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
          AND deleted_at IS NULL);
      CREATE POLICY owner_live_chat_insert ON app.chats FOR INSERT TO lexon_app
        WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
          AND deleted_at IS NULL);
      DROP POLICY chat_run_access_select ON app.chat_runs;
      CREATE POLICY owner_chat_run_select ON app.chat_runs FOR SELECT TO lexon_app
        USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND EXISTS (SELECT 1 FROM app.chats c WHERE c.org_id=chat_runs.org_id
            AND c.id=chat_runs.chat_id
            AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid));
      DROP POLICY chat_message_access_select ON app.chat_messages;
      DROP POLICY owner_chat_message_insert ON app.chat_messages;
      DROP POLICY owner_chat_message_update ON app.chat_messages;
      DROP POLICY owner_chat_message_delete ON app.chat_messages;
      CREATE POLICY owner_chat_message ON app.chat_messages FOR ALL TO lexon_app
        USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND EXISTS (SELECT 1 FROM app.chats c WHERE c.org_id=chat_messages.org_id
            AND c.id=chat_messages.chat_id AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
            AND c.deleted_at IS NULL))
        WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND EXISTS (SELECT 1 FROM app.chats c WHERE c.org_id=chat_messages.org_id
            AND c.id=chat_messages.chat_id AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
            AND c.deleted_at IS NULL));
      DROP POLICY ai_runs_access_read ON app.ai_runs;
      DROP POLICY ai_runs_owner_live_insert ON app.ai_runs;
      DROP POLICY ai_runs_owner_live_update ON app.ai_runs;
      DROP POLICY ai_runs_owner_live_delete ON app.ai_runs;
      CREATE POLICY ai_runs_owner_live_resource ON app.ai_runs AS RESTRICTIVE
        FOR ALL TO lexon_app
        USING (
            (CASE WHEN jsonb_typeof(resolved_config->'resourceIds')='array'
              THEN jsonb_array_length(resolved_config->'resourceIds')=0
              WHEN resolved_config->'resourceIds' IS NULL THEN true ELSE false END)
            OR (initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND EXISTS (
              SELECT 1 FROM app.chat_runs cr JOIN app.chats c
                ON c.org_id=cr.org_id AND c.id=cr.chat_id
              WHERE cr.org_id=ai_runs.org_id AND cr.run_id=ai_runs.id
                AND cr.chat_id::text=ai_runs.resolved_config->'resourceIds'->>0
                AND CASE WHEN jsonb_typeof(ai_runs.resolved_config->'resourceIds')='array'
                  THEN jsonb_array_length(ai_runs.resolved_config->'resourceIds')=1 ELSE false END
                AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
                AND c.deleted_at IS NULL))
            OR (initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND status='queued'
              AND CASE WHEN jsonb_typeof(resolved_config->'resourceIds')='array'
                THEN jsonb_array_length(resolved_config->'resourceIds')<=32 ELSE false END
              AND NOT ops.ai_chat_run_is_associated(ai_runs.org_id,
                NULLIF(current_setting('app.user_id',true),'')::uuid,ai_runs.id))
          )
        WITH CHECK (
            (CASE WHEN jsonb_typeof(resolved_config->'resourceIds')='array'
              THEN jsonb_array_length(resolved_config->'resourceIds')=0
              WHEN resolved_config->'resourceIds' IS NULL THEN true ELSE false END)
            OR (initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND EXISTS (
              SELECT 1 FROM app.chat_runs cr JOIN app.chats c
                ON c.org_id=cr.org_id AND c.id=cr.chat_id
              WHERE cr.org_id=ai_runs.org_id AND cr.run_id=ai_runs.id
                AND cr.chat_id::text=ai_runs.resolved_config->'resourceIds'->>0
                AND CASE WHEN jsonb_typeof(ai_runs.resolved_config->'resourceIds')='array'
                  THEN jsonb_array_length(ai_runs.resolved_config->'resourceIds')=1 ELSE false END
                AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
                AND c.deleted_at IS NULL))
            OR (initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND status='queued'
              AND CASE WHEN jsonb_typeof(resolved_config->'resourceIds')='array'
                THEN jsonb_array_length(resolved_config->'resourceIds')<=32 ELSE false END
              AND NOT ops.ai_chat_run_is_associated(ai_runs.org_id,
                NULLIF(current_setting('app.user_id',true),'')::uuid,ai_runs.id))
          );
      DROP POLICY ai_steps_access_read ON app.ai_steps;
      DROP POLICY ai_steps_owner_run_insert ON app.ai_steps;
      DROP POLICY ai_steps_owner_run_update ON app.ai_steps;
      DROP POLICY ai_steps_owner_run_delete ON app.ai_steps;
      CREATE POLICY ai_steps_owner_run ON app.ai_steps AS RESTRICTIVE
        FOR ALL TO lexon_app
        USING (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_steps.org_id AND r.id=ai_steps.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)))
        WITH CHECK (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_steps.org_id AND r.id=ai_steps.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)));
      DROP POLICY ai_checkpoints_access_read ON app.ai_checkpoints;
      DROP POLICY ai_checkpoints_owner_run_insert ON app.ai_checkpoints;
      DROP POLICY ai_checkpoints_owner_run_update ON app.ai_checkpoints;
      DROP POLICY ai_checkpoints_owner_run_delete ON app.ai_checkpoints;
      CREATE POLICY ai_checkpoints_owner_run ON app.ai_checkpoints AS RESTRICTIVE
        FOR ALL TO lexon_app
        USING (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_checkpoints.org_id AND r.id=ai_checkpoints.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)))
        WITH CHECK (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_checkpoints.org_id AND r.id=ai_checkpoints.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)));
      DROP POLICY ai_operations_access_read ON app.ai_operations;
      DROP POLICY ai_operations_owner_run_insert ON app.ai_operations;
      DROP POLICY ai_operations_owner_run_update ON app.ai_operations;
      DROP POLICY ai_operations_owner_run_delete ON app.ai_operations;
      CREATE POLICY ai_operations_owner_run ON app.ai_operations AS RESTRICTIVE
        FOR ALL TO lexon_app
        USING (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_operations.org_id AND r.id=ai_operations.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)))
        WITH CHECK (EXISTS (SELECT 1 FROM app.ai_runs r
          WHERE r.org_id=ai_operations.org_id AND r.id=ai_operations.run_id
            AND (COALESCE(r.resolved_config->'resourceIds','[]'::jsonb)='[]'::jsonb
              OR r.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)));
      DROP POLICY owner_live_chat_create_request_insert ON app.chat_create_requests;
      CREATE POLICY owner_live_chat_create_request_insert ON app.chat_create_requests
        FOR INSERT TO lexon_app
        WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
          AND EXISTS (SELECT 1 FROM app.chats c WHERE c.org_id=chat_create_requests.org_id
            AND c.id=chat_create_requests.chat_id AND c.owner_user_id=chat_create_requests.owner_user_id
            AND c.deleted_at IS NULL));
      DROP TRIGGER chats_project_stats ON app.chats;
      DROP TRIGGER chat_messages_project_activity ON app.chat_messages;
      DROP TRIGGER chat_create_request_project_bind ON app.chat_create_requests;
      DROP TABLE app.chat_shares;
      DROP TABLE app.project_instructions;
      DROP TABLE app.project_denies;
      DROP TABLE app.project_members;
      ALTER TABLE app.chats DROP CONSTRAINT chats_project_fk, DROP COLUMN project_id;
      ALTER TABLE app.chat_create_requests DROP COLUMN project_id;
      DROP TABLE app.projects;
      REVOKE UPDATE ON app.chats FROM lexon_app;
      GRANT UPDATE ON app.chats TO lexon_app;
      DROP FUNCTION ops.lexon_org_member(uuid,uuid);
      DROP FUNCTION ops.lexon_org_owner_admin(uuid,uuid);
      DROP FUNCTION ops.lexon_project_denied(uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_project_access(uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_project_deny_add(uuid,uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_project_deny_lift(uuid,uuid,uuid,uuid);
      DROP FUNCTION ops.lexon_project_member_count();
      DROP FUNCTION ops.lexon_project_chat_stats();
      DROP FUNCTION ops.lexon_project_chat_activity();
      DROP FUNCTION ops.chat_create_request_project_bind();
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0043 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function revertAiOperationKinds0042ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  // drizzle's migrator applies only journal entries newer than the last
  // recorded migration, so 0043 must be unwound first or the caller's
  // migrateDatabase would skip the pending 0042 replay entirely. Running it
  // before the 0042 rewind keeps a failed 0042 step self-healing: migrate()
  // would then replay both pending entries in order.
  await revertProjects0043ForUpgradeTest(migratorUrl);
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0042_ai_operation_kinds',
    );
    if (!migration) throw new Error('Migration 0042 journal entry missing');
    await client.query('BEGIN');
    await client.query(`
      DROP POLICY IF EXISTS ai_operations_internal ON app.ai_operations;
      DROP FUNCTION IF EXISTS app.ai_expired_operations(integer);
      DROP INDEX IF EXISTS app.ai_operations_expiry_idx;
      ALTER TABLE app.ai_operations
        DROP CONSTRAINT ai_operations_decision_lifecycle,
        DROP CONSTRAINT ai_operations_lifecycle,
        DROP CONSTRAINT ai_operations_decision_check,
        DROP CONSTRAINT ai_operations_status_check,
        DROP CONSTRAINT ai_operations_kind_check,
        DROP COLUMN expires_at,
        DROP COLUMN kind;
      ALTER TABLE app.ai_operations
        ADD CONSTRAINT ai_operations_status_check
          CHECK (status IN ('pending','awaiting_approval','approved','rejected','succeeded','failed','outcome_unknown')),
        ADD CONSTRAINT ai_operations_decision_lifecycle CHECK (
          (decision IS NULL AND decided_at IS NULL AND decision_by_user_id IS NULL AND status NOT IN ('approved','rejected'))
          OR (decision='approve' AND status IN ('approved','rejected','succeeded','failed','outcome_unknown') AND decided_at IS NOT NULL AND decision_by_user_id IS NOT NULL)
          OR (decision='reject' AND status='rejected' AND decided_at IS NOT NULL AND decision_by_user_id IS NOT NULL AND result IS NOT NULL AND completed_at IS NOT NULL)
        ),
        ADD CONSTRAINT ai_operations_lifecycle CHECK (
          (status IN ('pending','awaiting_approval','approved') AND result IS NULL AND completed_at IS NULL)
          OR (status IN ('succeeded','rejected','failed','outcome_unknown') AND result IS NOT NULL AND completed_at IS NOT NULL)
        ),
        ADD CONSTRAINT ai_operations_decision_check
          CHECK (decision IS NULL OR decision IN ('approve','reject'));
    `);
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0042 migration journal row');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function reapplyChatMutation0032ForUpgradeTest(
  migratorUrl: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const journal = JSON.parse(
      await readFile(
        new URL('../../../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    const migration = journal.entries.find(
      (entry) => entry.tag === '0032_chat_mutation_requests',
    );
    if (!migration) throw new Error('Migration 0032 journal entry missing');
    const sql = await readFile(
      new URL(
        '../../../../drizzle/0032_chat_mutation_requests.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await client.query('BEGIN');
    const receiptTable = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('app.chat_mutation_requests') IS NOT NULL AS exists",
    );
    if (!receiptTable.rows[0]?.exists)
      throw new Error('Migration 0032 receipt table is unavailable');
    await client.query('DROP TABLE app.chat_mutation_requests');
    const removed = await client.query(
      'DELETE FROM drizzle.__drizzle_migrations WHERE created_at=$1::bigint',
      [migration.when],
    );
    if (removed.rowCount !== 1)
      throw new Error('Expected to remove the 0032 migration journal row');
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim()) await client.query(statement);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function chatMutationSendReceiptRows(
  migratorUrl: string,
  requestIds: readonly string[],
): Promise<
  Array<{
    request_id: string;
    chat_id: string;
    user_message_id: string;
    assistant_message_id: string;
  }>
> {
  const client = new Client({ connectionString: migratorUrl });
  try {
    await client.connect();
    const role = await client.query<{ current_user: string }>(
      'SELECT current_user',
    );
    if (role.rows[0]?.current_user !== 'lexon_migrator')
      throw new Error('Wrong migration test role');
    const result = await client.query<{
      request_id: string;
      chat_id: string;
      user_message_id: string;
      assistant_message_id: string;
    }>(
      `SELECT request_id,chat_id,user_message_id,assistant_message_id
       FROM app.chat_mutation_requests
       WHERE mutation_kind='send' AND request_id=ANY($1::uuid[])
       ORDER BY chat_id,user_message_id`,
      [requestIds],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

export { DISPATCHER_LOCK as DISPATCHER_LOCK_KEY } from '../dispatcher-session.js';
