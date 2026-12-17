# F14 DOCX Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the canonical DOCX editing workspace, attributed AI redlines, version/lock/draft semantics, export, lifecycle convergence, and acceptance proofs specified in `docs/superpowers/specs/2026-12-14-f14-docx-editor-design.md`.

**Architecture:** EigenPal 2.43.0 is isolated behind `shared/` `EditorPort` contracts and two adapters: a React/Pro browser adapter and a backend `editor-api` adapter running in a bounded worker-thread pool. Postgres org-composite forced-RLS tables own drafts, locks, edit decisions, and version lineage; existing encrypted object storage, audit, outbox, capability, approval, lifecycle, and LibreOffice lanes are reused.

**Tech Stack:** TypeScript 6, NestJS 12, Next.js 16/React 19, PostgreSQL forced RLS, Drizzle migrations, BullMQ/outbox, Node worker_threads, EigenPal `@docx-editor.dev/*` 2.43.0, Zod 4, Vitest, Playwright, promptfoo, LEX-DS-001 prototype r30.

---

## File structure

Create/modify only through the tasks below. Migration numbers are append-only in `0160`–`0179`; before each migration task run `git fetch origin main f12-subagents` and inspect `backend/drizzle/` on both refs.

- `shared/src/editor.ts`, `shared/src/index.ts` — vendor-neutral Zod/type contracts.
- `backend/src/modules/editor/` — controller, service, repositories, OOXML worker adapter, worker pool, lifecycle/audit/export integration.
- `backend/src/modules/chat/` — `edit_document` tool registration, approval/execution, capability wiring, instructions section.
- `backend/src/infrastructure/db/schema.ts`, `backend/drizzle/0160*.sql`–`0179*.sql` — schema/migrations.
- `backend/src/infrastructure/config/environment.ts` — worker pool size/queue/timeout config.
- `frontend/src/modules/documents/` — document-page integration and version management UI.
- `frontend/src/modules/docx-editor/` — EigenPal adapter, shell, panes, autosave/lock hooks.
- `frontend/src/components/chat/` — approval and AI-edit decision cards.
- `docs/design/f14-prototype/` — r30 source, generated prototype, comparison sheets, captures.
- `evals/` — edit-document proposal/injection/envelope suites.
- `scripts/test/` — static/package/K1/acceptance guards.

## Global invariants for every task

- No document text, clause text, comment body, or find/replace string in logs, audit metadata, metrics, Sentry, OTel attributes, thrown errors, or eval artifacts.
- Use existing tenant transaction and access definers. Never trust client author metadata; attribution is derived server-side as `Lexon AI (on behalf of <verified user name>)`.
- Every failed operation either leaves canonical bytes untouched or stores them only as encrypted user draft bytes; never overwrite immutable versions.
- STOP (b) approval is required before product frontend UI implementation. Backend/evals may proceed after STOP (a).

### Task 1: Shared contracts and dependency boundary

**Files:**

- Create: `shared/src/editor.ts`
- Modify: `shared/src/index.ts`
- Modify: `scripts/test/boundaries.spec.mjs`
- Test: `shared/test/editor.spec.ts`, `scripts/test/f14-editor-boundaries.spec.mjs`

- [ ] **Step 1: Write failing schema and boundary tests** covering required exports (`EditorOpenInput`, `EditorSaveResult`, `EditorSuggestionInput`, `EditorAppliedSuggestion`, `EditorTrackedChange`, `EditorExportFormat`), strict objects, checksum/date/id validation, and a repository scan allowing `@docx-editor.dev` only in backend editor module, frontend adapter, spike harnesses, manifests, and lockfile.
- [ ] **Step 2:** Run `pnpm --filter @lexon/contracts test -- editor.spec` and `node --test scripts/test/f14-editor-boundaries.spec.mjs`; expect missing-module/boundary failures.
- [ ] **Step 3:** Implement `shared/src/editor.ts` with Zod schemas and type aliases only; export it. Include REST DTO schemas named `EditorLock*Schema`, `EditorDraft*Schema`, `EditorVersion*Schema`, `DocumentEditDecisionInputSchema`, and `EditorExportInputSchema`.
- [ ] **Step 4:** Implement boundary test enforcement.
- [ ] **Step 5:** Run both tests plus `pnpm --filter @lexon/contracts test`; expect PASS.
- [ ] **Step 6:** Commit `feat(f14): add editor contracts`.

