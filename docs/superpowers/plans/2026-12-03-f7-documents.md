# F7 Documents in Matters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship PDF/DOCX documents inside Matters: direct-to-quarantine upload sessions, malware scanning and validation, per-organization encrypted active storage with range reads, positioned extraction/chunking/indexes, role-correct document APIs and Matter UI, versions, retry, permanent deletion, audit, negative/security evidence, and the S5 storage contract.

**Architecture:** User-facing access always evaluates the F6 project rule (`ops.lexon_project_access`, deny wins) in services and FORCE RLS. Upload bytes go browser → SeaweedFS quarantine through short-lived presigned PUTs; the API checks only size/magic and commits metadata+outbox atomically. A dedicated `document` BullMQ queue drives the isolated Document Worker through durable idempotent stage state. Worker stage transitions use narrow SECURITY DEFINER processing primitives so a later-denied/removed uploader cannot strand processing; user reads never use those primitives. Active objects use segmented AES-256-GCM inside the storage layer and range-decrypt only needed segments.

**Tech Stack:** PostgreSQL 17.11 raw migrations, NestJS 12, BullMQ 6.5.3, AWS SDK v3 3.1161.0, SeaweedFS 4.51, ClamAV 1.5.4, Node 24 `crypto`, pdfjs-dist 6.5.438, fflate 0.8.3, fast-xml-parser 5.12.1, Next.js 16.4.6, TanStack Query, Zod 4.6.7, TypeScript 6.0.3, Vitest 5.0.5, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-f7-documents-design.md` at the merged `f7-documents` head (reviewer decisions applied). Brief: `docs/briefs/F7-documents.md`. Executors read both first; this plan names decisions and tests, not implementation bodies.

## Global Constraints

### Standing rules

- **TDD with RED evidence for every behavior change:** record the failing command/output before implementation and the passing command/output after. No production code without a failing test first.
- **Never weaken assertions**, add retries/quarantines/skips/`test.fixme`, or raise timeouts to pass. Wait on observable state, not sleeps.
- **No subagents unless the owner explicitly chooses that execution mode.** The default implementer executes tasks inline with the executing-plans skill.
- **Reviews:** every task gets a spec-compliance review and a quality review before merge; no unresolved Critical/Important finding may carry forward.
- **Commit gate before every push:** `pnpm format:check` whole repo, `pnpm lint`, `pnpm typecheck`, and touched-module tests, each with exit code. Full `pnpm test; echo exit=$?` before every merge request.
- **Docker:** only touch containers, volumes, and networks named `lexon-e2e-*` by explicit name filter. Never prune; never touch `lexon-dev_*`, `infra_*`, or unnamed volumes. If disk/leftovers block a gate, stop and report.
- **No K1 content** (file names, document text, project names, user names beyond authorized responses) in logs, traces, errors, audit metadata, queue payloads beyond required ids, or `pg_notify` payloads. No object keys, signed URLs, checksums, parser output, storage endpoints, DEK/KEK material in logs/errors.
- **Clean room:** work only from `docs/`, repository code, and official library docs at pinned versions. Record new research in the task evidence.
- **No force-push.** Bring bases forward with merge commits.
- **Dependency rule:** do not install `pdfjs-dist`, `fflate`, or `fast-xml-parser` before the task that needs them; exact versions are already recorded in LEX-TS-001 v1.15. Pin the ClamAV image exactly as `clamav/clamav:1.5.4-debian13-slim@sha256:6982509b9e1415bf23cb49d0c55872fdd57fd2b92be33fa26d487da42d322076`.
- **Research first:** before each task, re-read official docs for the libraries it touches at pinned versions and cite them in the task evidence; if docs contradict `docs/specs/`, stop and report.

### Branches, PRs, migrations, and stops

- Integration branch: `f7-documents` (already contains the merged spec). The integration PR #136 to `main` remains draft until the final acceptance sweep.
- Every implementation branch `f7-t<N>-<slug>` is cut from the current `f7-documents` head and merges back through its own PR. Do not merge task PRs to `main`.
- Migration numbers reserved: `0052` documents schema/RLS/processing primitives (task 3); `0053` document deletion/project-delete fanout (task 10). If a foreign migration lands first, renumber and report.
- Every migration PR includes its upgrade-test rewind-chain link in `provision.ts` (the `revert…ForUpgradeTest` helper plus the newest-to-oldest caller chain) in the same commit as the migration.
- **Reviewer stop after task 1:** revision-19 prototype PNGs must be rendered and the planned capture ids added to `docs/references/F4.1-visual/index.json`; write the report and wait. Do not start task 2 before the reply.
- Suggested batches after the task-1 stop: tasks 0+2–5, then 6–10, then 11–14, then task 15. Within the dependency rules, independent tasks may parallelize only if they do not touch the same files.
- Dependency order: 0 independent. 1 independent but gated. 2 after plan approval. 3 after 2. 4 after 3. 5 after 4. 6 after 3+5. 7 after 2+3+5. 8 after 6+7. 9 after 8. 10 after 4+6+8. 11 after 1+6+10. 12 after 9+11. 13 after 9+10. 14 after 9+10. 15 last on the integration head.

### Command conventions

- Backend unit: `pnpm vitest run --project backend-unit <file>; echo exit=$?`
- Backend integration **[Docker]**: `pnpm vitest run --project backend-integration <file>; echo exit=$?`
- Contracts/frontend: `pnpm vitest run --project shared <file>; echo exit=$?` or `pnpm vitest run --project frontend <file>; echo exit=$?`
- E2E **[Docker]**: `pnpm test:e2e --project=<project> <file>; echo exit=$?` after adding the file to `scripts/e2e-projects.mjs`'s shard plan.
- Migration check: the house migration validation used by CI plus `drizzle-kit check` if available for hand-written SQL; record exact command and exit.

## Review Focus

1. **Truncated/reordered ciphertext must never authenticate.** Task 4 tests truncate the last segment, swap two segments, and edit header length/plaintext length.
2. **A direct browser navigation to a content URL must not render inline or execute.** Task 10 tests headers and browser behavior.
3. **A blocked/unactivated object must be unreachable** through content, download, retry, processing, and direct storage activation paths. Tasks 8 and 10.
4. **A denied/removed uploader must not strand processing**, while a denied reader must lose access immediately. Tasks 3, 7, and 10.
5. **Object-size/checksum authority is split correctly:** API checks size+magic only; worker scan computes SHA-256 while streaming to clamd. Tasks 6 and 8.
6. **Post-`deleted_at` invisibility is RLS/predicate-level**, including versions, chunks, sessions, content, download, and future retrieval. Tasks 3 and 10.
7. **Duplicate names are legal but duplicate completion is idempotent.** Task 6.
8. **ClamAV test signatures are deterministic** and never depend on freshclam rate limits in CI. Task 5.
9. **PDF JavaScript/scripting is never enabled** in extraction or the browser viewer. Tasks 9 and 12.
10. **Polling stops when terminal** and uses ETag/If-None-Match rather than a new stream. Tasks 10 and 11.

---

### Task 0: F6 carry-over — abort threading, health-client reuse, stop-comment merge (independent)

**Files:**

- Modify: `frontend/src/lib/chat-transport.ts`, `frontend/src/lib/chat-client.ts`, `shared/src/chat.ts` only if the `ChatApi` type lacks optional mutation signals, `frontend/test/chat-transport.spec.tsx`, `frontend/test/chat-runtime.spec.tsx`.
- Modify: `backend/src/infrastructure/queue/valkey-policy.ts`, `backend/test/unit/valkey-policy.spec.ts`, `backend/test/e2e/valkey-policy.spec.ts` only if connection-count evidence belongs there.
- Modify: `frontend/src/components/chat/chat-runtime.tsx` (merge duplicate explanatory stop comments only).
- Evidence: `docs/references/F7-acceptance.md` (`## Task 0`).

