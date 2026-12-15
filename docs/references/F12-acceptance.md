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

## Document-processing reliability follow-ups

- PR #337 (`f12-document-retry-lease`) final exact head `1d9f2a6f`; merged into `f12-subagents` as `4ad56085dc7718c83b99238a8a95753dc37519d0`. Graceful retryable scan/DOC/image conversion failures now release only the token fence before rethrowing for BullMQ backoff, so the next attempt can reclaim immediately while `processing_claimed_at` remains crash/queue-loss evidence. Exact-head PR CI and integration-head CI were green, including all compose shards. Integration run `49390192431` passed unit/integration and compose shards 1–3 without retries.
- PR #339 (`f12-document-reconcile-converting`) final exact head `b11dec20255fef878768af7ce396fea69f25e0c1`; merged into `f12-subagents` as `96ecb13518112847f7c2ac137f1bc94df743812b`. Migration `0146_document_reconcile_converting` includes the F7.1 `converting` stage in `ops.document_reconcile_stuck_versions`; RED proof initially requeued only one of two stuck rows, and the real reconciliation proof then requeued both scanning and converting rows. Exact-head CI also exposed and fixed two test-only reliability defects: clone-first migration fixture ordering and non-deterministic personal-export fixture timestamps. Exact-head run `49402439555` passed unit/integration, compose shards 1–3, merge-e2e, and supply-chain checks without further retries.
- PR #340 (`f12-document-processing-heartbeat`) final exact head `796c2ab306f518906acb42de89f568749f0d2d49`; merged into `f12-subagents` as `b6d3a41a0c9992a1f3ba3d6aee985bc17f2330f6`. Claimed executions now renew `processing_claimed_at` through the pre-existing token-fenced heartbeat definer every 60 seconds while alive. RED proof initially observed no heartbeat; final local evidence was document-pipeline unit 15/15 and a real Postgres/S3 long-running execution proof 1/1. Exact-head PR CI was green without retries. Integration run `49400821564` initially hit two non-reproducing chat UI assertions unrelated to the PR's document-processing diff; after byte-identical-tree and changed-file triage, only those failed shard jobs were rerun and the same integration run completed green (unit/integration, compose shards 1–3, merge-e2e). The confirmed but separate live-stream parser omission for `data-workflow-applied` was isolated as follow-up UI reliability work, not evidence against these document-processing changes.
- PR #341 (`f12-chat-workflow-applied-stream`) final exact head `da54cb6df08070f866e09a2e5a3c2f0d6918e7cf`; merged into `f12-subagents` as `a8650edc6af50eda2169d4d755712cf8800a0758`. This separate pre-existing UI reliability fix passes live `data-workflow-applied` events through the non-snapshot chat stream parser. TDD evidence: the new regression initially emitted only `start`; after the one-case parser fix, the focused suite passed 3/3, neighboring stream suites passed 70/70, and the full frontend suite passed 149 files / 1368 tests. Exact-head PR CI passed unit/integration, all compose shards, merge-e2e, and supply-chain checks without retries.
- PR #343 (`f12-chat-citation-flake-evidence`) final exact head `0c3febccdddc5e85f236516635c18d89e04d320b`; merged into `f12-subagents` as `5bc6f5601243d42c5d842c485d9d4785a3c18855`. This is test-only diagnostic/regression evidence for the intermittent missing unverified-citation pill, not a claimed product fix. It preserves a real `search_documents` continuation proof over real Valkey streams using the browser worker's character-by-character citation-marker shape, and adds failure-only browser artifacts for durable citation rows, canonical tree content, terminal stream recovery, and live stream response capture/metadata. Controlled negative results eliminated continuation persistence, stream schema/encoding/XADD retention, marker fragmentation, natural-prompt counter reuse, canonical merge absence, and stripped-text position handling as deterministic root causes. Exact-head CI passed unit/integration, all compose shards, merge-e2e, and supply-chain checks; the first head exposed only a static harness-test call-shape coupling, which was corrected without weakening the navigation invariant.
- PR #346 (`f12-chat-citation-terminal-recovery`) final exact head `acaed589b5a74754b6869a69d266f4cedd791751`; merged into `f12-subagents` as `51ea40453b59495735f64e91a2511489fb5bfaf4`. This is also test-only regression/diagnostic evidence, not a claimed citation-flake product fix. It proves that a snapshot-mode `/api/runs/:runId/events` subscriber connected before execution receives an unverified citation in the refreshed terminal snapshot after the real `search_documents` continuation and terminal citation persistence commit. The controlled negative result eliminates pre-terminal snapshot subscriber recovery as a deterministic cause in that shape. The new proof passed locally twice and in CI; the first exact-head run failed only in unrelated timing-sensitive dispatcher/indicator tests, and the same-head failed-job rerun then passed unit-integration (24m20s) and compose shard 2 (21m2s), with compose shards 1/3, merge-e2e, and supply-chain checks green.
- PR #347 (`f12-chat-citation-midrun-checkpoint`) final exact head `68db1db69247ac04e66747334948bc082fae0a6c`; merged into `f12-subagents` as `506919d1206c4a8a71b623f1239b0b97c2ed79e8`. This is a narrow production stream-consistency fix, not proof of the original browser citation-flake root cause. A controlled integration reproduction first failed RED: a subscriber that connected while the continuation was paused after a stream-resumable checkpoint cursor had passed the live citation frame reached raw live `finish` without any citation snapshot part. `StreamHub` now keeps checkpoint-resumed subscribers in authoritative PostgreSQL terminal snapshot recovery instead of closing on that raw finish, including when the first reload hits a stale pre-terminal snapshot cache. Local evidence: focused citation recovery 2/2, isolated full `chat-sse` 21/21, `chat-sse-replay` 22/22, checkpoint-focused `ai-streams` 2/2, backend ESLint/typecheck/diff-check clean. Exact-head CI passed unit-integration, all compose shards, merge-e2e, supply-chain checks, and `chat-sse-load`; the SSE-load gate first failed in an admission/startup capacity predicate (`316/500`, before terminal streaming) and passed on the same-head failed-job rerun (9m51s).

- Final combined integration head `96ecb135` independent workflows: Supply chain, F4 search benchmark, and F6 list gate passed. Lexon integration run `49408263334` was accidentally cancelled once by the branch-ref concurrency lane when the PR340 failed-shard rerun was started, then rerun serially after PR340 completed; its final outcome is recorded here: SUCCESS at 23:22Z: unit/integration, compose shards 1–3, and merge-e2e all passed; visual assembly skipped.
- Post-reliability head `32b4ec6a998a45801ce0a4bcfd288b690e331c7b` contains PR #341 plus ledger-only evidence updates beyond `96ecb135`; the complete non-ledger delta is only `frontend/src/lib/chat-stream.ts` and `frontend/test/chat-citation-stream.spec.tsx`, with no dependency-manifest change. Exact-tree Lexon `workflow_dispatch` run `49420882215` passed unit/integration, compose shards 1–3, and merge-e2e; visual assembly skipped. This is exact-tree evidence, not normal integration-PR synchronization evidence. Normal `pull_request` checks were absent because PR #320 had become unmergeable after `main` advanced with F21; GitHub documents that `pull_request` workflows do not run while a pull request has a merge conflict. Supply-chain evidence on `30774983` remains relevant to dependency scanning because no dependency manifests changed afterward, and the backend-path-filtered F4/F6 gates had no backend delta in the PR #341/ledger-only tail. STOP (e) still owns merge-up/zero-behind-main, the F21 migration-collision recheck, and the exact final-head matrix.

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