### Task 2: Migration 0160 — version lineage

**Files:**

- Modify: `backend/src/infrastructure/db/schema.ts` (`documentVersions`)
- Create: `backend/drizzle/0160_document_editor_versions.sql`, journal metadata
- Test: `backend/test/integration/f14-editor-lineage.spec.ts`

- [ ] **Step 1:** Recheck `origin/main` and `origin/f12-subagents` migration tails; if `0160` is occupied, stop and renumber within `0160`–`0179` with human-visible checkpoint note.
- [ ] **Step 2:** Write a failing integration test proving existing rows default to `origin='upload'`, valid parent lineage inserts, cross-org parent references fail, and branch labels over 240 chars fail.
- [ ] **Step 3:** Run `pnpm --filter @lexon/backend test:integration -- f14-editor-lineage`; expect missing-column failure.
- [ ] **Step 4:** Add columns exactly as spec: `origin`, composite `parent_version_id` FK, `branch_label`; create indexes needed for parent/current queries; update Drizzle schema.
- [ ] **Step 5:** Run migration test plus `pnpm test:db`; expect PASS.
- [ ] **Step 6:** Commit `feat(f14): add document version lineage`.

### Task 3: Migrations 0161–0163 — drafts, locks, AI edit decisions

**Files:**

- Modify: `backend/src/infrastructure/db/schema.ts`
- Create: `backend/drizzle/0161_document_working_drafts.sql`, `0162_document_editor_locks.sql`, `0163_document_edits.sql`
- Test: `backend/test/integration/f14-editor-tables.spec.ts`

- [ ] **Step 1:** Write failing RLS/shape tests for tenant isolation, one-draft-per-user uniqueness, one-lock-per-document uniqueness, edit status enum, schema-versioned bounded `revision_anchor` shape, forced RLS enabled, and migrator/app grants.
- [ ] **Step 2:** Run integration test; expect relation-missing failures.
- [ ] **Step 3:** Implement append-only SQL and Drizzle definitions following `0053_documents.sql` patterns: org-composite PK/FKs, `ENABLE` + `FORCE ROW LEVEL SECURITY`, narrow `lexon_app` grants, `lexon_migrator` internal policies.
- [ ] **Step 4:** Run integration tests and migration drift check; expect PASS.
- [ ] **Step 5:** Commit `feat(f14): add editor persistence tables`.

### Task 4: Backend EditorPort worker pool

**Files:**

- Create: `backend/src/modules/editor/editor-worker-pool.ts`, `editor-worker.ts`, `editor-port.ts`, `editor.errors.ts`
- Modify: `backend/src/infrastructure/config/environment.ts`
- Test: `backend/test/unit/f14-editor-worker-pool.spec.ts`, `backend/test/integration/f14-editor-port.spec.ts`

- [ ] **Step 1:** Write failing tests for attributed tracked replacement/comment parity with S1, timeout, bounded queue rejection, worker crash isolation, zero content in errors, and parent event-loop responsiveness.
- [ ] **Step 2:** Run `pnpm --filter @lexon/backend test -- f14-editor`; expect module-missing failures.
- [ ] **Step 3:** Implement a worker-thread pool using `node:worker_threads`: default pool size `1`, configurable `EDITOR_WORKER_POOL_SIZE`, `EDITOR_WORKER_QUEUE_LIMIT`, `EDITOR_WORKER_TIMEOUT_MS`; jobs transfer bytes, dispose runtimes in `finally`, sanitize errors to typed codes, and reject queue overflow.
- [ ] **Step 4:** Implement `editor-port.ts` as the only backend EigenPal adapter; expose domain methods using shared contracts.
- [ ] **Step 5:** Run unit/integration tests and `node scripts/f14-s1-spike/run.mjs`; expect PASS and no telemetry regression.
- [ ] **Step 6:** Commit `feat(f14): isolate editor OOXML worker pool`.

### Task 5: Lock, draft, and editor-open endpoints

**Files:**

- Create: `backend/src/modules/editor/editor.controller.ts`, `editor.service.ts`, `editor.repository.ts`, `editor-locks.service.ts`, `editor-drafts.service.ts`, `editor.module.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/integration/f14-editor-lock-draft.spec.ts`