**Interfaces:**

- Produces: mutation methods `send/edit/regenerate` accepting an optional trailing/request `signal?: AbortSignal` without changing response shapes; `checkValkeyPolicy` with the same return contract.

- [ ] **Step 1: RED — abort test.** In `frontend/test/chat-transport.spec.tsx`, make the mutation POST never settle, abort the transport's caller signal, and assert `hasInFlightSubmission` clears at abort rather than only after POST settlement. Add a runtime regression proving `chat.stop()` does not abort the in-flight edit mutation's POST. Run the focused spec; expected FAIL because mutation POSTs do not receive/forward the caller signal.
- [ ] **Step 2: RED — health connection test.** Extend `backend/test/unit/valkey-policy.spec.ts`: repeated probes within the memoization window construct no additional client for the same target/options, and all constructed clients close exactly once on lifecycle close/reset. Record the current behavior; if the existing design intentionally constructs per probe, capture before/after connection counts in the integration evidence.
- [ ] **Step 3: GREEN.** Thread `request.abortSignal` from `LexonChatTransport.sendMessages` into `client.send/edit/regenerate` and `requestJson`; preserve the SDK stop semantics. Reuse/memoize the Valkey health clients safely (no cross-target credential or maxmemory confusion) and close them deterministically. Merge duplicate stop comments without behavior change.
- [ ] **Step 4: Verify.** Focused frontend/backend tests PASS; `frontend/test/chat-runtime.spec.tsx` relevant stop regression PASS; no mutation response contract changes.
- [ ] **Step 5: Gate, commit, PR.** Commit `fix(chat): thread mutation abort signals and reuse Valkey health probes`; push; open task PR into `f7-documents`; record RED/GREEN and connection counts in the ledger.

**Review focus:** aborting must not cancel a successfully armed run stream; the in-flight flag decrements exactly once; health probes do not share state across distinct stream maxmemory expectations; `:378` remains only tracked.

---

### Task 1: Prototype revision 19 — documents states, rendered PNGs, planned capture ids (independent; mandatory stop)

**Files:**

- Modify: `docs/design/f4.1-prototype/source/prototype.src.html`, generated `docs/design/f4.1-prototype/source/prototype.html` if that is the house workflow, `docs/design/f4.1-prototype/README.md`.
- Create: revision-19 rendered prototype PNGs under `docs/design/f4.1-prototype/screens/r14/` unless the prototype README is updated to rename the current folder honestly.
- Modify: `docs/references/F4.1-visual/index.json` (`planned` entries only; no `views` entries, goldens, or approval changes).
- Tests: `scripts/test/prototype-state-ids.spec.mjs`, visual-index/planned specs if they need planned-shape coverage.

**Revision-19 state ids (each rendered desktop/mobile × light/dark):** `matter-documents-empty`, `matter-documents-ready`, `matter-documents-processing`, `document-upload-empty`, `document-upload-progress`, `document-upload-refusals`, `document-upload-duplicate`, `document-pdf-viewer`, `document-pdf-low-text`, `document-versions`, `document-docx-preview-unavailable`, `document-delete`, `matter-documents-viewer`, `document-not-found`.

- [ ] **Step 1: RED/state-id test.** Add the 14 states to the prototype `GROUPS`/state list and README table. Run `node --test scripts/test/prototype-state-ids.spec.mjs`; expected FAIL until capture-index planned ids exist or until the prototype state list/rendered artifacts are coherent (follow the exact existing assertion).
- [ ] **Step 2: Draw.** Extend `prototype.src.html` using LEX-DS-001/data-views values already present in the file. Required content: documents table columns name/type/size/uploaded by/uploaded at/version count/status; empty state with “Upload documents”; processing stage text; ready + “No text on N pages”; failed with reason + Retry for editors; blocked malware state; upload drop zone/file picker/progress/refusal rows/duplicate choice; PDF page navigation/zoom/low-text marking; DOCX conversion-pending state; version list; owner/editor/viewer action differences; delete confirmation naming the file; not-found state.
- [ ] **Step 3: Render.** Use the existing prototype renderer/house script for every state in both viewports/themes; do not use product captures or macOS visual goldens. Inspect the rendered PNGs yourself for clipping, contrast, mobile overflow, and keyboard-visible controls.
- [ ] **Step 4: Planned ids.** Add exactly the 56 ids (`<state>-<desktop|mobile>-<light|dark>`) to `docs/references/F4.1-visual/index.json` `planned`, with the current schema/shape used by the visual tooling. Do not flip anything to `pending`; that happens only when real product captures exist.
- [ ] **Step 5: Verify, commit, stop.** Run prototype-state and visual-index/planned tests, format/lint gates. Commit `docs(design): F7 documents prototype revision 19`; push PR; write the mandatory report and wait for the reviewer before task 2.

**Review focus:** a document viewer is a new design-system pattern only insofar as LEX-DS-001 requires; compose data-views rather than inventing a second table language; no inaccessible gray-on-gray status chips; mobile upload dialog remains usable.

---

### Task 2: Shared document contracts + document job envelope/queue vocabulary (after plan approval)

**Files:**

- Create: `shared/src/documents.ts`, `shared/test/documents.spec.ts` (or the existing shared test location convention).
- Modify: `shared/src/index.ts`, `backend/src/infrastructure/db/job-envelope.ts`, `backend/src/infrastructure/queue/queue-producer.ts`, `backend/src/infrastructure/queue/queue-consumer.ts`, `backend/test/unit/job-envelope.spec.ts` or the nearest existing queue contract spec.
- Modify: `backend/src/modules/audit/audit-event.ts` and its contract tests for document event schemas only (no emitters yet).

**Interfaces produced:**

