# F13 Tabular Review acceptance ledger

This ledger records exact-head evidence for the STOP sequence. Do not claim a gate without exact SHA, CI run/evidence links, and human adjudication where required.

## Gate record

| Gate                                | Status           | Exact head                                             | Evidence                                                                                                                                                                    | Adjudication                                                                                                         |
| ----------------------------------- | ---------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| STOP (a) — Spike S4 + spec/plan     | approved in full | `e60f3b137401c48c13be5c177384f0bd91d85dea`             | `docs/references/F13-s4-spike/`; `docs/superpowers/specs/2026-12-16-f13-tabular-review-design.md`; `docs/superpowers/plans/2026-12-16-f13-tabular-review.md`                | approved by product owner, 2026-12-16: https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7771732867         |
| STOP (b) — prototype r31            | approved in full | `03432785eba4437457f0120768c6e216e4b3fef5`             | prototype r31 in `docs/design/f4.1-prototype/`; 32 planned views in `docs/references/F4.1-visual/index.json`; render/structural validation completed locally                | approved by product owner, 2026-12-16: https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7771732867         |
| STOP (c) — backend/contracts/evals  | approved in full | `58caf93f5bcd174d6d3e25adafa29084c2d35849`             | exact-head Lexon run `50125374428` and Supply chain run `50125374539` green; live-provider calibration measurement run `50138191321` accepted by owner                      | approved by product owner, 2026-12-18: https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7827173801         |
| STOP (d) — E2E/accessibility/visual | approved in full | `d513077b74670c672ad41eab504c327fc376e191`             | exact-head Lexon run `50276897375` and Supply chain run `50276897618` green; 508/508 pending Linux captures verified; 32 F13 captures plus 476 shell recaptures adjudicated | approved in full by product owner, 2026-12-18: https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7839420834 |
| STOP (e) — baseline/final CI/merge  | in progress      | final promoted head evidence will be posted on PR #359 | governed promotion executed; final exact-head hosted matrix and zero-behind-`main` evidence are required before merge authorization                                         | not yet granted                                                                                                      |

## STOP (a) evidence summary

| Criterion                                       |                                    Result | Evidence                                                                                                       |
| ----------------------------------------------- | ----------------------------------------: | -------------------------------------------------------------------------------------------------------------- |
| 50×20 virtualized grid responsive               |                             pass in spike | `docs/references/F13-s4-spike/grid-metrics.json`: 112/1,000 cells rendered, p95 frame 16.8 ms, zero long tasks |
| Batch fairness does not starve interactive Chat |                             pass in spike | `docs/references/F13-s4-spike/queue-fairness-metrics.json`: per-org max 2 active, interactive probe p95 1.8 ms |
| Approximately 50 model calls                    |                             pass in spike | `docs/references/F13-s4-spike/cost-export-metrics.json`: exactly 50 calls for 50 rows × 20 columns             |
| Cost within ±20% of pre-run estimate            | pass only in deterministic emulator spike | same file: absolute error 6.7178%; live-provider calibration remains a STOP (c) blocker                        |
| XLSX correctness/formula safety feasibility     |                             pass in spike | same file: 51 rows, 1071 cells, zero formula elements, 200 neutralized sentinels                               |

## Known limitation requiring adjudication

The spike environment had no live provider credential. Cost accuracy was proven through a deterministic AI SDK `LanguageModelV4` emulator at the provider boundary, not through real provider-settled `usage_events`. The implementation plan makes live-provider calibration a blocking STOP (c) task. Reviewers must decide whether this limitation is acceptable for STOP (a).

## Exact-head CI evidence before adjudication

Full CI matrix for commit `2089db31e5b9b423f8d5e11ba818dd93bb9f67bb` completed green on 2026-12-16 after rerun of one flaky brand-visual axe shard. Final workflow run conclusion: success.

