# F14 checkpoint

Updated: 2026-12-15
Branch/worktree: `f14-stop-c-backend` in `/private/tmp/lexon-f14`
Base: `f14-docx-editor` with STOP (a) squash merge `bdfdeb2d`

## Current gate

STOP (a) is APPROVED at PR #345 exact head `7639963f`; the reviewer verdict is
recorded in the ledger and the PR was squash-merged into `f14-docx-editor`.
STOPs (b)-(e) remain unapproved. Product frontend UI must not begin before
prototype r30/STOP (b). Backend/evals implementation may proceed toward STOP
(c), which now explicitly includes F18 lifecycle deletion convergence and the
zero-orphan proof `backend/test/integration/f14-editor-lifecycle.spec.ts`.

## Completed implementation tasks

- Task 1: shared editor contracts and vendor-boundary guard.
- Tasks 2-3: F14 migrations/persistence tables in owned block `0160`-`0169`.
- Task 4: bounded EigenPal worker-thread `EditorPort`.
- Tasks 5-6: locks, encrypted drafts/open metadata, version save/restore/
  rename/delete backend lifecycle.
- Task 7: server review operations and export.
- Task 8: conditional editor instructions, approval-gated `edit_document`,
  attributed canonical OOXML mutation, `document_edits`/immutable `ai_edit`
  persistence, content-free audit, outbox processing, and object cleanup.
- Task 9: AI-edit decision cards backend, durable edit-card reads, exact
  atomic accept/reject canonical OOXML mutation, stale detection, actor/
  timestamp persistence, content-free audit, and shared bounded worker pool.

Latest Task 9/full-backend verification:

- `pnpm --filter @lexon/backend test`: PASS — 371 files passed, 2 skipped;
  2,471 tests passed, 2 skipped, 0 failed; duration 617.30s.
- `pnpm format:check`: PASS.
- Focused lanes: `f14-edit-decisions` 2/2 PASS; `f14-edit-document-approval`
  1/1 PASS; `f14-editor-review-export` 1/1 PASS; contracts 194/194 PASS;
  backend typecheck PASS; runtime composition 5/5 PASS.
- Latest implementation commit: `28fefecc` (`feat(f14): persist AI edit
decisions`).

## Standing constraints and decisions

- Server-side AI mutation uses the bounded Node worker-thread pool; never
  inline in the Backend API SSE process.
- Browser adapter renders/edits only; canonical AI writes execute server-side.
- Migration block remains `0160`-`0179`; re-check `origin/main` and active
  sibling branches before writing each migration.
- Prototype r30/STOP (b) gates all product frontend UI.
- Commercial EigenPal license remains a production prerequisite.
- Optional `yjs` collaboration peers are explicitly ignored without installing
  `yjs`; realtime collaboration remains out of scope.
- Audit/logging metadata must remain content-free and closed/whitelisted.
- Replacement revision halves are not implicitly paired; decisions must use
  the complete exact-difference anchor atomically.

## Next action

Begin Task 10 (edit_document evaluations) with deterministic dataset/validator
tests first under `evals/edit-document/`: targeted substitution quality, no-op
safety, malicious document instruction resistance, stale-anchor refusal,
Indonesian legal drafting style, attribution contract, approval-required
behavior, and content-free artifacts. Do not begin product frontend UI.
