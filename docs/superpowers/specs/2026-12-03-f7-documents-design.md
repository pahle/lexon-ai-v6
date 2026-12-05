# F7 — Documents in Matters — design spec

| Field          | Value                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------- |
| Slice          | F7 — Documents in Matters                                                                          |
| Date           | 2026-12-03                                                                                         |
| Status         | Draft for reviewer approval                                                                        |
| Depends on     | F6 merged at `1aa2e012`; F0 storage; F4 deletion fence; F4.4 error contract                        |
| Brief          | `docs/briefs/F7-documents.md`; decisions 1–11 are accepted unless the owner overrides them         |
| Visual target  | `docs/design/f4.1-prototype/` revision 19, drawn as execution task 1 before product implementation |
| Integration PR | #136 (`f7-documents` → `main`, draft)                                                              |
| Next migration | `0052`                                                                                             |

## 1. Intent and scope

Lawyers keep the files of a matter in the matter. A project owner or editor
uploads PDF and DOCX files directly to object-storage quarantine; Lexon verifies
the bytes, scans and validates them, activates them encrypted under the
organization key, extracts positioned text, writes structure-aware chunks and
indexes, and exposes role-correct list, viewer, download, rename, retry,
new-version, and delete flows. Viewers read and download only. Denied members
and non-members receive the same 404 everywhere. Retrieval, citations in chat,
OCR, conversion, Library folders, templates, quotas, retention/legal hold, and
restore drills remain in their later slices.

The slice includes the S5 storage contract tests for the pinned SeaweedFS, but
not the restore drill (F20). It also includes the four F6 carry-over items in
task 0.

## 2. Approaches considered

### 2.1 Pipeline orchestration

**Chosen: a dedicated `document` BullMQ queue consumed only by the Document
Worker, driven by durable document-version stage state.** API completion writes
metadata and the first outbox row in one tenant transaction; the existing
dispatcher enqueues `document.process.v1`; the worker advances one idempotent
stage at a time and re-enqueues follow-on work through the same receipt/outbox
mechanism. This preserves the worker's no-egress boundary, isolates parser
crashes, and keeps retry/reconciliation durable.

Rejected: reusing `ai-batch` in the AI Worker. It would either breach the
Document Worker isolation boundary or require a second consumer in the Document
Worker whose queue name falsely says AI. Rejected: processing synchronously in
the API. A 50 MB scan/extract cannot occupy an API request and cannot retry or
survive deploys correctly.

### 2.2 Encryption and storage

**Chosen: implement encryption inside `backend/src/infrastructure/storage` as a
document-object layer above the existing S3 port.** Quarantine objects remain
raw and short-lived. Activation reads the verified quarantine object once,
encrypts it with the organization's DEK in 64 KiB AES-256-GCM segments, writes
the active object, and deletes the quarantine object. Range reads map plaintext
ranges to the minimum necessary ciphertext segments and verify each segment tag
before returning bytes. Keys are random ids without names.

Rejected: encrypting in the documents module. That spreads key handling and
range math outside the mandated storage port. Rejected: whole-file encryption.
It is simpler but cannot satisfy PDF.js range reads or a 50 MB memory bound.

### 2.3 DOCX extraction

**Chosen: a bounded OOXML parser owned by the Document Worker, using `fflate`
for ZIP members and `fast-xml-parser` with `processEntities:false` after a
pre-parse DTD/DOCTYPE refusal.** This is an explicit LEX-TS-001 v1.15 stack
revision recorded in the spec PR, not a quiet dependency substitution. It emits
paragraphs and runs with paragraph
indexes and character offsets, plus enough style/numbering hints for structural
chunking. Mammoth may be used only as a test cross-check; it is not the anchor
source because official Mammoth documentation says `extractRawText` ignores
formatting and gives paragraph-separated text, not paragraph indexes/offsets;
the required positional anchors are the recorded reason for the v1.15 revision.

Rejected: relying on Mammoth as the extraction authority. It cannot produce the
brief's citation anchor. Rejected: `jszip`; current npm metadata reports
`(MIT OR GPL-3.0-or-later)`, while `fflate` is MIT-only and sufficient for
bounded member enumeration/inflation.

### 2.4 PDF viewer