| Check             | Result                            | Evidence                                                                       |
| ----------------- | --------------------------------- | ------------------------------------------------------------------------------ |
| changes           | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153241735163 |
| unit-integration  | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153241681197 |
| compose-e2e (1/3) | success on rerun                  | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153241678119 |
| compose-e2e (2/3) | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153241679961 |
| compose-e2e (3/3) | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153241763110 |
| merge-e2e         | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153251687028 |
| osv-scanner       | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203592/job/153226814116 |
| sbom              | success                           | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203592/job/153226814512 |
| visual-assemble   | skipped (no visual baseline work) | https://github.com/pahle/lexon-ai-v6/actions/runs/49740203591/job/153251689057 |

The initial compose shard 1 attempt failed in pre-existing `brand-visual-workflows` axe capture (`document-title` in `workflows-catalog-empty-mobile-dark`) while shards 2/3, unit-integration, OSV, and SBOM were green. The failed shard was rerun without code changes and passed; no F13 files are implicated by the failure.

## STOP (b) r31 local prototype evidence before adjudication

This is design-artifact evidence only; it is not gate approval.

| Check                      | Result                                                                                                                                                                                                                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Eight r31 states drawn     | pass: list, cost estimate, running grid, cell drawer, manual/stale confirmation, chat panel, share dialog, export ready                                                                                                                                                                                              |
| Matrix realism             | pass: 50 data rows × 20 columns / 1,000 grid cells in each grid state                                                                                                                                                                                                                                                |
| Responsive coverage        | pass: all 32 desktop/mobile × light/dark variants rendered without runtime errors                                                                                                                                                                                                                                    |
| Layout structure           | pass: internal horizontal grid overflow; no page-level horizontal overflow; dialogs fit mobile width                                                                                                                                                                                                                 |
| Impeccable detector        | pass: zero diagnostics on changed files                                                                                                                                                                                                                                                                              |
| Scoped axe audit           | pass: zero violations across all 32 r31 variants when scoped to the rendered `.app` prototype surface after keyboard/accessible-name fixes                                                                                                                                                                           |
| Design-system coverage     | pass: LEX-DS-001 v3.7 proposal documents the tabular matrix pattern before product implementation                                                                                                                                                                                                                    |
| ARIA grid ownership        | pass: grid footer is outside the `role="grid"` ownership tree; selected cell state is programmatic                                                                                                                                                                                                                   |
| Mobile and keyboard polish | pass: focused scroll-region arrow/Page keys pan the grid; mobile selection stays visible; footer copy fits and the footer remains pinned to the scroll viewport during horizontal scrolling; manual-edit checkbox uses the Lexon treatment with its visible label and description as its accessible name/description |

No product capture PNGs were fabricated; all 32 product visual views remain `planned`.

## Exact-head evidence comments

Because every evidence commit changes the exact head, final gate evidence is posted on PR #359 rather than committed retroactively.

| Gate evidence                                                                                      | Exact head                                 | PR comment                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------- |
| STOP (a) final green CI                                                                            | `e60f3b137401c48c13be5c177384f0bd91d85dea` | https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7764104867 |
| STOP (b) first r31 packet green CI, later superseded by accessibility/design-system hardening      | `9403c86601110bbd098e8f28e7b7203c519f401b` | https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7766328239 |
| STOP (b) hardened r31 packet green CI, later superseded by pre-adjudication mobile/keyboard polish | `da71a7a2ccd7dd107d1dfaf3b2fcefee79fb6116` | https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7768314057 |
| STOP (b) polished r31 packet green CI, later superseded by the sticky-footer regression fix        | `bfb3ad639b43ed0425ed065dd816df54d0d9c851` | https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7769812070 |

The current STOP (b) review candidate is the branch head containing the accessibility, LEX-DS-001 v3.7, mobile/keyboard, manual-edit naming, and sticky-footer hardening; its exact-head CI evidence must be posted after that head is pushed and green.

## STOP (c) local implementation evidence — not gate approval

The following evidence was produced locally on the uncommitted STOP (c) worktree. It is not exact-head hosted CI evidence and must not be treated as STOP (c) approval.

