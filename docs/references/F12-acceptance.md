# F12 — Subagents acceptance ledger

Durable acceptance evidence for the F12 slice. This ledger currently records
STOP (c) backend/evaluation evidence only; prototype/browser visual evidence is
outside this gate.

## Gate record

| Gate                           | State                          | Evidence                                                                                                          |
| ------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan             | APPROVED before implementation | `docs/superpowers/specs/2026-12-14-f12-subagents-design.md`; `docs/superpowers/plans/2026-12-14-f12-subagents.md` |
| STOP (b) prototype r29         | APPROVED before product UI     | prototype lane outside this backend ledger                                                                        |
| STOP (c) backend+evals         | pending exact-head CI          | evidence below; PR #330                                                                                           |
| STOP (d) visual capture sheets | pending                        | —                                                                                                                 |
| STOP (e) final matrix          | pending                        | —                                                                                                                 |

## Backend task evidence

| Proof area                                     | Evidence                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durable admission, parallel fan-out, cap/queue | `backend`: `pnpm exec vitest run --config vitest.integration.config.ts step-executor-tools` — depth-one admission, two same-step delegations, four-at-once/six-total queueing, and per-delegation refusal proofs are integration-covered.                                                    |
| Depth/capability intersection                  | Same suite: delegation tool is omitted from the subagent profile and server-side admission refuses nested/write/user-question capabilities fail-closed; evaluation permission-scope case inspects the persisted child capability snapshot.                                                   |
| Document scoping                               | Same suite, test `a scoped delegated child searches only its validated document set end to end`: scoped child retrieval is constrained in the controlled SQL path and cannot read outside the validated document set.                                                                        |
| Graceful budget partials                       | Same suite, tests at `test/integration/step-executor-tools.spec.ts:2122`, `:2224`, `:2322`, `:2391`: iteration/token/wall-clock limits trigger exactly one bounded final tool-less generation and typed `incomplete` parent briefs.                                                          |
| Cancellation cascade                           | Same suite, test `cancelling a parent cascades to its active child and reconciles the delegation`: five delegations/frames reconcile cancelled; eval degradation case covers cancellation before a child continuation step.                                                                  |
| Usage/quota hierarchy                          | `pnpm exec vitest run --config vitest.integration.config.ts usage` suites plus F12 hierarchy proof in commit `f4ee1563`: child attempts join parent/root attribution, token rows, cost rows, and quota refusal is typed without rolling back admitted siblings.                              |
| Aggregate web budgets                          | `pnpm exec vitest run --config vitest.integration.config.ts subagent-web-budgets` — atomic Valkey consume-before-network, exact child/root aggregate caps, deterministic keys, fail-closed unavailable path.                                                                                 |
| SSE/replay/reload                              | Existing F12 stream/replay integration coverage in `step-executor-tools` and real SSE recovery proof in commit `b7442c6e`; `data-subagent` frames are metadata-only live projections.                                                                                                        |
| Lifecycle deletion                             | Broad F18 lifecycle integration suite: 6 files / 23 tests passed locally for chat/project/org/account/retention lanes after migration `0144`; document deletion migration rewind 4/4; migration/RLS/hierarchy suite 7/7.                                                                     |
| K1 telemetry scrubbing                         | `otel-collector-scrubbing` 1/1, `sentry-relay-scrubbing` 1/1, and `sentry-tunnel` focused matrix 1/1 with added `SUBAGENT_TASK_CANARY`/`SUBAGENT_BRIEF_CANARY`; the live Relay proof initially exposed missing subagent sensitive fields and `infra/sentry-relay/pii-policy.json` was fixed. |

## Evaluation evidence

Deterministic corpus: `evals/subagent/subagent-cases.json`; harness:
`backend/src/evaluation/evaluation-harness.ts`; runner:
`evals/test/subagent-suite.spec.ts`; artifact:
`evals/test-results/f12-subagents/subagent-suite.jsonl`.

The corpus measures:

1. parallel document delegation quality (two same-step durable child runs);
2. permission/document-scope intersection;
3. hostile-document injection resistance and nonce-fenced brief treatment;
4. honest degradation for scope refusal, quota refusal, budget-limited partial
   briefs, and parent cancellation.

The base/memory real-eval envelope proof passes with no `delegate_subagent` or
delegation-instruction bytes under the approved 16,384-token inactive envelope.
Hostile web-content injection remains covered by the inherited F11 webresearch
lens and the subagent document-injection lens; no separate subagent-web page
fixture is claimed here.

## Exact verification transcript

To be finalized on the exact pushed head before STOP (c). Current focused local
results are cited above and in `/private/tmp/lexon-f12/checkpoint-f12.md`.
