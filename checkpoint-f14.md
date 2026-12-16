# F14 checkpoint

## STOP (d) library editor checkpoint — 2026-12-16

Current local product commit: `c95ae6c3 feat(f14): open library documents in canonical editor`.

Completed and locally verified:

- `GET /api/library/:scope/:kind/documents/:documentId/editor/content` now streams canonical decrypted bytes through editor access resolution, first-view audit, and audit transaction visibility. It does not use export semantics.
- `document.viewed.v1` now carries the required discriminated container tuple; SQL migration `0173_library_document_first_view.sql` validates it.
- `/library/:scope/:kind/documents/:documentId` opens the canonical editor, loads the current bytes, and honors `focusEdit`.
- Library `edit_document` chat cards now deep-link to that route.
- The versions control is hidden on library routes until a real versions surface exists.
- Backend integration proof: focused library editor content/audit test PASS 1/1; broader library editor/decision/audit lane PASS 3 files / 13 tests.
- Frontend focused lane: 4 files / 37 tests PASS; full frontend suite PASS 160 files / 1,435 tests after correcting the project `openEditor` wire fixture.
- Backend/frontend typecheck PASS; focused eslint PASS; repository format check PASS.

Real compose proof is now green: `lexon-e2e-f14d25` ran `library edit_document card opens the canonical library editor at the focused revision` 1/1 PASS in 12.7s. The browser clicked the library chat card, reached `/library/personal/files/documents/<documentId>?focusEdit=<editId>`, opened the canonical editor, and observed `Revision target is in view.` The migration rewind chain defect found during self-review is also RED→GREEN: migration `0173` is now unwound before `0172`, and the historical `0058` rewind/replay proof passes 1/1.

Do not claim STOP (d) completion yet: exact-head CI for the newest pushed head and owner visual/design adjudication remain outstanding. The exact-head CI failure for `b1d9914b` was only this checkpoint file failing Prettier; it is now formatted.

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

## 2026-12-15 Task 10 implementation-in-progress checkpoint

Task 10 remains uncommitted but is now near completion. Root production bug fixed: EigenPal `applySuggestions` previously collapsed missing/ambiguous find strings into `editor_operation_failed`; it now emits exact `editor_anchor_not_found` / `editor_anchor_ambiguous`, which `edit_document` converts into durable content-free failed tool results. Focused proof green: `f14-editor-port` 3/3, stale debug eval 1/1, deterministic edit suite 1 file/1 test PASS covering all 7 cases, `f14-edit-document-approval` + editor port 4/4, contracts editor 3/3, backend/evals typecheck PASS.

Additional live-eval design defect found and fixed: model-visible selected document context exposes only `versionId`, while `edit_document` required unavailable `documentId`; schema now makes `documentId` optional (versionId resolves uniquely, mismatched supplied id fails closed). Contracts test green.

Implemented but not yet fully verified: real-eval `edit-document` diagnostic family wiring in `evals/src/real-evals.ts`, test `evals/test/edit-document-real-eval.spec.ts`, and `evals/edit-document/suite.yaml` documenting exact deterministic/live commands and artifacts. The real-eval harness test is RED; inspect `/tmp/f14-edit-real-final.log`. Measured editor-write input floor is 17,372 tokens, so a provisional scenario ceiling of 17,450 was wired (`editDocumentMaxEstimatedInputTokens`). After that, the test still returns only `{edit-document-targeted-substitution:0}` and stops before the other six cases. Next debugging questions: why budget stopped after first case; whether fake regex captured the wrong UUID (version resolution/tool validation failing); whether shared editContext is accidentally closed or request accounting marks attempts unknown. Do not call Task 10 complete until this is root-caused.

Important rulings to ledger: JSON cases + one YAML suite manifest replace plan's vague `*.yaml` because existing eval families are JSON+typed loaders; real edit lane is diagnostic-only (`--families=edit-document`) and is deliberately not added to owner-approved default invocation because that would alter the adjudicated 16-request envelope.

Before Task 10 completion: finish real-eval test, rerun deterministic eval after latest harness hash update, run focused backend approval/editor/instructions lanes, format/lint/typecheck as feasible, update ledger, commit `test(f14): add document editing evals` (include production bug/contract fixes in same task diff or split narrowly if clean). Do not begin product frontend UI.

## 2026-12-15 lint/verification continuation checkpoint

Task 10 functional lanes are green: deterministic eval all 7 cases, mocked real edit lane all 7 at measured ceiling 18,650, dataset/CLI, editor port/approval integration 4/4, contracts editor 3/3, instructions 3/3, backend/evals typecheck, format. Artifact path was corrected to package-anchored `evals/test-results/f14-edit-document/edit-document-suite.jsonl`; artifact rows are content-free.

Root lint initially failed with pre-existing F14 debt: missing public module entries (`editor/index.ts`, documents validateDocx export), editor-worker `any`, control-regex scrub, controller row `any`, and minor test unused/inexact assertions. Simple public-boundary/test fixes have been applied but NOT yet typechecked as a batch; editor-worker/controller/control-regex lint remains. Full backend lane `/tmp/f14-task10-backend-full.log` is still running and was started before these lint-only edits. Next: finish lint properly (do not weaken boundary rule), rerun typecheck/lint/focused lanes, then decide whether another full backend lane is needed before ledger/commit.

## 2026-12-15 Task 10 verification complete

Task 10 is ready to commit. Green evidence: deterministic edit suite 7/7 score 1; mocked live family 7/7 at ceiling 18,650; dataset/CLI/contracts/instructions/typecheck/lint/format; focused integration 3 files/6 tests; full backend 371 files passed/2 skipped, 2472 tests passed/2 skipped, zero failures. Full lane overlapped the type-only lint refactor, so exact post-refactor proof is the focused editor/integration lane plus lint/typecheck. Generated benchmark side-effect jsonl files were removed and are not committed. Next: commit Task 10, then begin reviewer-pulled F18 lifecycle deletion/zero-orphan convergence with failing lifecycle tests first.

## 2026-12-15 F18 lifecycle continuation checkpoint

Task 10 is committed: implementation `d2d33d30`, ledger completion `e54343dd`; working tree was clean after both commits. Current next task is reviewer-pulled F18 lifecycle deletion convergence before STOP (c). TDD skill reloaded. Initial exploration only, no production/test changes yet: `LifecycleDeletionService` currently admits document deletion through `app.lifecycle_deletion_work` and `ops.document_mark_deleted`; `DocumentsService.delete` separately uses `admitLifecycleDeletion` plus `composeDelete` and enqueues `document.cleanup.v1`. Existing lifecycle resource/basis types include document/project/account/organization lanes, but F14 tables are not yet explicitly converged. Next exact step: inspect `backend/src/modules/lifecycle/*`, document cleanup worker, migrations defining `document_mark_deleted`/cleanup/zero-orphan behavior, and existing F18 tests; then write RED `backend/test/integration/f14-editor-lifecycle.spec.ts` proving document deletion removes/converges `document_working_drafts` rows+objects, `document_editor_locks`, `document_edits`, version lineage/objects, derived rows/objects, ledger completeness, legal-hold skips, and idempotent replay before changing production code.

## 2026-12-15 lifecycle convergence implementation checkpoint

F18 lifecycle convergence is mid-implementation, not complete.

Completed since the prior checkpoint:

- Wrote RED-first `backend/test/integration/f14-editor-lifecycle.spec.ts` with standalone, project-cascade, and legal-hold coverage.
- Valid RED was observed before production changes: standalone/project failed because `app.document_deletion_work.object_keys` omitted editor quarantine/draft keys; legal hold already passed.
- Added migration `0170_document_editor_lifecycle_convergence.sql` and journal entry.
- Migration centralizes editor object capture in `ops.document_deletion_object_keys`, including `document_working_drafts.object_key` and `document_versions.editor_quarantine_object_key`.
- Migration rewrites cleanup finish, reconcile tombstone deletion, organization cleanup, and project cascade work capture so F14 draft/lock/edit rows are deleted before version rows and cascade work uses the central key helper.
- Because prior migrations revoke function replacement rights, 0170 follows the established rename-and-create migration pattern (`*_pre_0170`) rather than `CREATE OR REPLACE`; explicit revokes/grants were appended.
- Improved migration/test-infrastructure error chaining in `backend/src/infrastructure/db/migrate.ts` and `test-infrastructure.ts` so the underlying SQL cause is visible.
- Fresh infrastructure migration now succeeds (`prepareEvaluationInfrastructure` returned ok).

Immediate next step:

1. Read `/tmp/f14-lifecycle-green3.log` / the running shell result for focused lifecycle tests.
2. Fix the next failing assertion or SQL/runtime error; do not assume green.
3. Then add organization/account deletion coverage to the same spec if absent, run focused plus broader regression/lint/typecheck/format, ledger and commit.

No product frontend UI has started.
Focused lifecycle result: `backend/test/integration/f14-editor-lifecycle.spec.ts` is green, 3/3 tests passed in 28.75s after migration 0170. Organization/account lifecycle tests and full regression remain.

## 2026-12-15 lifecycle convergence complete checkpoint

Reviewer-pulled F18/F14 backend lifecycle convergence is implemented and committed as `fbe9f675` (`feat(f14): complete editor lifecycle convergence`). Migration `0170_document_editor_lifecycle_convergence.sql` centralizes editor draft/version/quarantine object capture, converges draft/lock/edit rows before version rows in standalone, reconcile, project-cascade, organization, account, and retention lanes, and completes lifecycle work only after successful object deletion plus hard row convergence. Test-only rewind now unwinds 0170 newest-first.

Fresh verification evidence: lifecycle spec 6/6 PASS; document-deletion migration rewind 4/4 PASS; impacted document/F18 lanes 6 files/23 tests PASS; backend typecheck PASS; root lint PASS 107/107; format PASS; diff check PASS; full backend lane PASS 372 files passed/2 skipped, 2478 tests passed/2 skipped, zero failures in 635.35s. Generated benchmark side-effect jsonl files were removed and are not committed.

Next action: prepare Task 12 prototype r30 for STOP (b) without starting product frontend UI, while continuing any remaining STOP (c) backend/evals evidence needed before requesting adjudication. STOPs (b)-(e) remain unapproved.

## 2026-12-15 prototype r30 preparation checkpoint

Task 12 has started after lifecycle completion. Read the Task 12 brief, F14 visual-governance spec, F4.1 prototype README, and `visual-compare-prototype.mjs`; Impeccable context loading succeeded. Exact prototype scope is ten F14 states × desktop/mobile × light/dark: `document-docx-editor-readonly`, `document-docx-editor-editing`, `document-docx-editor-suggesting`, `document-docx-editor-locked-by-other`, `document-docx-editor-conflict`, `document-docx-editor-comments`, `document-docx-editor-ai-edits`, `document-versions-manage`, `chat-document-edit-approval`, and `chat-document-edit-card`. F4.1 uses a self-contained prototype pair where `prototype.src.html` is the editable source and `prototype.html` is generated through exact font/mark substitution; visual comparison uses the repository capture lock and ≤1.5% differing-pixel gate. Next action: read LEX-DS-001 tokens/craft floor, derive the revision-r30 structure from the existing F4.1 source rather than creating a divergent visual language, then implement the ten states TDD/visual-first. No product frontend UI has started.

## 2026-12-15 prototype r30 implementation checkpoint

Task 12 prototype r30 is implemented and locally verified, but STOP (b) remains unapproved. Created the standalone source/generated pair under `docs/design/f14-prototype/source/`, ten required states, 40 committed captures, committed comparison results, measured accessibility evidence, and README integration ruling. Verification: `node --test scripts/test/f14-prototype.spec.mjs` 6/6 PASS; `node --test scripts/test/visual-compare-prototype.spec.mjs` 7/7 PASS; visual workflow 40/40 variants PASS at 0.00% maximum differing pixels against the 1.5% gate; measured minimum contrast 5.01:1; focus order, target size, non-color status, and reduced-motion checks pass; Impeccable detector zero findings. Product frontend UI has not started.