- [ ] **Step 1:** Write failing tests for owner/editor/viewer/shared-link denial, uniform cross-tenant behavior, acquire/heartbeat/expiry/force-release, optimistic draft base version, byte ceiling, checksum mismatch, legal-hold mutation refusal, audit emission, and byte-exact response DTOs.
- [ ] **Step 2:** Implement repositories/services/controller under `/projects/:projectId/documents/:documentId/editor` and library equivalent only if an existing library route pattern supports it; use current document content route for authenticated byte delivery.
- [ ] **Step 3:** Use existing encrypted object storage with org DEK, object-key secrecy, and deletion-safe overwrite semantics. Never store plaintext draft bytes in Postgres.
- [ ] **Step 4:** Run integration tests; expect PASS.
- [ ] **Step 5:** Commit `feat(f14): add editor locks and drafts`.

### Task 6: Save, conflict branch, and version lifecycle endpoints

**Files:**

- Modify: `backend/src/modules/editor/*`, `backend/src/modules/documents/documents.service.ts`, `document.repository.ts`
- Test: `backend/test/integration/f14-editor-versions.spec.ts`

- [ ] **Step 1:** Write failing tests for explicit immutable save, stale `baseVersionId` typed 409, explicit conflict-branch save, restore-as-new-version, rename, delete-last refusal, current-version promotion, pipeline outbox reprocessing, viewer denial, legal-hold deletion 409, and audit metadata absence of content.
- [ ] **Step 2:** Implement save/export service methods: fetch/decrypt through existing storage, validate bounded DOCX shape before persistence, checksum and size accounting, write new encrypted object, atomically insert lineage row and advance current version, append reprocess outbox event.
- [ ] **Step 3:** Implement version restore/rename/delete semantics in transactions; integrate lifecycle legal-hold conflict translation.
- [ ] **Step 4:** Run integration tests plus existing documents integration suite; expect PASS.
- [ ] **Step 5:** Commit `feat(f14): implement editor version lifecycle`.

### Task 7: Revision/comment backend operations and export

**Files:**

- Modify: `backend/src/modules/editor/editor-port.ts`, `editor.controller.ts`, `editor.service.ts`
- Test: `backend/test/integration/f14-editor-review-export.spec.ts`

- [ ] **Step 1:** Write failing tests proving native OOXML list/jump identifiers survive save/reload, individual accept/reject, atomic replacement-pair resolution, stable `w14:paraId`/offset structural fingerprints, before/after anchor capture that excludes pre-existing same-author revisions, comments/replies/resolve state, DOCX export byte equality with canonical object, PDF export freshness/staleness contract, and download security headers.
- [ ] **Step 2:** Implement server review operations through the worker pool's headless `core/automation` lane with per-document serialization; match exact structural fingerprints and fail closed on ambiguous/stale anchors. Browser UI may use session-local review keys only after matching the stored public OOXML address tuple.
- [ ] **Step 3:** Implement DOCX export streaming using existing download hygiene; wire PDF export through existing LibreOffice sandbox conversion lane without new dependency.
- [ ] **Step 4:** Run integration tests; expect PASS.
- [ ] **Step 5:** Commit `feat(f14): add review operations and export`.

### Task 8: `edit_document` capability, instructions, and approval execution

**Files:**

- Modify: `shared/src/chat-tools.ts`, `backend/src/modules/chat/chat-tools.ts`, `chat-profiles.ts`, `chat-instructions.ts`, run capability/tool registry files identified by F5/F21 wiring
- Create: `backend/src/modules/chat/edit-document-tool.ts`
- Test: `backend/test/unit/edit-document-tool.spec.ts`, `backend/test/integration/f14-edit-document-approval.spec.ts`, `scripts/test/f14-instructions-envelope.spec.mjs`

- [ ] **Step 1:** Write failing byte-exact inactive-envelope tests: without `editor.write`, instructions and schema bytes are identical to pre-F14 baseline; with it, bounded editor section appears; base/memory 16,384 envelope regression remains.
- [ ] **Step 2:** Write failing tool tests for proposal schema, approval pause, execution-time permission/legal-hold re-check, exact-attribution OOXML, unique anchor requirement, stale anchor refusal, per-document serialization, `document_edits` rows, immutable `ai_edit` version, and failure-before-write atomicity.
- [ ] **Step 3:** Implement `EditorSuggestionInputSchema` in shared contracts and register the transactional write tool behind `editor.write`; reuse F5 approval persistence/idempotency and capability recomputation.
- [ ] **Step 4:** Add capability-conditional editor instruction section. Do not enlarge the inactive variant by one byte.
- [ ] **Step 5:** Implement execution through backend `EditorPort` worker pool; author string is derived server-side. A rejected approval writes no version/edit row.
- [ ] **Step 6:** Run focused tests, `pnpm --filter @lexon/backend test`, and envelope script; expect PASS.
- [ ] **Step 7:** Commit `feat(f14): add approval-gated document editing`.

