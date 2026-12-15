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

Latest Task 8/full-backend verification:

- `pnpm --filter @lexon/backend test`: PASS — 370 files passed, 2 skipped;
  2,469 tests passed, 2 skipped, 0 failed; duration 607.49s.
- `pnpm format:check`: PASS.
- Latest commit before ledger update: `7c75d37c` (`test(f14): align backend
  expectations with edit execution`).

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

Begin Task 9 (AI edit decision cards backend) with failing integration tests
first in `backend/test/integration/f14-edit-decisions.spec.ts`. Cover pending/
accepted/rejected/stale transitions, actor/timestamp persistence, permissions,
duplicate-decision idempotency, public-address jump stability, multi-revision
anchor matching, atomic canonical OOXML mutation, failure preserving prior
decision, and cross-tenant denial. Do not begin product frontend UI.
