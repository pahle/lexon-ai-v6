import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import {
  AiOperationRepository,
  hashOperationArgs,
} from '../../src/infrastructure/db/index.js';
import { createRlsInspector } from '../../src/infrastructure/db/testing/rls-fixture.js';

// A-17: every table in the `app` schema is tenant-fenced.
test('every app table has row-level security enabled and forced', async ({
  services,
}) => {
  const inspect = createRlsInspector(services);
  try {
    expect(await inspect.tableCount()).toBeGreaterThan(0);
    expect(await inspect.unfencedTables()).toEqual([]);
  } finally {
    await inspect.close();
  }
});

// B-07: nothing but tables may live in `app` — a view bypasses RLS checks.
test('the app schema holds no views or materialized views', async ({
  services,
}) => {
  const inspect = createRlsInspector(services);
  try {
    expect(await inspect.appViews()).toEqual([]);
  } finally {
    await inspect.close();
  }
});

// B-07: the catalog checks must not be vacuous — a partitioned table is a
// table (it can carry relrowsecurity) and must be fenced like the rest, and a
// view must trip the view guard. Both probes are rolled back.
test('the catalog catches a probe partitioned table and a probe view', async ({
  services,
}) => {
  const inspect = createRlsInspector(services);
  const pools = createPlatformPools(services);
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'CREATE TABLE app.f44_probe_p (id int NOT NULL, org_id uuid NOT NULL) PARTITION BY LIST (org_id)',
    );
    await client.query('CREATE VIEW app.f44_probe_v AS SELECT 1');
    // Same client: the probes are only visible inside this transaction.
    expect(await inspect.unfencedTables(client)).toContain('f44_probe_p');
    expect(await inspect.appViews(client)).toContainEqual({
      relname: 'f44_probe_v',
      relkind: 'v',
    });
    await client.query('ROLLBACK');
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
    await Promise.all([inspect.close(), pools.close()]);
  }
});

