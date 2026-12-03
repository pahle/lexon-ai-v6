# Task 3 evidence — document schema and access policies (0053)

Plan task 3 / spec §4. Migration `backend/drizzle/0053_documents.sql`;
renumbered from the plan's 0052 because PR #141's chat-mutation index took
0052 (deletion migration becomes 0054). Journal entry idx resolution at merge
time per reviewer instruction.

## Tables (spec §4 exact, plus worker lease columns)

- `app.documents` — composite PK (org_id,id), composite project FK cascade,
  display_name 240 bound, current_version_id FK, version_count, deleted_at
  fence, list indexes (org,project,lower(name),id) and (org,project,created,id)
- `app.document_versions` — unique (org,document,version_number), media type
  CHECK (PDF/DOCX-OOXML), sha256 32-byte CHECK, object_key nullable with
  CHECK(status<>'ready' OR object_key IS NOT NULL), 8-status enum CHECK,
  low_text_pages jsonb, lease columns processing_claimed_at/token,
  next_retry_at, reconciliation index (org,status,id)
- `app.document_chunks` — PK (org,version,chunk_index), search_config default
  'english', tsvector + anchor jsonb, GIN search_vector, GIN pg_trgm text
  (extension enabled in migration), cascade FK
- `app.document_upload_sessions` — state enum open/completed/cancelled/expired,
  file_count/total_bytes, one-hour default expiry
- `app.document_upload_session_files` — client-generated id in PK
  (org,session,id) for idempotent repeat completes, state enum
  pending/uploaded/completing/completed/refused/cancelled, unique quarantine
  object key, resulting document/version links
- `app.organization_keys` — org_id PK, dek_id/kek_kid distinct, wrapped_dek
  only (no plaintext key material column), no lexon_app grant or policy at
  all until task 4's key-management path

## RLS (FORCE on all six)

- Reads: org binding + live parent document + ops.lexon_project_access
  <> 'none'; versions/chunks join their parents; no policy reads
  project_members/project_denies/projects directly (pg_policies scan test)
- Writes: owner/editor arms; documents/upload sessions bind the row owner to
  the caller on insert
- Upload sessions are owner/editor machinery even for reads (spec §4.4) —
  viewers read content rows only
- Deletion fence propagation to session files is fail-closed: a file linked
  to a document is visible only while that document is live-visible through
  its own RLS (a NOT EXISTS tombstone probe can never see through the
  RLS-filtered documents table — inverted design caught by the tests)
- organization_keys: migrator-internal policy only

## Processing primitives

(ops, SECURITY DEFINER, pinned search_path, EXECUTE only to lexon_app —
reviewer-accepted latitude decisions)

- Service lane only: org claim bound, no user claim; user-bound callers are
  refused (tested) — the pipeline survives uploader deny/access-loss after
  enqueue (tested) and no user-context code path can flip processing state
- claim: atomic FOR UPDATE; refuses terminal statuses and live leases held by
  other tokens; output is ids/object metadata/status only — no names (tested)
- heartbeat extends only with the matching token (tested)
- complete('ready'|'blocked'): terminal write + highest-ready promotion in
  one transaction — a version never becomes current before its chunks exist;
  a crash between chunks_replace and complete leaves a nonterminal,
  reconcilable version rather than an inconsistent one
- fail: stores stage + safe reason code, clears claim (tested; wrong token
  refused)
- chunks_replace: atomic delete+insert inside the claim with
  to_tsvector('english', …) written by the writer, idempotent promotion of
  already-ready versions

## RED/GREEN

- RED: with 0053 absent both specs fail (relations/functions missing) —
  proven by moving the migration out and re-running
- GREEN: 25/25 (18 RLS/primitive behavior tests + 7 schema structure tests)
- Matrix covered: owner/editor/viewer reads; member/admin/outsider zero rows;
  cross-project member zero rows; denied member zero rows; denied owner zero
  rows; soft-delete fence; claim-once/second-fails; heartbeat; complete
  promotion; fail reason; chunks atomic replace; denied-after-enqueue worker;
  user-bound primitive refusal

## Rewind-chain repair (dfd8d087)

Every migration must land its upgrade-test revert link in the same PR —
the rule exists because of what happened without it on #141: the rewind
deletes migration journal rows newest-to-oldest, and any migration the
chain does not know survives as the newest row; drizzle's migrator then
applies only entries strictly newer than it (created_at desc limit 1, per
pg-core/dialect.js), so nothing replays and the clone stays at the old
shape. 0053's link (revertDocuments0053ForUpgradeTest) was added in this
PR and proven RED by stashing (1 failed/3 passed on ai-operation-kinds)
then GREEN (4/4).

## rls-catalog alignment (8242579a)

The generic catalog seeder could not seed the new tables: document_versions
violated the media-type CHECK with a dummy value, upload session files
violated the 32-byte sha256 CHECK, chunks cascaded from missing parents,
and organization_keys is intentionally invisible/unwritable to lexon_app so
the generic visibility pass always saw it as unseeded. The spec now seeds
the CHECKed columns with valid values (32-byte digest, PDF media type),
seeds organization_keys migrator-side (keeping the no-context proof
non-vacuous), and carves it out of the lexon_app visibility assertions
with the reason inline. GREEN 4/4.

## Merge-up resolution (after #141 landed as 0052)

- Journal: 0052 at idx 52 / when 1793404800052, documents at idx 53 /
  when 1793413200053 — array order matches chronological order and `when`
  is strictly monotonic (drizzle applies entries in journal-array order,
  each gated on when > newest applied row).
- provision.ts chain: the 0051 revert calls the 0052 helper first (from
  the base), and the 0052 helper now unwinds 0053 before itself —
  chain 0051 -> 0052 -> 0053, newest unwinds first as the stack resolves.
- F7-acceptance.md untouched (zero ledger diff in this PR).

## search-benchmark red-run record (standing F6 policy, added post-merge)

One red run on the merge-up head 0ba9ad56 (run 47184124081): stem p50
1193/p95 1220, partial 1187/1205, article 1190/1205, noMatch 963/980 vs
the 1000 ms blocking limit. Proven organic runner variance, not the merge:
227e1a86 (f7-documents carrying exactly the merge delta) passed at stem
p50 810/p95 826; a143d985 (unrelated base content) failed the same gate at
stem p50 1026/p95 1051; four consecutive runs of near-static branch code
drifted 596 -> 676 -> 833 -> 1193. Rerun green. Gate margin flagged to the
reviewer: baseline 600-830 ms leaves 20-40% headroom against 2x runner
drift. Artifacts in the implementer's report 20261203T195400Z.
