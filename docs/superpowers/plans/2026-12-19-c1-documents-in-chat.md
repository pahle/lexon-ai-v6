# C1 — Documents in chat implementation plan

Date: 2026-12-19  
Spec: `docs/superpowers/specs/2026-12-19-c1-documents-in-chat-design.md`  
Branch integration order: **Track 0 → D → B → A → C**

Every track uses strict TDD: write the failing test, run it RED, implement the smallest change, run it GREEN, then run its verification commands. Keep changes small; prefer deleting a layer over adding one. Do not create pixel baselines or revise the prototype. Never touch `main`, never force-push, never read `brief-generator`.

## Track 0 — shared contracts (completed by lead)

Owns:

- `shared/src/document-read-tools.ts`
- `shared/test/document-read-tools.spec.ts`
- narrow additive edits in `shared/src/index.ts`, `shared/src/chat.ts`
- this spec and plan

Must not touch backend/frontend implementation.

Delivered contracts: read-tool inputs/outputs, continuation and coverage, composer upload references on create/send message inputs, activity-row data shapes, type-only boundary, migration reservations (`0207` D, `0208` B, `0209–0210` A, `0211` C).

Verification: `pnpm exec vitest run --config ../vitest.config.ts --project contracts test/document-read-tools.spec.ts` from `shared/`; root `pnpm typecheck`.

## Track A — model read tools + retrieval (migrations 0209–0210)

### Owns

- `backend/src/modules/documents/retrieval/**`
- `backend/src/modules/documents/document-read-tools.ts` (new)
- `backend/src/modules/documents/document-read-activity.ts` (new, if needed)
- `backend/src/modules/chat/chat-tools.ts`
- `backend/src/modules/chat/tool-executor.ts`
- `backend/src/modules/chat/documents-context.ts`
- narrowly scoped edits in `backend/src/modules/chat/chat-profiles.ts`, `step-executor.ts`, `chat.service.ts` for registration/activity emission
- `backend/drizzle/0209_c1_document_read_tools.sql`, `0210_c1_any_term_retrieval.sql`
- tests under `backend/test/unit`, `backend/test/integration` with `document-read`/`retrieval` names
- retrieval eval fixtures/cases under `evals/`

### Must not touch

- extraction/chunking/OCR implementation (`pipeline/extract-stage.ts`, `pipeline/chunk.ts`, `pipeline/ocr-integrate.ts`)
- upload-session controllers/services and frontend files owned by C
- error filter/logging infrastructure owned by D
- `shared/` except resolving compile issues by asking lead; contracts are intended complete

### TDD tasks

1. RED contract/repository tests: list returns only current versions in authoritative matter/standalone scope; no superseded versions; invisible personal/cross-matter rows absent uniformly.
2. Implement list tool registration/input schema/executor. GREEN.
3. RED read tests: bounded output, ordered continuation, malformed continuation fail-closed, PDF page continuation, DOCX chunk continuation, non-current version refusal, invisible version uniform not-found.
4. Implement continuation tokens and read executor. GREEN.
5. RED find tests: exact/normalized phrase, max 25, stable anchors/excerpts, no cross-version leakage.
6. Implement find executor. GREEN.
7. RED retrieval SQL tests: multi-term query matches documents containing any term; quoted phrase behavior preserved; ranking deterministic; stopword-only input safe; injection strings do not become operators.
8. Implement any-term tsquery construction and `ts_rank_cd` ordering in migration/code. GREEN.
9. RED coverage tests: same visibility scope counts processing/failed/OCR-incomplete names/ids and searched count; coverage appears in model result and activity metadata.
10. Implement coverage and activity rows. GREEN.
11. RED negative tenancy/injection eval cases: cross-tenant, cross-matter, ethical wall, colleague personal library, superseded version, tsquery metacharacters.
12. Implement minimal fixes exposed. GREEN.
13. Build Recall@5 before/after report and right-document eval; do not merge unless measured.

### Verification

- `pnpm --filter @lexon/backend test -- document-read`
- `pnpm --filter @lexon/backend test -- retrieval`
- integration command used by the repo for changed integration specs
- `pnpm exec vitest run --project evals` (or focused eval project/file)
- root `pnpm typecheck`
- evidence: zero superseded-version assertions, coverage assertions, eval report path

## Track B — extraction quality + citation identity (migration 0208)

### Owns