- `DocumentMediaTypeSchema = 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'`.
- `DocumentReasonCodeSchema`: at least `unsupported_type`,`file_too_large`,`batch_too_large`,`too_many_files`,`size_mismatch`,`magic_mismatch`,`checksum_mismatch`,`scan_unavailable`,`malware_detected`,`invalid_pdf`,`invalid_docx`,`password_protected`,`archive_limits`,`xml_forbidden`,`page_limit`,`parser_timeout`,`parser_memory`,`processing_unavailable`.
- `DocumentUploadSessionCreateInputSchema`: `files` 1–20; each `{fileId uuid,name 1–240 chars,mediaType,sizeBytes 1..52428800,sha256 64 lowercase hex,duplicateAction 'keep_both'|'upload_as_new_version',targetDocumentId?}`; `upload_as_new_version` requires target, `keep_both` forbids it; total bytes ≤ 500 MiB.
- `DocumentUploadSessionSchema`, `DocumentUploadSessionFileSchema` (create response includes one-time `uploadUrl`; get response omits URLs), `DocumentSummarySchema`, `DocumentPageSchema`, `DocumentDetailSchema`, `DocumentVersionSummarySchema`, `DocumentListQuerySchema`, `DocumentRenameInputSchema`, `DocumentRetryInputSchema`, `DocumentVersionPageSchema`.
- `JobQueue` gains `'document'`; envelope type `document.process.v1` with payload `{documentVersionId uuid}` and run-context `{orgId,userId}`; envelope type `document.cleanup.v1` with payload `{documentId uuid}` drives physical cleanup after deletion. `document.reconcile.v1` is **not** tenant-routed through outbox in v1 (the worker schedules reconciliation locally).

- [ ] **Step 1: Failing contract tests.** Cover strictObject extras, 20-file/500-MB/50-MB boundaries, duplicate target refine, checksum hex, cursor/limit/query shapes, all reason codes, `document.process.v1` round trip, and rejection of unknown document statuses/stages. Audit event tests cover only ids/counts/reason codes and reject file names/object keys in metadata shapes.
- [ ] **Step 2: RED.** Run the shared/queue/audit focused tests; expected FAIL (exports/types missing).
- [ ] **Step 3: Implement.** Add schemas/exports; widen `JobQueue`/`QUEUE_NAMES` to include `document` without changing AI queue behavior; add the document envelope; add audit schema variants `document.uploaded.v1`, `document.upload_refused.v1`, `document.blocked.v1`, `document.processing_failed.v1`, `document.version_created.v1`, `document.renamed.v1`, `document.downloaded.v1`, `document.viewed.v1`, `document.deleted.v1`, `document.dek_created.v1`, `document.kek_rewrapped.v1`.
- [ ] **Step 4: GREEN + regression.** Existing queue producer/consumer tests still pass; document queue is registered but has no handler yet.
- [ ] **Step 5: Gate, commit, PR.** `feat(shared): document contracts and document queue envelope`.

**Review focus:** no file names in audit metadata schema; upload URLs are create-only; error codes reuse the F4.4 envelope rather than inventing a parallel error shape.

---

### Task 3: Migration `0052` — document tables, FORCE RLS, processing primitives, indexes (after task 2)

**Files:**

- Create: `backend/drizzle/0052_documents.sql`, `backend/test/integration/document-access-rls.spec.ts`, `backend/test/integration/document-schema.spec.ts`.
- Modify: `backend/drizzle/meta/_journal.json`, `backend/src/infrastructure/db/schema.ts`.

**Migration content:** `app.documents`, `app.document_versions`, `app.document_chunks`, `app.document_upload_sessions`, `app.document_upload_session_files`, `app.organization_keys` exactly per spec §4 plus worker-only lease columns `processing_claimed_at timestamptz NULL`, `processing_claim_token uuid NULL`, `next_retry_at timestamptz NULL` on versions. ENABLE+FORCE RLS; `lexon_migrator` internal policies; grants to `lexon_app`; composite FKs; `pg_trgm` if needed; GIN `search_vector`, GIN trigram `text`, B-tree `(org_id,document_version_id)`; document list indexes. Processing definers in `ops` (SECURITY DEFINER, pinned search_path, EXECUTE only to `lexon_app`): `document_processing_claim`, `document_processing_heartbeat`, `document_processing_complete`, `document_processing_fail`, `document_chunks_replace`; inputs/outputs carry ids/object metadata/status/reason only and never file names or chunk text outside the intended transaction.

**RLS rule:** every user-facing read policy requires org match, the parent document `deleted_at IS NULL`, and `ops.lexon_project_access(org,project,caller)<>'none'`; versions/chunks/session files join their parents. Writes use owner/editor policy arms. `organization_keys` has no user read/write policy beyond the tenant/key-management paths used by storage code; user APIs never select it.

- [ ] **Step 1: Failing RLS tests first.** As `lexon_app` through the tenant test helpers: owner/editor/viewer read visible rows; non-member, denied member, org admin non-member, platform admin, cross-org, and cross-project callers get zero rows; post-`deleted_at` document/version/chunk/session rows are zero even if the caller is owner; denied project owner gets zero; no infinite recursion; policies contain no direct reads of `project_members`/`project_denies`/`projects` outside definers. Processing primitives prove: claim once, second claim fails; claim heartbeat extends; complete writes status; fail stores safe reason; chunks replace atomically; uploader denied after enqueue does not block worker primitive.
- [ ] **Step 2: RED.** Both integration specs fail because objects/functions are absent.
- [ ] **Step 3: Write migration + schema.ts.** Keep names exactly as spec §4. `document_versions.object_key` nullable with `CHECK(status<>'ready' OR object_key IS NOT NULL)`; `sha256 bytea CHECK(octet_length(sha256)=32)`; chunk anchor `jsonb`; bounds matching contracts.
- [ ] **Step 4: GREEN.** RLS/schema specs exit 0; migration validation exits 0.
- [ ] **Step 5: Gate, commit, PR.** `feat(db): document schema and access policies (0052)`.

**Interfaces produced:** tables/definers consumed by upload, storage keys, pipeline, deletion, and retrieval-index proof.

**Review focus:** owner/editor/viewer write differences are enforced in service+RLS; editor delete-own rule cannot be expressed by project role alone and is task 10's service+policy test; processing definers cannot be used to read document text by user-facing routes.

---

### Task 4: Segmented object encryption, organization keys, range reads (after task 3)

**Files:**

- Create: `backend/src/infrastructure/storage/object-format.ts`, `backend/src/infrastructure/storage/encrypted-object-storage.ts`, `backend/src/infrastructure/storage/key-management.ts`, `backend/test/unit/object-format.spec.ts`, `backend/test/integration/encrypted-storage.spec.ts`.
- Modify: `backend/src/infrastructure/storage/index.ts`, `backend/src/config/runtime-config.ts` (`DOCUMENT_OBJECT_KEK` base64 32 bytes + `DOCUMENT_OBJECT_KEK_KID`, required for api/document-worker; no default secret), `docker-compose.yml` environment wiring using the existing secret/env pattern, `.env.example` without a real secret.
- Modify: `backend/src/infrastructure/db/schema.ts` only if key repository types live there.

**Interfaces produced:**