**Chosen: a Lexon React viewer built on PDF.js display-layer primitives, not an
iframe of the stock viewer.** The viewer uses `pdfjs-dist` in the frontend with
its worker asset, credentials-enabled same-origin range loading against the API,
page navigation, zoom, keyboard controls, and no `PDFScriptingManager`. PDF.js
documents optional scripting support; omitting the scripting manager is the
explicit scripting-disable boundary. The visual treatment follows revision 19.

Rejected: embedding `web/viewer.html` unmodified. PDF.js itself asks embedders
to re-skin or build upon it; it also complicates same-origin credentials,
accessibility, visual fidelity, and proof that scripting is disabled.

### 2.5 Status updates

**Chosen after review: TanStack Query polling while the documents panel is
visible and any row is non-terminal, with immediate invalidation after local
mutations.** The
first implementation polls at 2s with backoff to 10s, only while at least one
visible row is nonterminal; terminal-only lists do not keep polling. Conditional
requests use ETag/If-None-Match on the F4.4 chat-tree pattern. This satisfies
"live without reload" without a per-row SSE channel.

Rejected for F7: extending the chat invalidation stream. That stream is
chat-scoped and has a carefully reviewed audience/revocation design; widening
it to project documents is a separable security change. If profiling shows
polling cost is material, a later task can design a project-level invalidation
event properly.

### 2.6 Deletion

**Chosen: a deletion fence plus asynchronous physical cleanup.** Delete marks
the document `deleted_at` in the caller's tenant transaction, hides/fences all
API and object reads immediately, writes audit and cleanup outbox atomically,
and physical cleanup removes chunks, versions, rows, active/quarantine objects,
and processing work at stage boundaries. Matter deletion performs the same
document tombstone fan-out before the project row disappears. "Permanent" is
the user-visible guarantee: no route can resurrect or read the document while
cleanup converges.

Rejected: synchronous hard delete in the request. It cannot safely interrupt a
worker stage or delete large objects with transactional semantics. Retention,
legal hold, deletion-ledger replay after restore, and operator crypto-shredding
stay F18 as the brief states.

## 3. Research notes

Read 2026-12-03 unless noted. Exact installation pins are not changed by this
spec; the plan must first add the approved exact pins to LEX-TS-001 and then
install them.

| Source                                                                                         | Version/date verified                                                                                  | Decision supported                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AWS `s3-request-presigner` README, `aws/aws-sdk-js-v3` current main                            | SDK pinned `3.1161.0`                                                                                  | `getSignedUrl` signs `PutObjectCommand`; `x-amz-checksum-sha256` needs `unhoistableHeaders`; ordinary headers need `signableHeaders`; default expiry 900s. F0 already verified `requestChecksumCalculation:'WHEN_REQUIRED'` avoids the empty-body CRC32 BadDigest failure.                                                                                   |
| AWS SDK checksum documentation via official search result                                      | SDK ≥3.729 behavior                                                                                    | SDKs auto-calculate CRC32 on upload unless a checksum/algorithm is supplied; presigning must keep the F0 `WHEN_REQUIRED` special case. The HTML page itself returned HTTP 403 to the fetcher, so the package README + installed API are primary.                                                                                                             |
| SeaweedFS wiki “Amazon S3 API”, edited 2026-12-02                                              | SeaweedFS `4.51` pinned                                                                                | Bucket CORS yes; lifecycle configuration yes but transition rules unsupported; GetObject range requests yes; multipart create/complete/abort/list yes; presigned URLs yes; multi-byte-range reads no. Contract tests use single ranges and must prove expiry/CORS/multipart behavior rather than assume it.                                                  |
| ClamAV `ClamdProtocol`, `Scanning`, `SignatureManagement` docs (search-readable official text) | ClamAV 1.5.x line                                                                                      | `INSTREAM` over TCP uses `n`/`z` framing and 4-byte network-order chunks; TCP is unauthenticated/unencrypted, so clamd is reachable only on the internal sandbox network; `VERSIONCOMMANDS` is the compatibility probe; freshclam is required for signatures.                                                                                                |
| Docker Hub official `clamav/clamav` tags API                                                   | `1.5.4-debian13-slim` digest `sha256:6982509b9e1415bf23cb49d0c55872fdd57fd2b92be33fa26d487da42d322076` | Proposed image pin. `1.5.4` was updated 2026-11-16, older than 7 days; `1.5.5` (2026-11-30) is too new under the project's supply-chain rule.                                                                                                                                                                                                                |
| PDF.js getting-started/API/examples                                                            | `pdfjs-dist` `6.5.438` (npm 2026-11-01)                                                                | Node extraction imports `pdfjs-dist/legacy/build/pdf.mjs`; `getDocument` accepts TypedArray data, custom range transport, `rangeChunkSize` default 65536, and credentials. Browser use requires `GlobalWorkerOptions.workerSrc`; scripting is optional through `PDFScriptingManager` and is omitted. PDF.js asks embedders to re-skin/build upon the viewer. |
| Mammoth official README                                                                        | `mammoth` `1.13.0` (npm 2026-09-26)                                                                    | `extractRawText` ignores formatting and paragraph structure except newline separation; it cannot supply paragraph indexes/offsets, so it is not the anchor implementation.                                                                                                                                                                                   |
| fast-xml-parser official v4/v5 entities documentation                                          | `5.12.1` (npm 2026-11-13)                                                                              | `processEntities:false` is the recommended untrusted-XML mode; DTD/DOCTYPE is still rejected before parsing because the brief forbids DTDs outright.                                                                                                                                                                                                         |
| npm registry metadata                                                                          | `fflate` `0.8.3` (2026-05-16), `jszip` `3.10.2` (2026-09-08)                                           | `fflate` is MIT-only; `jszip` metadata says `(MIT OR GPL-3.0-or-later)`, so `fflate` is preferred for ZIP validation/extraction.                                                                                                                                                                                                                             |
| Node.js crypto documentation                                                                   | Node 24 LTS runtime                                                                                    | AES-256-GCM `createCipheriv`/`createDecipheriv`, full 16-byte tags, and `getAuthTag`/`setAuthTag` fit segmented authenticated encryption. Nonce uniqueness is enforced by construction: random per-object base nonce + segment index counter, never a random nonce per segment.                                                                              |
| PostgreSQL 17 FTS/`pg_trgm`/RLS docs                                                           | PostgreSQL `17.11` pinned                                                                              | GIN is the preferred `tsvector` index; `pg_trgm` supports GIN trigram indexes; FORCE RLS plus simple equality predicates remains mandatory. Query-proof tests use `EXPLAIN` under tenant context.                                                                                                                                                            |

