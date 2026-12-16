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