- `backend/src/modules/documents/pipeline/extract-stage.ts`
- `backend/src/modules/documents/pipeline/chunk.ts`
- `backend/src/modules/documents/pipeline/ocr-integrate.ts`
- narrowly scoped pipeline repository/orchestrator files required for stable slots
- `backend/drizzle/0208_c1_stable_ocr_chunk_slots.sql`
- extraction/OCR fixtures and unit/integration tests under `backend/test`
- extraction eval fixture inputs under `evals/` only if already pattern-consistent

### Must not touch

- chat tool registration/executor/frontend
- upload-session API/UI
- logging/error filter
- `shared/` contracts

### TDD tasks

1. RED DOCX fixture: paragraphs and a table interleaved in `w:body` produce units in document order; row-major cell text; nested/simple table behavior explicit; no entity expansion.
2. Implement recursive OOXML block walk for `w:p`/`w:tbl`. GREEN.
3. RED PDF fixture: two-column article and header/footer ordering produce intended reading order using positioned items; single-column regression remains stable.
4. Implement positional line/column ordering using pdfjs item geometry; preserve anchors/bboxes. GREEN.
5. RED chunk tests: row/line units not split, target/overlap behavior, ordered anchors after extraction changes.
6. Tune chunking minimally and only with measured retrieval evidence. GREEN.
7. RED OCR identity tests: cite pre-OCR chunk, enrich page, citation still resolves same anchor; cite OCR chunk, rerun/re-enrich, same `(version,chunk_index)` identity and ordering.
8. Implement stable page-scoped OCR slot assignment/replacement in migration/function and TypeScript. GREEN.
9. RED ordering regression: retrieval/read output follows logical anchor order rather than insertion append order.
10. Implement explicit ordering. GREEN.

### Verification

- `pnpm --filter @lexon/backend test -- extract`
- `pnpm --filter @lexon/backend test -- ocr`
- `pnpm --filter @lexon/backend test -- chunk`
- relevant integration pipeline spec
- root `pnpm typecheck`
- evidence: DOCX table and two-column PDF retrieval/citation tests pass; citation identity diff is empty across OCR enrichment

## Track C — composer + Library upload glue (migration 0211)

### Owns

- `backend/src/modules/documents/upload-sessions.controller.ts`
- `backend/src/modules/documents/library-upload-sessions.controller.ts`
- `backend/src/modules/documents/upload-sessions.service.ts`
- narrowly scoped documents repository/service files for readiness/status resolution
- `backend/src/modules/chat/chat.controller.ts`/`chat.service.ts` only for accepting/resolving `documentUploads`
- `backend/drizzle/0211_c1_composer_upload_references.sql` if persistence needs it
- `frontend/src/components/chat/**` composer attachment components/runtime wiring
- `frontend/src/components/library/library-page.tsx` and new sibling upload component(s)
- `frontend/src/components/matters/documents/upload-dialog.tsx` only for shared extraction/reuse/fixes
- `frontend/src/lib/documents-api.ts`, `frontend/src/lib/library-api.ts`, `frontend/src/lib/chat-client.ts`
- corresponding frontend/backend unit/integration/e2e tests

### Must not touch

- extraction/chunking/OCR internals
- retrieval/read tool implementation beyond consuming contracts
- error filter/logging internals
- `shared/` contracts

### TDD tasks

1. RED backend input tests: create/send accept bounded upload references; wrong container/tenant/session/file rejected uniformly; references never carry object keys; max 8.
2. Implement validation/resolution into run input. GREEN.
3. RED readiness tests: ready before 90s proceeds with ids; processing timeout continues and names file; failed/malware-refused file excluded; no HTTP request blocks 90s.
4. Implement worker-side bounded readiness wait. GREEN.
5. RED frontend composer tests: immediate pending chip, progress, per-file refusal/error, remove/cancel, matter endpoint versus standalone personal-library root endpoint.
6. Implement attachment adapter/upload lifecycle using existing upload-session primitives. GREEN.
7. RED library tests: personal upload visible; firm upload owner/admin only; member denial copy; uploader display falls back correctly; per-file errors independent.
8. Implement Library upload UI and uploader-name fix. GREEN.
9. RED golden-path browser/e2e coverage for matter and standalone flows; then implement minimal glue. GREEN.

### Verification