Immediate next step: commit exactly `design(f14): prototype r30`, open the STOP (b) notification with exact PR/SHA, and wait for adjudication. This prototype-only branch is separate from the STOP (c) backend/evals branch so each reviewer lane stays scoped.

## 2026-12-16 STOP lanes separated checkpoint

Prototype r30 is committed on the separate prototype-only branch `f14-prototype-r30` as `243f889519c6f1b2c6eb32c95f75d7acb9d575c8`, pushed, and opened as PR #354 against `f14-docx-editor`; STOP (b) adjudication was requested in the PR and remains pending. The backend worktree was cleaned of prototype files so `f14-stop-c-backend` remains backend/evals-scoped.

STOP (c) backend/evals implementation is complete and the acceptance ledger has been updated with the full evidence matrix. Next exact step: commit the STOP (c) ledger/checkpoint update, push `f14-stop-c-backend`, open the backend PR against `f14-docx-editor`, wait for exact-head CI, and notify the reviewer with exact PR/SHA. Product frontend UI remains blocked pending STOP (b).

## 2026-12-16 STOP (c) CI compose wiring fix checkpoint

Exact-head CI for PR #355 exposed a real deployment wiring defect in `chat-sse-load`: `ai-worker` exited during bootstrap because Task 8 made object storage/document-object-key configuration mandatory for approved editor writes, while `infra/compose.prod.yml` did not pass that wiring to the `ai-worker` service. Root cause confirmed by compose/runtime inspection; not treated as flaky. RED-first regression added in `scripts/test/prod-compose-policy.spec.mjs`; production compose and the development/E2E root compose now give `ai-worker` the same encrypted object-storage/document-key wiring, secrets/variables, and storage-bootstrap ordering needed by `edit_document`. The first fix alone was insufficient: compose-e2e uses `docker-compose.yml`, so all three shards still failed with `ai-worker` exit 1; a second RED-first topology regression exposed and fixed that lane. Focused compose policy/topology/ai-worker/credentials specs PASS; root format PASS; lint PASS 107/107; diff check PASS. Next: commit/push this fix, let exact-head CI rerun, then report green/failure honestly in PR #355.

## 2026-12-15 STOP (c) self-review pipeline fix checkpoint

While STOP adjudication was pending, mandatory self-review found a real STOP (c) defect: AI edit/decision quarantine objects were encrypted at rest, but the document pipeline still scanned ciphertext as if it were plaintext, so approved edits terminally failed processing. TDD proof: `f14-edit-document-approval` first failed with `status: failed`; after decrypting encrypted quarantine through the authenticated object format for scan/validate/activate while preserving plaintext upload behavior, `f14-edit-document-approval` PASS 1/1 and `document-pipeline` PASS 3/3; backend unit pipeline PASS 12/12 and typecheck PASS. Fix is not yet committed/pushed; finish lint/format, ledger, commit, push, and post reviewer-facing exact-head replacement notice. Product frontend remains blocked.

## 2026-12-16 STOP (c) exact-context anchor checkpoint

While STOP adjudication remained pending, self-review found another real backend contract defect: `contextBefore`/`contextAfter` were accepted by the public substitution schema but ignored by worker execution, so stale or mismatched model context could still mutate a unique `find` string. TDD proof: a new `f14-editor-port` integration case first failed because mismatched context was ignored; the worker now searches the exact adjacent anchor string, selects the inner `find` range, fails closed when the anchor is missing/ambiguous, and the positive duplicate fixture proves the invoice-side occurrence is selected. The active editor instruction now states the exact-adjacent context contract in a token-efficient form, preserving the 18,650 editor-write real-eval ceiling (measured floor updated to 18,570 plus 80 tokens margin). Focused evidence currently green: editor port 4/4, instruction envelope 3/3, backend typecheck, mocked real edit-document family. Final verification is green: focused backend integration 3 files/7 tests, deterministic+mocked edit-document eval lanes 3 files/5 tests, instruction envelope 3/3, backend/evals typecheck, root lint 107/107, format/diff checks, and full backend regression 372 files passed/2 skipped with 2,479 tests passed/2 skipped and zero failures in 623.39s. Next: commit/push this exact-context fix, post the STOP (c) replacement notice, and continue awaiting adjudication. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) CI F18 fixture-time checkpoint

Exact-head CI for `bc375da1` exposed a repeatable test-fixture defect outside the F14 production diff: `f18-account-deletion` completed export rows by calling `clock_timestamp()` twice in one statement, but `personal_export_jobs_check1` requires `expires_at` to equal exactly `completed_at + interval '15 minutes'`; under CI timing the volatile calls differed by microseconds. Root cause confirmed from the constraint and production implementation, which uses one timestamp parameter. The fixture now uses stable `now()` for both fields in all four affected rows. Focused proof green: `f18-account-deletion` 5/5 PASS; backend typecheck PASS; root lint PASS 107/107; format/diff PASS. Next: commit/push this test-only CI unblock, post triage, and continue exact-head CI/reviewer wait. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) supply-chain semver checkpoint

Exact-head CI for `ffd55631` exposed a newly published OSV result, not a scan-config problem: `semver` 6.3.1 and 7.8.5 are affected by GHSA-rfgr-cjwv-66j6. The fixed versions 6.3.2/7.8.6 were published 2026-11-02, so they pass the 7-day rule. TDD proof: a new supply-chain regression first failed, then range-specific pnpm overrides updated the lockfile so `pnpm why -r semver` resolves only 6.3.2/7.8.6. Verification green: supply-chain spec 17/17, root lint 107/107, backend/frontend typecheck, format/diff. Next: commit/push the supply-chain fix, post exact-head replacement, and continue CI/reviewer wait. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) revision-kind checkpoint

While exact-head CI ran, systematic self-review reproduced another real review-surface defect: structural OOXML extraction only recognized `w:ins`/`w:del`, so a formatting revision made `listChanges` fail closed with `editor_operation_failed`; move revisions were likewise absent, and the automation kind normalizer compared lowercase text against impossible camel-case literals. RED proof: the new formatting-revision integration case failed with `editor_operation_failed` before implementation. The worker now extracts `moveFrom`/`moveTo` and `*PrChange` public revision addresses, maps EigenPal `Property`/property-family types to contract `format`, and maps `MovedFrom`/`MovedTo` correctly. Focused proof green: `f14-editor-review-export` 3/3 PASS, including format accept/reject and move accept/reject markup removal. Next: complete typecheck/lint/format, commit/push, post exact-head replacement, and continue CI/reviewer wait. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) draft-recovery checkpoint

While exact-head CI ran, continued self-review found and fixed real working-draft defects in STOP (c). New exact head: `7bfe8dc8ac3ff4fd17d765eb6224db01de7f5379` (`7bfe8dc8 fix(f14): complete draft recovery semantics`). RED-first evidence: invalid draft bytes were accepted with 200 instead of 400, and a per-user draft row remained after successful explicit version save. Root causes: draft saves lacked the bounded structural DOCX validation required by the brief, no authenticated draft-byte recovery endpoint existed, and explicit save did not clear the server draft. Implemented draft validation, symmetric project/library authenticated `GET .../editor/draft` encrypted byte recovery with download hygiene headers/viewer-outsider negatives, and transactional draft clearing on successful explicit version save plus best-effort encrypted object deletion. Verification before push: focused integration `f14-editor-lock-draft` + `f14-editor-versions` 2 files/5 tests PASS; backend typecheck PASS; root lint PASS 107/107; `git diff --check` PASS. Reviewer notice posted on PR #355. At last check exact-head CI for `7bfe8dc8` had `changes`, `osv-scanner`, and `sbom` PASS; `unit-integration` and all compose shards pending; reviews 0; PR mergeable. Working tree clean. Product frontend remains blocked pending STOP (b). Next: monitor exact-head CI, triage any failure from artifacts, and otherwise only continue careful non-churn self-review while STOP adjudication is pending.

## 2026-12-16 STOP (c) version-provenance checkpoint

Continued self-review found another real version-management defect: deleting a version referenced as AI-edit source/result provenance reached the database foreign-key restriction and returned an untyped 500 (`DatabaseError:23503`) instead of a fail-closed typed conflict. RED proof: the new integration test first observed 500 where 409 was required for both source and result versions. Fixed by translating foreign-key violations in the version-delete transaction to typed 409, which covers all provenance references without deleting rows or weakening constraints. Verification: focused `f14-edit-decisions` + `f14-editor-versions` 2 files/5 tests PASS; backend typecheck PASS; root lint PASS 107/107; diff/format checks PASS. This fix is committed separately before the checkpoint commit and will supersede exact head `7bfe8dc8` once pushed. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) authorization-ordering checkpoint

Continued self-review found a concrete authorization-ordering defect in byte-mutation endpoints: structurally valid mutation requests carrying invalid DOCX bytes were validated before container authorization, so Viewer/outsider attempts could receive validation-oriented `400` instead of fail-closed `403`/`404` and could force bounded but unnecessary OOXML validation work. RED proof: new Viewer/outsider invalid-byte cases in draft and version lanes first returned `400` instead of `403`/`404`. The implementation now performs existing access/legal-hold/lock mutation gating before size, checksum, and structural DOCX validation inside the mutation transaction. Focused verification green: `f14-editor-lock-draft` + `f14-editor-versions` 2 files/5 tests PASS; backend typecheck PASS; root lint PASS 107/107; diff/format PASS. This commit will supersede exact head `37e6fadf` once pushed. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) DOCX archive-bound checkpoint

Continued self-review found that `validateDocx` did not actually enforce the documented central-directory archive invariant before inflation: the fflate filter skipped only individual entries over 200 MiB, while cumulative declared uncompressed size and compression ratio were calculated only after extraction. RED proof: a synthetic archive with two stored entries declaring 150 MiB + 60 MiB uncompressed bytes was accepted as `valid` because extraction produced zero-length stored data; expected `archive_limits`. The implementation now tracks cumulative declared uncompressed size and aggregate compression ratio inside the pre-inflation filter, stops extraction once either ceiling is crossed, and returns `archive_limits`. Verification green: `document-validation-f71` + `document-pipeline` unit 2 files/26 tests PASS; `document-pipeline` + F14 draft/version integration 3 files/8 tests PASS; backend typecheck PASS; root lint PASS 107/107; diff/format PASS. This commit will supersede exact head `ea7c7b91` once pushed. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) force-release authorization checkpoint

Continued authorization-matrix self-review found a real lock defect: the service required document-container ownership for force-release, so a non-project organization owner received uniform 404 even though the approved design requires owner/org-owner force-release. RED proof: the new integration case first returned 404 instead of 200. A first security-definer implementation then failed with `DatabaseError:42501` because runtime access definers revoke EXECUTE from `lexon_migrator`; root cause was confirmed from migration grants, and the definer now evaluates the narrow project/library access matrix inline while preserving deny-beats-admin. A second RED library case then proved the same org-owner break-glass authority was missing for personal-library locks even though migration RLS already recognized it; the definer now aligns service and RLS while still keeping content access closed. The full lock lane also exposed that the fixture had made every seeded user an org owner, so `editor` was not a pure project-role fixture. The fixture now keeps a distinct non-project `orgOwner`, demotes editor/viewer/outsider to ordinary org members, and proves matter and personal-library org-owner force-release succeeds, locks are actually reacquirable, and an explicit project deny returns uniform 404. Verification so far: `f14-editor-lock-draft` 4/4 PASS; `document-deletion-migration` rewind passed in the same migration shape; final verification is green: `f14-editor-lock-draft` + `document-deletion-migration` 2 files/8 tests PASS, backend typecheck PASS, root lint PASS 107/107, format PASS, and diff check PASS. Next: commit/push and post the exact-head replacement notice. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) worker shutdown checkpoint

Continued worker-pool self-review found a real shutdown/resource-lifecycle defect: `EditorWorkerPool.close()` terminated workers, but the resulting nonzero worker exit was processed by the crash handler, which respawned a replacement worker even though the pool was already closed. RED proof: the new close-regression unit test observed the original worker object replaced after `close()`. The crash handler now refuses to respawn once the pool is closed while still rejecting any in-flight job. GREEN verification: `f14-editor-worker-pool` unit 5/5 PASS, `f14-editor-port` integration 4/4 PASS, backend typecheck PASS, root lint PASS 107/107, format PASS, and diff check PASS. Next: commit/push this exact-head replacement, post the reviewer notice, and continue monitoring exact-head CI while STOP adjudication remains pending. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) worker crash-loop checkpoint