```ts
export interface ActiveObjectWriteInput {
  key: string;
  orgId: string;
  objectId: string;
  plaintextLength: number;
  plaintext: AsyncIterable<Uint8Array> | Uint8Array;
  dekId: string;
  dek: Uint8Array;
}
export interface ActiveObjectReadInput {
  key: string;
  orgId: string;
  objectId: string;
  dekId: string;
  dek: Uint8Array;
  range?: { start: number; endInclusive: number };
}
export class EncryptedObjectStorage {
  constructor(storage: StoragePort);
  writeActive(input: ActiveObjectWriteInput): Promise<void>;
  readActive(input: ActiveObjectReadInput): Promise<Uint8Array>;
  openActive(
    input: Omit<ActiveObjectReadInput, 'range'>,
  ): Promise<{ plaintextLength: number; stream: NodeJS.ReadableStream }>;
}
export interface OrganizationKeyProvider {
  getOrCreateDek(
    tx: TenantSession,
    orgId: string,
  ): Promise<{ dekId: string; dek: Uint8Array; created: boolean }>;
  rewrapAll(
    tx: TenantSession,
    orgId: string,
    newKekKid: string,
  ): Promise<number>;
  destroyDekForTest(tx: TenantSession, orgId: string): Promise<void>;
}
```

**Binary format:** fixed canonical header `LXONDOC1` (8 bytes), u16BE format version `1`, 16-byte `dekId`, 16-byte `objectId`, 12-byte random base nonce, u32BE segment size `65536`, u64BE plaintext length, u32BE segment count, u32BE header length `74`. Segment index `<2^32`; nonce = base nonce with the final 4 bytes XOR the big-endian segment index. AES-256-GCM AAD = full 74-byte canonical header || u32BE segment index || one-byte final flag. Full 16-byte tag appended per segment. Reject malformed lengths/segment counts before decryption.

- [ ] **Step 1: Failing unit tests.** Format round trip; nonce uniqueness for segments 0/1/max; reject reused key/nonce construction inputs; truncation of the final segment, swapping two segments, editing header length, editing plaintext length, editing dek id/object id, and flipping a ciphertext/tag bit all fail authentication; no plaintext prefix leaks on failure.
- [ ] **Step 2: Failing integration tests.** Write a multi-segment object, read exact inclusive ranges crossing segment boundaries, stream full plaintext, and prove a range reads/decrypts only the minimum segment span (instrument storage range requests). First-use creates one `organization_keys` row concurrently; KEK rewrap changes only `kek_kid`/`wrapped_dek` and old ciphertext still decrypts; test DEK destruction makes reads fail; wrong org binding fails.
- [ ] **Step 3: RED** → expected missing module/config/behavior failures.
- [ ] **Step 4: Implement.** Use Node `crypto` only; zero local DEK buffers where feasible; sanitize all errors; never log keys/ciphertext. Keep raw `StoragePort` for quarantine; active access only through `EncryptedObjectStorage`.
- [ ] **Step 5: GREEN, gate, commit, PR.** `feat(storage): segmented encrypted document objects`.

**Review focus:** the object header/AAD never carries `kek_kid`; rewrap proves exactly that; range math uses inclusive plaintext indexes correctly; no whole-file decryption for range reads.

---

### Task 5: S5 storage contract + ClamAV Compose topology/image pin (after task 4)

**Files:**

- Modify: `backend/test/integration/storage.spec.ts`, `backend/src/infrastructure/storage/storage-port.ts`, `backend/src/infrastructure/storage/s3-storage.ts` (presign options only), `backend/src/infrastructure/storage/setup-command.ts`.
- Modify: `scripts/container-images.mjs`, `config/container-images.env`, `scripts/compose-environment.mjs`, `docker-compose.yml`, `scripts/test/container-topology.spec.mjs`, `scripts/test/f4-routing.spec.mjs` only where image/env assertions are centralized.
- Create: `backend/test/integration/storage-contract-s5.spec.ts`, `backend/test/fixtures/eicar.txt` if a fixture file is house style (otherwise generate in-test), `infra/clamav/` minimal config/signature-cache README or seed script.
- Evidence: `docs/references/F7-acceptance.md` S5 matrix.

**Interfaces produced:**

```ts
export interface PresignPutOptions {
  expiresInSeconds: number; contentType?: string; contentLength?: number; checksumSha256Base64?: string;
}
StoragePort.presignPut(key, options): Promise<string>
StoragePort.putBucketLifecycle?(rules for quarantine prefix): Promise<void> // or setup-command-local SDK use if the port stays minimal
```

- [ ] **Step 1: Failing contract matrix.** Against pinned SeaweedFS 4.51 Testcontainers: signed checksum PUT succeeds with correct bytes and fails with wrong bytes if enforcement exists; record enforced/not enforced honestly. Signed content type is required. Signed `ContentLength` behavior is recorded; exact size remains server-verified regardless. Multipart create/upload/complete/abort/list works for a >5 MiB fixture. Lifecycle PUT/GET/DELETE for a quarantine-prefix expiration rule is accepted; do not sleep 24h — prove configuration acceptance and document operational reliance. Browser-style CORS preflight for PUT+required headers works. Single Range reads work; multi-range is not required. Tampered/expired URLs fail.
- [ ] **Step 2: Failing topology tests.** Rendered Compose contains `clamav` and `clamav-freshclam` with exact image/digest; clamd networks exclude egress and expose no host ports; freshclam is the only controlled-egress sidecar writing a named/signature volume; document-worker can resolve/reach clamd on sandbox and has no egress; every service has memory/CPU limits; image manifest validator accepts exactly eight images. CI signature database is image-bundled or cached and EICAR detection does not call freshclam.
- [ ] **Step 3: RED** → missing presign options/contracts/image/services.
- [ ] **Step 4: Implement.** Extend presigning with `signableHeaders`/`unhoistableHeaders` exactly as the AWS research notes require; keep normal upload checksum defaults and signer `WHEN_REQUIRED`. Add compose services/config and validator updates. Prefer a test fixture signature subset or documented cached database seed for CI; production update flow remains split topology.
- [ ] **Step 5: GREEN, gate, commit, PR.** `test(storage): S5 contract and ClamAV topology`.

**Review focus:** lifecycle expiry is configuration evidence, not a fake instant-delete assertion; no host port for clamd/seaweedfs; no worker egress; report checksum enforcement as observed, not desired.

---

### Task 6: Upload sessions API — create/get/complete/cancel, duplicates, idempotency, rate limit (after tasks 3+5)

**Files:**

- Create: `backend/src/modules/documents/` with `documents.module.ts`, `upload-sessions.controller.ts`, `upload-sessions.service.ts`, `document-upload.repository.ts`, `document-limiter.ts`, `backend/test/integration/document-uploads.spec.ts`, `backend/test/integration/document-upload-races.spec.ts`.
- Modify: `backend/src/entrypoints/api/root.module.ts`, `backend/src/modules/identity-access/tenant.guard.ts` only if a body-key allowance is needed (target ids use `targetDocumentId`, not `userId`), `backend/src/infrastructure/db/index.ts` exports.
- Frontend client contracts may be added here or in task 11; backend must not depend on frontend.

**Interfaces produced:**