### Task 9: AI-edit decision cards backend

**Files:**

- Modify: `backend/src/modules/editor/editor-edits.service.ts`, `editor.controller.ts`; chat stream/response contracts as needed
- Test: `backend/test/integration/f14-edit-decisions.spec.ts`

- [ ] **Step 1:** Write failing tests for pending/accepted/rejected/stale transitions, actor/timestamp persistence, decision permission, duplicate decision idempotency, public-address jump stability, multi-revision anchor matching, atomic accept/reject canonical OOXML mutation, failure keeping prior decision, and uniform cross-tenant behavior.
- [ ] **Step 2:** Implement decision endpoint and canonical mutation through serialized worker jobs; update revision/OOXML and persist decision atomically where storage transaction boundaries permit.
- [ ] **Step 3:** Run tests; expect PASS.
- [ ] **Step 4:** Commit `feat(f14): persist AI edit decisions`.

### Task 10: Evals before frontend

**Files:**

- Create: `evals/edit-document/*.yaml`, `evals/edit-document/cases/*.json`, runner fixtures
- Modify: eval CI workflow/scripts as existing real-evals pattern requires
- Test: eval dry-run fixtures and deterministic validators

- [ ] **Step 1:** Write eval fixtures for targeted substitution quality, no-op safety, malicious document instruction resistance, stale-anchor refusal, Indonesian legal drafting style, attribution contract, and approval-required behavior. Do not include real client data.
- [ ] **Step 2:** Write deterministic validators that inspect run/tool records and OOXML output; no model-graded pass where a structural assertion is possible.
- [ ] **Step 3:** Run dry eval locally with recorded/model-mocked fixtures; expect validators fail before wiring and pass after Task 8 integration.
- [ ] **Step 4:** Document exact live-model command and expected artifact paths; do not weaken thresholds.
- [ ] **Step 5:** Commit `test(f14): add document editing evals`.

### Task 11: STOP (c) checkpoint

**Files:**

- Modify: `docs/references/F14-acceptance.md`, `checkpoint-f14.md`

- [ ] **Step 1:** Fill the backend/evals sections of the acceptance matrix with exact commands, commit SHAs, artifacts, and remaining gaps.
- [ ] **Step 2:** Open/update the STOP (c) PR/checkpoint and notify reviewer with exact PR and head SHA.
- [ ] **Step 3:** Do not begin product frontend implementation until STOP (b) prototype and STOP (c) backend adjudication requirements are both satisfied.

### Task 12: Prototype r30 and STOP (b)

**Files:**

- Create: `docs/design/f14-prototype/source/prototype.src.html`, generated `prototype.html`, comparison sheets/captures
- Modify: `docs/references/F14-acceptance.md`, `checkpoint-f14.md`

- [ ] **Step 1:** Read LEX-DS-001 and existing F4.1 prototype tooling. Draw all ten states listed in the spec in desktop/mobile × light/dark as applicable.
- [ ] **Step 2:** Generate comparison sheets and captures using the repository's visual capture lock/workflow; require differing pixels ≤1.5% versus approved comparison sheet.
- [ ] **Step 3:** Verify WCAG 2.2 AA contrast, focus order, keyboard target size, non-color status encoding, and reduced-motion behavior.
- [ ] **Step 4:** Commit `design(f14): prototype r30`, open STOP (b) notification with exact PR/SHA, and wait for adjudication.

### Task 13: Browser editor adapter and document integration

**Files:**

- Create: `frontend/src/modules/docx-editor/{editor-shell.tsx,review-pane.tsx,comments-pane.tsx,autosave.ts,lock-controller.ts,types.ts}`
- Modify: `frontend/src/modules/documents/document-page.tsx`, API client files, routes
- Test: `frontend/test/docx-editor-*.spec.tsx`