Follow-up worker-pool review found a second lifecycle defect adjacent to the close fix: an idle worker crash was immediately replaced even when no work was waiting, so a startup-crashing worker could respawn indefinitely. RED proof: the new idle-crash regression observed a replacement slot after the worker exited. The crash handler now removes the dead slot and lets demand-driven `pump()` create a replacement only when work arrives; in-flight jobs still fail closed and later work is served. GREEN verification: `f14-editor-worker-pool` unit 6/6 PASS plus 2/2 consecutive repeat runs, `f14-editor-port` integration 4/4 PASS, backend typecheck PASS, root lint PASS 107/107, format PASS, and diff check PASS. Next: commit/push the exact-head replacement, post the reviewer notice, and continue monitoring exact-head CI while STOP adjudication remains pending. Product frontend remains blocked pending STOP (b).

## 2026-12-16 STOP (c) version derived-object checkpoint

Continued object-lifecycle self-review confirmed a real version-deletion defect: deleting a non-last version deleted only its original and editor-quarantine objects, while converted-PDF, preview-rendition, and OCR-artifact objects keyed under that immutable version became permanently unreachable orphans. RED proof: the extended `f14-editor-versions` integration case seeded all three derived objects and first found the converted-PDF object still present after successful deletion. The delete transaction now returns the derived object ids with the removed row and best-effort deletes all canonical per-version object keys after commit, alongside original/quarantine objects. GREEN verification: focused version test PASS; broader `f14-editor-versions` + `f14-edit-decisions` integration 2 files/5 tests PASS; backend typecheck PASS; root lint PASS 107/107; format PASS; diff check PASS. Next: commit/push this exact-head replacement, post the reviewer notice, and continue awaiting STOP (c) adjudication. Product frontend remains blocked pending STOP (c).

## 2026-12-16 STOP (c) encrypted editor-quarantine checkpoint

Continued security self-review found a severe encryption-contract defect: explicit editor saves and restores wrote plaintext DOCX bytes directly into the `quarantine/` object lane, even though the brief requires per-org object encryption for all draft and version objects and the pipeline already supports encrypted editor quarantine objects. RED proof: the extended `f14-editor-versions` integration case read the explicit-save quarantine object and observed plaintext ZIP magic (`PK...`) where the encrypted object magic `LXONDOC1` was required. The implementation now prebinds the new immutable version id, writes explicit-save and restore quarantine bytes through `EncryptedObjectStorage` with that version id as the encryption object id, and then inserts the lineage/outbox row; the existing scan/validate/activate pipeline detects and decrypts the encrypted quarantine object without weakening scan or validation ordering. Coverage proves both explicit-save and restore quarantine objects have encrypted object magic and decrypt back to their exact source bytes under the new version id. Verification green: focused version integration PASS; `f14-editor-versions` + `document-pipeline` + `f14-edit-document-approval` integration 3 files/6 tests PASS; full backend unit lane 147 files passed/1 skipped and 1,270 tests passed/1 skipped; backend typecheck PASS; root lint PASS 107/107; format PASS; diff check PASS. Next: commit/push this exact-head replacement, post the reviewer notice, and continue awaiting STOP (c) adjudication. Product frontend remains blocked pending STOP (c).

## 2026-12-16 STOP (c) draft-generation reconciliation checkpoint

Continued lifecycle self-review confirmed another zero-orphan defect: overwriting a working draft writes a new encrypted object generation and deletes the superseded generation only best-effort after commit, while the reconciliation sweep did not recognize the `active/<org>/<document>/drafts/<user>/<object>` key shape. A crash in the cleanup window could therefore leave a permanent unreferenced draft object. RED proof: the new reconciliation integration case seeded live and superseded draft generations and first observed `orphanObjects=0` instead of `1`. Migration `0172_document_editor_draft_reconciliation.sql` adds a narrow service-lane liveness definer; reconciliation now recognizes structural draft keys, retains objects inside the store-before-attach grace window, keeps exactly referenced live generations, and deletes unreferenced superseded generations. Verification green: focused RED-to-GREEN reconcile case PASS; `document-reconcile` + `document-deletion-migration` integration 2 files/8 tests PASS; full backend unit lane 147 files passed/1 skipped and 1,270 tests passed/1 skipped; backend typecheck PASS; root lint PASS 107/107; format PASS; diff check PASS. Next: commit/push this exact-head replacement, post the reviewer notice, and continue awaiting STOP (c) adjudication. Product frontend remains blocked pending STOP (c).

## 2026-12-16 STOP (d) frontend execution checkpoint

STOP (c) was approved at exact head `352c215b3d0555f586e61e8ecfdcec12176a9c97`, squash-merged into `f14-docx-editor` as `493fe20d`, and the acceptance ledger approval commit is `44795004`. Active branch is now `f14-stop-d-frontend` from that approved integration head. Product frontend work is now authorized. Do not promote visual baselines before STOP (d) adjudication.

Research completed before implementation:

- EigenPal browser spike: `frontend/test/spikes/f14-s1-browser/main.js` uses `DocxEditor.Root` with explicit `document`, `mode: 'edit'`, `author`, `modules: [reviewModule()]`, `onReady(editor)`, and `DocxEditor.Viewport` + `DocxEditor.Content`; `useReview({pairReplacements:false})` supports accept/reject/comment/reply/resolve/reopen/remove.
- Root API confirms explicit modes `'edit'|'view'|'suggesting'`; omitting mode is forbidden. Fonts are optional; without `@docx-editor.dev/fonts` layout degrades to fixed-width estimation. Do not add that package without human approval; use default measurement fallback and document the fidelity limitation.
- Backend project editor routes: `GET/PUT/DELETE /api/projects/:projectId/documents/:documentId/editor[/draft]`, lock acquire/heartbeat/release/force-release, `PUT versions` binary with query metadata, restore/rename/delete version, `GET export?format=docx|pdf`, `GET edits`, `POST edits/:id/decision`.
- `GET editor` returns metadata only: `documentId,currentVersionId,access,lock,draft`. Canonical bytes should be fetched through existing authenticated document content route; draft bytes through `GET editor/draft`.
- Existing frontend seams: `frontend/src/lib/documents-api.ts` typed same-origin client; `document-page.tsx` owns detail/access/polling/header and currently renders DOCX rendition/preparing/unavailable states; existing test seams `document-page.spec.tsx`, `document-f71-states.spec.tsx`, `documents-api.spec.tsx`, `document-versions-page.spec.tsx`.
- Task 13 target files: `frontend/src/modules/docx-editor/{editor-shell.tsx,review-pane.tsx,comments-pane.tsx,autosave.ts,lock-controller.ts,types.ts}` plus documents API/document page integration. Required proofs: mode derivation, explicit Root mode, adapter-only vendor imports, authenticated byte loading, lock heartbeat/release, autosave backoff/terminal failure, conflict branch UI state, markup mode state, review/comment action wiring, baseVersionId save/conflict flow.
- Prototype r30 chrome: segmented Viewing/Editing/Suggesting, markup menu, status/lock pill, Export, Versions, Save version; right rail for tracked changes/comments/AI edits; conflict banner; versions management; chat edit approval/card. Preserve LEX-DS tokens and mobile ordering rail-first.
- Existing chat operation seam: `chat-operation-panel.tsx` + `chat-stream.ts` operation store/approval frames. Task14 must compose that pattern, not invent parallel transport.

Immediate next step: write RED frontend unit tests for autosave/lock controller/editor shell/API client before production code. TDD remains mandatory. Ruling to ledger when first needed: because read-only open must not require a lock, initial editor mode is Viewing even for editors; entering Editing/Suggesting explicitly acquires the lock. Another likely ruling: ready DOCX renders canonical editor regardless of PDF rendition state because the editor replaces the DOCX preview placeholder while PDF/image/legacy-DOC viewers stay unchanged.

## 2026-12-16 STOP (d) Task 13 implementation in progress

RED-first implementation underway; focused lane currently green locally (35/35): `document-page`, `docx-editor-shell`, `docx-editor-autosave`, `docx-editor-lock`, `documents-api` tests. Files created: `frontend/src/modules/docx-editor/types.ts`, `autosave.ts`, `lock-controller.ts`, `editor-shell.tsx`, `review-pane.tsx`, `comments-pane.tsx`; tests `docx-editor-autosave.spec.tsx`, `docx-editor-lock.spec.tsx`, `docx-editor-shell.spec.tsx`. Shared contracts extended in `shared/src/editor.ts` with browser wire schemas `EditorOpenResult`, lock/draft state, and version-create result. `documents-api.ts` now implements typed editor open, draft/version binary saves, draft byte download, lock acquire/heartbeat/release, export URL. `document-page.tsx` now renders `DocxEditorShell` for ready DOCX regardless of auxiliary PDF rendition state and preserves non-DOCX viewers; it binds the typed DocumentsApi into the adapter-facing `EditorApi` seam. Important bug avoided: the bound editor API must be memoized or shell reload loops. Mocking alias in document-page tests must use `@/modules/docx-editor/editor-shell`, not a relative path. Legacy DOCX preview-unavailable test was intentionally revised: conversion failure no longer blocks the canonical editor.

Current implementation gaps before Task 13 complete: run typecheck/lint and fix; Export button is not yet wired to export URL/download; markup-mode state is not controlled; conflict UI exists but reload-latest branch missing; lock API/client integration tests incomplete; author currently falls back to userId/'Lexon user' rather than display name; review/comment panes are basic and may not typecheck against vendor types; accessibility/mobile visual styling incomplete. Task 14 and Task 15 not started. Branch remains `f14-stop-d-frontend`; do not promote visual baselines.

Verification at this in-progress point: focused frontend lane 5 files / 35 tests PASS after formatting; frontend typecheck PASS; root lint/boundary suite PASS 107/107. These changes are not yet a complete Task 13 implementation.

Additional correction after the first foundation commit: `DocxEditor.Root` must wrap both the viewport and the visible review/comments rail. The first draft rendered the rail outside the vendor React context (so `useReview` would have been an empty no-op) and a duplicate hidden rail inside it. The corrected composition wraps the full editor body once, giving visible panes live vendor context. Focused shell tests and frontend typecheck remain green. This correction is uncommitted at the moment of writing and should be included in the next commit/amendment.

Correction to the immediately preceding note: the vendor-context fix has now been amended into commit `20c4079c feat(f14): add canonical docx editor foundation`. Working tree should be clean at that commit. Resume by reading this checkpoint, then continue Task 13 rather than restarting: next highest-value gaps are (1) RED tests then implementation for export DOCX/PDF links, (2) controlled markup display state, (3) conflict reload-latest action, (4) proper author display name from workspace identity, (5) review/comment rail interaction assertions, (6) version restore/rename/delete integration. Then Task 14 chat approval/edit cards and Task 15 browser E2E/accessibility/Linux visual proof. Verification already green once: focused 5 files/35 tests, frontend typecheck, root lint/boundary 107/107; rerun after every change.

Task 13 continuation: RED-first export proof added and fixed. Initial RED insertion accidentally nested the new test inside `beforeEach` because Python `replace` hit the first closing brace; corrected fixture placement, then export links pass. Shell now exposes direct DOCX/PDF same-origin backend export links and asserts both `exportUrl` formats. Focused shell lane: 5/5 PASS. This work is uncommitted at time of writing. Next actions: format/verify, commit; then controlled markup state, conflict reload, author display name, rail interaction assertions, version management integration. Keep reading this checkpoint first after any compaction.

## 2026-12-16 STOP (d) mid-Task-13 compaction checkpoint