| Area                                       | Local result                                                                                             | Evidence                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Tabular API/integration suite              | 29/29 pass                                                                                               | `/tmp/f13-full-stream-final.txt`                                                                            |
| Migration application                      | pass                                                                                                     | `/tmp/f13-migcheck-final-clean.txt` (`MIGRATION_OK`)                                                        |
| Lifecycle/audit regression slice           | 25/25 pass across 5 files                                                                                | `/tmp/f13-preexisting-lifecycle-hardened.txt`                                                               |
| Immediate relational lifecycle convergence | pass, including direct/account/organization hard-delete fanout                                           | `/tmp/f13-full-stream-final.txt`                                                                            |
| Crashed-export object capture              | red then green; deterministic export object keys are captured even when `object_key` was never committed | `/tmp/f13-crashed-export-red.txt`, `/tmp/f13-crashed-export-green.txt`                                      |
| Concurrent legal-hold race                 | red then green; post-lock capture rejects a concurrently committed hold with `LGLH1`                     | `/tmp/f13-hold-race-red.txt`, `/tmp/f13-hold-race-clean.txt`                                                |
| Post-cleanup stream publication            | red then green; deletion sentinel prevents late XADD recreation                                          | `/tmp/f13-stream-race-red2.txt`, `/tmp/f13-stream-race-green.txt`                                           |
| Ledger idempotency                         | red then green; duplicate capture no longer appends duplicate ledger rows                                | `/tmp/f13-ledger-idem-red.txt`, `/tmp/f13-ledger-idem-green.txt`                                            |
| Deterministic eval                         | 1/1 pass                                                                                                 | `/tmp/f13-tabular-eval-final-clean.txt`                                                                     |
| Backend lint/typecheck/build               | pass                                                                                                     | `/tmp/f13-backend-lint-stream.txt`, `/tmp/f13-backend-type-stream.txt`, `/tmp/f13-backend-build-stream.txt` |
| Eval typecheck                             | pass                                                                                                     | `/tmp/f13-evals-type-final2.txt`                                                                            |

STOP (c) remains incomplete: live-provider usage calibration requires an authorized OpenRouter credential, and exact-head hosted CI requires pushing the final commit. Document-version removal also lacks separate evidence because no independent product API currently exposes it; whole-document deletion fanout is covered.

## STOP (c) calibration and audit hardening update — 2026-12-17

| Evidence                                | Result                                                                        | Notes                                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Docker Hub mirror CI mitigation         | implemented; hosted setup step proven green at `58d4200d` before supersession | digest pins remain content authority; uncached old digests fall back to Docker Hub                                    |
| Calibration harness scripted validation | pass, 1/1                                                                     | `/tmp/f13-calibration-scripted.txt`; validates fixture/extraction/usage-event/evidence path without a paid call       |
| Calibration authorization boundary      | implemented                                                                   | exact-head SHA plus `AUTHORIZE-TABULAR-CALIBRATION` required; no implicit spend in ordinary real-eval dispatch        |
| Audit-count validator lockstep          | pass after RED/GREEN fix                                                      | fractional counts rejected; `/tmp/f13-audit-count-red.txt`, `/tmp/f13-audit-count-green.txt`, full migration spec 7/7 |
| Live-provider calibration               | still unexecuted                                                              | requires explicit owner/reviewer authorization and dispatch for exactly one paid request                              |
| Exact-head hosted CI                    | pending at the final evidence head                                            | do not treat superseded heads as final evidence                                                                       |

## STOP (c) corrective review update — 2026-12-17

This is implementation evidence only, not gate approval.