test('an app connection without the tenant GUC sees no rows in any app table', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  const inspect = createRlsInspector(services);
  try {
    // Seed through the fixture (owner-side setup) so the zero counts are not vacuous.
    for (let org = 0; org < 2; org++) await ai.start(org);
    // The owner role has no INSERT policy on ai_steps, so its first row goes
    // through the AI fixture (the application role with a tenant context).
    const runs = await inspect.runIds();
    const claim = await ai.seedClaimableStep(0, runs[0]!, {
      activeAttempt: false,
    });
    await ai.checkpointRetry(0, claim);
    const args = { value: 'seed' };
    await ai.withTenant(0, (tx) =>
      new AiOperationRepository().persist(tx, claim, {
        callOccurrence: 0,
        toolName: 'fixture-write',
        toolVersion: 1,
        mode: 'transactional',
        args,
        argsHash: hashOperationArgs(args),
        snapshotHash: 'a'.repeat(64),
        approvalRequired: false,
      }),
    );
    // F8: document_chunks are no longer directly selectable by lexon_app.
    // Seed one owner-visible matter chain so the catalog can measure chunk
    // visibility honestly through the controlled reader.
    await inspect.seedVisibleDocumentChunkRow();
    const unseeded = await inspect.seedEmptyTables({
      chat_deleted_ids: { entity_kind: "'chat'" },
      chat_deletion_work: { phase: "'grace'" },
      chat_mutation_requests: {
        mutation_kind: "'send'",
        chat_id: '(SELECT id FROM app.chats LIMIT 1)',
      },
      chat_messages: {
        role: "'user'",
        user_text: "'seed'",
        effort: "'high'",
        run_id: 'NULL',
      },
      chat_runs: { kind: "'answer'" },
      message_feedback: { rating: "'good'" },
      // F6: member roles are CHECK-fenced, and the deny row must target a
      // non-tenant user or it walls off the seeded project/member/
      // instruction rows the visibility pass asserts on.
      project_members: { role: "'editor'" },
      project_denies: { user_id: 'gen_random_uuid()' },
      usage_events: { outcome: "'reserved'" },
      // F19: hash columns are CHECKed to exactly 32 bytes; the TTL windows
      // bind expires_at to the row's own created_at; and the SELECT policies
      // key on org AND user, so the seed row must carry the tenant pair or
      // the context probe would count zero.
      word_addin_handoff_tickets: {
        org_id:
          '(SELECT org_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        user_id:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        ticket_hash: "decode(repeat('ab',32),'hex')",
        state_hash: "decode(repeat('cd',32),'hex')",
        expires_at: "clock_timestamp()+interval '30 seconds'",
      },
      word_addin_refresh_grants: {
        org_id:
          '(SELECT org_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        user_id:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        refresh_hash: "decode(repeat('ef',32),'hex')",
        expires_at: "clock_timestamp()+interval '30 seconds'",
      },
      organization_usage_quotas: { monthly_credit_limit: 'NULL' },
      audit_export_jobs: {
        scope: "'personal'",
        status: "'queued'",
        filter_snapshot: "'{}'::jsonb",
      },
      // F7: sha256 is CHECKed to exactly 32 bytes (the bytea dummy is one),
      // media_type to the PDF/DOCX enum, and the tsvector has no DEFAULT.
      document_versions: {
        media_type: "'application/pdf'",
        sha256: "decode(repeat('ab',32),'hex')",
      },
      document_upload_session_files: {
        sha256: "decode(repeat('ab',32),'hex')",
      },
      document_chunks: { search_vector: "to_tsvector('english','seed')" },
      // F7.1: OCR outcomes are enum-fenced; `not_read` legitimately carries
      // no confidence, so the generic dummy row satisfies the outcome check.
      document_version_ocr_pages: { outcome: "'not_read'" },
      // F8: receipt status/scope values are enum-like CHECK constraints; the
      // generic text dummy is not a valid value in either table.
      message_citations: { status: "'unverified'" },
      message_search_activity: { scope_label: "'all_accessible'" },
      // F11: kind is CHECK-fenced to the web_activity enum values and
      // activity_seq must be positive; the generic dummies violate both.
      message_web_activity: { kind: "'web_search'", activity_seq: '1' },
      // F21: the skills tables are shape-CHECK-fenced — name is
      // lowercase-hyphenated, the personal/private XOR binds scope and
      // visibility, reference paths carry the strict references/ shape, and
      // skill keys carry the builtin:/custom: union pattern. The generic
      // text dummies violate all of them, which then breaks the child-table
      // FK copies.
      skills: {
        scope: "'personal'",
        visibility: "'private'",
        name: "'seed-skill'",
        description: "'seed'",
        body: "'seed body'",
      },
      skill_shares: { role: "'viewer'" },
      skill_references: { path: "'references/seed.md'" },
      skill_user_preferences: { skill_key: "'builtin:uu-pdp-compliance'" },
      matter_pinned_skills: { skill_key: "'builtin:uu-pdp-compliance'" },
      // T4: skill tool activity receipts — kind is enum-fenced and
      // activity_seq must be positive.
      message_skill_activity: { kind: "'skill_load'", activity_seq: '1' },
      // F9: seed the user-scope arm so strict personal privacy is still
      // owner-visible in the context probe. The generic parent-FK copy would
      // otherwise fill project_id and violate the XOR shape; created_by /
      // updated_by do not end in user_id, so the generic text dummy is not a
      // uuid.
      memory_items: {
        scope: "'user'",
        user_id:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        project_id: 'NULL',
        source: "'manual'",
        created_by:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        updated_by:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
      },
      memory_settings: {
        scope: "'user'",
        user_id:
          '(SELECT initiating_user_id FROM app.ai_runs ORDER BY created_at,id LIMIT 1)',
        project_id: 'NULL',
      },
      // F10: workflow enum-like CHECKs reject the generic text dummy; the
      // slug shape rejects it too. quick_actions seeds cleanly without
      // overrides (workflow_id carries no FK by design).
      workflows: {
        scope: "'organization'",
        visibility: "'private'",
        slug: "'seed-slug'",
      },
      workflow_shares: { role: "'viewer'" },
      legal_holds: { resource_type: "'document'" },
      // F14 editor rows are CHECK-fenced: hashes are exactly 32 bytes, lock
      // expiry is strictly after acquisition, and AI revision anchors are a
      // closed structural envelope with no document text.
      document_working_drafts: {
        sha256: "decode(repeat('ab',32),'hex')",
      },
      document_editor_locks: {
        expires_at: "clock_timestamp()+interval '1 hour'",
      },
      document_edits: {
        revision_anchor: `'{"v":1,"partName":"/word/document.xml","revisions":[{"kind":"insert","id":"1","author":"seed","date":"2026-01-01T00:00:00.000Z","startParagraphId":"p","endParagraphId":"p","startOffset":0,"endOffset":0}]}'::jsonb`,
      },
      lifecycle_deletion_work: {
        resource_type: "'document'",
        basis: "'document_delete'",
      },
      retention_warning_items: { resource_type: "'chat'" },
      message_workflow_applications: {
        workflow_scope: "'organization'",
        source: "'attached'",
      },
      // F12: effort/status are enum-like CHECKs; the generic text dummy is
      // invalid. The composite parent operation references are seeded from
      // the existing AI fixture chain by the generic inspector.
      ai_delegations: {
        effort: "'standard'",
        status: "'queued'",
        parent_run_id:
          '(SELECT run_id FROM app.ai_operations ORDER BY created_at,id LIMIT 1)',
        root_run_id:
          '(SELECT run_id FROM app.ai_operations ORDER BY created_at,id LIMIT 1)',
        parent_operation_id:
          '(SELECT id FROM app.ai_operations ORDER BY created_at,id LIMIT 1)',
        child_run_id: 'NULL',
      },
      message_subagent_activity: {
        effort: "'standard'",
        status: "'queued'",
        child_run_id: 'NULL',
      },
      // F13: output/status/share roles are enum-fenced, and a share cannot
      // be self-granted. The generic text/user copies violate those shape
      // constraints even though the access policies are otherwise correct.
      tabular_columns: { output_type: "'text'" },
      tabular_runs: { status: "'queued'" },
      tabular_review_shares: {
        role: "'viewer'",
        granted_by_user_id: 'gen_random_uuid()',
      },
    });
    // ai_test_tool_effects is created by the AI fixture itself, not by a
    // migration, so it is not part of the shipped schema.
    delete unseeded['ai_test_tool_effects'];
    // organization_keys intentionally has no lexon_app policy at all (the
    // key-management lane arrives with task 4), so the owner-context count
    // the inspector seeds and re-probes through is always zero — seed one
    // row directly as migrator to keep the no-context invisibility proof
    // below non-vacuous and carve the table out of the seeding assertion.
    await inspect.seedOrganizationKeysRow();
    delete unseeded['organization_keys'];
    // document_deletion_work is lane-internal (migrator-only policy) for the
    // same reason — the app lane never reads it in any context.
    await inspect.seedDocumentDeletionWorkRow();
    delete unseeded['document_deletion_work'];
    expect(unseeded).toEqual({});
    const visibility = await inspect.visibility();
    expect(
      Object.entries(visibility).filter(
        ([table, rows]) =>
          table !== 'ai_test_tool_effects' &&
          // organization_keys is correctly invisible even with a tenant
          // context in F7 task 3 — user APIs never select it.
          table !== 'organization_keys' &&
          table !== 'document_deletion_work' &&
          rows.withContext === 0,
      ),
    ).toEqual([]);
    expect(
      Object.entries(visibility).filter(([, rows]) => rows.noContext > 0),
    ).toEqual([]);
  } finally {
    await Promise.all([ai.close(), inspect.close()]);
  }
});