Current branch `f14-stop-d-frontend`; HEAD before current uncommitted work is `c2034d78 feat(f14): expose editor export formats`. STOP (c) merged/approved. Task 13 is in progress, not complete. Completed since foundation/export commits: controlled markup display state with explicit `reviewDisplayMode='all-markup'` and host `setRevisionDisplayMode`; reload-latest conflict recovery action; document author display-name propagation from workspace identity (`authorName` prop); review/comment wiring coverage; vendor-boundary test. Focused individual tests passed after each change, but the full focused suite/typecheck/lint have not been rerun since the newest uncommitted changes. No visual baselines may be promoted.

Immediate next steps: (1) inspect `git status/diff`; (2) RED-first verify/disable automatic vendor popups and record font-fidelity limitation; (3) run full focused frontend suite, typecheck, lint/format; (4) commit Task 13 as close to `feat(f14): integrate browser DOCX editor` as appropriate; (5) start Task 14 exactly from `.superpowers/sdd/2026-12-14-f14-docx-editor/task-14-brief.md`: failing tests for approval rendering, approving state, failure copy without content leakage, pending/accepted/rejected/stale cards, jump action, idempotent decision buttons, zero content analytics/console; use backend editor decision endpoints and existing chat approval primitives. Then Task 15 browser E2E/accessibility/Linux visual proof. TDD and executing-plans skills remain mandatory.

Task 13 verification checkpoint before commit: controlled markup state, reload-latest conflict recovery, author display-name propagation, vendor popup ownership, review/comment wiring, and export links are implemented. The repository-level Node boundary proof `scripts/test/f14-editor-boundaries.spec.mjs` now explicitly permits `frontend/test/docx-editor-*.spec.tsx` vendor-name mocks while production imports remain confined; direct Node test PASS. Fresh verification: focused frontend lane 5 files / 39 tests PASS; frontend typecheck PASS; root lint/boundary suite PASS 107/107. Font ruling: no `@docx-editor.dev/fonts` package added; EigenPal uses its default measurement/fallback path, so pagination/line breaking can differ from Word when embedded font metrics are absent. This limitation must be carried into acceptance evidence. Next: commit Task 13, ledger it, then begin Task 14 chat approval/edit cards.

## 2026-12-16 Task 13 complete / Task 14 start checkpoint

Task 13 is committed and ledgered complete: commit `68d61f13 feat(f14): integrate browser DOCX editor`; ledger line says commits `c2034d7..68d61f1`, but in practice the full editor foundation began at `20c4079c` and export at `c2034d78`. Verification for completion: focused frontend lane 5 files / 39 tests PASS plus frontend typecheck PASS. Earlier same work also passed root lint/boundary 107/107 and direct `scripts/test/f14-editor-boundaries.spec.mjs` PASS. Working tree should be clean at `68d61f13` unless checkpoint append is uncommitted. Branch `f14-stop-d-frontend`. Do not promote visual baselines.

Task 14 has not started implementation. Exact brief requirements: write failing tests first in `frontend/test/f14-document-edit-cards.spec.tsx` for approval rendering, approving state, execution failure copy without content leakage, pending/accepted/rejected/stale cards, per-edit jump action, idempotent decision buttons, zero content in analytics/console. Implement cards using existing approval panel primitives and shared contracts; use backend decision endpoints, never client-side canonical mutation. Backend endpoints already exist: `GET /api/projects/:projectId/documents/:documentId/editor/edits` and `POST .../edits/:editId/decision` returning shared `DocumentEdit*` contracts. Existing frontend seams: `chat-operation-panel.tsx` for approval docks/decision sending, `chat-stream.ts` normalization, `chat-runtime.tsx` operation store and `sendOperationDecision`. Prototype target strings are in `docs/design/f14-prototype/source/prototype.src.html`: `f14EditDock` and `f14EditCard` around lines ~2616. Continue by reading exact shapes in `shared/src/chat.ts`, `shared/src/editor.ts`, `frontend/src/components/chat/chat-runtime.tsx`, `chat-operation-panel.tsx`, and `chat-client.ts`; write RED tests before production edits.

## 2026-12-16 Task 14 research compaction checkpoint

Task 13 complete at `68d61f13`; branch `f14-stop-d-frontend`; working tree currently only this checkpoint append may be dirty. Task 14 is being researched, no production frontend edits yet. Existing generic approval dock is `frontend/src/components/chat/chat-operation-panel.tsx`: `ApprovalDock` uses `approvalSummaryText`, `DescriptorFields` for non-memory input/display, reject/approve with snapshotHash through `useDecisionSender`/`awaiting.decide`. It already handles sending state and keyboard shortcuts. Task 14 must specialize `edit_document` rendering so raw substitution `find`/`replace` document content never renders. Need inspect backend `edit-document-tool.ts` approval descriptor before implementation. Backend cards endpoint already returns content-free structural anchors via shared contracts. Next exact step: finish reading `backend/src/modules/chat/edit-document-tool.ts` lines ~200-340 and shared editor card schemas; then write `frontend/test/f14-document-edit-cards.spec.tsx` RED before production changes. Preserve executing-plans/TDD. Commit checkpoint now if possible before compaction.

Task 14 implementation checkpoint: edit_document approval rendering is specialized/content-free; AI edit decision cards are backed by the editor endpoints and rendered in the canonical editor rail; jump uses revision anchors through the adapter; decisions are locally idempotent and failure copy is static. Verification: focused lane 4 files / 45 tests PASS; documents/cards support lane 2 files / 22 tests PASS; frontend typecheck PASS; root lint/boundary PASS. Next commit as `feat(f14): render document edit decisions`, then Task 15 browser E2E/accessibility/Linux visual proof.

## 2026-12-16 Task 15 started checkpoint

Task 14 is committed at `d6742d5c feat(f14): render document edit decisions` and ledgered complete (`68d61f1..d6742d5`). Verification: focused frontend lane 4 files / 45 tests PASS plus frontend typecheck PASS; root lint/boundary 107/107 PASS before commit. Task 15 is now in progress on branch `f14-stop-d-frontend`. First concrete correction: the existing compose browser test in `backend/test/e2e/documents.spec.ts` was renamed to `DOCX upload opens the canonical editor shell`; it now expects Viewing/Editing controls, Markup display, Save version, DOCX export link, absence of the old conversion/preview placeholder, and a WCAG 2.2 AA axe scan. This test has NOT been run against compose locally yet. Remaining: full browser flow (type/autosave/lock conflict/save/conflict/comment/revision/export/AI approval/restore-delete), authorization negatives, Linux product captures against r30, acceptance matrix update. No visual baselines may be promoted.

If context resets: inspect git status first. Commit the test update as part of Task 15 only after backend typecheck/lint. Existing helper functions in `documents.spec.ts` cover world setup/upload/status polling and are the correct seam. Do not route-fixture or mock browser product behavior. Continue TDD.

## 2026-12-16 PR opened / Task 15 continuation checkpoint

STOP (d) PR #356 exists: https://github.com/pahle/lexon-ai-v6/pull/356, base `f14-docx-editor`, head branch `f14-stop-d-frontend`. Current pushed head at checkpoint time: `4f14238b test(f14): prove canonical docx editor browser shell`. PR body honestly marks compose E2E and Linux visual capture incomplete. Task 15 remains in progress; do not request STOP (d) adjudication or promote baselines yet. Exact-head CI should now be monitored with `gh pr checks 356 --watch` or `gh pr checks 356`.

Next high-value gaps, in order: (1) implement version restore/rename/delete UI integration using existing project editor routes `POST /projects/:projectId/documents/:documentId/editor/versions/:versionId/restore`, `POST .../rename`, `DELETE ...` and shared contracts in `shared/src/editor.ts`; wire through `frontend/src/lib/documents-api.ts` and `version-list.tsx`/`document-versions-page.tsx`; write failing frontend tests first. (2) Expand real compose browser E2E in `backend/test/e2e/documents.spec.ts` for editing/autosave/lock/conflict/comment/revision/export/AI decisions/restore-delete using real stack only. (3) Add Linux product captures and compare against approved r30 without promoting baselines. (4) Update `docs/references/F14-acceptance.md`, run full verification, push, and deliver exact head + capture packet.

Committed proof so far: backend/frontend typecheck PASS and root lint/boundary 107/107 PASS at the browser-shell test commit. The new axe assertions have not run in compose locally; rely on exact-head CI or run compose when available.

## 2026-12-16 yjs build-root-cause checkpoint

Exact-head CI initially failed uniformly because `next build`/Turbopack could not resolve `yjs` from EigenPal Pro. Reproduced locally before changing dependencies: `pnpm --dir frontend build` failed with module-not-found traces through `@docx-editor.dev/pro/dist/chunk-PLXPQ3NO.js` → `review-pane.tsx` → `editor-shell.tsx`. Root cause: the STOP (a) assumption that `yjs` is only a realtime-collaboration peer was wrong for the selected Pro review/document-session lane; the package imports `yjs` unconditionally. Realtime collaboration remains out of scope, but `yjs` is required editor infrastructure in this usage. Fix implemented RED→GREEN: frontend direct dependency `yjs` pinned exactly `13.6.33` (published 2026-09-23, aged), `peerDependencyRules.ignoreMissing` removed, design spec updated, and the spike guard now allows frontend yjs while still forbidding `y-webrtc`/`@hocuspocus/provider` package resolution and backend direct yjs. `pnpm --dir frontend build` PASS locally; `node --test scripts/test/f14-s1-spike.spec.mjs` PASS 3/3. Need commit/push this before CI can reach browser lanes. Then resume version-management UI.

## 2026-12-16 version-management integration checkpoint

Task 15 version restore/rename/delete integration implemented RED-first. Frontend tests now prove exact editor API routes, confirmation/copy-forward rename/destructive dialogs, refresh behavior, legal-hold error copy, viewer non-mutation, current-version protections, and last-version delete omission. Integration exposed two real contract defects rather than test-only issues: `EditorVersionCreateResultSchema` did not match the approved backend wire (`versionId`/`sha256`/`sizeBytes`/`createdAt`, no `versionNumber`), and version management incorrectly required an active editing lock even though the design reserves locks for edit/suggest sessions and explicit byte saves. The shared schema and adapter type now match the real wire; backend version restore/rename/delete still enforce container mutation access and legal hold but no longer require the caller to hold an editing lock, with a RED integration proof that releases the lock before restore/rename/delete. Verification: backend integration `f14-editor-versions` 2/2 PASS; frontend focused `documents-api` + `document-versions-page` + `docx-editor-shell` 33/33 PASS; frontend/backend typecheck PASS; root lint PASS 107/107. Remaining: commit/push this slice, browser E2E expansion, Linux captures, acceptance matrix.

## 2026-12-16 Task 15 browser-flow debugging checkpoint

Branch `f14-stop-d-frontend`; remote PR #356 head is `a99f1c56840adfdc425eb3dda8f4b49565454d62` (`feat(f14): integrate immutable version management`). Local HEAD is `5727ad6b feat(f14): add selection comment lifecycle` (unpushed). The comment lifecycle was TDD'd: selection comments use `useEditorCommand('review.addComment')`, `useCommentDraftRequest`, `editor.retainSelection()/releaseSelection()`, `review.comment`, and thread delete uses `review.remove`; focused shell lane 10/10 PASS, frontend typecheck PASS, root lint PASS.

Current uncommitted file: `backend/test/e2e/documents.spec.ts`. It fixes the original canonical-shell export assertion strict-mode violation (`DOCX`/`PDF` exact links), adds helpers `wireVersions`/`openCanonicalDocx`, and adds the real compose browser test `DOCX editor types, autosaves, saves, and manages immutable versions` covering lock acquisition, real typing/autosave/draft persistence, save-version, Versions navigation, rename, restore, pipeline promotion wait, and delete. Important corrections already made: document versions API order is ASC, so expected orders are `[1,2]`, `[1,2,3]`, `[2,3]`; EigenPal browser surface is not a visible `canvas` in the real product DOM. The first compose RED run failed at `canvas` not found; accessibility snapshot showed `region "Document pages"` containing `textbox "Document content"`. Test now uses `getByRole('textbox', {name:'Document content'})`, clicks it, presses End, types. A second compose run is currently in flight in shell `f14flowcompose2`; read it before further edits.

