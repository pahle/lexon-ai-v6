# F14 checkpoint

Updated: 2026-12-15
Branch/worktree: `f14-s1-spike-spec-plan` in `/private/tmp/lexon-f14`
Base: `f14-docx-editor` at `56ff98a2`

## Current gate

STOP (a) is APPROVED at PR #345 exact head `7639963f`. PR #345 is squash-merged
into `f14-docx-editor`. STOPs (b)-(e) remain unapproved. Product frontend UI
must not begin before prototype r30/STOP (b). Backend/evals implementation may
proceed toward STOP (c), now including F18 lifecycle deletion convergence.

## Completed

- EigenPal 2.43.0 exact pins installed only for the four allowed packages; no
  telemetry package.
- Spike S1 committed in `edd670d4` with evidence in
  `docs/references/F14-s1-spike/`.
- Design spec written at
  `docs/superpowers/specs/2026-12-14-f14-docx-editor-design.md`.
- Implementation plan written at
  `docs/superpowers/plans/2026-12-14-f14-docx-editor.md`.
- Acceptance evidence skeleton written at `docs/references/F14-acceptance.md`.

## Key decisions awaiting adjudication

- Server-side AI mutation through a bounded Node worker-thread pool; never
  inline in the Backend API SSE process.
- Browser adapter renders/edits only; canonical AI writes execute server-side.
- Migration block remains `0160`–`0179`; implementation must re-check
  `origin/main` and `origin/f12-subagents` before writing each migration.
- Prototype r30/STOP (b) gates all product frontend UI.
- Commercial EigenPal license remains a production prerequisite.
- Optional `yjs` collaboration peers are explicitly ignored without installing
  `yjs`; realtime collaboration remains out of scope.

## Next action

Execute Tasks 1-10 plus backend F18 lifecycle deletion convergence toward STOP (c),
and prepare Task 12 prototype r30 toward STOP (b). Do not begin Task 13 product
frontend UI before STOP (b) adjudication. Notify reviewer with exact PR/head SHA at
STOP (b) and STOP (c).

## Implementation execution checkpoint (2026-12-15)

Branch `f14-stop-c-backend`. STOP (a) approval is recorded on `f14-docx-editor`.
Execution ledger: `.superpowers/sdd/2026-12-14-f14-docx-editor/progress.md`.
Completed inline under TDD:

- Task 1 contracts/boundary: commit `68ca6740`.
- Task 2 migration 0160 version lineage: commit `a25c9011`.
- Task 3 migrations 0161-0163 drafts/locks/edit decisions: commit `14c0967`.
- Task 4 backend EditorPort worker pool: commit `9c89a1f`.
  Current next task: Task 5 editor lock/draft/open endpoints. Task 5 is PARTIAL, not complete. Initial lock endpoint TDD slice is green: acquire/conflict/heartbeat/wrong token/viewer 403/outsider 404 in `backend/test/integration/f14-editor-lock-draft.spec.ts`; implementation is uncommitted or partially committed depending on git status and lives in `backend/src/modules/editor/editor.controller.ts`, `editor-locks.service.ts`, plus API root wiring. Lock lifecycle and encrypted drafts are green/committed, including role/tenant gates, legal-hold refusal, byte ceiling/checksum mismatch, exact draft/open DTOs, decryptable encrypted object proof, and unauthenticated denial. Remaining before Task 5 completion: explicit authenticated byte-delivery assertion, library-route implementation or ledgered exception, root-module ruling, full verification, ledger/task-done. API integration pattern: `backend/test/integration/document-api.spec.ts` boots through `createTestApi(loadRuntimeConfig('api', env))`, creates users/org/project through real API, and uploads documents through upload-sessions. Documents controller byte delivery already exists at `projects/:projectId/documents/:documentId/versions/:version/content` with encrypted streaming. STOPs (b)-(e) remain
  unapproved. Do not begin Task 13 product frontend UI before STOP (b).