```ts
export class UploadSessionsService {
  create(
    ctx,
    identity,
    projectId,
    input: unknown,
  ): Promise<DocumentUploadSession>;
  get(ctx, projectId, sessionId): Promise<DocumentUploadSession>;
  complete(
    ctx,
    projectId,
    sessionId,
    fileId,
  ): Promise<DocumentUploadSessionFile>;
  cancel(ctx, projectId, sessionId): Promise<void>;
}
```

Completion transaction: lock session file; validate expiry/state/target; HeadObject exact size; small range magic; create or reuse document/version; append `document.process.v1` outbox with deterministic id `document-process:<versionId>`; audit upload/refusal; same tenant transaction. Repeat complete returns the same resulting file/document/version. Loser of a concurrent race reads the winner result. Failed size/magic verification deletes the quarantine object best-effort after the refusal transaction.

- [ ] **Step 1: Failing integration tests.** Create authorization matrix (owner/editor 201, viewer 403, non-member/denied/nonexistent identical 404, org-admin non-member/platform admin no access); `GET` session restricted to the session owner or a project owner/editor exactly per spec; manifest refusal reasons; rate limit 31st session in the hour → existing error contract 429/`REQUEST_REJECTED` without leaking count semantics beyond safe code; duplicate-name choice validation; presigned URLs are PUT-only, at most one hour, checksum-signed where S5 proved enforcement plus content-type signed, single-use shape, and never logged. Quarantine keys match `quarantine/<org>/<session>/<file>/<random>` and contain no names. Complete twice returns one document/version; concurrent completes produce one winner and same response through the session-file row lock/unique key; wrong size/magic refuses and object is gone; expired/cancelled sessions refuse; new-version target access and missing target behavior; cross-project target cannot be used; concurrent versions commit in order under the document lock and the highest ready version becomes current even when a lower version is still processing or failed (v3 ready before v2 ⇒ v3 current, v1 remains downloadable); 20-file batch creates 20 distinct random keys without names.
- [ ] **Step 2: RED** → routes/services missing.
- [ ] **Step 3: Implement.** Add a document-specific Valkey fixed-window limiter default 30/hour/user (no auth action overload). Use the storage presign options from task 5. Never persist or return object keys except inside storage-facing records; responses carry ids/urls/status only as contracted.
- [ ] **Step 4: GREEN + race evidence.** Run both integration specs; record database counts proving one version and one outbox row for races.
- [ ] **Step 5: Gate, commit, PR.** `feat(documents): direct upload sessions`.

**Review focus:** the API never streams full file bytes; completion verifies magic with a bounded range; object deletion failure after refusal is reconciled rather than making the user-visible result inconsistent; uploaded file names remain response/DB data but never logs/audit.

---

### Task 7: Document queue composition, worker runtime, reconciliation skeleton (after tasks 2+3+5)

**Files:**

- Modify: `backend/src/infrastructure/queue/queue-producer.ts`, `backend/src/infrastructure/queue/queue-consumer.ts`, `backend/src/bootstrap/runtime-providers.ts`, `backend/src/bootstrap/runtime-lifecycle.ts`, `backend/src/entrypoints/document-worker/root.module.ts`, `docker-compose.yml`.
- Create: `backend/src/modules/documents/document-worker.service.ts`, `backend/src/modules/documents/document-job-registry.ts`, `backend/src/modules/documents/document-reconcile.service.ts`, `backend/test/integration/document-queue.spec.ts`, `backend/test/integration/document-reconcile.spec.ts`, `backend/test/unit/document-worker-registry.spec.ts`.
- Modify: `scripts/test/container-topology.spec.mjs` if document-worker resource/env topology changes.

**Interfaces produced:**

```ts
export interface DocumentJobRegistry extends JobHandlerRegistry {
  registerDocumentProcessor(handler: QueueJobHandler): void;
}
export class DocumentWorkerService {
  process(
    job: Extract<JobEnvelope, { type: 'document.process.v1' }>,
    context: DurableJobContext,
  ): Promise<DurableJobResult>;
  reconcile(now: Date): Promise<{
    orphanObjects: number;
    missingObjects: number;
    requeued: number;
    tombstones: number;
  }>;
}
```

- [ ] **Step 1: Failing tests.** Document queue accepts only `document.process.v1` on `document`; AI job types are rejected there and document jobs rejected on AI queues; outbox dispatcher routes queue `document`; document-worker runtime starts a consumer for `document` but AI worker does not consume it. Reconciliation test seeds orphan quarantine object, missing object record, stuck claimed version past lease, and tombstoned version: expected categorized actions with safe counts and no names/keys in logs.
- [ ] **Step 2: RED** → no document queue/runtime.
- [ ] **Step 3: Implement composition.** Give `QueueConsumer` a worker-set parameter or registry of processors so `document` runs only in document-worker. Schedule `DocumentWorkerService.reconcile` locally every 60s with overlap protection and deterministic tests; do not create a cross-tenant outbox type.
- [ ] **Step 4: GREEN.** Runtime health/progress tests pass; existing AI queue regressions pass.
- [ ] **Step 5: Gate, commit, PR.** `feat(documents): document queue runtime and reconciliation skeleton`.

**Review focus:** no document job execution in API/AI worker; no consumer cross-subscription; worker crash leaves claim lease recoverable; reconciliation does not hard-delete before grace and respects blocked-object rules.

---

### Task 8: Scan/validate/activate pipeline — clamd stream, SHA-256, activation (after tasks 6+7)

**Files:**

- Create: `backend/src/modules/documents/pipeline/` (`scan-stage.ts`, `validate-stage.ts`, `activate-stage.ts`, `document-processor.ts`, `clamd-client.ts`), `backend/test/unit/clamd-client.spec.ts`, `backend/test/unit/document-pipeline.spec.ts`, `backend/test/integration/document-pipeline.spec.ts`.
- Modify: `backend/src/modules/documents/document-worker.service.ts` (wire the real processor), compose overlay(s) if the integration harness needs clamd networking beyond task 5.

**Interfaces produced:**

```ts
export interface ClamdScanPort {
  probe(): Promise<'up' | 'down'>; // VERSIONCOMMANDS
  scan(stream: NodeJS.ReadableStream): Promise<'clean' | 'infected'>; // INSTREAM, n/z framing, 4-byte BE lengths
}
export class DocumentProcessor {
  execute(versionId, ctx): Promise<'ready' | 'failed' | 'blocked' | 'retry'>;
}
```

Pipeline (per spec): claim lease → `scanning`: stream quarantine object once through a tee that simultaneously feeds clamd INSTREAM and incremental SHA-256 (never buffer whole file; hash computed here, not in API) → checksum/size compare vs manifest (mismatch ⇒ `checksum_mismatch` and the quarantine object is deleted) → infected ⇒ `blocked` terminal: the object remains in quarantine until permitted deletion/reconciliation, is never activated, and is never opened/ranged/downloaded/retried/processed again → `validating`: size/magic re-check, PDF structural validation (pdfjs parse, encryption/password detection), DOCX ZIP validation with fflate + fast-xml-parser (`processEntities:false`, reject DOCTYPE/DTD/XXE before parse) → `extracting`/`chunking` are task 9; activation is part of this task's completion path: encrypt quarantine plaintext into active object under org DEK via task 4, verify, delete quarantine object, transition durable stage state; every transition idempotent with claim token fencing.

