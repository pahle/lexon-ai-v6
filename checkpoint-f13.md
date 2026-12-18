# F13 checkpoint

Date: 2026-12-16  
Branch: `f13-tabular-review`  
Current phase: STOP (a) and STOP (b) approved in full; TDD backend/contracts/evals implementation toward STOP (c).

## Completed

- Read F13 brief, architecture seams, F12 design/plan/acceptance examples, migration coordination constraints, and design-system constraints.
- Installed exact aged pins `@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, and `exceljs@4.4.0` for spike/research.
- Produced reproducible content-free Spike S4 evidence under `docs/references/F13-s4-spike/`.
- Wrote STOP (a) design spec and TDD implementation plan.
- Initialized `docs/references/F13-acceptance.md`.
- STOP (a) exact head `e60f3b137401c48c13be5c177384f0bd91d85dea` is green and awaiting human adjudication in PR #359.
- Added prototype revision 31: eight F13 tabular-review states across desktop/mobile × light/dark, registered as 32 planned visual views. Rendered all 32 variants without runtime errors; structural checks confirm 1,000 cells/50 data rows, internal horizontal scrolling, and no page/dialog overflow.
- Scoped axe audit of all 32 r31 variants passes with zero violations after making the grid scroll region keyboard reachable and visibly focused, naming the scroll region, removing mismatched gridcell accessible names, exposing cell status/selection textually and programmatically, naming empty row-action table headers non-visually, and keeping the footer outside the ARIA grid ownership tree. Subsequent pre-adjudication inspection also added keyboard panning for the focused scroll region, kept the drawn selected cell visible on mobile, shortened the grid footer copy, kept the footer pinned to the scroll viewport during horizontal scrolling, and replaced the unstyled native manual-edit checkbox with the Lexon checkbox treatment and connected its visible label/description programmatically.
- Added the proposed LEX-DS-001 v3.7 tabular review matrix pattern so the new grid is not invented outside the design system; it remains subject to STOP (b) adjudication.

## Spike results

- Grid: pass — 112/1,000 cells rendered, p95 frame 16.8 ms, zero long tasks.
- Queue fairness: pass — per-org max 2 active batch jobs, interactive probe p95 1.8 ms.
- Calls/cost/export: pass — exactly 50 calls, emulator cost error 6.7178%, streaming XLSX correct/formula-safe.

## Important caveats

- No live provider credential was available; cost evidence uses a deterministic provider-boundary emulator. Live calibration is mandatory at STOP (c), and reviewers must adjudicate whether emulator evidence is sufficient for STOP (a).
- TanStack Table `/docs/introduction` from the brief returned 404; current v9 entry points are `/docs/overview` and `/docs/framework/react/quick-start`.
- AI SDK 7.0.159 rejects system messages inside `messages`; use `instructions`.
- BullMQ priority is intra-queue only. Fairness requires separate lanes plus application-level per-org Valkey permits.
- ExcelJS is pinned but unmaintained; it must remain document-worker-only. Its vulnerable transitive `unzipper`/`uuid` resolutions are pinned inside the ExcelJS closure to fixed aged versions through pnpm overrides.

## Next action

STOP (a) and STOP (b) are approved in full; owner adjudication is recorded in PR comment https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7771732867. Tasks 1–4 are complete and pushed through exact head `f67153ec0b4c33df853da1b46a757010668ffd38`. Task 5 run estimation, quota admission, and enqueueing is complete at implementation commit `c17a09f8` (checkpoint commit follows immediately). Verification: tabular API integration 4/4 (the first three passed in the full-file run and the run-admission test passed after correcting only the numeric-string assertion), migration/access integration 10/10, shared contracts 5/5, estimator/job-envelope/job-id unit tests 21/21, backend typecheck passed, backend lint/boundary checks passed including 107 governance checks. Implementation notes: estimate versions fingerprint rows/document versions/sizes, column output/questions/models, grouping, and overwrite mode; run creation validates capability, nonzero target count, estimate version, and `assertRunAdmission` before inserting the run, marking target cells, and appending ids-only `tabular.extract.v1` outbox rows on `ai-batch` priority 8. Deterministic UUIDv5 row job ids come from `tabularExtractionJobId(runId,rowId)`. PostgreSQL numeric values strip trailing zeroes, so tests compare numeric semantic strings rather than fixed-width formatting. Task 6 is in progress at implementation commit `148110580ca475fe8e0b16e7d201fcdd2643d96e` (checkpoint commit follows). Completed and verified: cancellation endpoint settles pending/running target cells to terminal cancelled, is idempotent for already-cancelled runs, and cancelled cells are retryable in later estimates/runs; cancelled queued extraction deliveries return done twice with no cell writes through the new worker generation fence; per-org Valkey permit slots are configurable (`AI_BATCH_ORG_PERMIT_SLOTS`, default 2, bounds 1–10), `StepPermitManager` honors the configured slot count, `QueueConsumer` passes it into permit acquisition, and production ai-worker wiring uses `config.ai.batchOrgPermitSlots`. Verification: tabular API full file was 5/5 before the worker test was added; cancellation and cancelled-worker targeted tests pass; queue permit configuration targeted tests pass; estimator/ai-config unit tests 24/24; backend typecheck and lint/boundary checks pass. Important state: `TabularExtractionWorker` is intentionally only a cancellation/generation fence so far and throws `Tabular extraction unavailable` for active uncancelled work; it is NOT yet registered in `RuntimeLifecycle`, so no production extraction execution exists. Do not treat Task 6 as complete. Next concrete steps: (1) implement active extraction enough to test cooperative cancellation of an in-flight model call, using TDD; (2) register `tabular.extract.v1` as durable-step in runtime lifecycle only once active execution is safe; (3) prove saturated two-org permit behavior/no interactive starvation/no permit leak for the registered tabular job; (4) prove same-job idempotency/one logical usage settlement; (5) then proceed to Task 7 structured extraction details. Existing `QueueConsumer` durable-step execution already supplies AbortSignal, permit renewal/release fencing, and delayed re-entry; reuse it. Migrations live in `backend/drizzle`; owned range remains `0180–0199`. Product frontend implementation remains out of scope until STOP (c).

## 2026-12-16 Task 6/7 continuation

Pushed through `cb97d7a9e959f335842cba41e62bbc09fa55bb05`: active in-flight extraction cancellation is now cooperative (worker polls the database, propagates an AbortSignal, and treats superseded/cancelled deliveries as idempotently done), and the nonce-fenced structured-output prompt planner is implemented with AI SDK 7 `generateText`/`Output.object` scripted-model proof. Uncommitted worktree changes now add the first `TabularStructuredRowExtractor` green integration slice: one real tenant row job writes a typed done cell, citations, per-cell usage/cost, actual run usage, and completed run status. Verified targeted integration test passes; backend typecheck and prompt unit tests pass. Important incomplete caveats: extraction is still not registered in RuntimeLifecycle; retrieval fallback currently uses bounded ordered context rather than true F8 hybrid retrieval; malformed/per-cell isolation, provider retry mapping, exhaustive idempotency, permit saturation, and production GenerateText caller wiring remain RED/pending. Do not treat Tasks 6 or 7 complete.

## 2026-12-16 structured extraction/runtime continuation

Local implementation commits now cover malformed/missing-cell isolation, the AI-owned `generateText` structured caller with exact usage/cost capture and OpenRouter route/ZDR/no-fallback/data-denial controls, true F8 retrieval fallback for oversize documents, retry-exhaustion settlement, and AI-worker durable-step registration. Verification evidence: caller unit tests 3/3; oversize retrieval targeted integration test passed; retry-exhaustion targeted integration test passed; AI-worker runtime composition targeted test passed; backend typecheck passed; backend lint/boundary checks passed including 107 governance checks. Worker registration is now present, but Tasks 6 and 7 are still not complete: saturated multi-org end-to-end permit proof, same-job multi-row idempotency proof, broader provider-failure mapping, F8 citation verification, usage-event settlement, and evals remain open.

## 2026-12-16 Tasks 6-8 completion

Tasks 6, 7, and 8 are complete per the executing-plans ledger. Local head `a4104567a654b5d2faa0136c696d6955d6a21af6`. Evidence this continuation: cancellation 3/3, saturated two-org per-org permit/`tabular.extract.v1` durable-step proofs 3/3, duplicate-delivery usage-settlement proofs 4/4, extraction unit suites 14/14, provider failure-mapping integration proofs 2/2, full tabular API integration file 15/15, backend typecheck pass, lint/boundary 107/107. Task 8 added F8 server-side verification of every extraction citation inside the write transaction: failed quotes/missing chunks/uncorroborated page-paragraph claims persist unverified, low-confidence OCR degrades to low_confidence, cell state aggregates worst-of-citations, and verification reads are serialized per pg client. Next: Task 9 cell state/manual edit/stale retry semantics (no manual-edit or cell-retry endpoints exist yet), then Tasks 10-16. Not yet pushed past `8b3c1c29`; push pending with this checkpoint update.

## 2026-12-16 Task 9 completion

Task 9 complete per ledger at `44c9c4a018983de663f91dfc25d41f90834ff5c6`: manual cell edit endpoint (typed validation vs column type/options, optimistic content version, manual actor/timestamp per `tabular_cells_manual_shape`), system status transitions no longer bump content version, manual edit mid-extraction wins the write race while runs still reconcile terminally (reconcile unconditional, usage settled only on real transitions), overwrite confirmation re-targets manual done cells (estimator + markCellsForRun semantics aligned: manual+overwrite any non-running status; non-manual done never re-extracts), scoped `POST /cells/retry` starts atomic server-side runs without estimate handshake. Verification: full tabular API integration file 18/18, estimator+plan units 11/11, typecheck pass, lint/boundary 107/107. Detail DTO has NO runs array — query run status from DB in tests. Next: Task 10 review SSE streaming (`review:{id}` stream via StreamHub; study chat/run-events.controller.ts + run-events.service.ts + infrastructure/queue/stream-hub.ts and run-streams.ts; F12 admission/semaphore/replay/snapshot recovery pattern; events carry IDs/statuses/counters/versions only, never K1).

## 2026-12-16 Task 10 completion

Task 10 SSE streaming implemented and verified at `7db7c21b`: full integration file 19/19, lint/boundary 107/107, typecheck pass. Key facts: shared contracts ALREADY defined stream event types in Task 1 (`run_status`/`cell_status`/`cell_error`/`export_status`/`snapshot_invalidated` with occurredAt, no version literal field) — do not duplicate. Design semantics: stream carries invalidation/status signals only; clients reconcile snapshots via REST. Implementation: `tabular-review-streams.ts` has ReviewStreamPublisher (best-effort XADD MAXLEN ~512, key `{prefix}:tabular-review:{reviewId}:events`) and TabularReviewEventsService (bounded semaphore admission default 100, heartbeat 15s, XRANGE replay when cursor exists, snapshot_invalidated reason cursor-gap otherwise, uniform read authorization first). `SseStreamReader` is fully generic (multi-key XREAD) — reuse it; `StreamHub` is chat-coupled and NOT reused. Publisher wired into service manual edit/run lifecycle and extractor writeGroup (reads back settled cells for accurate versions). boot() test harness now returns origin. SATURATION + shutdown/reconnect proofs are thin (semaphore unit-level only, no explicit test) — flag as residual gap for STOP (c) evidence. Next: Task 11 tabular_chat run profile/context provider — read chat-profiles.ts/run-contracts.ts extension points and the inactive 16384-token envelope eval harness first.

## 2026-12-16 Task 11 start breadcrumbs

Pushed through `153b9a895480a08d21fb10b62a4ff1b626984ad8` (Tasks 1-10 complete per ledger in `.superpowers/sdd/2026-12-16-f13-tabular-review/progress.md`). Task 11 research facts: RunProfile contract in `backend/src/modules/chat/run-contracts.ts` (line 55 contextBudgets, line 68 ContextProvider interface, line 239 profile contexts array). Profiles live in `chat-profiles.ts` — chat + project-chat pattern: identical engine, registry selects by contextBudgets, zero feature branches in core engine. `tabular_chat` must follow: same MODEL openai/gpt-6-luna, add `tabular` context entry + `tabular.read` capability, provider emits bounded nonce-fenced table summary + citation retrieval access only for authorized review IDs (matter/share/ethical-wall via TabularReviewAccessService). Inactive-envelope regression harness: `evals/src/real-evals.ts` + `evals/test/real-eval-budget.spec.ts` — when `tabular.read` capability inactive the 16384-token envelope must stay byte-exact (zero bytes added). RunRegistry in run-registry.ts; PRODUCTION_CHAT_PROFILES in chat-profiles.ts and PRODUCTION_ENGINE_REGISTRATIONS. Plan steps: (1) RED registration test proving no F13 conditionals in core engine, (2) implement profile+provider, (3) RED authorization tests matter/share/wall/document, (4) implement access enforcement, (5) RED bounded context tests byte/token cap nonce-fencing deterministic ordering citation retrieval, (6) implement, (7) RED byte-exact inactive envelope regression, (8) fix registration for zero-byte inactive mode, (9) verify+commit. Then Task 12 XLSX export: ExcelJS streaming worker in document-worker boundary only, static boundary test first (`tabular-review-module.spec.ts` already proves ExcelJS absent from API module — extend pattern), formula sentinel neutralization, encrypted object storage + expiry + download audit. Tasks 13-16 follow plan.

## 2026-12-16 Tasks 11-12 complete (pushed acf059e9 + boundary fix)

- Task 11 (tabular-chat run profile/context provider) COMPLETE: frozen
  `tabular-chat` profile registered data-only through contextBudgets/
  capabilities; static test proves zero `tabular` strings in step-executor/
  coordinator/run-service/run-registry; byte-exact inactive envelope proven
  (composeInstructionsForCapabilities output identical for non-tabular
  capability sets); TabularContextProvider resolves reviews through
  tabular_review_chats, enforces the central access service, and emits zero
  pieces when tabular.read was ineffective at run start (envelope gate same
  as skills). Integration matrix green: capable/incapable/revoked/unlinked.
- Task 12 (XLSX export in document-worker only) COMPLETE: boundary scan test
  proves ExcelJS imports exist only inside modules/tabular-review/export/;
  streaming writer with row/worksheet/workbook commits; formula sentinel
  neutralization verified through real xlsx round-trips with zero <f>
  elements; row/cell/byte bounds; Matrix/Overview shape; LXONDOC1 encrypted
  object round-trip under org DEK; lifecycle integration green including
  outsider 404s; document-worker registration as cleanup-work on
  tabular.export.v1.
- RLS footgun recorded: tenant sessions without userId evaluate access as
  'none' — workers must pass full job.ctx (orgId+userId) to withTenant.
- Encrypted-object footgun recorded: objectId hex-decodes as a UUID; use the
  export UUID directly, never a prefixed string.

## Honest remaining state (Tasks 13-16 NOT complete)

- Task 13 (F17 usage/quota settlement/audit completeness): usage settlement
  machinery exists from Tasks 5-7 but the calibration comparison, exact-one-
  outcome proofs, and audit K1-scan tests are NOT written.
- Task 14 (F18 lifecycle convergence): zero-orphan deletion/retention/legal-
  hold proofs NOT written; export object cleanup lane NOT implemented.
- Task 15 (deterministic/hostile-input evals): NOT started.
- Task 16 (STOP c gate): NOT started; live-provider calibration still missing
  (no credential in this environment).

## 2026-12-17 Tasks 13-15 implementation checkpoint (STOP c still blocked)

Task 14 lifecycle convergence is implemented and locally evidenced; Tasks 13 and 15 have substantial deterministic evidence but STOP (c) is not complete because live-provider calibration and exact-head hosted CI remain unavailable locally.

Implemented/evidenced in the uncommitted worktree:

- Migration `0182_tabular_lifecycle.sql`: tabular lifecycle capture/admission, legal-hold enforcement including matter ancestry, document/matter/account/org/retention fanout, owner-only share-list definer, activity-aware retention eligibility, export object and stream-key capture, idempotent deletion-work admission, and idempotent ledger append (ledger row only when the work-row insert wins).
- `TabularLifecycleCleanupService` plus `TabularLifecycleLane`: service-lane converger deletes captured export bytes and Valkey stream keys idempotently, atomically fences deleted stream keys against late publication, and completes work. Direct/account/organization deletion now hard-deletes tabular relational rows immediately after capture; document/project/retention fanout converges through their cascades. Wired into document reconciliation with Valkey URL.
- Document/folder deletion invokes `ops.tabular_reviews_delete_for_document`; direct review deletion invokes the lifecycle definer and maps `LGLH1` to typed 409.
- Share list/grant/update/revoke backend endpoints are implemented for standalone reviews with owner/manageShares enforcement and ids-only audit metadata.
- Usage accounting now records positive estimated/reserved input tokens using the shared estimator and settles through `UsageEventRepository.settle` exact-one/conflict semantics.
- Deterministic eval coverage now includes typed extraction, pure citation verification (source accepted/fabricated rejected), hostile instruction fencing, row isolation, splitting, stale/manual targeting, inactive byte-exact envelope, and content-free result schemas.
- Upgrade-test rewind chain now covers 0180/0181/0182 so older migration rewind/replay tests remain valid.

Local evidence:

- Tabular integration suite, normal root invocation: 29/29 pass (`/tmp/f13-full-stream-final.txt`).
- Focused ledger-idempotency proof: red 2-vs-1 then green (`/tmp/f13-ledger-idem-red.txt`, `/tmp/f13-ledger-idem-green.txt`).
- Scratch migration application: `MIGRATION_OK` (`/tmp/f13-migcheck-final-clean.txt`).
- Pre-existing lifecycle/audit regression set: 5 files, 25/25 pass (`/tmp/f13-preexisting-lifecycle-hardened.txt`).
- Deterministic eval: 1/1 pass (`/tmp/f13-tabular-eval-final-clean.txt`).
- Lifecycle hardening red/green proofs: immediate relational convergence, deterministic crashed-export key capture, concurrent legal-hold fail-closed capture, and post-cleanup stream publication fencing (`/tmp/f13-crashed-export-green.txt`, `/tmp/f13-hold-race-clean.txt`, `/tmp/f13-stream-race-green.txt`).
- Backend lint/typecheck/build pass; eval typecheck passes (`/tmp/f13-backend-lint-postrevert.txt`, `/tmp/f13-backend-type-postrevert.txt`, `/tmp/f13-backend-build-postrevert.txt`, `/tmp/f13-evals-type-final.txt`).
- `git diff --check` clean; no `.only`/`.skip` in new specs; temporary vitest config removed.

Honest blockers/caveats:

- No OpenRouter credential exists in this environment, so live-provider calibration against provider-reported usage remains unexecuted. Do not mark Task 13 or STOP (c) complete.
- Nothing has been pushed at this checkpoint, so exact-head hosted CI is absent. Do not mark Task 16 complete.
- Root `pnpm format:check` still reports pre-existing HEAD formatting drift in files outside this diff (`runtime-lifecycle.ts`, chat index/instructions, export/context/streams files, and this checkpoint). Current changed implementation/test files are formatted; no unrelated formatting rewrite has been bundled.
- Document-version removal is not separately exposed by the current product API; whole-document deletion fanout is proven. If reviewers interpret version replacement as an independent destructive operation, that evidence remains open.

## 2026-12-17 STOP (c) calibration/CI hardening checkpoint

Additional STOP (c) work after the prior checkpoint:

- Docker Hub hosted-CI failures were root-caused as token/auth abuse-rate limiting before product tests. A bounded retry lane was added first; hosted evidence showed the retry mechanism engaged but the shared-IP throttle persisted. A digest-preserving mirror lane was then added: CI configures a pinned `moby/buildkit` docker-container builder and Docker daemon mirror, while exact digest pins remain the content authority and uncached old digests fall back to Docker Hub. At exact head `58d4200d`, the hosted `Configure Docker Hub mirror` step succeeded before dependency installation; supply-chain, F4, and F6 lanes were already green at `1b3d2ad5`/`58d4200d` before later heads superseded them.
- Live tabular usage calibration now has a real harness: `backend/test/integration/tabular-usage-calibration.spec.ts` seeds synthetic tenant/document/review state, invokes the production `createTabularStructuredModelCaller` + `TabularStructuredRowExtractor`, reads settled `usage_events`, and emits content-free token/cost/calibration JSON. The workflow lane requires explicit operator inputs matching the exact head SHA plus `AUTHORIZE-TABULAR-CALIBRATION`; it does not run implicitly with ordinary real-eval dispatches.
- Scripted local validation of that harness passes 1/1 without a paid request (`/tmp/f13-calibration-scripted.txt`). It caught and fixed real fixture defects before any credential use. Backend typecheck and root lint passed after the changes.
- Whole-branch review found one real audit-validator mismatch: migration `0181` admitted fractional tabular audit counts while the zod twin requires integers. RED/GREEN evidence: `/tmp/f13-audit-count-red.txt`, `/tmp/f13-audit-count-green.txt`; full migration spec then passed 7/7 (`/tmp/f13-migration-full.txt`).

Remaining adjudication/execution blocker: the agent must not self-authorize a paid provider request. After the final head is known, an owner/reviewer who has reviewed that exact diff may dispatch:

```sh
gh workflow run real-evals.yml --ref f13-tabular-review \
  -f tabular_calibration_head_sha=<final-full-head-sha> \
  -f tabular_calibration_authorization=AUTHORIZE-TABULAR-CALIBRATION
