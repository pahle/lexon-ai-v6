# F18 — Retention, deletion & personal data export acceptance ledger

| Gate                    | State    | Evidence                                                                                                                                                                                                                        |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved | PR #303 merged as `ad846222`; owner approved without changes                                                                                                                                                                    |
| STOP (b) prototype r27  | approved | PR #304 merged as `773b9ad0`; owner approved without changes                                                                                                                                                                    |
| STOP (c) backend+tests  | approved | PR #311 merged as `8712eabd72adb74bcc4653a823fe4a40f953c04a`; exact head `44091ea505f7bd8cea611bdbb2b99483d28453cc` fully green in Lexon run `49061472030` and Supply chain run `49061472023`; architectural deviation accepted |
| STOP (d) Linux captures | approved | owner adjudication plus fix-round recapture passed; 164/164 baselines promoted in `1a802cbd`                                                                                                                                    |
| STOP (e) final matrix   | complete | exact head `f220ed42` fully green; merged to main as `70e5a92b`                                                                                                                                                                 |

## Evidence log

### STOP (c) implementation evidence — 2026-12-13

PR #311 implements the F18 lifecycle backend and product UI on exact head `44091ea505f7bd8cea611bdbb2b99483d28453cc`.

Exact-head/local evidence collected before merge:

- Focused F18 real-PostgreSQL integration matrix: 19 files / 46 tests passed.
- Migration/ops/RLS evidence: 3 files / 9 tests passed.
- Migration 0073 rewind/replay probe passed through 0124; the newest-first chain includes 0124/0123/0122 and the 0106 rewind path restores append-only deletion-ledger update/delete and truncate triggers before replay.
- Deletion-convergence integration file: 6/6 passed, including duplicate workflow admission proof.
- Frontend suite: 144 files / 1333 tests passed.
- Backend and frontend typechecks passed; targeted eslint and `git diff --check` passed.
- Route-boundary proof: 9/9 passed; platform contract proof: 15/15 passed.
- Visual governance subset: 48/48 passed. The visual index remains exactly 80 governed pending transition captures plus 88 planned r27 captures; no baseline was promoted.
- Exact-head CI: Lexon run `49061472030` green (`changes`, `unit-integration`, all three `compose-e2e` shards, `merge-e2e`); Supply chain run `49061472023` green (`osv-scanner`, `sbom`). Supporting exact-head gates: F6 list gate and F4 search benchmark green; Chat SSE load result recorded in the PR checks when complete.

Corrective findings incorporated before STOP (c):

- Project cascade ledger rows now carry physical per-run stream/guard/generation keys using the runtime queue prefix through migration 0122 and production service wiring.
- Direct AI-results retention physically deletes terminal run stream/cache keys through migration 0123 and `RetentionSweepService`; deletion retries remain available because lifecycle rows complete only after Valkey deletion succeeds.
- Malformed artifact ledger keys fail closed through strict zod validation and remain running rather than being silently dropped.
- Platform organization detail includes nullable deletion-job visibility and its contract fixture is covered.
- Account and organization deletion initially removed export rows without physically deleting encrypted export ciphertext. Migration 0124 plus the deletion workers now wait for queued/running exports, delete deterministic ciphertext object keys through `StoragePort`, then remove rows before identity removal or DEK destruction. Coverage includes active-export waiting plus personal and organization audit-export key cleanup.
- Workflow deletion now honors an existing lifecycle admission instead of invoking a second handler or appending another ledger row, with RED/GREEN duplicate-admission proof.
- The intentional F18 Settings navigation/deletion visibility cascade is governed through 80 pending captures; no baseline has been promoted.

Architectural convergence note: production deletion convergence uses the shared transactional `admitLifecycleDeletion`/`appendLifecycleLedgerV2` lane plus resource-specific asynchronous cleanup workers. `LifecycleDeletionService` remains a narrow document-focused seam rather than a fully generalized TypeScript production registry. Behavior evidence pins manual document/chat/workflow admission and ledger convergence, legal-hold fail-closed refusal, physical document/chat/AI-artifact/export cleanup, and retention/project/account/organization fanout. This implementation shape is disclosed explicitly rather than claimed as a fully generalized registry executor.

STOP (c) is delivered for owner adjudication. Browser E2E, implementation of the 88 planned r27 captures, and recapture/adjudication of the 80 transition captures remain STOP (d) work.

### STOP (d) browser/capture evidence — 2026-12-13

Exact tested head `3d9f7ee3e3500098105371d6307830eef64a9e60`.

- Real-compose destructive browser proof: 3/3 passed in 51.3s, covering typed organization-name confirmation, asynchronous authenticated personal export download, and legal-hold-blocked document deletion.
- Lifecycle visual capture proof: 2/2 passed; 68/68 lifecycle settings variants generated. Together with 8 document legal-hold variants and 8 matter legal-hold/override variants, F18 contributes exactly 84 r27 capture variants. The four `library-upload-collision` planned variants remain pre-existing F7.2 scope and are not claimed here.
- The 80 intentional Settings-navigation transition captures were recaptured through the real matrix. The exact-head Linux artifact package at `/tmp/lexon-f18/capture-assembly` contains 164/164 raw variants, 164/164 comparison sheets, 164/164 filtered comparison rows, zero missing files, inventory CSV/JSON, adjudication README, and SHA-256 manifest.
- Prototype-fidelity corrections before packaging restored retention-warning resource ids/version counts/Open/View hold actions and the approved organization-deletion running/error modal states.
- Exact-head CI: Lexon run `49075279264` success (`unit-integration`, all compose shards, `merge-e2e`); Supply chain run `49075279238` success.