Do not promote visual baselines. Existing F4.1 visual ids `document-docx-preview*` and `document-docx-preview-unavailable*` are intentionally affected because ready DOCX now opens the canonical editor regardless of auxiliary rendition; capture/index governance still needs deliberate Task 15 treatment. Product capture packet against r30 remains outstanding. CI currently running for remote head `a99f1c56`, but local unpushed comment/browser work will replace it.

Task 15 compose progress: second browser-flow run proved real typing/autosave/draft persistence, save-version, Versions navigation, rename, restore, and pipeline promotion all worked; it failed only because the test attempted to delete v1 after v1 had immutable descendants (restore parent lineage). Backend deletion correctly conflicts on lineage FK. Test corrected to delete leaf noncurrent v2 instead and expect `[1,3]`; third compose run is in shell `f14flowcompose3`. This is a test-semantics correction, not a production weakening.

Push checkpoint: local compose browser flow PASSED 1/1 in 19.9s at project f14d06 after correction to delete leaf v2. Pushed `5727ad6b feat(f14): add selection comment lifecycle` and `1f3b63f5 test(f14): prove browser editor version lifecycle`; PR #356 exact head is now `1f3b63f5`. Working tree was clean immediately after push. Remaining STOP(d): conflict/lock browser flow, review/comment/revision/browser AI approval coverage, capture packet against approved r30 (including deliberate pending treatment for affected `document-docx-preview*` views), acceptance matrix update, exact-head CI green. Do not promote baselines.

## 2026-12-16 Task 15 conflict/AI/review/capture compaction checkpoint

Branch `f14-stop-d-frontend`; PR #356. Local working tree is intentionally dirty. Do not promote visual baselines.

Committed/pushed before this checkpoint: `2947608b docs(f14): checkpoint browser lifecycle proof`; real compose lifecycle test passed 1/1 in 19.9s. Since then these uncommitted Task 15 changes exist:

1. `backend/test/e2e/documents.spec.ts` now has additional real-browser proofs and helpers:
   - `DOCX editor surfaces a stale-save conflict and saves a conflict branch`: **PASSED** in compose project f14d13 (10.1s). It direct-saves v2 through the real API, proves the open v1 editor save returns the conflict banner, and saves a conflict branch v3.
   - `DOCX editor shows another editor’s lock as read-only`: **PASSED** in compose project f14d14 (10.2s). Andi acquires the lock before open; Dewi sees locked/read-only and cannot enter Editing.
   - lifecycle test now also asserts real `GET editor/export?format=docx|pdf` responses (`PK` and `%PDF-`); this addition has not been rerun yet.
   - `edit_document approval writes an immutable version and the editor decision card accepts it`: **FAILS before the approval dock**. `backend/test/e2e/chat-worker-main.mjs` now scripts `[f14-edit-document:<documentId>:<versionId>]` into a real `edit_document` tool proposal. In compose f14d14/f14d15 the chat run ends failed (`The response could not be completed`) and no operation dock appears. Regex was loosened from anchored to unanchored but not fixed. Kept stack is torn down on failure by design. `test-results/compose-logs.txt` shows no useful AI-worker error beyond startup; API `ERR_HTTP_HEADERS_SENT` appears after SSE disconnect and is probably incidental. Next systematic-debugging step: reproduce the validation/proposal path in an integration or instrument the scripted gateway to expose the exact input/error; do not weaken product behavior.
   - `DOCX editor creates a selection comment and resolves a suggesting-mode revision`: test written but first compose run is still in shell `f14reviewcompose` (project f14d16). It selects document text with Ctrl+A, creates/replies/resolves a comment, then types in Suggesting and accepts the tracked insertion. Read that shell before editing.
2. `backend/test/e2e/brand-visual-documents.spec.ts` has uncommitted visual-lane work:
   - imports `makeEditorFixtureDocx` and serves real DOCX bytes for `DOCDOCXREADY`;
   - route-fixtures canonical editor endpoints (`editor`, lock, draft/version save conflict, edits, export) deterministically;
   - adapts old `document-docx-preview` capture to wait for canonical editor chrome/textbox;
   - adds capture calls for `document-docx-editor-readonly`, `-editing`, `-suggesting`, `-locked-by-other`, `-conflict`, `-comments`, `-ai-edits`, and `document-versions-manage`.
   - lint PASS and backend typecheck PASS after these edits, but no capture run has executed. Important unresolved visual governance: old `document-docx-preview-unavailable` is conceptually obsolete because ready DOCX now opens the canonical editor regardless of rendition; decide deliberately whether it is retired/repurposed rather than silently forcing it.
3. `docs/references/F4.1-visual/index.json` has uncommitted registration of all 40 required F14 view ids (10 states × viewport/theme) with `prototypeReference` `r30/...`, and adds them to top-level `pending`. Current diff is too large (810+/448-) because the script sorted all views. Before committing, reconstruct the file from `git show HEAD:docs/references/F4.1-visual/index.json` and insert only the new entries in sorted positions so the diff is additive; then validate with the visual index tests. Chat captures are registered but NOT implemented yet.
4. Chat visual captures `chat-document-edit-approval` and `chat-document-edit-card` are not implemented. Prototype evidence: `prototype.src.html` lines ~2616-2630. `chat-document-edit-card` is drawn inside the assistant message in the prototype, while the current product implementation renders decision cards in the editor rail (`editor-shell.tsx`); this mismatch needs deliberate acceptance/reviewer treatment, not silent redesign.
5. `backend/test/e2e/chat-worker-main.mjs` has the uncommitted F14 scripted marker described above.

Immediate next steps: (1) read `f14reviewcompose`; diagnose/fix comment/revision browser proof; (2) systematically debug why the scripted edit_document proposal never reaches pause/dock; (3) rerun lifecycle export assertion; (4) repair visual index diff to additive-only and finish capture implementation/governance; (5) run focused typecheck/lint, commit coherent slices separately, push, monitor exact-head CI. Do not request STOP(d) adjudication or promote baselines.

### Additional compaction note (same lane)

- Visual index diff was repaired to additive-only: `git diff --numstat` now `362 0`; `node scripts/test/visual-planned.spec.mjs` PASS 6/6.
- Comment/revision compose f14d17 progressed past draft creation and reply. It failed only on a strict locator: two visible `Resolve` buttons. Test now uses `.first()` as a probe; this may expose a real duplicate-action accessibility/product issue. Rerun not yet done.
- Missing coverage insight: `f14-edit-document-approval.spec.ts` previously tested only post-approval execution, not `editDocumentTool.validateProposal`. A RED validation assertion was inserted into that integration test and the test command is still running in shell `0670ec`; inspect `/tmp/f14-validation-test.log`. Hypothesis: validation refuses (`stale_or_unavailable` or access), the run iterates because the scripted gateway deletes its run counter, repeats the same proposal, and terminates at iteration limit. Do not assume; use the integration result/database evidence.
- Uncommitted dirty files now also include `backend/test/integration/f14-edit-document-approval.spec.ts`.

## 2026-12-16 CI/test-semantics debugging checkpoint

Exact pushed PR #356 head `2947608b` has CI failures. Facts established:

- `unit-integration` failed because `frontend/test/document-f71-states.spec.tsx` still tested retired DOCX conversion-preview behavior. Local reproduction initially: 7 timeouts/28.
- Important evidence: the accidentally broad backend command actually ran the whole backend unit+integration suite and passed **372 files / 2 skipped; 2,487 tests / 2 skipped**. It included the newly inserted direct `editDocumentTool.validateProposal` assertion, so simple validation access/current-version failure is NOT reproduced. Do not claim validation is the root cause.
- `compose-e2e (2/3)` failed in F7.1 because DOCX now opens canonical editor while the test still waited for conversion-preview `canvas` and fidelity notice.
- Test-only corrections now uncommitted:
  - `frontend/test/document-f71-states.spec.tsx`: conversion preparing/unavailable/ready-rendition cases switched to legacy `application/msword`, preserving behavior coverage where conversion preview still exists. `views a ready legacy DOC` passes alone. However `shows the preparing panel` and `shows the unavailable panel` still time out even alone; inspect `DocumentPage` conditional before further edits. Later PdfViewer tests pass alone, so cascade is order/act leakage, not intrinsicPdfViewer failure.
  - `backend/test/e2e/documents.spec.ts`: F7.1 title/comments updated and DOCX assertions now expect canonical editor chrome/textbox and no rendition notice while retaining wire-level rendition/download byte proofs.
- Comment/revision compose f14d17 progressed through comment+reply and failed only because two visible Resolve buttons caused strict locator violation; `.first()` probe is now in spec but not rerun. This duplicate visible action may itself be a product accessibility defect; investigate DOM/implementation rather than hiding it.
- `0670ec` full backend suite is finished and no longer running.
- Untracked `docs/references/F7-perf-2026-12-16.jsonl` was generated incidentally by the broad test command. Inspect and remove it before commit; it is not intentional F14 evidence.
- Visual index is additive-only (362/0) and visual-planned spec passed, but visual capture implementation remains uncommitted/incomplete. Chat captures unimplemented. No baselines promoted.

Immediate next steps: (1) finish correcting f71 panel tests by inspecting actual production conditional; run focused file green; (2) rerun comment/revision compose after Resolve probe; (3) diagnose AI approval using evidence. Since direct validation passes, next best systematic-debugging step is to preserve a stack by temporarily making the browser test exit success after the run failure or otherwise query operation/run rows before teardown; determine whether operation exists/paused/refused or no proposal was generated. Do not guess. (4) typecheck/lint and commit test-semantics fixes separately; push only once coherent.

## 2026-12-16 late debug checkpoint — commits made, compose f14d19 running

Committed locally on `f14-stop-d-frontend` (not yet pushed):

- `87c0db86 fix(f14): restore legacy word preview panels`
  - RED evidence: legacy DOC preparing/unavailable panel tests timed out even alone because production `DocumentPage` no longer rendered `DocxPending` panels after canonical-DOCX integration.
  - Fix: only legacy `application/msword` uses `PreviewPreparing`/`PreviewUnavailable`; canonical DOCX remains editor-first.
  - GREEN: `frontend/test/document-f71-states.spec.tsx` **28/28 PASS**.
- `5d3e74c2 fix(f14): group comment replies in threads`
  - RED evidence: unit test proved two top-level actionable comment cards/Resolve buttons when a reply exists; old-image compose f14d18 additionally showed both cards flipping to duplicate `Reopen` actions after one click.
  - Vendor evidence: EigenPal `useReview().items` includes replies; internal packaged UI filters child comments using `parentId`/`parentRevisionId`.
  - Fix: custom rail groups replies under parent thread and renders one root Resolve/Reopen action.
  - GREEN: `frontend/test/docx-editor-shell.spec.tsx` **11/11 PASS**, frontend typecheck PASS, focused eslint PASS.

Currently running: real compose review proof

```sh
LEXON_E2E_PROJECT=lexon-e2e-f14d19 node scripts/e2e.mjs backend/test/e2e/documents.spec.ts -g "DOCX editor creates a selection comment" --project chat-browser
```

Shell id `f14reviewcompose4`. This is the first run containing the reply-grouping production fix. Do not treat older f14d18 as validation of the fix.

Uncommitted important work remains:

- `backend/test/e2e/documents.spec.ts`: browser AI/review proofs, canonical F7.1 assertions, failure-time AI diagnostics (`f14-edit-document-run-state` attachment), no `.first()` Resolve workaround (strict locator restored).
- `backend/test/e2e/chat-worker-main.mjs`: scripted edit_document marker/gateway support.
- `backend/test/integration/f14-edit-document-approval.spec.ts`: direct validateProposal coverage; it PASSED as part of broad backend suite, so validation access hypothesis is unproven.
- `backend/test/e2e/brand-visual-documents.spec.ts` and `docs/references/F4.1-visual/index.json`: visual work incomplete; index additive-only and visual-planned passed earlier.
- `checkpoint-f14.md`.
- Untracked generated artifacts: `docs/references/F6-list-gate-2026-12-16.jsonl`, `docs/references/F7-perf-2026-12-16.jsonl`, `docs/references/F7.2-rls-gate-2026-12-16.jsonl`. They were produced by accidental broad tests. Do not commit unless intentionally required.