```

The ordinary real-evaluation job remains main-only and is skipped on the branch. The calibration job runs exactly one structured extraction group/model call shape, writes only ids/counts/token/cost/calibration facts, and uploads `backend/test-results/f13/tabular-usage-calibration.json`.

## 2026-12-17 STOP (c) whole-branch corrective review

Local corrective commits not yet pushed:

| Commit                                     | Purpose                                                                                                                                                          | Focused evidence                                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `9babb54786c38b9a5c68acd2faf7d81e95be7813` | reconcile manual-edit-only runs terminally; correct migration journal watermarks and registry governance; use the root Vitest project invocation for calibration | full tabular integration 31/31 `/tmp/f13-final-tabular31.txt`; manual race `/tmp/f13-manual-before-green.txt`; migration `/tmp/f13-migration-journal.txt`; governance `/tmp/f13-governance-unit.txt` |
| `b673293cda37d33e471283e73fb4046432b051e6` | stabilize the permit fairness test without weakening the invariant under test                                                                                    | `/tmp/f13-aiq-stabilized.txt`                                                                                                                                                                        |
| `e47bc0a95196575fea7ea9bdae5df9e2e10f7815` | wire the production AI worker extraction path to the review stream publisher                                                                                     | `/tmp/f13-stream-wiring-green.txt`                                                                                                                                                                   |
| `4809ccf121bc736888df62839974e2cfd95c8265` | settle export generation failures as terminal failed rows instead of leaving exports permanently running                                                         | `/tmp/f13-export-failure-red.txt`, `/tmp/f13-export-failure-green.txt`, regression `/tmp/f13-export-regression.txt`                                                                                  |

Additional validation after those fixes: tenant guard `/tmp/f13-tenant-guard.txt`, runtime composition, backend typecheck, backend lint including 107/107 governance checks, targeted Prettier, and `git diff --check` are green.

Hosted exact-head status remains unresolved. Run `49916153800` on `2a5bb1724a1939300ad89c14cb1e16bce6b6bf3d` failed before these corrective commits. Its unit failures are addressed locally; compose shard 2 passed 89/91 tests but timed out in two non-tabular chat browser/runtime proofs. Nearby main CI `49947921602` is green, so those two failures cannot honestly be dismissed as global main breakage. A fresh exact-head run on the final pushed commit is mandatory.

Calibration run `49947561040` did **not** consume the authorized paid request: Vitest failed before collecting the calibration file (`No test files found`, with a secondary Vite source-map formatting error). The workflow command has been corrected to the same root project invocation used by normal CI, but live-provider calibration remains unexecuted and requires fresh explicit authorization for the final exact SHA.
Compose shard 2 forensic assessment (run `49916153800`): the two failures are most consistent with pre-existing chat stream/reconcile race classes rather than an F13 regression. The recovery trace shows the SSE connection opened before `release-prefix`, yet no frame/cursor was parsed while the canonical tree exposed the prefix — the documented subscription/canonical ordering race. The thread failure ends with branch picker `2 / 2` and `Answer complete` beside “The response could not be completed,” matching the documented terminal-tree-vs-active-stream race. F13 does not modify the frontend stream transport, run-events service, or ordinary-chat engine path; the queue slot default remains two and the tabular context is inactive for ordinary chat. This is not a final flake exoneration: exact-head CI must still rerun green or reproduce with fresh evidence.

Targeted local Compose reproductions on the corrective branch both passed once: the SIGKILL recovery proof passed in `/tmp/f13-local-recovery-e2e.txt`, and the edit/regenerate/branch-reload proof passed in `/tmp/f13-local-thread-e2e.txt`. These passes strengthen the pre-existing race assessment but do not disprove timing-sensitive flakes; exact-head CI remains mandatory.

Focused frontend root-cause evidence now reproduces one mechanism matching the hosted thread-race signature: when a server run is armed but its stream errors before the first frame, a terminal tree poll that still returns the pre-commit tree must remain non-authoritative. Before the fix, the terminal reconcile treated that stale tree as final after the SDK entered `error`, cleared the armed run, stopped polling, and never imported the canonical completed answer (`/tmp/f13-wire-ack-reverted-red.txt`). The terminal pass now keeps an armed, wire-unacknowledged run pending even when the SDK is no longer active; the focused regression is green (`/tmp/f13-wire-ack-green.txt`), and the full frontend chat-runtime suite is 37/37 green (`/tmp/f13-frontend-chat-runtime-full-final.txt`) with frontend typecheck/lint/diffcheck green (`/tmp/f13-frontend-typecheck.txt`, `/tmp/f13-frontend-lint.txt`, `/tmp/f13-diffcheck.txt`). This fixes a locally reproduced mechanism matching the hosted signature; it does not by itself prove that mechanism caused the hosted timeout, and it does not address the separate chat-recovery SSE cursor class.

After the frontend fix and compose-harness diagnostics were committed, broader affected-project validation also passed locally: the full chat-runtime-proof project passed 7/7 (`/tmp/f13-local-chat-runtime-proof-full.txt`), and the full chat-thread spec passed 6/6 (`/tmp/f13-local-chat-thread-full.txt`). These runs strengthen the local regression evidence but do not replace exact-head hosted CI.

For the separate chat-recovery cursor class, focused StreamHub coverage now rules out the simplest subscription-order explanations: a subscriber can adopt the first PostgreSQL checkpoint even when it connected before the first stream write, can survive an incompatible pre-checkpoint resync, and can adopt a delayed text checkpoint after the realistic initial `reset`/`start` pair. The full SSE replay integration file is 25/25 green (`/tmp/f13-chat-sse-replay-full-exact.txt`). Compose failure diagnostics now capture received frames, event request/response metadata, bounded Valkey entries, and PostgreSQL run/checkpoint `stream_resumable`/event-id pairing. Test-only worker publication instrumentation now also wraps `RunStreams.publishWithCursor` before Nest wiring, records bounded metadata-only status/duration/event-id samples (never event payloads), exposes them through `publication-stats`, and includes them in cursor-failure diagnostics without changing production deadlines or publication behavior. The pre-publication instrumented targeted recovery proofs passed 2/2 locally (`/tmp/f13-local-recovery-pgdiag-e2e.txt`), and a repeated targeted SIGKILL stress run passed 5/5 (`/tmp/f13-recovery-repeat5-e2e.txt`). After publication capture was added, the targeted SIGKILL proof passed 1/1 (`/tmp/f13-local-recovery-pubinst-e2e.txt`) and both recovery proofs passed 2/2 (`/tmp/f13-local-recovery-pubinst-e2e-both.txt`). The compose harness now applies the owner-adjudicated F4.5 test-only 2000 ms publication margin while production remains at 250 ms, and successful blob reports attach `stream-publication-diagnostics.json`; the focused proof passed 1/1 (`/tmp/f13-local-recovery-pubmargin-e2e.txt`) and both recovery proofs passed 2/2 (`/tmp/f13-local-recovery-pubmargin-both-e2e.txt`); the successful blob attachment showed the initial reset plus five further pre-SIGKILL publications written locally (6/6), worst observed duration 30.02 ms in that run. This evidence does **not** identify the hosted root cause. The next failing run can distinguish publication unavailability/deadline degradation from checkpoint-pairing loss and SSE/client cursor handling; the leading remaining hypothesis is intentional publication-deadline degradation under CI load, because canonical text can be checkpointed without a resumable stream cursor when cursor-capable publication becomes unavailable, but that remains unproven until a failing run emits the new diagnostics.

Focused SSE admission-saturation and close-release coverage is green locally: `/tmp/f13-stream-admission.txt`.

## 2026-12-17 exact-head merge CI corrective evidence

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

Post-adjudication-package review found real non-spend backend lifecycle defects on the green exact head `23e0622d175b76d54012644dcfa67f2a66b1bace`:

1. **Overlapping runs were admitted.** `POST /runs` and `POST /cells/retry` had no active-run exclusivity check. Two concurrent runs on one review could interleave cell writes and reconciliation, violating the run-generation fencing invariant.
2. **Extraction-changing structural mutations were admitted mid-run.** Column question/schema updates, column deletion, and row deletion proceeded while a run was active, corrupting the active run's target snapshot semantics.
3. **Review detail hardcoded `activeRunCount: 0`**, so review status never reported `running` even while a run was active.

Design basis: brief and design are silent on overlapping runs; conservative v1 semantics reject overlap with typed 409 because relaxing a restriction later is backward-compatible while adding one later is not. Worker cell selection is `runId`-filtered (`tabular-extraction-worker.ts`), so `addRow`/`reorderRows` during an active run are safe and remain allowed — new row cells have `run_id = null` and are never picked up by the active run.

Implementation: `TabularReviewRepository.lockReview` (`SELECT 1 ... FOR UPDATE` on the review row) plus `activeRunCount`; service `requireNoActiveRun` guard inside the same transaction as start/retry/mutation, called from `startRun`, `retryCells`, `updateColumn`, `deleteColumn`, `deleteRow`; detail now computes the real active count. The review-row lock serializes concurrent start/retry admission so two simultaneous starts cannot both pass the guard.

Red/green evidence:

| Evidence                                | Result                                                               |
| --------------------------------------- | -------------------------------------------------------------------- |
| Overlapping start/retry RED             | `/tmp/f13-active-run-red.txt` (start 201 vs 409, retry admitted)     |
| Structural mutation RED                 | `/tmp/f13-active-structure-red.txt` (active column PATCH 200 vs 409) |
| Detail status RED                       | `/tmp/f13-detail-active-red.txt` (detail `draft` vs `running`)       |
| Focused active-run GREEN                | `/tmp/f13-active-detail-green.txt` 2/2                               |
| Adjusted quota/manual regressions GREEN | `/tmp/f13-active-regression-targeted.txt` 2/2                        |
| Full tabular integration GREEN          | **33/33** `/tmp/f13-full-active-final.txt`                           |

Pre-existing quota and manual-overwrite tests intentionally started a second run while the first was still active; both were adjusted to cancel the initial run first so they continue testing orthogonal quota/overwrite behavior rather than overlap admission.

Calibration harness hardening (test-only, no paid spend): the calibration spec now schema-parses the model allowlist, requires `openai/gpt-6-luna` to be allowlisted, and in live mode calls `preflightOpenRouterPinnedRoute` — a zero-cost unauthenticated endpoint-catalog check — **before** constructing the provider path, so a missing pinned route fails fast instead of consuming the single authorized paid attempt. The artifact now records safe `cellStatus`/`cellErrorCode` so a post-generation cell failure is distinguishable from a pre-generation route failure. Evidence: preflight unit 4/4 `/tmp/f13-preflight-unit-corrective.txt`; scripted calibration regression 1/1 `/tmp/f13-calibration-scripted-final.txt` with `cellStatus: done`, `cellErrorCode: null`; typecheck `/tmp/f13-final-typecheck.txt`; lint/boundary 107/107 `/tmp/f13-final-lint.txt`; Prettier `/tmp/f13-final-prettier.txt`; `git diff --check` `/tmp/f13-final-diffcheck.txt` all green.

This corrective work invalidates exact head `23e0622d175b76d54012644dcfa67f2a66b1bace` as the final STOP (c) head; a fresh exact-head CI run on the corrective head is mandatory. The calibration route adjudication question (reattest plain `azure` vs another path) remains open and unchanged; no paid request was or will be redispatched without fresh explicit owner authorization for the final pushed SHA.

## Owner adjudication — calibration route (2026-12-17, Option B)

The owner adjudicated the calibration-route STOP-gate decision: the OpenRouter
account is on the STANDARD plan (DPA accepted); US/EU in-region routing
(`us.openrouter.ai` / `eu.openrouter.ai`) is Business/Enterprise-only and
locked for this account. Decision:

1. Land the `doGenerate` receiver-binding fix and its real-provider test.
2. Do **not** route through `us.openrouter.ai`. Use the global-catalog
   ZDR-listed route `azure` on `openrouter.ai` with ZDR and fallback
   prohibition enforced, truthfully removing the unverified `region: "us"`
   claim. Production deployment note: restoring the `azure/us` region pin
   requires upgrading OpenRouter to Business/Enterprise and routing through
   `us.openrouter.ai`, where `azure/us` is the sole endpoint satisfying both
   ZDR listing and US-region processing for `openai/gpt-6-luna`.
3. Push, wait for exact-head CI green, dispatch the single scoped
   live-provider calibration on that exact SHA against global ZDR `azure`,
   record settled `usage_events` evidence, and present STOP (c).

### Compliance posture change (reattested 2026-12-17)

- `backend/config/model-allowlist.json`: provider `azure/us` → `azure`;
  the `region` claim is removed rather than made untruthfully. The
  allowlist schema now treats `region` as optional so a missing claim is
  explicit rather than silently defaulted.
- ZDR enforcement unchanged: `zdr: true`, `data_collection: 'deny'`,
  `allow_fallbacks: false`, `only/order` pinning — all verified by the
  real-provider capture test.
- Plain `azure` is ZDR-listed on the global catalog
  (`safety_retention: false`, verified 2026-12-17).

### Additional defect found and fixed

While preparing the route change, a second independent defect was found in
the tabular structured-output caller: the provider-metadata proxy invoked
`doGenerate` unbound, so the real class-based provider crashed before any
request was constructed. This — not merely route drift — explains why the
first authorized calibration attempt failed before provider metadata
existed. Fixed by invoking the method with its receiver; covered by a test
that captures the outgoing request through the real provider construction
(injected fetch) and asserts the pinned controls. Mock-based tests never
caught this because plain-object mocks do not depend on a receiver.