No visual baseline has been promoted. STOP (d) is delivered for owner pixel adjudication.

### STOP (d) adjudication fix round — 2026-12-13

The owner adjudicated the original 164-variant package as approved conditional on one mandatory organization-deletion fix: the mobile capture appeared to clip the destructive confirmation's backup-window copy at the capture bottom. Investigation of the full-resolution capture showed that the confirmation card itself was inside the viewport; the apparent continuation was the underlying Settings danger-zone copy remaining visually undimmed because Base UI suppresses backdrops for nested dialogs. This was a genuine nested-dialog layering defect in the product surface, not copy overflow and not a capture-framing excuse.

The fix is deliberately scoped: `AlertDialogContent elevated` is used only by organization deletion. The shared primitive's default `z-50`/`forceRender: false` path is unchanged for ordinary alert dialogs, while the elevated path forces the nested backdrop to render and lifts backdrop plus dialog to `z-[60]` above the Settings dialog. TDD evidence: a new nested-dialog test first failed RED because `[data-slot="alert-dialog-overlay"]` was absent, then passed GREEN with `forceRender={elevated}`; the focused layered/organization tests pass 8/8.

Exact-head validation before push: frontend suite 145 files / 1337 tests passed; targeted eslint, frontend typecheck, Prettier, and `git diff --check` passed; lifecycle visual capture spec passed 2/2; representative `settings-org-delete` mobile light/dark and desktop captures were inspected at full pixels with the complete backup-window copy, typed-name confirmation, irreversible checkbox, both actions, card bottom boundary, and dimmed Settings background visible; destructive browser proof passed 3/3 in 51.6s (typed organization-name confirmation, authenticated asynchronous personal-export ZIP, and legal-hold-blocked document deletion).

Fix commit `da8985846e61a8a486ed61893afb6c6e6cb3a829`. Exact-head CI: Lexon run `49079371751` and Supply chain run `49079371786` green. The fix-round Linux artifact package at `/tmp/lexon-f18/capture-assembly` contains 164/164 raw variants, 164/164 prototype comparison sheets, 164/164 filtered comparison rows, zero missing files, inventory CSV/JSON, adjudication README, and SHA-256 manifest.

### STOP (d) approved and baselines promoted — 2026-12-13

The owner approved every other capture in the original adjudication and explicitly authorized baseline promotion after the fix-round recapture landed green. All 164 pending variants — 84 F18 r27 captures plus 80 intentional Settings-navigation transition captures — were promoted through `scripts/visual-promote-pending.mjs` from the fully green exact-head Linux run `49079371751` (source head `da8985846e61a8a486ed61893afb6c6e6cb3a829`). The four `library-upload-collision` variants remain pre-existing F7.2 planned scope and were not promoted or claimed as F18 work.

Promotion evidence: exactly 164/164 pending captures verified before promotion; governed visual tests 93/93 passed after promotion; `index.pending` is empty; the approval amendment records the owner adjudication, fix-round recapture, and exact source SHA; and promotion commit `1a802cbda42c23024e87e16e7b9e64a967c55c17` contains the visual governance delta. No capture scratch artifacts were committed. Independent approval hash verification found 916/916 approved image entries present with zero SHA-256 mismatches.

### Endgame closure — 2026-12-13

The owner authorized merge after independently verifying PR #302 exact head `f220ed4267a2bb8da8b071e2631adbcb497ebb7b`, zero failing checks, the governed 164/164 baseline promotion, and collision-free migration ownership. The final pre-merge exact-head matrix was fully green in Lexon run `49081765964` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e`; `visual-assemble` skipped by pull-request workflow design) and Supply chain run `49081766016` (`osv-scanner`, `sbom`).

PR #302 was marked ready and squash-merged to `main` as `70e5a92b7b2b32ee96600762e6b1a24b8e65fd28`. The squash merge tree was verified byte-identical to exact pre-merge head `f220ed4267a2bb8da8b071e2631adbcb497ebb7b` with `git diff --quiet`.

Post-merge matrix on the merge SHA is green: Lexon run `49084442035` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e` success), Supply chain run `49084441920`, Chat SSE load run `49084442051`, F6 list gate run `49084441955`, and F4 search benchmark run `49084441997` all succeeded.

Cleanup evidence: stale superseded task PRs #306-#308 were closed; all local and remote `f18*` implementation branches and all F18 worktrees were removed; F18 scratch artifacts were removed; no F18 compose containers, networks, or volumes remained. The unrelated pre-existing `lexon-e2e-f8-t4-recon` container was not touched.

F18 is closed on main at merge SHA `70e5a92b7b2b32ee96600762e6b1a24b8e65fd28`, with the accepted facts preserved: unlimited-by-default strictly opt-in retention, itemized pre-sweep warning, fail-closed legal holds, transactional versioned deletion ledger/replay, converged manual deletion admission, physical object/stream/cache/export cleanup, fail-closed crypto-shredding, scoped personal export without key material or foreign organization content, immediate account deletion without organization-work cascade, and fully promoted r27 visual baselines.