| Area                                   | Result                                                                                                         | Evidence                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Manual-edit-before-extraction race     | fixed; an edit that wins before the extraction snapshot now reconciles the run terminally without a model call | `/tmp/f13-manual-before-red.txt`, `/tmp/f13-manual-before-green.txt`                                     |
| Migration journal/registry governance  | fixed locally                                                                                                  | `/tmp/f13-migration-journal.txt`, `/tmp/f13-governance-unit.txt`                                         |
| AI/document worker import boundary     | fixed; document worker no longer imports AI infrastructure through the tabular barrel                          | `/tmp/f13-runtime-red.txt`, `/tmp/f13-runtime-green.txt`                                                 |
| Live extraction stream publication     | fixed; production AI worker now passes the review stream publisher into extraction                             | `/tmp/f13-stream-wiring-red.txt`, `/tmp/f13-stream-wiring-green.txt`                                     |
| Export terminal failure                | fixed; storage/generation failure settles `failed` rather than rolling back and leaving `running` forever      | `/tmp/f13-export-failure-red.txt`, `/tmp/f13-export-failure-green.txt`, `/tmp/f13-export-regression.txt` |
| Permit fairness coverage               | stabilized locally; invariant unchanged                                                                        | `/tmp/f13-aiq-stabilized.txt`                                                                            |
| Tabular integration                    | 31/31 fresh final local run                                                                                    | `/tmp/f13-final-tabular31.txt`                                                                           |
| Backend typecheck/lint/format boundary | green locally after fixes                                                                                      | `/tmp/f13-export-typecheck.txt`, `/tmp/f13-export-lint.txt`, `/tmp/f13-export-prettier.txt`              |

Unresolved adjudication items:

1. Exact-head hosted CI is still absent for the corrective head. The prior exact head `2a5bb1724a1939300ad89c14cb1e16bce6b6bf3d` failed in run `49916153800`; unit failures have been corrected locally, while two non-tabular compose browser/runtime timeouts require fresh rerun evidence rather than dismissal as flakes.
2. Live-provider calibration remains unexecuted. Run `49947561040` failed before test collection, so no paid request was consumed. The workflow now uses the root Vitest project invocation, but a fresh exact-head authorization and dispatch are mandatory.
3. SSE replay, stale-cursor invalidation, deletion fencing, extraction publication wiring, and focused admission-saturation/close-release coverage are now present (`/tmp/f13-stream-admission.txt`); reviewer adjudication is still required.
   Compose shard 2 forensic assessment (run `49916153800`): the two failures are most consistent with pre-existing chat stream/reconcile race classes rather than an F13 regression. The recovery trace shows the SSE connection opened before `release-prefix`, yet no frame/cursor was parsed while the canonical tree exposed the prefix — the documented subscription/canonical ordering race. The thread failure ends with branch picker `2 / 2` and `Answer complete` beside “The response could not be completed,” matching the documented terminal-tree-vs-active-stream race. F13 does not modify the frontend stream transport, run-events service, or ordinary-chat engine path; the queue slot default remains two and the tabular context is inactive for ordinary chat. This is not a final flake exoneration: exact-head CI must still rerun green or reproduce with fresh evidence.

Targeted local Compose reproductions on the corrective branch both passed once: the SIGKILL recovery proof passed in `/tmp/f13-local-recovery-e2e.txt`, and the edit/regenerate/branch-reload proof passed in `/tmp/f13-local-thread-e2e.txt`. These passes strengthen the pre-existing race assessment but do not disprove timing-sensitive flakes; exact-head CI remains mandatory.

Focused frontend root-cause evidence now reproduces and fixes one mechanism matching the hosted thread-race signature: an armed run whose stream errors before its first frame must keep polling while the tree lacks that run's assistant message, because such a tree predates the mutation commit. Red/green evidence: `/tmp/f13-wire-ack-reverted-red.txt`, `/tmp/f13-wire-ack-green.txt`; full frontend chat-runtime validation: 37/37 in `/tmp/f13-frontend-chat-runtime-full-final.txt`, with typecheck/lint in `/tmp/f13-frontend-typecheck.txt` and `/tmp/f13-frontend-lint.txt`. This is implementation evidence for one matching failure mechanism, not final flake exoneration and not evidence for the separate chat-recovery SSE cursor class.

After the frontend fix and compose-harness diagnostics were committed, broader affected-project validation also passed locally: the full chat-runtime-proof project passed 7/7 (`/tmp/f13-local-chat-runtime-proof-full.txt`), and the full chat-thread spec passed 6/6 (`/tmp/f13-local-chat-thread-full.txt`). These runs strengthen the local regression evidence but do not replace exact-head hosted CI.