## 4. Data model

All new tenant tables live in `app`, use `ENABLE` + `FORCE ROW LEVEL SECURITY`,
use the `NULLIF(current_setting(...),'')::uuid` fail-closed form, and carry
`org_id` first in keys/indexes. Policies call the same F6 project access
definers; no document query hand-rolls a divergent access rule. Names and text
are K1 and never appear in logs, traces, errors, audit metadata, notifications,
or object keys.

### 4.1 `app.documents`

- `org_id uuid`, `id uuid`, composite PK `(org_id,id)`.
- `project_id uuid NOT NULL`, composite FK to `app.projects` `ON DELETE CASCADE`.
- `uploaded_by_user_id uuid NOT NULL` (initial uploader; owner-only delete of
  others' documents uses this, never a share or org role).
- `display_name text NOT NULL` bounded to 240 characters; extension is not
  editable on rename.
- `current_version_id uuid NULL` — highest ready version, maintained by the
  pipeline transaction.
- `version_count integer NOT NULL` maintained by version insertion.
- `deleted_at timestamptz NULL` — the deletion fence.
- timestamps. Indexes `(org_id,project_id,lower(display_name),id)` and
  `(org_id,project_id,created_at,id)` for list sorting/search; `(org_id,id)`.

### 4.2 `app.document_versions`

- `org_id`, `id`, composite PK; `document_id`, composite FK `ON DELETE CASCADE`.
- `version_number integer NOT NULL`, unique per document, assigned under a
  document row lock in upload commit order.
- `original_file_name text NOT NULL` bounded; K1, response-only.
- `media_type text CHECK in PDF/DOCX`, `size_bytes bigint`, `sha256 bytea`.
- `object_key text NULL` — active object key after activation; until then the
  quarantine key is held only on the upload-session-file row. A `ready` version
  must have it (`CHECK (status <> 'ready' OR object_key IS NOT NULL)`).
- `status text`: `uploaded`, `scanning`, `validating`, `extracting`,
  `chunking`, `ready`, `failed`, `blocked`.
- `stage text` and `reason_code text` nullable, constrained by status.
- `page_count integer NULL`, `low_text_pages jsonb NOT NULL DEFAULT '[]'`,
  `language text NULL`, `processing_attempts integer NOT NULL DEFAULT 0`.
- `created_by_user_id`, timestamps, `activated_at`, `processed_at` nullable.
- Indexes `(org_id,document_id,version_number)` and `(org_id,status,id)` for
  reconciliation; no retrieval queries beyond the index-use proof in F7.

### 4.3 `app.document_chunks`

- `org_id`, `document_version_id`, `chunk_index`, PK
  `(org_id,document_version_id,chunk_index)`.
- `text text`, `search_config text NOT NULL DEFAULT 'english'`,
  `search_vector tsvector NOT NULL`, `anchor jsonb NOT NULL`.
- `anchor` carries `versionId`, start/end pages when known, character offsets,
  PDF bounding boxes when the text came from PDF.js, or DOCX paragraph index
  and offsets. It contains no file name.
- denormalized `org_id`; FK `(org_id,document_version_id)` `ON DELETE CASCADE`.
- Indexes: GIN on `search_vector`, GIN `pg_trgm` on `text`, B-tree
  `(org_id,document_version_id)`. The migration enables `pg_trgm` if needed.
- `search_vector` is written by the chunk writer as `to_tsvector('english', text)`;
  v1 does not infer per-chunk language. Stored language metadata remains on the
  version for later OCR/retrieval work.

### 4.4 Upload sessions

`app.document_upload_sessions`: `org_id,id`, `project_id`, owner user id,
state `open|completed|cancelled|expired`, file count/byte totals, expiry
(default one hour), timestamps. RLS and service access require project
owner/editor for writes; reads are owner/editor of the session in the same
matter.

`app.document_upload_session_files`: `org_id,session_id,id` with the `id`
client-generated UUID; declared name, media type, size, SHA-256, optional
`target_document_id` for a new version, state
`pending|uploaded|completing|completed|refused|cancelled`, refusal reason,
quarantine object key, resulting document/version ids, timestamps. Unique
`(org_id,session_id,id)` makes repeat completes idempotent; unique object key.
The same client file id is reused safely only inside its own session.

### 4.5 `app.organization_keys`

- `org_id` PK, `dek_id uuid NOT NULL`, `kek_kid text NOT NULL`,
  `wrapped_dek bytea`, `created_at`, `destroyed_at`.
- `dek_id` is the stable DEK identity carried by object ciphertext headers and
  AAD. `kek_kid` is only the version/identity of the wrapping KEK. They are
  never interchangeable. The row stores only a wrapped DEK. The KEK is a Docker
  secret/environment secret outside the database, repository, logs, and backups.
  Every object ciphertext header carries `dek_id` and object-format version,
  never `kek_kid`.
- DEK creation uses a tightly scoped tenant transaction with a unique `org_id`
  row and insert-on-conflict/read-back; first activated document wins and
  concurrent creators converge on the same row. No broad SECURITY DEFINER is
  needed for this path.
- Crypto-shredding is a tested internal operation in F7 (destroying the DEK
  makes ciphertext undecryptable); the operator flow is F18.

## 5. API contracts and authorization

Contracts live in `shared/src/documents.ts` with Zod schemas and the F4.4 error
envelope. Document-specific safe reason codes are wire data in document status
and refusal responses; they never include parser output, object keys, paths, or
file content.

Routes (exact paths may be nested under `/projects/:projectId/documents` in the
plan, but the shape is fixed):

- `POST …/upload-sessions` — owner/editor only, rate-limited per user (default
  30/hour), validates count/size/type manifest and duplicate choices. Returns
  one expiring presigned PUT URL per file, never logged.
- `GET …/upload-sessions/:id` — session owner or project owner/editor.
- `POST …/upload-sessions/:id/files/:fileId/complete` — idempotent; verifies
  exact object size, small-range magic bytes/type, session expiry/access/target.
  Full SHA-256 is verified by the worker scan stage. Creates document/version
  and processing outbox in one transaction. A repeat
  returns the same result. Concurrent completes converge through the session
  file row lock/unique key.
- `POST …/upload-sessions/:id/cancel` — unfinished files become cancelled;
  best-effort object deletion/reconciliation cleans bytes.
- `GET …/documents` — matter members only; name search, sort name/uploaded
  date, cursor paging.
- `GET …/documents/:id`, `GET …/documents/:id/versions`.
- `PATCH …/documents/:id` — owner/editor; display name only, extension fixed.
- `POST …/documents/:id/retry` — owner/editor; failed non-blocked current or
  selected failed version resumes at its failed stage.
- `DELETE …/documents/:id` — owner can delete any; editor only documents they
  uploaded; viewer/outsider cannot. Same 404 for absent/invisible/denied.
- `GET …/documents/:id/versions/:version/content` — viewer and above; byte
  range response for viewer use, `Accept-Ranges`, and the exact media type
  (`application/pdf` for PDF bytes) without inline rendering.
- `GET …/documents/:id/versions/:version/download` — viewer and above;
  streamed decrypted plaintext, `Content-Disposition: attachment` with RFC
  encoding of the original/display file name.
- Both content and download routes send `Content-Disposition: attachment`,
  `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`,
  `Cross-Origin-Resource-Policy: same-origin`, and
  `Cache-Control: private, no-store`. PDF.js reads bytes through fetch and is
  unaffected by attachment disposition; a direct navigation test proves the
  content URL is not rendered inline and cannot execute as a browser page.
- Blocked objects are never opened, ranged, downloaded, retried, or processed;
  the only available mutation is permitted deletion.

Authorization is server-side for every route and worker read. Organization
owner/admin status alone grants nothing. Platform administrator grants nothing.
Role writes: owner everything; editor upload/new version/rename/retry/delete
own uploads; viewer read/download only. RLS policies mirror the same rule.
Cross-org, cross-project, denied member, non-member, org-admin-not-member,
platform-admin, and post-delete negatives are mandatory API and database tests.
From the moment `deleted_at` is set, every read path — list, detail, versions,
content, download, chunks, and future retrieval — excludes the document at the
RLS/predicate level, not merely in services.

## 6. Upload flow

1. The client computes SHA-256 and sends a manifest: file id, name, declared
   type, size, checksum, and duplicate decision (`keep_both` or a target
   document id for `upload_as_new_version`).
2. The server validates role, session count/bytes, per-file size, declared
   extension/MIME pair, and target access. It creates session rows and random
   quarantine keys `quarantine/<org>/<session>/<file>/<random>` in one
   transaction. Keys contain no names.
3. Each presigned PUT is single-object, PUT-only, short-lived (at most one
   hour), checksum-signed where SeaweedFS supports it, and content-type signed.
   The exact-size guarantee is enforced at complete by HeadObject; the worker
   is the full-SHA-256 authority. The S5 contract test records whether signed
   `ContentLength` and `x-amz-checksum-sha256` are enforced by the pinned
   gateway rather than assuming either.
4. Browser bytes go directly to SeaweedFS. Progress/cancel are client-side;
   cancel discards unfinished state and never completes those files.
5. Complete does not read a 50 MB object through the CPU-capped API. It uses
   HeadObject for exact size, plus a small Range read for magic bytes (`%PDF-`
   or the DOCX ZIP local header plus `[Content_Types].xml` membership), writes
   document/version rows, and enqueues processing atomically. A size or magic
   mismatch deletes the object and records a refusal reason. Full SHA-256 is
   verified by the worker in the scan stage while it streams the object once to
   clamd; mismatch becomes `checksum_mismatch` and deletes the quarantine
   object. If S5 proves SeaweedFS enforces signed `x-amz-checksum-sha256` on
   presigned PUT, that remains an extra guard, never the authority.
6. Duplicate names are legal. If the user chose new version, `target_document_id`
   is required and the new row gets the next version number under the document
   lock. If two editors upload versions concurrently, both are recorded in
   commit order; the higher version number becomes current only when ready.
   If v3 becomes ready before v2, v3 is current because it is the highest ready
   version; v1 remains downloadable.

## 7. Processing pipeline

Statuses follow the brief: `scanning → validating → extracting → chunking →
ready`; `uploaded` is the pre-queue durable state; terminal failures are
`failed` with a reason code; malware is `blocked`. The architecture's
`indexed` label is represented by `ready` per the brief's user-facing wording.
No conversion or OCR stage runs in F7.

1. **Scan.** Worker reads the quarantine object once in bounded chunks,
   streaming the same bytes to clamd INSTREAM and through a SHA-256 digest.
   EICAR/positive → `blocked`; the object remains in quarantine until permitted
   deletion/reconciliation and is never activated. Digest mismatch → failed
   `checksum_mismatch` and the quarantine object is deleted. clamd unavailable
   → bounded automatic retry with backoff, then `scan_unavailable` retryable
   failure.
2. **Validate.** PDF page count ≤2,000 and encrypted/password PDF →
   `password_protected`. PDF parse/structure errors → `invalid_pdf`. DOCX must
   be OOXML ZIP within entry-count, uncompressed 200 MB, and 100:1 ratio
   limits; XML has no DTD/DOCTYPE/external entities; encrypted Office files →
   `password_protected`; violations map to `archive_limits`, `invalid_docx`,
   or `xml_forbidden`.
3. **Activate.** Copy plaintext quarantine bytes into segmented encrypted
   active storage under `active/<org>/<document>/<version>/<random>`, then
   delete quarantine. This is idempotent: if the active object and version row
   already exist, activation does not rewrite bytes.
4. **Extract.** PDF.js legacy Node build extracts text items with page numbers,
   transforms, and bounding boxes. Pages below the configured coverage
   threshold are recorded in `low_text_pages`; the version still becomes ready
   and the UI says “No text on N pages”. DOCX extraction emits ordered
   paragraphs/runs with offsets and structural hints. Language metadata is
   stored per version using the reviewer-approved conservative script heuristic:
   store `eng` only when the script/text evidence is confidently English-like,
   otherwise `unknown`; no new dependency and processing never blocks on it.
5. **Chunk.** Structure-aware chunks target a configured size/overlap (defaults
   chosen in the plan after measuring fixtures). Every chunk carries its
   citation anchor and is written in one transaction that replaces prior chunks
   for the version, writes vectors/text, and promotes the highest ready
   version as current.
6. **Retry/failure.** Worker exceptions are classified into safe reason codes.
   Automatic attempts are bounded (default 3) with backoff. Manual retry
   resumes from the failed stage; successful later stages are not repeated.
   Parser timeout/memory isolation fails only that document.
7. **Reconciliation.** Periodic worker job deletes orphan quarantine objects
   after their 24h lifecycle/record grace, completes or fails records whose
   object is absent, requeues stuck nonterminal versions after lease expiry,
   and physically cleans tombstoned documents. The quarantine prefix also has a
   24h lifecycle expiry rule proven in S5.

The Document Worker has no `egress` network. `clamd` listens only on the
internal `sandbox` network. Signature updates need a split topology: a
freshclam/updater sidecar may have controlled egress and write the signature
volume; the scanning daemon itself is not reachable outside `sandbox`/`core`.
Exact Compose wiring is planned and tested with the Docker skills; production
hardening remains F20. CI uses a cached or image-bundled signature database so
EICAR detection is deterministic and does not depend on freshclam rate limits.

## 8. Encryption design

- DEK: 32 random bytes per organization. Created on first activation, wrapped
  with the KEK using AES-256-GCM key wrapping, stored with `kid` in
  `organization_keys`.
- Object format: versioned header containing object-format version, `dek_id`,
  object id, random base nonce, segment size, total plaintext length, and
  segment count. Each 64 KiB plaintext segment uses AES-256-GCM; nonce = base
  nonce XOR/counter-derived from the segment index through a documented,
  injective construction. Every segment AAD binds the complete canonical header
  plus segment index and a final-segment flag, so truncation, reordering, and
  header tampering fail authentication. Full 16-byte tag per segment. Required
  tests truncate the last segment, swap two segments, and edit header length/
  plaintext-length fields.
- Range reads translate plaintext offsets to whole ciphertext segments,
  decrypt/authenticate only those segments, and slice the requested bytes.
  Authentication failure is a fixed storage error, never bytes.
- KEK rotation rewraps DEKs and changes only `kek_kid` plus `wrapped_dek`;
  object ciphertext and `dek_id` do not change because object AAD binds the DEK
  identity/format, never the KEK version. A test proves old objects still
  decrypt after rewrap.
- Crypto-shredding test destroys the DEK copy and proves ciphertext cannot be
  read. Backup/window-W caveats remain architecture-level and F18.

## 9. Frontend design

Revision 19 is the visual authority and is drawn before planning implementation
tasks. The product implementation composes the data-views kit:

- Matter page gains a Documents table card near Chats: name/type/size/uploaded
  by/uploaded at/version count/status. Search by file name, name/date sorting,
  paging, loading/empty/error/no-results states, keyboard-operable rows and row
  menus. Mobile becomes kit rows.
- Upload dialog: drop zone/file picker, per-file progress, cancellation, clear
  refusal rows for type/size/batch, duplicate-name choice. Only owner/editor
  sees upload controls.
- Detail: PDF viewer with page navigation/zoom/keyboard operation and low-text
  page marking; DOCX shows “Preview arrives with conversion” plus download.
  Version list shows current/each version/status and role-correct actions.
- Delete confirmation names the file and says all versions are permanently
  deleted. Blocked malware rows explain the state without blame detail.
- Not-found uses the existing workspace not-found state. A denied user who has
  a viewer open loses subsequent range/download responses with 404; the UI
  treats that as not found without exposing why.
- Accessibility: dialog focus trapping/return, visible focus, table semantics,
  keyboard viewer controls, axe in both themes. No file names in telemetry or
  logs.

## 10. Audit, privacy, and observability

K3-only audit events are added to the audit schema union: uploaded, upload
refused (reason code), blocked, processing failed (reason code), new version,
renamed, downloaded, viewed (first view per user/document/session), deleted,
DEK created, KEK rewrap. Metadata contains ids, size, version number, reason
codes, and counts only — never names, object keys, text, checksums, or parser
messages.

Metrics/traces may include stage durations, counts, sizes bucketed as numbers,
and outcome/reason codes. Queue and parser logs never include object keys,
names, content, signed URLs, digests, or storage endpoints.

## 11. Task breakdown expectation

The implementation plan (written only after this spec is approved) is expected
to split at least:

0. F6 carry-over fixes (abort-signal threading with RED test; shared Valkey
   health client with before/after connection counts; duplicate stop comment
   merge; chat-thread `:378` remains tracked).
1. Prototype revision 19 and rendered PNG review artifacts; add planned ids to
   `index.json` in the same PR, then stop for reviewer review.
2. Shared contracts, migration/RLS/access predicates, document repository.
3. Storage/encryption/key management plus S5 contract tests.
4. Upload session API, presign/complete/cancel/idempotency/rate limit.
5. Document Worker scan/validate/activate/extract/chunk/retry/reconcile and
   Compose clamd topology.
6. Matter documents UI, viewer/download/rename/new-version/delete flows.
7. Audit, negatives, performance, accessibility, visual capture rounds, final
   hardening and acceptance evidence.

## 12. Reviewer decisions applied

The four originally open questions were answered in review on 2026-12-03 and are
no longer open:

1. Status updates use polling only while at least one visible row is
   nonterminal: 2s backing off to 10s, stopping when all are terminal, with
   ETag/If-None-Match conditional requests on the F4.4 chat-tree pattern. No new
   stream is built in F7.
2. Language metadata uses the conservative script heuristic (`eng` or
   `unknown`); no new dependency.
3. ClamAV uses split topology: freshclam with controlled egress writes the
   signature volume; clamd has no egress. CI uses a cached or image-bundled
   signature database so EICAR detection is deterministic.
4. The BullMQ queue name is `document`.

## 13. Anti-goals and failure conditions

F7 fails even if tests pass if it: lets a blocked or unactivated object be read;
reveals whether an invisible document exists; puts file names/content/keys into
logs/audit; bypasses the F6 deny rule; allows viewer writes; weakens RLS;
executes PDF JavaScript; uploads bytes through the API instead of direct-to-S3;
or makes deletion reversible/user-visible after confirmation.

## 14. Deviation log

1. **Uploader identity on the document contracts (2026-12-04, reviewer
   T11-R1).** The merged `DocumentSummary`/`DocumentVersionSummary` contracts
   carried no uploader identity, but the brief and the revision-19 prototype
   require the "Uploaded by" column and editor-may-delete-own-uploads UI
   enforcement. Both schemas now carry `uploadedByUserId` (always) and
   `uploadedByName` (optional — same shape, length rule, and departed-user
   absence rule as `ChatDetail.ownerName`); the API resolves names in one
   batch per page through the member directory outside the tenant
   transaction, never per row. Browser SHA-256 is a single
   `crypto.subtle.digest` over the ≤50 MB validated file buffer with
   strictly sequential per-file hashing (webcrypto has no incremental
   SHA-256; one buffer in flight satisfies the bounded-memory rule).
