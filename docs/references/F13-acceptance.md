# F13 Tabular Review acceptance ledger

This ledger records exact-head evidence for the STOP sequence. Do not claim a gate without exact SHA, CI run/evidence links, and human adjudication where required.

## Gate record

| Gate                                | Status         | Exact head       | Evidence                                                                                                                                                     | Adjudication    |
| ----------------------------------- | -------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| STOP (a) — Spike S4 + spec/plan     | pending review | TBD after commit | `docs/references/F13-s4-spike/`; `docs/superpowers/specs/2026-12-16-f13-tabular-review-design.md`; `docs/superpowers/plans/2026-12-16-f13-tabular-review.md` | not yet granted |
| STOP (b) — prototype r31            | not started    | —                | —                                                                                                                                                            | not yet granted |
| STOP (c) — backend/contracts/evals  | not started    | —                | —                                                                                                                                                            | not yet granted |
| STOP (d) — E2E/accessibility/visual | not started    | —                | —                                                                                                                                                            | not yet granted |
| STOP (e) — baseline/final CI/merge  | not started    | —                | —                                                                                                                                                            | not yet granted |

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