For the separate chat-recovery cursor class, focused StreamHub coverage now rules out the simplest subscription-order explanations: a subscriber can adopt the first PostgreSQL checkpoint even when it connected before the first stream write, can survive an incompatible pre-checkpoint resync, and can adopt a delayed text checkpoint after the realistic initial `reset`/`start` pair. The full SSE replay integration file is 25/25 green (`/tmp/f13-chat-sse-replay-full-exact.txt`). Compose failure diagnostics now capture received frames, event request/response metadata, bounded Valkey entries, and PostgreSQL run/checkpoint `stream_resumable`/event-id pairing. Test-only worker publication instrumentation now also wraps `RunStreams.publishWithCursor` before Nest wiring, records bounded metadata-only status/duration/event-id samples (never event payloads), exposes them through `publication-stats`, and includes them in cursor-failure diagnostics without changing production deadlines or publication behavior. The pre-publication instrumented targeted recovery proofs passed 2/2 locally (`/tmp/f13-local-recovery-pgdiag-e2e.txt`), and a repeated targeted SIGKILL stress run passed 5/5 (`/tmp/f13-recovery-repeat5-e2e.txt`). After publication capture was added, the targeted SIGKILL proof passed 1/1 (`/tmp/f13-local-recovery-pubinst-e2e.txt`) and both recovery proofs passed 2/2 (`/tmp/f13-local-recovery-pubinst-e2e-both.txt`). The compose harness now applies the owner-adjudicated F4.5 test-only 2000 ms publication margin while production remains at 250 ms, and successful blob reports attach `stream-publication-diagnostics.json`; the focused proof passed 1/1 (`/tmp/f13-local-recovery-pubmargin-e2e.txt`) and both recovery proofs passed 2/2 (`/tmp/f13-local-recovery-pubmargin-both-e2e.txt`); the successful blob attachment showed the initial reset plus five further pre-SIGKILL publications written locally (6/6), worst observed duration 30.02 ms in that run. This evidence does **not** identify the hosted root cause. The next failing run can distinguish publication unavailability/deadline degradation from checkpoint-pairing loss and SSE/client cursor handling; the leading remaining hypothesis is intentional publication-deadline degradation under CI load, because canonical text can be checkpointed without a resumable stream cursor when cursor-capable publication becomes unavailable, but that remains unproven until a failing run emits the new diagnostics.

## STOP (c) exact-head merge CI corrective evidence — 2026-12-17

Exact-head run `50009654409` on `6f9e025c2e7fed582e2e09b1b9ab872d27c98191` completed with supply-chain/F4/F6 gates green, compose shards 1/3 and 3/3 green, merge-e2e green, compose shard 2/3 cancelled after the unit failure, and exactly three unit/integration failures. None was a product-code regression:

1. The merged deterministic eval fixture omitted the already-merged F14 `editor.write` capability while comparing against the canonical instruction envelope. The test-only capability fixture now includes `editor.write` while still omitting `tabular.read`.
2. Migration `0182_tabular_lifecycle.sql` replaced `ops.project_delete` using a copied pre-F14 object-key query, dropping editor working-draft and processing-quarantine keys. The project deletion path now uses `ops.document_deletion_object_keys`, the same canonical helper used by document deletion.
3. The queue permit failure was test cross-contamination: the preceding outbox-routing test intentionally enqueued three routing-proof jobs but never removed them, so the final configurable-slot consumer consumed a stale sequence-2 job. The routing test now removes exactly those three job ids after the dispatcher stops. Production permit behavior was not changed.

Fresh local validation:

| Evidence                                             | Result                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| Deterministic tabular eval                           | 1/1 pass, `/tmp/f13-eval-fixed-green.txt`                          |
| Editor matter-deletion lifecycle probe               | 1/1 targeted pass, `/tmp/f14-editor-fixed-green.txt`               |
| Full queue routing integration file after formatting | 19/19 pass, `/tmp/f13-aiq-final-green.txt`                         |
| Migration application                                | 1/1 pass, `/tmp/f13-migrations-final.txt`                          |
| Backend typecheck                                    | pass, `/tmp/f13-backend-typecheck-fixes.txt`                       |
| Backend lint/boundary checks                         | pass, 107/107 governance checks, `/tmp/f13-backend-lint-fixes.txt` |
| Evals typecheck                                      | pass, `/tmp/f13-evals-typecheck-fixes.txt`                         |

Calibration run `50011053064` on exact head `6f9e025c2e7fed582e2e09b1b9ab872d27c98191` did collect and execute the calibration test, consuming the single authorized live-provider attempt. The artifact `tabular-usage-calibration.json` records `outcome: failed` with no provider, generation id, token usage, or cost; the request failed before generation metadata existed. No second paid request was dispatched.

Offline provider-route diagnosis: the F3 owner-reviewed design pinned `openai/gpt-6-luna` to `azure/us` because that endpoint tag was observed on 2026-11-05. The current unauthenticated OpenRouter endpoint catalog for `openai/gpt-6-luna` exposes `openai/flex`, `google-vertex/global`, `amazon-bedrock/global`, `openai`, `azure`, and `openai/fast`; `azure/us` is absent. Because the structured caller correctly sends `only/order=['azure/us']` with fallback disabled, the fast pre-generation failure is consistent with upstream route drift rather than tabular extraction logic. Changing the pinned compliance route to plain `azure` is not implemented unilaterally; it requires owner review/reattestation. This is a STOP (c) adjudication item, not a silently resolved implementation detail.

## 2026-12-17 active-run lifecycle corrective evidence

Post-package review found real backend lifecycle defects on the green exact head `23e0622d...`: overlapping run start/retry was admitted with no exclusivity check; extraction-changing structural mutations (column question/schema update, column delete, row delete) proceeded mid-run; and review detail hardcoded `activeRunCount: 0` so status never reported `running`.

The brief/design are silent on overlap; conservative v1 semantics reject a second start or scoped retry with typed 409 while any run is `queued`/`running` (relaxing later is backward-compatible, restricting later is not). Extraction-changing structural mutations are likewise rejected mid-run with 409 and allowed after cancel/completion. `addRow`/`reorderRows` remain allowed: worker cell selection is `runId`-filtered, so cells of a newly added row (`run_id = null`) are never picked up by the active run, and reordering is cosmetic.

Implementation: review-row `FOR UPDATE` lock serializes admission inside the mutation transaction; `activeRunCount` gates start/retry/structural mutation; detail computes the real count.

| Area                                        | Result                                                                                                     | Evidence                                                                                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Overlapping run start / scoped retry        | fixed; typed 409 while active, admitted after settle                                                       | RED `/tmp/f13-active-run-red.txt`; GREEN `/tmp/f13-active-detail-green.txt`                                                        |
| Structural mutation mid-run                 | fixed; typed 409 while active, allowed after cancel                                                        | RED `/tmp/f13-active-structure-red.txt`; GREEN `/tmp/f13-active-detail-green.txt`                                                  |
| Detail `activeRunCount` hardcoded zero      | fixed; detail reports `running` during active run                                                          | RED `/tmp/f13-detail-active-red.txt`; GREEN `/tmp/f13-active-detail-green.txt`                                                     |
| Quota/manual-overwrite regressions          | green after isolating orthogonal behavior (cancel initial run first)                                       | `/tmp/f13-active-regression-targeted.txt` 2/2                                                                                      |
| Full tabular integration                    | **33/33 fresh final local run**                                                                            | `/tmp/f13-full-active-final.txt`                                                                                                   |
| Calibration preflight hardening (test-only) | zero-cost pinned-route catalog check before any paid spend; artifact records safe cellStatus/cellErrorCode | `/tmp/f13-preflight-unit-corrective.txt` 4/4; `/tmp/f13-calibration-scripted-final.txt` 1/1                                        |
| Backend typecheck/lint/format/boundary      | green                                                                                                      | `/tmp/f13-final-typecheck.txt`, `/tmp/f13-final-lint.txt` (107/107), `/tmp/f13-final-prettier.txt`, `/tmp/f13-final-diffcheck.txt` |