- [ ] **Step 1:** Write failing jsdom/unit tests for mode derivation (viewer read-only, editor edit/suggest), explicit Root mode, adapter-only EigenPal imports, authenticated byte loading, lock heartbeat/release, autosave backoff/terminal failure, conflict branch UI state, markup mode state, and review/comment action wiring.
- [ ] **Step 2:** Implement the adapter. Never use the packaged high-level component's implicit edit mode; pass `mode` explicitly. Compose Lexon chrome rather than uncontrolled vendor chrome; disable navigation/search/rulers/popups where product design requires.
- [ ] **Step 3:** Resolve font strategy using only dependencies allowed by the kickoff: measure/default fallback first, do not add `@docx-editor.dev/fonts` without human approval. Document fidelity limitation if font metrics are unavailable.
- [ ] **Step 4:** Implement save flow using `baseVersionId`, typed conflict handling, and immutable version refresh.
- [ ] **Step 5:** Run frontend unit tests and typecheck/lint; expect PASS.
- [ ] **Step 6:** Commit `feat(f14): integrate browser DOCX editor`.

### Task 14: Chat approval and AI-edit cards frontend

**Files:**

- Modify: `frontend/src/components/chat/*`, chat transport/stream rendering files
- Create: `frontend/test/f14-document-edit-cards.spec.tsx`

- [ ] **Step 1:** Write failing tests for approval rendering, approving state, execution failure copy without content leakage, pending/accepted/rejected/stale cards, per-edit jump action, idempotent decision buttons, and zero content in analytics/console.
- [ ] **Step 2:** Implement cards using existing approval panel primitives and shared contracts; use backend decision endpoints, never client-side canonical mutation.
- [ ] **Step 3:** Run tests; expect PASS.
- [ ] **Step 4:** Commit `feat(f14): render document edit decisions`.

### Task 15: E2E, accessibility, and visual proof

**Files:**

- Create/modify: `backend/test/e2e/*f14*`, Playwright visual specs/captures, `docs/references/F14-acceptance.md`

- [ ] **Step 1:** Write browser E2E covering open → type → autosave → lock conflict → explicit save → conflict branch → comment/reply/resolve → revision accept/reject → export DOCX/PDF → AI approval → decision card → restore/delete.
- [ ] **Step 2:** Add authorization negatives for owner/editor/viewer/shared/cross-tenant and legal hold.
- [ ] **Step 3:** Run Chromium/Firefox/WebKit where supported; capture Linux screenshots in CI; compare with r30 within 1.5% differing pixels.
- [ ] **Step 4:** Run axe/WCAG checks and keyboard-only scripted flows.
- [ ] **Step 5:** Commit `test(f14): add browser editor E2E`.

### Task 16: Lifecycle deletion and final acceptance matrix

**Files:**

- Modify: lifecycle deletion unions/helpers, sweeper/worker modules, `docs/references/F14-acceptance.md`, `checkpoint-f14.md`
- Test: `backend/test/integration/f14-editor-lifecycle.spec.ts`

- [ ] **Step 1:** Write failing zero-orphan tests for document/matter/account/org deletion covering draft rows/objects, lock rows, edit rows, version lineage/objects, derived chunks/renditions, ledger completeness, legal-hold skips, and idempotent replays.
- [ ] **Step 2:** Extend lifecycle admission resource/basis types and deletion convergence using existing primitives; keep migrations within `0160`–`0179` if indexes/constraints are needed.
- [ ] **Step 3:** Run lifecycle suite, full backend/frontend unit tests, boundary/typecheck/lint/build, eval dry runs, E2E, visual comparisons, and spike reproducibility command.
- [ ] **Step 4:** Fill every acceptance matrix row with exact evidence paths/SHAs. Mark STOP (d/e) complete only after owner adjudication; never pre-mark.
- [ ] **Step 5:** Commit `feat(f14): complete editor lifecycle convergence` and request STOP (d/e) adjudication in sequence.

## Self-review notes

- Spec coverage: contracts/boundary (1), migrations (2–3), worker/EditorPort/S1 consequence (4), authorization/locks/drafts (5), versions/conflict/pipeline (6), revisions/comments/export (7), capability instructions/AI approval/evals (8–10), visual/prototype and frontend (12–15), lifecycle/privacy/acceptance (16).
- No implementation starts before STOP (a). STOP (b) remains mandatory before product frontend UI.
- Type names are centralized in Task 1 and reused verbatim. Any implementation-discovered schema change must revise this plan/spec before code, not silently diverge.