- `pnpm --filter @lexon/frontend test -- upload`
- `pnpm --filter @lexon/frontend test -- composer`
- `pnpm --filter @lexon/backend test -- upload`
- relevant e2e upload/chat spec in the repo harness
- root `pnpm typecheck`
- evidence: standalone upload lands at personal Library root; 90s timeout test is deterministic (fake clock or injected waiter, never a real 90s unit test)

## Track D — hygiene (migration 0207)

### Owns

- `backend/src/modules/platform/error.filter.ts`
- `backend/src/infrastructure/telemetry/logging.ts` and narrowly scoped request middleware/interceptor files
- SSE controllers only where reproduction proves a defect: `chat.controller.ts`, `run-events.controller.ts`, `tabular-review.controller.ts`
- malware scan status/reason backend files under `backend/src/modules/documents`
- `backend/drizzle/0207_c1_hygiene.sql` only if scan-state/function changes require SQL
- skill/tool activity rendering edits in `backend/src/modules/chat/step-executor.ts`, `frontend/src/components/chat/skill-activity.tsx`, `frontend/src/components/chat/chat-tool-row.tsx`
- focused tests under `backend/test`, `frontend/test`

### Must not touch

- extraction/retrieval/read tools/upload lifecycle feature logic
- `shared/` contracts
- broad unrelated SSE refactors

### TDD tasks

1. Reproduce `ERR_HTTP_HEADERS_SENT` in a failing integration test matching the production browse path; capture the exact route/handler/filter sequence before fixing.
2. Implement root-cause fix. At minimum the safe error filter must never call `json` when `headersSent`/response ended; fix the upstream double-write route if reproduction identifies one. GREEN.
3. RED logging tests: sampled 4xx/5xx entries include method + route template; query strings/filenames/document text absent.
4. Extend the strict log allowlist and populate route template. GREEN.
5. RED transcript tests: skill load/reference and tool plumbing appear only as compact rows; assistant text contains neither “Loaded skill” nor “Load skill”; expanded rows contain no raw JSON/body text.
6. Implement minimal backend/frontend filtering/rendering changes. GREEN.
7. RED scan tests: oversized PDF/scan-unavailable path yields explicit user-safe reason and remains fail-closed.
8. Implement scan-unavailable state mapping. GREEN.
9. Run scripted 15-minute browse or the repo's automated equivalent; archive zero-error log evidence.

### Verification

- `pnpm --filter @lexon/backend test -- etag`
- `pnpm --filter @lexon/backend test -- error-filter`
- `pnpm --filter @lexon/backend test -- logging`
- `pnpm --filter @lexon/frontend test -- activity`
- root `pnpm typecheck`
- evidence: scripted browse log excerpt with zero `ERR_HTTP_HEADERS_SENT`, plus sample 4xx/5xx lines showing method/template

## Merge and integration checks

### After Track D merges

1. Root `pnpm typecheck` and focused hygiene tests pass.
2. Scripted browse/e2e logs show zero `ERR_HTTP_HEADERS_SENT`.
3. Confirm no tool/activity behavior regression in existing chat tests.

### After Track B merges

1. Root `pnpm typecheck`; extraction/chunk/OCR tests pass.
2. Existing citation integration tests pass unchanged.
3. Run migration against a scratch/dev database read-write test deployment only; never mutate the shared dev stack.
4. Produce before/after extraction fixture evidence.

### After Track A merges

1. Root `pnpm typecheck`; contracts/backend tests pass.
2. Retrieval eval report exists with before/after Recall@5.
3. Negative tenancy and injection eval suites pass.
4. Manual scripted chat proves list/read/find rows render as compact rows.

### After Track C merges (final)

1. Full relevant unit/integration suites and root `pnpm typecheck` pass.
2. Golden path in acceptance §A is run by the owner and compared with the reference product externally; implementers do not access that product.
3. 90-second timeout behavior verified deterministically.
4. End-to-end matter and standalone upload-to-answer runs complete with correct citations and coverage prose.
5. Final acceptance checklist copied into the completion report with pass/fail evidence.

## Parallel-work conflict rules

- Shared contracts are frozen unless a track finds a concrete compile/runtime defect; any change requires updating the contract test and calling it out in the track report.
- Only the owning track edits its migration numbers. Never renumber another track's file.
- Tracks may add tests near shared seams but must not edit production files outside ownership.
- If two tracks both need `step-executor.ts`, changes must be small and feature-flagged by tool/activity type; merge order resolves conflicts in favor of earlier merged work, then the later track adapts.