**Failure taxonomy (exact limits from spec §5):** scan unavailable/timeout ⇒ bounded automatic retry with backoff, then terminal `scan_unavailable` (retryable); malformed PDF/DOCX ⇒ terminal `invalid_pdf`/`invalid_docx`; PDF page count >2,000 ⇒ `page_limit`; encrypted/password PDF or Office file ⇒ `password_protected`; DOCX archive bounds: entry-count limit, uncompressed 200 MB ceiling, 100:1 compression-ratio limit ⇒ `archive_limits`; XML DTD/DOCTYPE/external entities rejected before parsing ⇒ `xml_forbidden`. Reasons are the exact contract enum — never parser messages.

- [ ] **Step 1: Failing unit tests.** Clamd client: INSTREAM framing correctness for multi-chunk streams, chunk-length encoding, response parse (`stream: OK` vs `FOUND`), socket error ⇒ unavailable (never log endpoint/response beyond safe class). Pipeline unit tests with fake scan port/storage/crypto: clean path transitions scanning→validating→activation in order; checksum mismatch ⇒ terminal; infected ⇒ blocked and object never opened by validate; scan timeout ⇒ retry scheduling honors `next_retry_at`; duplicate execution after crash between encrypt-write and DB update is idempotent (re-encryption produces same key or detects existing active object); quarantine deleted only after active object verified.
- [ ] **Step 2: Failing integration tests.** Real clamd in test infra: EICAR test signature fixture ⇒ `blocked`; clean PDF fixture activates; DOCX with external entity/DOCTYPE ⇒ `xml_forbidden` and parser never processes entity; zip bomb fixture ⇒ `archive_limits`; corrupted PDF ⇒ `invalid_pdf`; encrypted/password PDF ⇒ `password_protected`. After every case: audit row exists with ids/reason only; blocked object never downloadable (storage layer refuses/never activated).
- [ ] **Step 3: RED** → pipeline modules missing.
- [ ] **Step 4: Implement.** Bounded memory throughout (assert stream tee uses highWaterMark backpressure; no `Buffer.concat` of whole file anywhere — a code-review grep check plus a memory test with a large fixture proves bounded RSS).
- [ ] **Step 5: GREEN, gate, commit, PR.** `feat(documents): scan validate activation pipeline`.

**Review focus:** blocked objects are never re-opened for any reason — validate/retry/download paths must check status before touching storage; single-pass hashing means one quarantine read; stage fencing uses claim tokens so a crashed worker's late write cannot clobber a re-claimed attempt.

---

### Task 9: Positioned extraction and chunk/index persistence (after task 8)

**Files:**

- Create: `backend/src/modules/documents/pipeline/pdf-extract.ts`, `docx-extract.ts`, `chunk.ts`, `extract-stage.ts`, `backend/test/unit/pdf-extract.spec.ts`, `docx-extract.spec.ts`, `chunk.spec.ts`, `backend/test/integration/document-extraction.spec.ts`.
- Dependencies: install exact pins `pdfjs-dist@6.5.438`, `fflate@0.8.3`, `fast-xml-parser@5.12.1` in backend via `pnpm add` (LEX-TS-001 v1.15 already records this); update license/allowlist checks if `scripts/test/supply-chain.spec.mjs` enumerates them.

**Interfaces produced:**

```ts
export interface PositionedSpan {
  text: string;
  page: number;
  bbox: { x: number; y: number; width: number; height: number };
}
export interface ExtractedDocument {
  spans: PositionedSpan[];
  pageCount: number;
  lowTextPages: number[];
  // conservative script heuristic: 'eng' only when confidently English-like,
  // else 'unknown'; stored per version; no new dependency
  language: 'eng' | 'unknown';
}
export function chunkDocument(doc: ExtractedDocument): DocumentChunkInput[];
// chunks: structure-aware boundaries, target size, overlap, citation anchors
// {page, bbox, headingPath?} per merged spec; chunk text stored in DB.
```

**Extraction rules:** pdfjs-dist `legacy/build/pdf.mjs` with typed-array input; scripting never enabled; per-page text extraction preserves positions. DOCX uses the bounded OOXML parser from task 8 validation — paragraphs/tables/headings with positional anchors (page-less DOCX anchors per spec: paragraph/heading index plus bbox-null representation exactly as spec defines); Mammoth is forbidden. Low-text page detection threshold per merged spec; language detection per the reviewer's merged answer (copy exact rule from spec before implementing). Timeouts/memory bounded; oversized extraction ⇒ `parser_timeout`/`parser_memory` reason.

**Persistence:** chunks written atomically per version through `ops.document_chunks_replace` (task 3); `search_vector` written by the chunk writer as `to_tsvector('english', text)` (v1 does not infer per-chunk language); language metadata stored per version. Chunk sizing: starting defaults target 1,200 characters with 200-character overlap at structure-aware boundaries — measure real fixtures first, record measurements in the ledger, and lock the values with that evidence (the spec delegates this choice to the plan). DOCX extraction emits ordered paragraphs/runs with offsets and structural hints (paragraph/heading index anchors); Mammoth remains forbidden. Index proof: this task must prove retrieval-usable queries in integration tests even though retrieval UX is out of scope — phrase search and trigram fallback return the correct chunks with anchors, with `EXPLAIN` under tenant context.

- [ ] **Step 1: Failing unit tests.** PDF fixtures: multi-page positioned spans have correct page/bbox; low-text page detection (`low_text_pages` jsonb); language classification stores `eng` only for confidently English-like script evidence and `unknown` otherwise. DOCX fixtures: headings/paragraphs/tables produce ordered spans; no external entity content can appear; nested tables/tracked-changes fixtures produce spec-defined output. Chunk tests: target size/overlap, structure-aware boundary preservation, anchor correctness, empty-document handling.
- [ ] **Step 2: Failing integration tests.** End-to-end from activated object: version becomes `ready`; chunks searchable by exact phrase (tsvector) and by trigram fallback for short/typo terms; chunk rows carry anchors; low-text pages recorded in version metadata; re-extraction of same version after crash is idempotent (no duplicate chunks).
- [ ] **Step 3: RED** → modules missing.
- [ ] **Step 4: Implement** with research re-verified against pdfjs-dist 6.5.438 official docs (worker only in browser; Node path uses legacy build) and fast-xml-parser 5.12.1 (`processEntities:false`).
- [ ] **Step 5: GREEN, gate, commit, PR.** `feat(documents): positioned extraction and chunk indexing`.

**Review focus:** no scripting/pdfjs worker construction in Node extraction; chunk anchors survive round-trip through JSONB exactly; search index uses `to_tsvector('english', text)` exactly per merged spec; extraction is bounded in time and memory with evidence numbers in the ledger.