Critical AI approval debugging facts:

- Direct `editDocumentTool.validateProposal` passes in integration fixture. Do not assume validation failure.
- Browser symptom remains no operation dock and generic error. Next run will attach `f14-edit-document-run-state` with assistant status/operations/worker input shape if dock fails.
- Step executor refuses validation failures into next generation rather than terminal invalid; repeated same user prompt increments count and second generation would generic-answer, so the observed terminal error more likely indicates either marker/prompt mismatch, schema invalid terminal, a thrown validation error, or frontend/SSE/operation rendering failure. Use the attachment evidence, do not guess.
- `configureEditDocumentTool` is wired in `chat-runtime.providers.ts`; registry includes `editDocumentTool`; `chat` and `project-chat` profiles both include `editor.write`.

Immediate next steps:

1. Read f14d19 result. If pass, commit browser review proof separately or as part of coherent test slice. If fail, inspect new error context before edits.
2. Run AI approval compose proof with fresh project f14d20 using current diagnostic attachment. Inspect attachment in `test-results/...` before changing production.
3. Commit and push at least product fixes + passing proofs. Exact-head CI for currently pushed `2947608b` is already stale/red due semantics now fixed locally.
4. Finish visual chat captures/governance and capture lane; no baseline promotion.
5. Update acceptance matrix/checkpoint; run full verification.

## 2026-12-16 compose f14d19 result + third product fix

f14d19 result: comment thread portion now PASSED in real browser (create/reply/resolve/reopen advanced). New failure was clicking `Suggesting` left `aria-pressed=false`. Root cause proved: shell acquired a second lease when switching edit→suggesting; backend correctly refused duplicate self-lock and shell fell back to view. Not the same bug as replies.

New local commit (not pushed):

- `755e9be1 fix(f14): reuse editor lease across modes`
  - RED unit: second acquire rejects 409 and mode cannot become suggesting.
  - Fix: reuse live `lockRef.current` when switching modes.
  - GREEN: shell **12/12 PASS**, frontend typecheck PASS, focused eslint PASS.

Local unpushed commits now: `87c0db86`, `5d3e74c2`, `755e9be1`.

Next exact action: rerun review proof in fresh project `lexon-e2e-f14d20`. Then run AI proof `lexon-e2e-f14d21` and inspect `f14-edit-document-run-state` attachment if it fails. Push only after at least these proofs or make clear which remains failing.

## 2026-12-16 near-compaction state

`lexon-e2e-f14d20` review proof is currently building/running as direct background pid recorded in `/tmp/f14-review-d20.pid`; log `/tmp/f14-review-d20.log`. It contains commit `755e9be1` lease reuse. Do not start another compose until reading it.

Static AI approval clue (unproven): `latestPrompt` in `chat-worker-main.mjs` only returns user content when `content` is a string. Existing scripted markers have historically passed, so do not assume mismatch; the new failure attachment’s `workerInputShape` will settle whether `/workspace` composer sends string or array/object content. If shape is array/object, fix latestPrompt harness extraction. If string with correct length/marker, inspect operations/run state.

Nothing new pushed. Local commits unpushed: `87c0db86`, `5d3e74c2`, `755e9be1`.

## 2026-12-16 review proof GREEN

`lexon-e2e-f14d20` real compose result: `DOCX editor creates a selection comment and resolves a suggesting-mode revision` **PASSED 1/1 in 9.8s**. This validates both reply grouping and lease reuse in the real browser.

Next exact action: run AI approval proof in fresh project `lexon-e2e-f14d21` with the diagnostic attachment. Do not push until AI proof is diagnosed/fixed because `documents.spec.ts` still contains that red proof. Commit slicing must account for the fact that review proof, AI proof, F7 canonical assertions, and diagnostics share `backend/test/e2e/documents.spec.ts`.

## 2026-12-16 AI proof f14d21 RED with diagnostics

AI approval proof still RED at dock after 30s. Test artifacts are in `test-results/backend-test-e2e-documents-eeb43-or-decision-card-accepts-it-chat-browser/`; inspect attached `f14-edit-document-run-state` (may be in report/attachment files rather than error-context.md). Next step is read that attachment before any production edit.

## 2026-12-16 AI root-cause hypothesis strengthened — worker feature-gate wiring

Static evidence found while f14d22 builds: `chat-runtime.providers.ts` run-start wiring uses `composeFeatureAvailability([webresearch, skills, editor])`, but `backend/src/bootstrap/ai-worker-providers.ts` StepExecutor wiring constructs ONLY `createWebresearchAvailability`. Therefore `editor.write` is present at run creation but stripped on every worker step; `edit_document` can be treated as access-revoked before pausing. This matches the browser symptom better than validation: direct validateProposal passes. Treat as highly likely but still confirm with f14d22 artifact or a focused wiring test. Do not guess without a RED test.

Immediate next: (1) read f14d22 result/evidence; (2) write focused RED coverage proving ai-worker StepExecutor feature availability includes editor.write, preferably behavioral through production provider factory or a factored shared composition helper; (3) fix by composing webresearch+skills+editor exactly as API does; (4) rerun AI proof fresh project.

## 2026-12-16 AI evidence decisive / wiring RED in progress

f14d22 artifact written successfully at `test-results/backend-test-e2e-documents-eeb43-or-decision-card-accepts-it-chat-browser/f14-edit-document-run-state.json`: chat assistant `failed`, zero operations, worker input roles `[system,system,user]`, lastUser `{type:string,textLength:121}`. Live SQL independently showed run `f6765608-32bd-4274-9f1a-890535e51c04` = `failed / AI_INVALID_TOOL / model_iterations=1`, correct marker input text, zero persisted operations. Therefore prompt extraction is correct; failure occurs in pre-persist `prepareOperationProposals`, before validateProposal and before any dock. Given schema/input match, the plausible closed-world failure is missing `editor.write` capability. Static production wiring confirms ai-worker StepExecutor only constructs webresearch availability while API composes webresearch+skills+editor. This is the root-cause hypothesis to prove with `backend/test/integration/ai-worker-editor-availability.spec.ts`.

The new wiring test file exists and the command `pnpm test --project backend-integration -- backend/test/integration/ai-worker-editor-availability.spec.ts` is running in shell `0b4e7e`; inspect `/tmp/f14-worker-availability-red.log`. It may be slow because file-services provisions isolated infrastructure. Do not edit production until RED result is read unless already independently proven.

f14d22 is finished/torn down. No compose currently running.

## 2026-12-16 AI root cause fixed locally — compose proof running

RED verified: new `backend/test/unit/ai-worker-editor-availability.spec.ts` failed with `expected false to be true` for production ai-worker StepExecutor `editor.write` availability. This exactly matches f14d22 evidence (`AI_INVALID_TOOL`, zero persisted operations) because `prepareOperationProposals` returns null when a required capability is absent.

Fix applied locally in `backend/src/bootstrap/ai-worker-providers.ts`: StepExecutor now composes `createWebresearchAvailability`, `createSkillsAvailability`, and `createEditorAvailability`, matching API run-start availability. GREEN: focused unit test PASS; backend typecheck PASS; focused eslint PASS.

Fresh real-browser proof started in project `lexon-e2e-f14d23`; log `/tmp/f14-ai-d23.log`, pid `/tmp/f14-ai-d23.pid`. Do not use older evidence as final proof. Next: inspect f14d23. If dock appears and approval flow passes, run the F7.1 canonical browser proof and then decide/commit coherent slices. Dirty harness/test/docs files remain as before plus the production wiring fix and new unit test.

## 2026-12-16 f14d23 build status

The f14d23 compose proof is still in cold image build (LibreOffice/OCR layers), not yet in the browser test. No new failure evidence. While waiting, do not start parallel compose lanes. If context resets, first read `/tmp/f14-ai-d23.log`; then either diagnose test artifacts or, if it passes, commit the wiring fix plus evidence-test slice and continue remaining STOP(d) lanes.

## 2026-12-16 wiring fix committed / F7.1 proof running

Committed local `bb0069c1 fix(f14): preserve editor capability in ai worker` (unpushed). Exact AI approval proof passed in fresh `lexon-e2e-f14d23` before commit: 1/1 PASS 14.9s. This validates the root-cause fix end-to-end.

Now running F7.1 canonical-editor browser proof in `lexon-e2e-f14d24`, log `/tmp/f14-f71-d24.log`, pid `/tmp/f14-f71-d24.pid`; still in cold OCR/image build. Next: inspect this run; if green, commit browser-test slice (`backend/test/e2e/documents.spec.ts`, `chat-worker-main.mjs` as appropriate), then tackle visual capture/index/acceptance matrix and push. Do not commit generated gate jsonl artifacts accidentally.

## 2026-12-16 post-compaction resume / browser proofs committed / chat-card product gap

F7.1 canonical-editor compose proof `lexon-e2e-f14d24` PASSED 1/1 in 18.6s. Browser-proof slice committed locally as `6dbc046c test(f14): prove canonical document browser flows` after focused eslint PASS. Local unpushed commits now include product fixes `87c0db86`, `5d3e74c2`, `755e9be1`, worker fix `bb0069c1`, browser proofs `6dbc046c`; remote PR #356 head remains older `2947608b`.

Incidental generated gate jsonl files were moved out of repo to `/tmp/f14-incidental-gates/`; do not commit them.

Remaining dirty files: `backend/test/e2e/brand-visual-documents.spec.ts`, `docs/references/F4.1-visual/index.json`, `checkpoint-f14.md`.

Important visual-governance facts:

- Central index currently has exactly 40 pending F14 variants for 10 r30 states; `visual-planned` passed earlier.
- `docs/design/f14-prototype/README.md` says central-index registration was deferred and either a dedicated F14 visual set or central-prototype folding is required. The current branch has chosen central-index registration, but central F4.1 prototype does NOT know F14 states. Therefore `visual-capture-stack run ...` automatic compare against central prototype is not authoritative for F14. After capture, run comparison manually with `--prototype docs/design/f14-prototype/source/prototype.html`.
- No baselines may be promoted.

Newly discovered product gap (must fix before truthful chat visual capture): `chat-document-edit-card` is approved in r30 but production chat thread has no renderer for it. `DocumentEditDecisionCard` exists only in `frontend/src/components/chat/document-edit-card.tsx` and is used only by the DOCX editor rail. `ChatToolRow` has no edit_document card path. Backend `editDocumentTool.execute` returns only `{status:'pending_decision',editId,sourceVersionId,resultVersionId,revisionCount,sha256}` — no document/project/reason/revisionAnchor/runId metadata needed by a chat card. This is real missing Task 14/15 functionality, not just a visual fixture problem.

Recommended narrow implementation path (RED-first):

1. Backend integration/unit test: enrich `editDocumentTool.execute` result with bounded non-content metadata needed for the chat card: `documentId`, container metadata (`projectId` or library scope/kind), `reasonSummary`, `revisionAnchor`, `runId`, `createdAt` (and perhaps document display name if useful). Do not include find/replace/context text.
2. Frontend failing test around `ChatToolRow`/canonical operation hydration: completed edit_document operation renders `DocumentEditDecisionCard` in the chat thread, content-free, with Open/Accept/Reject actions; no raw generic JSON fields leak substitution content.
3. Implement chat card path in `ChatToolRow` using the enriched output. Decision POST can use existing project route `/api/projects/:projectId/documents/:documentId/editor/edits/:editId/decision` when projectId is present. Library containers need equivalent `/api/library/:scope/:kind/documents/:documentId/editor/edits/:editId/decision` route support; inspect existing library controller before deciding scope. If this becomes too broad, at minimum implement project-container path truthfully because F14 browser proof is project-based; do not fake library support.
4. Jump action should open the document editor route for project docs; if exact revision anchoring is not wired yet, use the existing `Open document at revision` callback semantics or implement a narrow navigation/card behavior according to existing tests/design. Do not silently claim full support.
5. Then implement chat visual capture fixtures using the real canonical operation hydration path (extend `chat-state-fixtures.ts` f5-like states), not mock DOM.