Unresolved adjudication items (unchanged in substance, now against the corrective head):

1. Fresh exact-head hosted CI on the corrective pushed head is mandatory; `23e0622d...` is superseded.
2. Live-provider calibration remains unexecuted-in-effect: the single authorized attempt on `6f9e025c...` failed pre-generation because owner-pinned `azure/us` is absent from the current OpenRouter endpoint catalog for `openai/gpt-6-luna`. The owner must either reattest/approve a replacement route (plain `azure` exists and is ZDR-listed) and authorize one new exact-head paid attempt, or adjudicate another calibration path. The harness now preflights the pinned route at zero cost before any spend. No paid request was or will be redispatched without fresh explicit authorization for the final pushed SHA.

## Owner adjudication — calibration route (2026-12-17, Option B)

Account confirmed STANDARD plan; in-region routing is Business/Enterprise-only.
Reattested posture: global-catalog ZDR route `azure` on `openrouter.ai`, ZDR +
fallback prohibition enforced, `region: "us"` claim removed as unverifiable on
this plan. Upgrade path documented: `us.openrouter.ai` + `azure/us` requires
OpenRouter Business/Enterprise in production. A second independent defect —
unbound `doGenerate` in the structured-output caller crashing before any
request — was found and fixed with real-provider capture coverage; it explains
the first calibration attempt failing before provider metadata existed.

## STOP (c)/(d) adjudication completion and STOP (e) promotion evidence — 2026-12-18

STOP (c) was approved in full on exact head `58caf93f5bcd174d6d3e25adafa29084c2d35849`. The owner accepted the live-provider measurement from calibration run `50138191321` (`outcome: succeeded`, `cellStatus: done`, 429 input tokens, 98 output tokens, measured cost `$0.0000919`) and ruled that no additional paid calibration rerun is required.

STOP (d) was approved in full on exact head `d513077b74670c672ad41eab504c327fc376e191`. Exact-head hosted evidence before adjudication:

| Evidence                               | Result                                                                                                                                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lexon exact-head matrix                | success: run `50276897375` (`changes`, `unit-integration`, compose shards 1-3, `merge-e2e`); `visual-assemble` skipped as expected for an ordinary PR run                                                   |
| Supply chain exact-head matrix         | success: run `50276897618` (`osv-scanner`, `sbom`)                                                                                                                                                          |
| Full browser journey and accessibility | pass: review creation, document/column setup, estimate/run/SSE, citation jump, manual-edit preservation/retry, embedded chat, sharing, export/download; WCAG 2.2 AA axe scans passed in the capture journey |
| Pending capture integrity              | pass: shard `pending.txt` claims exactly matched the 508-index pending set with no duplicates/gaps; `merge-e2e` verified 508/508 claimed capture files                                                      |
| Owner visual adjudication              | approved in full: all 32 F13 variants plus all 476 mechanical shell-navigation cascade variants; share-dialog backdrop difference explicitly accepted                                                       |

Governed promotion was then executed only after that approval. `scripts/visual-promote-pending.mjs` promoted 508 approved ids and cleared zero as clear-only. Validation before the promotion commit: all 508 selected shard captures were conflict-free; every promoted review/baseline pair was byte-identical and hash-matched `approval.json`; `index.pending` is empty; the complete approved F4.1 set validates 1056/1056 pixel-locked, non-planned images; script governance passed 586/586; focused r31 lifecycle guards passed 34/34; Prettier and `git diff --check` were clean. The promotion commit is `0bf50cebbcb855e3c8a85aa1dfed4ae2023011c4`; this acceptance-ledger commit necessarily supersedes it as the final STOP (e) candidate head. Final exact-head CI, zero-behind-`main` evidence, and merge authorization must therefore be recorded on PR #359 rather than retroactively committed here.
