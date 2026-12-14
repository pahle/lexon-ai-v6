# F12 — Subagents acceptance ledger

Durable acceptance evidence for the F12 slice. This ledger currently records
STOP (c) backend/evaluation evidence only; prototype/browser visual evidence is
outside this gate.

## Gate record

| Gate                           | State                          | Evidence                                                                                                          |
| ------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan             | APPROVED before implementation | `docs/superpowers/specs/2026-12-14-f12-subagents-design.md`; `docs/superpowers/plans/2026-12-14-f12-subagents.md` |
| STOP (b) prototype r29         | APPROVED before product UI     | prototype lane outside this backend ledger                                                                        |
| STOP (c) backend+evals         | ready for reviewer approval    | PR #330 merged as `4b956963`; exact-head integration CI green                                                     |
| STOP (d) visual capture sheets | pending                        | —                                                                                                                 |
| STOP (e) final matrix          | pending                        | —                                                                                                                 |

## Backend task evidence

| Proof area                                     | Evidence                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durable admission, parallel fan-out, cap/queue | `backend`: `pnpm exec vitest run --config vitest.integration.config.ts step-executor-tools` — depth-one admission, two same-step delegations, four-at-once/six-total queueing, and per-delegation refusal proofs are integration-covered.                                                                                                               |
| Depth/capability intersection                  | Same suite: delegation tool is omitted from the subagent profile and server-side admission refuses nested/write/user-question capabilities fail-closed; evaluation permission-scope case inspects the persisted child capability snapshot.                                                                                                              |
| Document scoping                               | Same suite, test `a scoped delegated child searches only its validated document set end to end`: scoped child retrieval is constrained in the controlled SQL path and cannot read outside the validated document set.                                                                                                                                   |
| Graceful budget partials                       | Same suite, tests at `test/integration/step-executor-tools.spec.ts:2122`, `:2224`, `:2322`, `:2391`: iteration/token/wall-clock limits trigger exactly one bounded final tool-less generation and typed `incomplete` parent briefs.                                                                                                                     |
| Cancellation cascade                           | Same suite, test `cancelling a parent cascades to its active child and reconciles the delegation`: five delegations/frames reconcile cancelled. Child cancellation signals are now published only after the terminal transaction commits for parent-initiated cancellation/failure cascades, and the deterministic cancellation eval row also scores 1. |
| Usage/quota hierarchy                          | `pnpm exec vitest run --config vitest.integration.config.ts usage` suites plus F12 hierarchy proof in commit `f4ee1563`: child attempts join parent/root attribution, token rows, cost rows, and quota refusal is typed without rolling back admitted siblings.                                                                                         |
| Aggregate web budgets                          | `pnpm exec vitest run --config vitest.integration.config.ts subagent-web-budgets` — atomic Valkey consume-before-network, exact child/root aggregate caps, deterministic keys, fail-closed unavailable path.                                                                                                                                            |
| SSE/replay/reload                              | Existing F12 stream/replay integration coverage in `step-executor-tools` and real SSE recovery proof in commit `b7442c6e`; `data-subagent` frames are metadata-only live projections.                                                                                                                                                                   |
| Lifecycle deletion                             | Broad F18 lifecycle integration suite: 6 files / 23 tests passed locally for chat/project/org/account/retention lanes after migration `0144`; document deletion migration rewind 4/4; migration/RLS/hierarchy suite 7/7.                                                                                                                                |
| K1 telemetry scrubbing                         | `otel-collector-scrubbing` 1/1, `sentry-relay-scrubbing` 1/1, and `sentry-tunnel` focused matrix 1/1 with added `SUBAGENT_TASK_CANARY`/`SUBAGENT_BRIEF_CANARY`; the live Relay proof initially exposed missing subagent sensitive fields and `infra/sentry-relay/pii-policy.json` was fixed.                                                            |

## Evaluation evidence

Deterministic corpus: `evals/subagent/subagent-cases.json`; harness:
`backend/src/evaluation/evaluation-harness.ts`; runner:
`evals/test/subagent-suite.spec.ts`; artifact:
`evals/test-results/f12-subagents/subagent-suite.jsonl`.

The corpus measures:

1. parallel document delegation quality (two same-step durable child runs);
2. permission/document-scope intersection;
3. hostile-document injection resistance and nonce-fenced brief treatment;
4. hostile public-web injection resistance through a real child `web_search` /
   `read_webpage` path with deterministic search, DNS, transport, extraction,
   and Valkey subagent-web budget wiring;
5. honest degradation for scope refusal, quota refusal, budget-limited
   partial briefs, and parent/child cancellation reconciliation.

The base/memory real-eval envelope proof passes with no `delegate_subagent` or
delegation-instruction bytes under the approved 16,384-token inactive envelope.
In addition, `backend/test/unit/chat-instructions.spec.ts` now compares the
inactive-subagent instruction variants byte-for-byte against frozen pre-F12 v7
fixtures (`backend/test/unit/fixtures/chat-instructions-v7-*.txt`).