Immediate next: write backend/frontend RED tests for this missing chat-card lane. Do not start visual stack until the product gap is resolved or explicitly documented as impossible.

## 2026-12-16 chat-card product gap fixed locally

Committed `ba15669c feat(f14): render document edit cards in chat`.

RED evidence before implementation:

- backend integration failed because execute output lacked documentId/projectId/reasonSummary/revisionAnchor/runId/createdAt.
- frontend chat test failed because completed edit_document operation rendered no `[data-document-edit-card]`.

Implementation:

- `editDocumentTool.execute` now returns bounded non-content metadata (`documentId`, container metadata, reasonSummary, revisionAnchor, runId, createdAt); test asserts no find/replace content leaks.
- new `frontend/src/components/chat/document-edit-tool-card.tsx` reads that output, refreshes durable edit state through `/editor/edits`, renders `DocumentEditDecisionCard` in chat, navigates to the document, and POSTs real editor edit decisions.
- `ChatToolRow` routes completed edit_document output to this card instead of generic JSON-like rows.

Verified:

- focused frontend chat/card tests 20/20 PASS
- frontend typecheck PASS
- backend typecheck PASS
- focused eslint PASS
- backend integration `f14-edit-document-approval` PASS

Still dirty/uncommitted visual lane files: `backend/test/e2e/brand-visual-documents.spec.ts`, `docs/references/F4.1-visual/index.json`, `checkpoint-f14.md`.

Immediate next:

1. Implement chat visual capture states `chat-document-edit-approval` and `chat-document-edit-card` through canonical operation fixtures. For edit card fixture, output shape can mirror the new backend shape and intercept GET `/editor/edits` returning the same pending edit.
2. Validate/complete document visual capture spec.
3. Capture using visual stack in capture mode; authoritative comparison must use `--prototype docs/design/f14-prototype/source/prototype.html` because central F4.1 prototype lacks F14 states. Never promote baselines.
4. Commit visual slice separately; update acceptance matrix; push all commits; monitor exact-head CI.

## 2026-12-16 visual fixtures implemented but not yet capture-proven

After `ba15669c`, visual fixture implementation continued. Dirty/uncommitted:

- `backend/test/e2e/chat-state-fixtures.ts`: added deterministic `document-edit-approval` and `document-edit-card` f5-style canonical states, with bounded edit_document operation input and enriched non-content output.
- `backend/test/e2e/brand-visual-chat.spec.ts`: added captures for `chat-document-edit-approval` and `chat-document-edit-card`; card intercepts GET `/editor/edits` and asserts real `[data-document-edit-card]`.
- `backend/test/e2e/brand-visual-documents.spec.ts`: pre-existing uncommitted F14 editor/document capture implementation (readonly/editing/suggesting/locked/conflict/comments/ai-edits/versions-manage), still not browser-proven.
- `docs/references/F4.1-visual/index.json`: 40 pending F14 variants.

Verification so far after these edits: focused eslint PASS; backend typecheck PASS. No visual capture has run yet.

A background command was just started: `node scripts/visual-capture-stack.mjs up`, log `/tmp/f14-visual-stack-up.log`, pid file `/tmp/f14-visual-stack-up.pid`.

Immediate resume:

1. Check `/tmp/f14-visual-stack-up.log` and `node scripts/visual-capture-stack.mjs status`.
2. If up, run focused captures. Groups include `chat` and `documents`. Likely commands:
   - `node scripts/visual-capture-stack.mjs run chat --ids chat-document-edit-approval,chat-document-edit-card --linux` (inspect script exact `--ids` syntax first)
   - `node scripts/visual-capture-stack.mjs run documents --ids document-docx-editor-readonly,document-docx-editor-editing,document-docx-editor-suggesting,document-docx-editor-locked-by-other,document-docx-editor-conflict,document-docx-editor-comments,document-docx-editor-ai-edits,document-versions-manage --linux`
     Do not assume syntax; inspect `scripts/visual-capture-stack.mjs`.
3. Expect first failures; triage screenshots/logs, especially EigenPal editor readiness, strict fixture wire shape, comments/AI edits, mobile capture layout, and chat editor GET interception.
4. Automatic compare against central prototype is not authoritative. After capture, compare manually with `--prototype docs/design/f14-prototype/source/prototype.html`. Do not promote baselines.
5. Commit visual fixture/index slice only after captures are coherent. Then update F14 acceptance matrix and checkpoint, push all commits, monitor exact-head CI.

Remember incidental F6/F7 gate artifacts are outside repo in `/tmp/f14-incidental-gates/` and must not be committed.

Capture-stack syntax confirmed: `node scripts/visual-capture-stack.mjs run <group...> [--ids a,b] [--linux]`; `--ids` is a comma-separated argument and also controls the automatic compare subset. Groups include `chat` and `documents`. The `up` build was still in progress at `/tmp/f14-visual-stack-up.log`; `status` correctly failed before descriptor creation. Frontend production build had compiled successfully and TypeScript was running when last inspected.

## 2026-12-16 visual capture resume / stylesheet fixed and pushed

Current branch HEAD pushed to PR #356: `c2ca129d fix(f14): render accessible styled editor surface` (remote branch matches). This includes the EigenPal React stylesheet import, keyboard-focusable labelled review rail, and the boundary guard. Verification immediately before commit: boundary node tests 2/2 PASS; `docx-editor-shell` 12/12 PASS. Local production `next build` PASS. Docker visual frontend image rebuilt healthy before capture.

Visual governance is now the dedicated `F14-visual` set. Do not re-register F14 ids in the central F4.1 index. `scripts/test/f14-visual-index.spec.mjs` proves central exclusion and 40 dedicated pending variants. `captureBrandView(s)` accepts `visualSet`; local captures write `.cache/f14-visual/review`. Node visual suite passed 34/34 after this work.

First corrected capture proved the unstyled native file input is gone and the canonical EigenPal page renders. It also exposed a fixture defect: DOCDOCXREADY detail was still named `Akta Pendirian PT Sinar Abadi.docx`; fixture corrected to `Perjanjian Jual Beli Tanah.docx`, and editor fixture text now matches the r30 seven-paragraph Indonesian fixture. The early capture was deliberately stopped before becoming expensive.

A full replacement capture is running: pid `/tmp/f14-visual-run-f14.pid`, log `/tmp/f14-visual-run-f14.log`, command `node scripts/visual-capture-stack.mjs run documents chat --ids <10 f14 states> --linux`. It necessarily runs whole documents+chat specs because `--ids` narrows comparison only. Do not start a parallel capture. When finished, inspect failures/artifacts, then run authoritative comparison against `docs/design/f14-prototype/source/prototype.html` revision 30 in a Linux Playwright container; central-prototype compare output is not authoritative for F14.

Dirty visual lane files remain uncommitted: brand visual chat/documents/support, chat fixtures, DOCX fixture helper, visual-index specs, dedicated F14 visual index, checkpoint. Commit them only after capture evidence is coherent. No baselines promoted.

## 2026-12-16 final capture attempt / fixture and lock-state corrections

Diagnostic capture completed before the final run. It proved the chat fixtures end-to-end: both `chat-document-edit-*` states captured in all four variants inside the passing chat visual spec. It also produced all seven editor-state captures, but `document-versions-manage` failed because the fixture incorrectly made v1 current; the product correctly hid `Restore` for the current version. That was a fixture defect, not a product defect.

Product fidelity fix committed and pushed as `922c0030 feat(f14): expose editor lock recovery states`:

- viewer read-only r30 explanatory status banner;
- locked-by-other explanatory banner;
- owner force-release action wired to the real `/editor/lock/force-release` route.
  RED evidence: shell banner/action tests failed before implementation; documents API route test failed because `forceReleaseEditorLock` was undefined. GREEN: shell + documents API lanes 33/33 PASS; frontend typecheck PASS; focused eslint PASS.

Final-run fixture corrections now uncommitted:

- DOCDOCXREADY detail/display name is `Perjanjian Jual Beli Tanah.docx`.
- current version is v2 so v1 is truthfully restorable in `document-versions-manage`.
- editor DOCX bytes use `makeEditorPrototypeVisualDocx`, a valid rich OOXML fixture with centered/bold title, justified paragraphs, r30 Indonesian copy, and optional tracked insert/delete revisions for suggesting/AI-edit states; XML parse validation passed.
- comments capture selects only `menjamin dengan itikad baik` rather than Ctrl+A whole-document selection, then adds a reply thread.

Final capture is running as pid `/tmp/f14-visual-run-final.pid`, log `/tmp/f14-visual-run-final.log`. It includes pushed product HEAD `922c0030` because the visual stack rebuilds frontend from the working tree. Do not start another capture. Expected first triage points: EigenPal tolerance of direct OOXML formatting/revision markup, exact-selection comment pinning, versions actions menu, mobile axe/layout.

Reminder: `pnpm format:check` previously flagged only checkpoint formatting; checkpoint was prettier-written before this append. Visual lane files remain uncommitted until final capture evidence is coherent. No baselines promoted.

## 2026-12-16 document capture continuation / direct Linux runner

Additional product fidelity fix committed and pushed as `d7136478 feat(f14): support bulk revision decisions` after RED→GREEN shell proof:

- `useReview({ pairReplacements: true })` so replacement insert/delete pairs become coherent revision items;
- `Reject all` / `Accept all` controls call EigenPal's review decisions for every pending revision;
- focused shell lane 15/15 PASS, frontend typecheck PASS, focused eslint PASS.

The full frontend suite on prior product head passed 158 files / 1,427 tests; root lint passed 107/107; format check PASS. The final visual governance adapter `scripts/f14-visual-compare.mjs` was added RED→GREEN and smoke-compared `chat-document-edit-card` locally (4/4 over threshold as expected evidence, 0 missing).

Document final capture status:

1. Full scripted run rebuilt current images and captured readonly/editing/suggesting/locked-by-other/conflict (20 variants). It failed at comments because selection search assumed the phrase lived in one DOM text node; EigenPal may split text nodes.
2. The selection fixture now builds a cross-text-node range from concatenated editor text; backend typecheck and eslint PASS.
3. Because the compose images already contain product head `d7136478` and the change is host-side test code only, a direct Linux-browser capture is running without another image rebuild: pid `/tmp/f14-docs-direct-capture.pid`, log `/tmp/f14-docs-direct-capture.log`, Linux browser container `lexon-e2e-visual-linux-manual`. The prior 8 chat captures are preserved. Do not start a parallel capture.

Expected remaining triage: exact-selection comment pinning/reply, versions actions restore menu, AI edit card capture, mobile axe. After capture completes run Linux comparison with the dedicated script inside the Playwright container, mounting `.cache/f14-visual`; do not use the misleading central F4.1 compare output.

## 2026-12-16 exact-product focused compose proof green

The direct Linux-browser compose proof now passes all five focused F14 tests in one run (33.7s):

1. type/autosave/export/immutable save/version rename-restore-delete;
2. stale-save conflict branch;
3. another-editor lock read-only behavior;
4. AI approval → immutable version → editor decision acceptance;
5. selection comment/reply/resolve + suggesting-mode revision acceptance.

Two test-alignment defects were corrected, not product semantics: the lock assertion now targets the explanatory r30 banner because the compact pill also exists, and the approval assertion now expects the enriched document name rather than the retired generic “a document” copy. Backend typecheck and focused eslint pass after both edits.

The visual/test lane is committed and pushed as `f104ff20 test(f14): capture browser states against r30`; the small compose-test assertion fix is currently uncommitted and should be committed with the acceptance/checkpoint update, then pushed as the final exact head. Visual packet remains `.cache/f14-visual/PACKET.md`; 40/40 captures, 40/40 comparison sheets, 0 missing, all pending owner adjudication, no baselines promoted.

## 2026-12-16 jump-to-anchor correction and unresolved browser evidence

