# F13 Tabular Review implementation plan

Date: 2026-12-16  
Design: `docs/superpowers/specs/2026-12-16-f13-tabular-review-design.md`  
Status: STOP (a) candidate — do not implement product code before adjudication.

## Global constraints

- TDD: write or update a failing test before each production change. Spike harness files already committed under test/scripts are throwaway evidence, not product implementation.
- Migrations only in `0180–0199`; before every migration task run `git fetch origin main` and inspect the migration directory for collisions. Never renumber another slice's migration.
- No product frontend UI before STOP (b) approval of prototype r31.
- K1 content (document text, questions, cell values, reasoning, citation quotes) must not enter logs, metrics, traces, audit metadata, errors, or committed artifacts.
- Use exact pins: `@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, `exceljs@4.4.0`, `bullmq@6.5.3`, `ai@7.0.159`.
- Research-before-task requirement: re-read exact official docs for the API touched by a task immediately before writing that task's tests.

## Review focus for every commit

Correct authorization and forced RLS; idempotency under at-least-once delivery; no K1 leakage; exact usage accounting; cancellation without stuck rows; inactive-envelope byte exactness; migrations inside the owned block.

## Task 1 — shared contracts and module skeleton

**Files:** `shared/src/tabular-review.ts`, `shared/src/index.ts`, backend module/controller/service skeleton tests.

1. RED: contract tests require Zod schemas for review/column/row/cell/run/export/share/stream-event DTOs and reject malformed typed output metadata.
2. Implement vendor-neutral schemas and exports. Keep stream events free of K1 by type construction.
3. RED: module boundary tests require a Nest `tabular-review` module with no ExcelJS import anywhere in API/ai-worker/shared/frontend.
4. Implement empty module registration only.
5. Verify targeted tests, typecheck affected packages, commit.

## Task 2 — migration 0180 core schema and forced RLS

**Files:** `backend/migrations/0180_*`, RLS test fixtures.

1. Fetch/check `origin/main` for migration collisions.
2. RED: migration tests assert org-composite PK/FKs, `ENABLE` + `FORCE ROW LEVEL SECURITY`, fail-closed `NULLIF(current_setting(...))` predicates, narrow grants, and rejection of cross-org foreign keys for all F13 tables.
3. Implement migration 0180 with tables listed in the design.
4. RED: negative cross-tenant insert/select/update/delete tests.
5. Implement/fix predicates and grants.
6. Verify migration up/down (where project convention supports it), targeted DB tests, commit.

## Task 3 — access resolution and authorization matrix

**Files:** `tabular-review.access.service.ts`, controller tests, F6/F10/F21 seam adapters.

1. RED: matrix tests for owner/editor/viewer, standalone shared viewer/editor, non-member, cross-tenant, ethical-wall denied, revoked membership/share.
2. Implement one central access resolver/capability service used by REST, SSE, chat, export, and worker re-verification.
3. RED: metadata-leakage tests compare denial shape/timing-safe response class across nonexistent and forbidden IDs.
4. Implement uniform denials.
5. Verify tests and commit.

## Task 4 — review, column, and row APIs

1. RED: CRUD/list/pagination/filter tests for matter and standalone reviews, including role gating and optimistic versions.
2. Implement review endpoints.
3. RED: column tests for all output types, bounded options, reorder transactional positions, delete invalidation behavior.
4. Implement column endpoints and stale marking.
5. RED: row tests require exact indexed document versions, reject unindexed/quarantined/inaccessible versions, and invalidate only affected row cells.
6. Implement row endpoints.
7. Verify API/DB tests, commit.

## Task 5 — run estimation, quota admission, and enqueueing

**Research:** reread usage/quota services and BullMQ priority docs.

1. RED: estimator tests cover 50×20 ≈50 calls, split scenarios, model overrides, retrieval fallback, and estimate persistence.
2. Implement deterministic estimator separate from conservative quota reservation.
3. RED: quota tests prove typed refusal before any job enqueue and accurate reservation metadata.
4. Implement quota admission.
5. RED: producer tests assert jobs contain IDs/generation only, use `ai-batch`, nonzero explicit priority, and are idempotently keyed.
6. Implement transactional run creation + outbox/enqueue behavior.
7. Verify tests, commit.

## Task 6 — per-org batch permit and cancellation

**Research:** reread BullMQ cancellation/concurrency docs and existing `StepPermitManager`.

1. RED: integration test saturated by two orgs proves cap per org, no interactive starvation, and no permanent permit leak after success/error/timeout.
2. Implement worker permit acquisition using existing Valkey permit infrastructure; delay same job when unavailable.
3. RED: cancellation tests cover queued job, active model call abort, retry after cancellation, and terminal cell settlement.
4. Implement generation checks and AbortSignal/cooperative cancellation.
5. RED: idempotency test executes the same job twice and expects one logical result/usage settlement.
6. Implement idempotent write keys/transactions.
7. Verify with real Valkey integration tests, commit.

## Task 7 — structured extraction worker

**Research:** reread installed `ai@7.0.159` structured-output behavior. Remember exact-version finding: use `instructions`; do not put system messages in `messages`.

1. RED: scripted-model tests build a combined Zod object schema and expect `generateText`/`Output.object` integration, exact call grouping, stable prefix ordering, nonce fences, and validated output.
2. Implement extraction planner/prompt builder with no K1 in errors.
3. RED: tests for malformed output, missing columns, per-cell isolation, retryable/provider failure mapping, token/cache usage propagation.
4. Implement extraction execution and sanitized failure mapping.
5. RED: splitting tests for schema complexity, different model, and token-budget/retrieval fallback.
6. Implement splitting.
7. Verify tests, commit.

## Task 8 — F8 citation verification integration

1. RED: tests require every returned citation to pass through existing server-side verifier and unverified matches to remain explicit.
2. Implement adapter from tabular output citations to F8 verification inputs.
3. RED: low-confidence OCR/page-anchor/chunk-mismatch tests.
4. Implement verified/unverified/low-confidence persistence and DTO redaction rules.
5. Verify tests, commit.

## Task 9 — cell state, manual edit, stale retry semantics

1. RED: state-machine tests cover transitions, illegal transitions, version conflict, manual-edit preservation, explicit overwrite confirmation, column-level stale, row-level stale, and retry only pending/error/stale.
2. Implement transactional state service.
3. RED: concurrency test simultaneous manual edit/run completion.
4. Implement optimistic version/conditional updates.
5. Verify tests, commit.

## Task 10 — review SSE streaming

**Research:** reread F12 stream hub/semaphore implementation and Valkey stream contract.

1. RED: stream tests cover admission, heartbeat, `Last-Event-ID` replay, PostgreSQL snapshot recovery after a gap, authorization denial, shutdown/reconnect, and semaphore saturation.
2. Implement `review:{id}` stream writer/reader integration using existing stream hub.
3. RED: payload scan proves no K1 keys/content in events.
4. Implement contract-safe event serialization.
5. Verify integration tests, commit.

## Task 11 — `tabular_chat` run profile/context provider

**Research:** reread AI Run Engine profile/provider registrations and inactive-envelope eval harness.

1. RED: registration tests prove core engine has no F13 conditional branches.
2. Implement `tabular_chat` profile and tabular context provider.
3. RED: authorization tests for matter/share/ethical-wall and document access.
4. Implement provider access enforcement.
5. RED: bounded context tests cover byte/token cap, nonce fencing, deterministic ordering, and citation retrieval access.
6. Implement provider.
7. RED: byte-exact inactive 16,384-token envelope regression with `tabular.read` inactive.
8. Fix registration so inactive mode contributes zero bytes.
9. Verify unit/integration/eval tests, commit.

## Task 12 — XLSX export in document-worker only

**Research:** reread ExcelJS streaming README section and LEX-TS-001 §10 immediately before coding.

1. RED: static boundary test scans imports/dependency graph and fails if ExcelJS appears outside document-worker-owned export files.
2. Implement document-worker export module skeleton only.
3. RED: export XML tests for formula sentinel neutralization, row/cell/byte bounds, correct Matrix/Overview shape, and streaming commit usage.
4. Implement formula-safe streaming export.
5. RED: encrypted storage/authenticated expiry/download hygiene/audit tests.
6. Implement object storage and download path.
7. Verify worker integration tests, commit.

## Task 13 — F17 usage, quota settlement, and audit completeness

1. RED: usage tests compare pre-run estimate to real provider-reported usage in the eval/dev provider harness; calculate and document calibration error. This is the blocking live-provider successor to the emulator spike.
2. Implement estimator calibration without weakening quota safety.
3. RED: every scripted model attempt writes exactly one reservation/settlement/unknown outcome as appropriate, including cached tokens.
4. Implement/fix usage integration.
5. RED: audit tests cover create/delete/share/run/cancel/manual edit/export request/download with IDs/counts/hashes only.
6. Implement audit events and scan payloads for K1 keys.
7. Verify tests, commit.

## Task 14 — F18 lifecycle convergence

1. RED: zero-orphan tests for review delete, document delete/version removal, matter delete, account delete, org delete, retention sweep, Legal Hold typed 409, stream-key cleanup, and export object cleanup.
2. Implement lifecycle lane registrations/handlers.
3. Run full lifecycle integration suite and fix orphan queries.
4. Verify tests, commit.

## Task 15 — deterministic and hostile-input evals

1. RED/author deterministic eval fixtures with synthetic licensed-safe inputs only.
2. Cover typed extraction correctness, citation fidelity, cross-document injection, instruction hierarchy, stale/manual behavior, splitting, and inactive envelope.
3. Add CI wiring and content-free result schemas.
4. Verify eval suite green, commit.

## Task 16 — STOP (c) backend gate

1. Run exact-head backend matrix, integration, eval, migration, boundary, privacy-scan, and usage-calibration evidence.
2. Update `docs/references/F13-acceptance.md` with exact SHA, CI URLs, and evidence locations.
3. Do not start product frontend; request STOP (c) adjudication if STOP (b) prototype approval has not already occurred.

## Task 17 — prototype r31 and STOP (b)

1. Build/adjust prototype only in the designated prototype area, covering desktop/mobile × light/dark and all required states.
2. Capture review list, populated mixed-state grid, citation drawer, manual/stale confirmation, chat panel, share dialog, export state.
3. Record adjudication evidence. Product frontend remains blocked until approval.

## Task 18 — product frontend implementation

**Research:** reread TanStack v9 quick-start/features and Virtual React API immediately before coding.

1. RED: component tests for feature-registered v9 table usage, two-axis virtualization, keyboard navigation, in-place SSE updates preserving scroll/filter/drawer, non-color status cues, focus management, light/dark contrast.
2. Implement review list/grid/drawer/manual-edit/stale flows.
3. RED: chat/share/export component and permission-state tests.
4. Implement assistant-ui side panel, sharing UI, export state.
5. Verify unit/component tests, lint/typecheck/build, commit.

## Task 19 — STOP (d) E2E/accessibility/visual gate

1. Author real-browser E2E: create → configure → estimate/run → live stream → citation jump → edit column stale → rerun preserving manual edit → chat → share → export/download.
2. Run axe WCAG 2.2 AA in desktop/mobile × light/dark.
3. Capture Linux visual packet without promoting baselines.
4. Update acceptance evidence and request adjudication.

## Task 20 — STOP (e) final gate

1. After adjudication, run `scripts/visual-promote-pending.mjs` exactly as authorized.
2. Fetch main, confirm zero behind, rerun final exact-head CI matrix.
3. Update acceptance ledger and request merge authorization.

## STOP (a) evidence status

- Spike S4 artifacts and harnesses exist under `docs/references/F13-s4-spike/`, `scripts/f13-s4-spike/`, `frontend/test/f13-s4-spike/`, and `backend/test/f13-s4-spike/`.
- Design and plan are ready for adjudication.
- Product implementation has not begun.
