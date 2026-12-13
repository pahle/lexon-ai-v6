# F18 — Retention, deletion & personal data export acceptance ledger

| Gate                    | State     | Evidence                                                                                                                                                                                      |
| ----------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved  | PR #303 merged as `ad846222`; owner approved without changes                                                                                                                                  |
| STOP (b) prototype r27  | approved  | PR #304 merged as `773b9ad0`; owner approved without changes                                                                                                                                  |
| STOP (c) backend+tests  | delivered | PR #311 merged as `8712eabd72adb74bcc4653a823fe4a40f953c04a`; exact head `44091ea505f7bd8cea611bdbb2b99483d28453cc` fully green in Lexon run `49061472030` and Supply chain run `49061472023` |
| STOP (d) Linux captures | delivered | exact head `3d9f7ee3e3500098105371d6307830eef64a9e60`; Lexon run `49075279264` and Supply chain run `49075279238` green; 164/164 Linux pending variants assembled without baseline promotion  |
| STOP (e) final matrix   | pending   | integration PR remains open/draft                                                                                                                                                             |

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