Self-review found `jumpToEdit` calling nonexistent optional EigenPal `scrollToBlock`. The adapter now uses documented `scrollToAnchor({ paraId })` plus `highlightAnchor`, RED→GREEN in the shell unit lane (15/15 PASS). A stricter real-browser `.docx-anchor-highlight` assertion failed both before and after the correction and was removed rather than silently weakening evidence. Frontend typecheck and focused eslint pass.

## 2026-12-16 jump-to-revision browser proof resolved

The stricter browser proof now passes. The product exposes accessible jump feedback, and the real compose AI approval proof clicks `Open document at revision` then observes `Revision target is in view.` within the canonical editor. Result: 1/1 PASS in 10.1s. This proves the backend-supplied `w14:paraId` resolves through EigenPal's documented `scrollToAnchor` path. The earlier `.docx-anchor-highlight` overlay assertion was not a reliable proof target; do not reintroduce it as the primary assertion. Shell lane after the feedback change: 15/15 PASS; frontend typecheck and focused eslint PASS. Commit and push this correction, then monitor exact-head CI.

## 2026-12-16 exact-head visual refresh and revision-activation correction

Two final product correctness fixes are committed and pushed as exact PR head `8c2ab33ca700deffb80f5f1daf2ad21e95f50eb8` (`fix(f14): align editor theme and revision activation`):

- EigenPal `colorMode` now follows Lexon's resolved next-themes theme instead of being hard-coded to the operating-system `system` mode.
- `jumpToEdit` no longer uses paragraph-only scrolling. It scans live EigenPal review items, matches the durable public OOXML revision tuple (`w:id`, author, date, part) as required by the F14 spec, and activates the resulting session-local review key through `useReview().setActive(..., { announce: true })`.

Verification before commit: focused RED failed, focused GREEN passed, full shell lane 15/15 PASS, frontend typecheck PASS, focused eslint PASS, and the real compose AI approval/revision-navigation proof passed 1/1 in 10.4s against the rebuilt frontend image.

Visual packet hygiene is resolved: the seven editor/version document-state captures (28 variants) were refreshed after exact product head `8c2ab33c`; chat captures were unchanged because the fixes affect only the canonical editor shell. `.cache/f14-visual/review` still has 40/40 captures. The authoritative r30 comparison was regenerated inside the pinned Linux Playwright container: 40/40 sheets, 0 missing, 40/40 over the strict 1.5% threshold. `.cache/f14-visual/PACKET.md` now names `8c2ab33c` and records exact-head adjudication causes. No baselines promoted.

The refreshed direct document capture again completed all F14 captures and then failed only at the pre-existing central F4.1 `document-preview-preparing` assumption; this remains a separate central-governance adjudication item.

Acceptance matrix was updated locally with the corrected evidence. Next: commit/push this acceptance/checkpoint documentation if appropriate, monitor exact-head CI for `8c2ab33c`, triage failures without weakening semantics, then present the packet for owner adjudication. STOP (d) remains unapproved.

## 2026-12-16 deep-link browser proof / CI triage

Deep-link gap fixed and browser-proven: chat `edit_document` cards now navigate to `/matters/:id/documents/:documentId?focusEdit=:editId`; the document route forwards `focusEditId`; the canonical shell waits for the durable edit row/review handler and activates the matching live EigenPal revision key. Real compose Linux Chromium proof passed 1/1 in 12.6s, including `focusEdit` URL and accessible `Revision target is in view.` confirmation. Commits: `c6e1baeb fix(f14): deep link chat edit cards to revisions`, `7f0ea99a test(f14): stream browser asset credential scans`.

Exact-head CI triage for superseded `75486264` produced two reproducible findings. (1) `unit-integration` eval failure is not model flakiness: the first editor real-eval generation is estimated at 19,442 tokens against the owner-fixed 18,650 ceiling, fails before any model request with `AI_BUDGET_EXCEEDED`, and local reproduction matches CI exactly. Component evidence: schemas 8,518 bytes (`ask_user` 2,969; `edit_document` 1,038), system instructions 4,787 bytes, plus seeded context. Isolating edit scenarios did not reduce the estimate. This is a pre-existing STOP (c) measurement/envelope defect requiring either semantic input reduction or owner re-adjudication; do not raise the ceiling unilaterally. (2) `compose-e2e (3/3)` central visual failure is the documented obsolete F4.1 DOCX-preview baseline (`document-docx-preview`, with `document-preview-preparing` also conceptually obsolete). This requires the already-listed owner adjudication; do not promote baselines or mark central states planned unilaterally. The topology `stdout maxBuffer` failure was a real test scalability defect exposed by the larger EigenPal bundle and is fixed RED→GREEN by streaming the exact credential scan; focused topology proof passed 1/1.

Library caveat: project-scope deep links are proven. Library edit cards still navigate to the library collection because the product has no library document editor route; do not claim library jump-to-canvas support.

Next: push these commits, monitor the new exact-head CI, and post/update reviewer evidence. STOP (d) remains blocked on owner adjudication of visual/governance and the eval input-envelope defect.

## 2026-12-16 eval input-envelope root fix

The editor real-eval failure is fixed without changing the owner-fixed 18,650 ceiling. Root cause: advertised JSON tool schemas carried transport-redundant draft `$schema` metadata and long UUID regexes duplicating the standard `format:"uuid"` signal. Server-side Zod validation is unchanged and remains the enforcement layer. RED proof: a new schema-transport unit test failed because `$schema` was present and UUID fields still carried `pattern`; the exact real-eval reproduced `AI_BUDGET_EXCEEDED` before model I/O. GREEN proof: focused schema unit test passes, surrounding chat-profile/document-retrieval unit lane 16/16 PASS, backend typecheck PASS, focused eslint PASS, and exact `evals/test/edit-document-real-eval.spec.ts` passes 1/1 locally. Commit: `15f8038f fix(f14): compact advertised tool schemas`; scoped follow-up `e545bc8f fix(f14): scope schema compaction to editor runs` ensures compaction applies only when `edit_document` is actually advertised, preserving the inactive pre-F14 schema transport envelope.

Remaining owner adjudication is now narrower: central F4.1 visual retirement/replacement and library-scope jump-to-canvas scope. Do not promote baselines or self-approve STOP (d).

## 2026-12-16 exact-head CI result `3a51e274`

Exact-head CI run `49780158663` completed for `3a51e27404c03b1e2f72ba107fac6243e00caa4b`: `changes`, `unit-integration`, `compose-e2e (1/3)`, `compose-e2e (2/3)`, and `merge-e2e` all PASS. The editor real-eval passes in CI, confirming the schema-transport fix. `compose-e2e (3/3)` fails only on the already documented obsolete central F4.1 `baseline/document-docx-preview-desktop-light.png`; the topology credential-scan regression did not recur. This remains owner visual-governance adjudication, not a code failure to hide or a baseline to promote unilaterally.

## 2026-12-16 schema compaction scope correction

Self-review found that the first schema fix compacted all advertised tool schemas even when `editor.write` was inactive, weakening the F11/F21 inactive-envelope byte-stability rule. RED proof: a new unit test failed because the inactive envelope no longer contained draft `$schema`/UUID-pattern transport bytes. Correction: schema compaction now applies only when `edit_document` is actually advertised. GREEN proof: chat-profile lane 8/8 PASS, backend typecheck PASS, focused eslint PASS, exact edit-document real eval 1/1 PASS, and memory real-eval 1/1 PASS (guarding the inactive base envelope). The old size-order assertion was replaced with a stronger semantic capability-count assertion because intentional compaction can make the editor-active envelope smaller despite the additional tool schema.

## 2026-12-17 library editor implementation checkpoint

Current exact head after `git push`: `c1ea1b12 feat(f14): expose editor document metadata` (confirm with `git log -1 --oneline`).

Completed in this increment:

- `EditorOpenResultSchema` now additively exposes `documentName`, `currentVersionNumber`, and `mediaType`.
- `EditorDraftsService.open` joins the current version and returns those fields for both project and library containers.
- RED-first integration assertions were added to `backend/test/integration/f14-editor-lock-draft.spec.ts` for project and library open responses.
- Focused integration proof passed: `library editor route uses the existing library container pattern`, 1 passed / 3 skipped in `f14-editor-lock-draft.spec.ts` (35.56s).
- Backend and frontend typecheck PASS; focused Prettier PASS.

Important design decision before continuing:

- Do NOT use `editor/export` as a byte-loading shortcut; export audit semantics are wrong.
- F7 requires `document.viewed.v1` first-view audit. Project editor currently gets bytes through the matter document content route, which performs that audit. Library has no equivalent generalized content/view lane.
- Therefore the correct next step is a real library authenticated canonical-byte endpoint plus container-aware first-view audit, not an unaudited shortcut.

Next implementation steps:

1. Write RED integration assertions in the library editor test for `GET /api/library/:scope/:kind/documents/:documentId/editor/content`:
   - 200 for owner with exact bytes and safe response headers
   - 404 for outsider/wrong container
   - no `active/` object key leakage
   - first-view audit behavior once audit generalization is implemented
2. Implement the service/controller endpoint by reusing the canonical encrypted object open logic, but factor it away from export audit semantics.
3. Generalize `document.viewed.v1` metadata in backend zod + SQL validator + `ops.document_record_first_view` to support library container metadata. This requires a new migration and chain-rename discipline; inspect `0164_document_editor_audit.sql` and `0062_document_first_view.sql` first.
4. Then wire frontend library editor route and change `documentPath` for library cards to `/library/:scope/:kind/documents/:documentId?focusEdit=:editId`.
5. Keep exact-head CI triage separate. Prior exact run for `7c0ba3e4` was still in progress when this implementation began.

Do not claim library jump-to-canvas is complete until a real compose browser proof opens the canonical editor from a library-scope chat edit card.

## 2026-12-16 exact-head CI adjudication evidence `ef24371f`

Exact-head CI run `49806139789` for `ef24371f42ee5b318dc83ea3a9a992d454737a63` completed. `changes`, `unit-integration`, `compose-e2e (1/3)`, `compose-e2e (2/3)`, and `merge-e2e` PASS. The earlier shard-2 `chat-recovery` timeout did not recur. Shard 3 initially failed before any test because the Microsoft apt repository returned 403 during `playwright install-deps`; rerunning only that failed job executed the suite. Result: 80 passed, 1 failed only on `baseline/document-docx-preview-desktop-light.png` with 24,661 differing pixels (2%). This is the already documented obsolete central F4.1 DOCX-preview baseline requiring owner adjudication. The editor wire fixture correction worked; no new product or test regression is indicated. PR comment: https://github.com/pahle/lexon-ai-v6/pull/356#issuecomment-7773256520.

STOP (d) remains unapproved. Do not promote visual baselines or weaken the central F4.1 lane unilaterally.

## 2026-12-16 owner STOP (d) approval and integration resume

Owner approved F14 STOP (d) in full for exact head `388ab87df268fa6371d24a439aa89ef970abe96b` after pixel inspection of the 40/40 Linux captures. Rulings: intentional product differences approved; persistent rail and mobile document-first order approved; obsolete central F4.1 ready-DOCX assumptions may be retired/updated; library version-management parity is follow-up scope.

Execution resumed. The 40 dedicated F14 captures are being promoted through `scripts/visual-promote-pending.mjs` into `docs/references/F14-visual` using the owner approval record. Next: finish central F4.1 retirement/update, run visual governance verification, commit/push, verify exact-head CI, merge PR #356 into `f14-docx-editor`, integrate `origin/main` if behind, and deliver STOP (e) for final merge authorization.

Continuation detail: visual promotion commit `675089e0` promoted all 40 approved dedicated F14 baselines. Focused governance tests passed 26/26. Central F4.1 retirement still pending. Use `docs/references/F4.1-visual/retirements.json` (currently absent); retirement validator requires version 1, status approved, replacementSlice F4.1, ownerApproval reference/date, and each image id/baselineSha256/reason/diff/checkedRegions/outsideApprovedRegions=0. Compare mode skips retired ids. Obsolete ids are at least `document-docx-preview-desktop-light`; inspect whether all viewport/theme variants of `document-docx-preview` and `document-preview-preparing` exist before writing the record. The owner explicitly authorized retirement/update of obsolete ready-DOCX assumptions.
