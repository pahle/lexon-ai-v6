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