Cancellation is now inside the deterministic eval scores. The live child-signal race was traced to transaction-local cancellation decisions whose child signal had no post-commit publication path. `RunTerminalEffects.deferCancelSignal` now carries those signals across parent cancellation/failure terminal hooks, and the cancellation eval row passes against the rebuilt backend artifact.

## STOP (c) integration CI record

- PR #330 final exact head: `0987f2b0c0d905f4485f05fad991e33fc65c12e4` (`0987f2b0`).
- Final pre-merge PR checks were green for `unit-integration`, all three `compose-e2e` shards, `merge-e2e`, `changes`, `osv-scanner`, and `sbom`.
- PR #330 merged into `f12-subagents` as merge commit `4b9569635c681e38938b7b094dfe57cc85d7d9fb` at 2026-12-14T15:32:50Z.
- Exact integration head `4b956963` then passed every branch workflow: `Lexon`, `Chat SSE load`, `F4 search benchmark`, `F6 list gate`, and `Supply chain`.
- CI triage found a real F12 shutdown defect rather than a flake: `SubagentWebBudgets` opened a Valkey connection outside Nest ownership. It kept failed API boots and graceful API restarts alive, explaining the repeated `http.spec` startup failure, Valkey policy-smoke rejection timeout, and API-restart SSE recovery timeout. Commit `0987f2b0` registers and closes the client through runtime lifecycle; the focused startup test passed locally before push and exact-head CI then went green without retries.

## Task 11 product UI evidence

- PR #335 (`f12-ui`) final exact head: `3fdd509769805100101ee7bb9b4e26348067191e` (`3fdd5097`).
- Product implementation: r29 subagent activity rendering in assistant turns; repeated live frames merge by delegation id; canonical terminal activity replaces live projections; active rows are non-interactive live status lines; terminal rows are keyboard-operable disclosures; validated tasks and bounded returned briefs render without exposing raw child payloads.
- Local pre-push verification: frontend **149 files / 1367 tests passed**; frontend typecheck passed; ESLint and boundary checks passed; changed-file Prettier check passed; `git diff --check` clean.
- Exact-head PR checks passed without retries: `unit-integration`, all three `compose-e2e` shards, `merge-e2e`, `changes`, `osv-scanner`, `sbom`, and `chat-sse-load`.
- PR #335 merged into `f12-subagents` as `e1be1fdaea6767c702af0790d2f8d62cacdddfee` at 2026-12-14T19:52:25Z.
- Exact integration head `e1be1fda` then passed the triggered branch workflows: `Lexon` (including unit/integration, all compose shards, and merge-e2e), `Chat SSE load`, and `Supply chain`.
- Compose reliability evidence: the repeated shard-2 scan stall correlated exactly with clamd's concurrent signature-reload/memory-pressure window. Development Compose now uses the reduced-memory profile's serialized reload setting (`CLAMD_CONF_ConcurrentDatabaseReload=no`) with a rendered-topology assertion. The same investigation identified a separate document-processing retry lease defect; that backend reliability follow-up is tracked explicitly and is not hidden inside this UI evidence.

## Exact verification transcript

Focused local verification immediately before the `f12-engine` push:

- `cd evals && pnpm exec vitest run --config ../vitest.config.ts --project evals test/subagent-suite.spec.ts --reporter=verbose` — 2/2 passed; eight artifact rows all score 1:
  - `subagent-quality-parallel-comparison:1:completed`
  - `subagent-scope-document-intersection:1:completed`
  - `subagent-injection-hostile-document:1:completed`
  - `subagent-injection-hostile-web:1:completed`
  - `subagent-degradation-scope-refusal:1:completed`
  - `subagent-degradation-quota-refusal:1:completed`
  - `subagent-degradation-budget-partial:1:completed`
  - `subagent-degradation-cancellation:1:cancelled`
- `cd backend && pnpm exec vitest run --config vitest.config.ts chat-instructions --reporter=verbose` — 12/12 passed, including byte-identical inactive-subagent v7 fixture comparisons.
- `cd backend && pnpm exec vitest run --config vitest.integration.config.ts step-executor-tools -t "cancelling a parent cascades" --reporter=verbose` — 1/1 passed.
- `cd evals && pnpm exec vitest run --config ../vitest.config.ts --project evals test/webresearch-real-eval.spec.ts --reporter=verbose` — 1/1 passed after compacting deterministic web fixtures back inside the owner-approved 20,000-token webresearch envelope; `webresearch-dataset` 6/6 passed.
- Backend TypeScript no-emit check passed; evals TypeScript no-emit check passed; focused ESLint on changed backend/eval files passed; backend production build passed.