---

### Task 10: Document read/manage APIs + deletion migration `0053` (after tasks 4+6+8)

**Files:**

- Create: `backend/src/modules/documents/documents.controller.ts`, `documents.service.ts`, `document.repository.ts`, `content-stream.ts`, `backend/test/integration/document-api.spec.ts`, `backend/test/integration/document-delete.spec.ts`, `backend/test/integration/document-caching.spec.ts`.
- Create: `backend/drizzle/0053_document_deletion.sql`; modify meta journal, `schema.ts`, `ops.project_delete` fanout.

**Endpoints (exact paths re-verified against merged spec before implementation):**

- `GET /projects/:projectId/documents` — list with q/cursor/limit/sort, ETag + If-None-Match weak comparison (reuse `weakMatch` pattern from chat), explicit ETag on 200 and 304.
- `GET …/documents/:id` — detail; `GET …/documents/:id/versions` — version list (spec keeps these as separate routes).
- `GET …/documents/:id/versions/:version/content` — viewer and above; byte-range responses (`Accept-Ranges`, single ranges) through task 4 segment reads, exact media type (`application/pdf` for PDF bytes), **without inline rendering**.
- `GET …/documents/:id/versions/:version/download` — viewer and above; streamed decrypted plaintext, `Content-Disposition: attachment` with RFC encoding of the original/display file name; audit `document.downloaded.v1`.
- **Both content and download** send `Content-Disposition: attachment`, `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, and `Cache-Control: private, no-store` exactly per spec. PDF.js reads bytes through fetch and is unaffected by the attachment disposition; the direct-navigation browser proof lives in tasks 12/15, with the header contract asserted here.
- `PATCH …/documents/:id` — owner/editor; display name only, extension fixed; audit.
- `POST …/documents/:id/retry` — owner/editor; failed non-blocked current or selected failed version resumes **at its failed stage** (not from scratch); `blocked` can never be retried.
- `DELETE …/documents/:id` — owner can delete any; editor only documents they uploaded; viewer/outsider cannot; identical 404 for absent/invisible/denied. Delete marks `deleted_at` in the caller's tenant transaction, hides/fences all reads immediately, and writes audit plus the `document.cleanup.v1` outbox row atomically; asynchronous physical cleanup (chunks, versions, rows, objects, in-flight processing at stage boundaries) converges through task 7's worker with reconciliation as backstop.

**Headers/negative behavior:** the five-header set above is asserted on both routes including range responses; direct navigation must not render inline or execute — browser evidence is tasks 12/15 but the API header contract tests live here. `blocked` versions: content/download/retry all 404/409 per spec's exact status mapping; invisible vs nonexistent collapse to identical 404 bodies/timing shape.

- [ ] **Step 1: Migration `0053` RED tests first.** Deletion fanout: `ops.project_delete` extended so project deletion tombstones/documents cleanup; deletion function(s) for documents; test that deleting a document sets tombstone in same transaction and post-delete rows invisible at RLS level (versions/chunks/sessions included) while storage keys remain internally retrievable for the async object-deletion sweeper.
- [ ] **Step 2: Failing API tests.** Full matrix: list pagination/search/sort correctness with cursor stability; ETag 304/not-modified and weak comparison; detail/version reads for owner/editor/viewer vs denied/nonmember/nonexistent identical 404; rename authorization + audit; retry transitions and queue row; delete authorization variants incl. editor-not-uploader 403 vs owner allowed; content range correctness on multi-segment object; download attachment headers; blocked semantics; concurrent rename/delete idempotency.
- [ ] **Step 3: RED** → routes missing.
- [ ] **Step 4: Implement.** Stream decryption directly into HTTP response with backpressure; never buffer whole file. Deletion object cleanup is tombstone-then-sweep (reconciliation from task 7 owns storage deletions, with grace period).
- [ ] **Step 5: GREEN, gate, commit, PR.** `feat(documents): document read manage delete APIs`.

**Review focus:** identical-404 discipline; range math end-to-end (inclusive end); no object keys/keys material in error paths; retry never resurrects blocked; delete is permanent — there is no restore path in the API surface.

---

### Task 11: Matter UI — documents table, upload dialog, status polling (after tasks 1+6+10)

**Files:**

- Create: `frontend/src/components/matters/documents/` (`documents-card.tsx`, `upload-dialog.tsx`, `document-status.tsx`, `use-document-polling.ts`), `frontend/src/lib/documents-api.ts`, `frontend/test/documents-api.spec.tsx`, `frontend/test/documents-card.spec.tsx`, `frontend/test/upload-dialog.spec.tsx`, `frontend/test/document-polling.spec.tsx`.
- Modify: `frontend/src/components/matters/matter-page.tsx` (integrate card), route wiring if needed.

**Interfaces produced:** `createDocumentsClient({baseUrl})` implementing the task-2 contracts (list with cursor/ETag, upload session create/complete/cancel, detail, rename, retry, delete, download URL builder); upload uses direct `PUT` to presigned URLs with exact content type and signed headers, SHA-256 computed in browser via `crypto.subtle` streaming where available with bounded memory (per spec's browser hashing decision — re-read merged spec).

**Behavior:** table matches revision-19 prototype columns/states; status polling uses ETag/If-None-Match at 2s backing off to 10s, only while at least one visible row is nonterminal, with immediate invalidation after local mutations (TanStack Query), and **stops when all visible rows are terminal** — no new stream is built in F7; upload dialog: drag-drop + picker, client-side prevalidation (type/size/count/total bytes), per-file progress from `XMLHttpRequest` or fetch upload-progress approach per research, duplicate-name detection against current list with Keep both/New version choice exactly per prototype, refusal rows with safe reasons, cancel session on dialog close mid-upload per spec semantics; retry/rename/delete actions hidden for viewer role; owner/editor differences honored.

- [ ] **Step 1: Failing frontend tests.** MSW-style fetch mocks: list renders rows/prototype states; polling sends If-None-Match after first response, stops when terminal, resumes on new upload; upload flow order (create session → PUTs with progress → complete each → close); duplicate choice UI both paths; refusal rendering; viewer sees no mutating controls; abort/cancel semantics; keyboard access to all actions.
- [ ] **Step 2: RED** → components missing.
- [ ] **Step 3: Implement** using data-views kit (`DataTable`, `DataTableCard`, `RowMenu`, `ConfirmDialog`) and existing dialog/toast primitives; no new table language.
- [ ] **Step 4: GREEN** + typecheck/lint.
- [ ] **Step 5: Gate, commit, PR.** `feat(frontend): matter documents table and upload dialog`.

**Review focus:** no polling leak after terminal/unmount; upload never sends file bytes through the API; progress is real or honestly indeterminate per research; mobile layout matches prototype.

---

### Task 12: Document detail UI — PDF viewer, DOCX placeholder, versions (after tasks 9+11)

**Files:**

- Create: `frontend/src/components/matters/documents/document-page.tsx`, `pdf-viewer.tsx`, `docx-pending.tsx`, `version-list.tsx`, tests `frontend/test/pdf-viewer.spec.tsx`, `document-page.spec.tsx`.
- Modify: `frontend/src/app/(workspace)/matters/[id]/` routing for document detail route; package deps `pdfjs-dist@6.5.438` in frontend if bundled separately.

**Behavior:** PDF.js viewer with `GlobalWorkerOptions.workerSrc` configured, **no PDFScriptingManager ever constructed**; toolbar navigation (first/prev/next/last, page input), zoom controls/fit modes per prototype, keyboard navigation, low-text page marking ("No text on N pages" surfaces), range-capable loading through the task-10 content endpoint using pdfjs custom range transport if beneficial per research (re-verify pdfjs 6.5.438 range transport docs); DOCX shows "Preview arrives with conversion" plus download button exactly per prototype; versions list with per-version status/download; not-found state matches prototype.

- [ ] **Step 1: Failing tests.** Fetch-mocked viewer: navigation/zoom/keyboard interactions; low-text marking; DOCX placeholder content; version list states; scripting disabled assertion (static test greps for `PDFScriptingManager` absence in product code — implement as a lint-ish unit test); accessibility labels.
- [ ] **Step 2: RED** → missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: GREEN, gate, commit, PR.** `feat(frontend): document viewer and versions`.

**Review focus:** worker asset bundled/built correctly in Next 16; no inline scripts from PDFs can execute (sandboxed iframe or pdfjs text-layer only per research); focus management when dialogs close.

---

### Task 13: Audit completeness + negative/security evidence sweep (after tasks 9+10)

**Files:**

- Modify: emitters in upload/pipeline/api modules from earlier tasks (small additions), `backend/test/integration/document-audit.spec.ts` (create), `backend/test/integration/document-negative.spec.ts` (create).
- Evidence: `docs/references/F7-acceptance.md` negative matrix.

**Coverage matrix (each row is an explicit test):** cross-org access to every endpoint; denied member mid-session (access revoked between upload and completion/list/content); org-admin non-member and platform admin denied; session fixation/replay: presigned URL reuse after completion, wrong-file completion attempt; object-key guessing impossible because keys random and never exposed; XML/zip/pdf malicious corpus outcomes stable; audit rows for upload/refusal/block/failure/version/rename/download/view/delete/dek creation/rewrap each contain only ids/counts/reason codes — test greps serialized audit payloads for the actual file name and object key and asserts absence; logs assertion: worker/api logs in test runs contain no file names/keys/checksums (test harness captures pino output).

- [ ] **Step 1: RED** — write matrix tests first; at least the not-yet-implemented audit emitter assertions fail.
- [ ] **Step 2: Implement missing emitters/fixes only; no weakening of any assertion.**
- [ ] **Step 3: GREEN, gate, commit, PR.** `feat(documents): audit and negative security evidence`.

**Review focus:** identical 404 shape/body across endpoints; timing side-channel note recorded honestly if measured; audit HMAC chain continuity if the house audit system chains events.

---

### Task 14: Performance, scale, and observability evidence (after tasks 9+10)

**Files:**

- Create/modify: `backend/test/integration/document-performance.spec.ts` or the house perf spec location, ledger evidence entries.

**Measurements (all on the pinned local stack, methodology copied from F6 perf evidence):**

1. 50 MiB PDF upload+scan+validate+extract+activate wall time and worker RSS peak — bounded memory proof (record numbers, no targets invented: compare against spec budgets and report honestly).
2. Range read of a single byte-range in a 50 MiB active object — measure latency and instrument that bytes read from storage ≈ segment span, not whole file.
3. Document list query at synthetic scale (spec-defined row count or 10k documents if spec silent): EXPLAIN evidence + measured latency, cursor pagination stable.
4. Concurrent uploads (20-file batch) — queue depth, worker throughput, no connection explosion (Valkey/Postgres connection counts before/after like F6 evidence).
5. Extraction timeouts/memory limits enforced with worst-case fixtures.
6. Reconciliation sweep runtime at seeded orphan scale.

- [ ] **Step 1: RED/pending** — write measurement specs; they fail until pipeline/features exist or capture baseline numbers honestly as evidence rows.
- [ ] **Step 2: Implement fixes only where numbers violate the spec's explicit budgets; otherwise record numbers without arbitrary tightening.**
- [ ] **Step 3: GREEN, gate, commit, PR.** `test(documents): performance and observability evidence`.

**Review focus:** no timeout inflation anywhere in this task; measurements cite exact environment; health/metrics exposure for document worker matches existing runtime health file pattern.

---

### Task 15: Visual captures, accessibility, E2E, acceptance ledger finalization (last, on integration head)

**Files:**

- Create: `backend/test/e2e/documents.spec.ts` (browser flows), additions to `scripts/e2e-projects.mjs` shard plan, brand-visual capture specs for the 56 planned ids (product captures), `docs/references/F7-acceptance.md` finalization.
- Modify: `docs/references/F4.1-visual/index.json` planned→capture workflow exactly per existing visual tooling; no baseline promotion without owner approval.

**E2E flows (browser, real stack):** upload PDF end-to-end → processing states visible → ready → open viewer → download; DOCX upload → conversion-pending viewer; duplicate name flow both choices; new-version upload; retry after induced failure; blocked file flow with deterministic EICAR signature in test infra; delete with confirmation naming the file; viewer role read-only enforcement in UI; not-found state; keyboard-only completion of upload → view → rename flow; axe/accessibility scan of documents card, upload dialog, viewer.

**Visual:** capture the 56 ids with `captureBrandViews` in real product states per revision-19 prototype; run prototype-comparison tooling honestly; record deviations in `deviations.md` where they exist; do not flip approval state.

**Acceptance:** ledger completion — every spec acceptance criterion cross-referenced to test evidence with file/command; open issues list; F6 carry-over closure evidence (chat `:378` remains tracked); final report notes integration PR #136 readiness but does not undraft it (owner/reviewer decision).

- [ ] **Step 1: RED** — write failing e2e/capture specs first where product behavior is untested.
- [ ] **Step 2: Implement fixes discovered; never weaken captures/masks.**
- [ ] **Step 3: Full `pnpm test` green; compose-e2e green; visual assemble state per tooling.**
- [ ] **Step 4: Gate, commit, PR.** `feat(documents): visual captures accessibility and acceptance evidence`.
- [ ] **Step 5: Final implementer report** with complete check-run enumeration.

**Review focus:** captures match prototype revision 19 within the tooling's tolerance; accessibility findings are fixed, not documented away; the integration PR description is refreshed with the full evidence index.

---

## Execution Notes

- After each task PR merges into `f7-documents`, rebase/merge the next task branch onto the new integration head (merge commits only).
- If any task discovers the merged spec is wrong or incomplete, stop, write a report with the evidence, and wait for the reviewer — never silently diverge.
- If context compaction approaches mid-execution, checkpoint the ledger immediately (per original instructions), let compaction run, re-verify git/gh state, and continue.
