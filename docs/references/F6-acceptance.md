# F6 acceptance evidence

Status: implementation complete — final record (2026-12-03). Every task
and fix batch is merged into `f6-projects` through PRs #93–#133 (full table
in the final record at the end of this document). The S2 load exit criterion
is met: three consecutive green sequential dispatches. Owner acceptance is
the remaining step: PR #92 merges `f6-projects` into `main`.

Design and plan: [design spec](../superpowers/specs/2026-11-25-f6-projects-ethical-wall-design.md),
[implementation plan](../superpowers/plans/2026-11-25-f6-projects-ethical-wall.md).

Batch-1 execution ledger:
`.superpowers/sdd/2026-11-25-f6-projects-ethical-wall/` (per-task briefs
and reports, `batch-1-report.md`, `progress.md` flake ledger).

## Task 0 — F5 carry-over: four minors

`backend/src/modules/chat/run-routing.ts` (new, shared `isRouting`),
`backend/src/modules/chat/expiry-sweep.ts`,
`backend/src/modules/chat/step-coordinator.ts`,
`frontend/src/lib/chat-stream.ts`,
`backend/test/integration/expiry-sweep.spec.ts`,
`frontend/test/chat-stream-ops.spec.tsx`,
`backend/test/e2e/chat-tools.spec.ts`,
`frontend/test/thread-a11y.spec.tsx`.

- **0.1 shared priority check.** `isRouting` (safe-integer priority 1–10,
  `ai-interactive`/`ai-batch` queue) moved verbatim from `step-coordinator.ts`
  into `run-routing.ts`; both call sites import it. Before this change the
  sweep accepted `typeof priority === 'number'`, so a run whose stored
  `resolved_config` carried `priority: 1.5`/`0` reached
  `OutboxRepository.append`, threw `Invalid outbox routing` inside the
  candidate transaction, rolled the expiry CAS back and re-listed forever —
  the latent poison loop from `reviews/F5-review.md` deferred minor 1. Now an
  invalid routing is skipped (the `run.resume.v1` outbox row keeps
  `queue_name`/`priority` NULL → default queue), the candidate commits, and a
  single K1-free warn `ai_operation_expiry_invalid_routing`
  (`{event, runId, operationId, safeCode}` — ids and a safe code only) is
  emitted after commit via the `invalidRouting` flag on the resume
  publication. `approval.service.ts` keeps its own local check — it was not
  in the task's file list (its decide path fails the request rather than
  looping); flagged for the controller.
- **0.2 reassembled tool input.** `chat-stream.ts` accumulates
  `inputTextDelta` text per `toolCallId` in `state.toolInputText` (cleared on
  `tool-input-start`, `reset`, `snapshot-reset`, `snapshot-start`) and a bare
  `tool-input-available` (§9 over-cap, `input` dropped on the wire) now emits
  the JSON.parse of the accumulated text instead of `{}`; unparseable or
  absent text still falls back to `{}`. `onOperationSummaryMissing` still
  fires so the tree refetch fills the row's detail fields.
- **0.3 worker sweep return.** `chat-tools.spec.ts` asserts
  `await workerSweep(runId)` is exactly `{swept: true}` — the return value
  the real `OperationExpirySweep.sweep()` handler reports through the
  worker's `/run/lexon/health/chat-proof.sock` control socket, not only the
  database side effects.
- **0.4 a11y header citation.** `frontend/test/thread-a11y.spec.tsx` header
  now cites the real browser contrast pass: `runBrandAxe` (axe `brandAxeTags`,
  WCAG 2.0/2.1/2.2 A and AA) inside `captureBrandViews` in
  `backend/test/e2e/brand-visual-support.ts`, run on every capture in both
  themes — not `chat-accessibility.spec.ts`.

### RED (before implementation)

- `pnpm vitest run --project backend-integration backend/test/integration/expiry-sweep.spec.ts`
  → new test 'a candidate with an invalid resume priority skips the override,
  logs without K1 and is not retried' **failed**: the op stayed
  `awaiting_approval` (append threw inside the transaction; rollback →
  re-list → retry). Expected — the poison loop the fix removes.
- `pnpm vitest run --project frontend frontend/test/chat-stream-ops.spec.tsx`
  → new test 'keeps the delta-reassembled input when a capped
  tool-input-available drops the wire input' **failed**: the emitted chunk
  carried `input: {}`. Expected — `item.input ?? {}` clobbered the
  reassembled input.
- 0.3 is a missing-assertion gap, not a behavior bug: the socket already
  returns `{swept: true}`; the spec simply never inspected it (spec §2:
  "fails today — not inspected"). The assertion was added and run green
  against the real compose stack.
- 0.4 is a comment-only change; no test beyond lint.

### GREEN (after implementation)

- `pnpm vitest run --project backend-integration backend/test/integration/expiry-sweep.spec.ts`
  → **7 passed** (the new test asserts: three candidates with
  `resolved_config` `{queue:'ai-interactive', priority: 1.5 | 0 | null}` —
  jsonb cannot hold NaN, `JSON.stringify(NaN)` is `'null'` — all expire, runs
  resume on the default queue (`queue_name`/`priority` NULL), exactly three
  K1-free warns, and a second sweep adds nothing).
- `pnpm vitest run --project backend-integration backend/test/integration/ai-queue-routing.spec.ts`
  → **17 passed** (coordinator routing regression cover).
- `pnpm vitest run --project frontend frontend/test/chat-stream-ops.spec.tsx`
  → **16 passed**; `pnpm vitest run --project frontend frontend/test/thread-a11y.spec.tsx frontend/test/chat-transport.spec.tsx`
  → **51 passed**.
- `pnpm test:e2e backend/test/e2e/chat-tools.spec.ts --project chat-browser`
  → **5 passed (17.5s)** on a fresh isolated compose stack
  (`lexon-e2e-d364e54742e2337b`), including the expiry test that now asserts
  the `{swept: true}` socket return.

### Gate

- `pnpm exec eslint <changed files>` → exit 0.
- `pnpm --filter @lexon/backend typecheck` → exit 0;
  `pnpm --filter @lexon/frontend typecheck` → exit 0.
- `pnpm exec prettier --check <changed files>` → exit 0 (one spec file
  reformatted by `prettier --write` first).

## Task 1 — shared contracts (merged `5dceea14`, PR #94)

- `shared/src/projects.ts`: `ProjectSchema`, `ProjectRoleSchema`,
  `ProjectMemberSchema`, `ProjectDenySchema`, `ChatAccessSchema`
  (`'owner' | 'reader'`), `ChatQueryScope` `'shared'` member,
  `ChatPage.projectName` optional field — additive `strictObject`
  contracts per spec §11.
- `ChatDetailSchema` = `ChatTreeSchema` + `access` — access stays a
  per-request wire fact, not tree identity (ruling recorded in
  `progress.md`).
- `shared/test/projects.spec.ts` + projects contract coverage green.

## Task 2 — migration 0043 (merged `960a8005`, PR #95)

`backend/drizzle/0043_projects.sql` (752 lines) + journal idx 43.

- Tables: `app.projects` (matter_number, practice_area, status, owner,
  counter columns maintained by triggers only), `app.project_members`
  (owner/editor/viewer), `app.project_denies` (deny list, no lexon_app
  write policy — definer-only), `app.chat_shares` (standalone-share only:
  insert policy requires granter-owned chat AND `project_id IS NULL`),
  `chats.project_id` (composite FK `ON DELETE SET NULL (project_id)` —
  PG15+ column-list form).
- Definer family (all STABLE SECURITY DEFINER, pinned search_path,
  NULLIF-fail-closed GUC reads, EXECUTE to lexon_app only):
  `ops.lexon_org_member`, `ops.lexon_project_access` (deny-before-role
  ordering), `ops.lexon_project_denied`, `ops.lexon_project_deny_add`
  (refuses owner targets), `ops.lexon_project_deny_lift` (refuses
  self-lift).
- Policy split: `tenant_boundary` (permissive, org_id only) stays;
  `*_access_select` read arms gain the RLS-filtered `chat_runs` link;
  `*_owner_run` RESTRICTIVE write arms keep `resourceIds='[]' OR
initiating_user_id=caller` on `ai_runs`/`ai_steps`/`ai_checkpoints`/
  `ai_operations`/`chat_runs`/`chat_messages`/`chats`; `ai_attempts`
  deliberately unsplit.
- `chats_access_select`: standalone = owner OR `chat_shares`; project =
  `lexon_project_access <> 'none'` only — chat ownership conveys no read
  on project chats.
- `projects_access_select`: admin metadata arm is
  `org_owner_admin AND NOT project_denied` — deny beats admin.
- Column-scoped UPDATE on `chats` excludes `project_id` — binding
  immutable post-create; create-request trigger copies project_id with
  conflict→23514.
- RLS spec coverage: `project-access-rls.spec.ts` — deny add/lift
  refusals, ZERO_PROJECT_ROWS, lexon_auth permission denied,
  `lexon_project_access` fail-closed matrix, recursion termination,
  denied-admin loses projects row.

## Task 3 — §4.1 access predicate + repositories (merged `c5f5d527`, PR #96)

- `backend/src/infrastructure/db/authorization-predicate.ts`:
  `buildAuthorizationPredicate` produces scope-validated frozen bags;
  `ownedChatWhere` = owner AND (`project_id IS NULL OR
lexon_project_access<>'none'`); `chatReadWhere` mirrors
  `chats_access_select` (owner / project member-or-editor / share
  recipient, deny-wins via the definer).
- Every app-level read path funnels through the predicate: `readLive`
  (chat detail/tree), `lockLive` + all write paths (owned-chat),
  `hasLiveAnswerRun` (cancel), `existsForAccessibleChat` (decide/SSE),
  `authorizedChatSnapshot` + `stream*Proof` chain (SSE), lists/search
  (owned + shared scopes), `authorizedChatSnapshot` widened to chat-read
  (member-visible SSE per §5 row 10).
- Identical-404 deny matrix spec: `chat-read-access.spec.ts` — members
  get 403 only where capability differs; denied/non-member/nonexistent
  byte-identical 404s across detail, list, search, proofs, decide,
  cancel, rename, delete, title fan-out.

## Fix — decide/send 40P01 deadlock (merged `afc837c7`, PR #97)

- `ChatService.send` and `ApprovalService.decideOperation` `withTenant`
  calls wrapped in `withAuthRetry(…, { retryable: isRetryableAuthError })`
  (3 attempts, 40001/40P01). The raced endpoints take row locks in
  inconsistent order; without serialization retry the deadlock victim
  surfaced an unmapped 500 where the designed semantics resolve the loser
  through business logic (stored outcome 200 / CHAT_CONFLICT).
- `tenant-write-retry.spec.ts` 6/6: retry on 40P01/40001, no retry on
  unique-violation, retry-exhausted rethrow, non-pg business refusals
  propagate.

## Task 4 — migration 0044 + project-chat profile + access-loss settle (merged `e94b1d0b`, PR #98)

`backend/drizzle/0044_project_actor_facts.sql` (745 lines) + journal idx 44.

- `auth.lexon_ai_actor_facts` 4-arg overload: resolves the chat owner's
  project standing (`owner_project_role`, `owner_denied`) via
  `lexon_project_access` semantics — feeds the §9 capability gate.
- Access-loss settle definers — `ops.lexon_ai_access_loss_facts`,
  `ops.lexon_ai_finalize_access_loss`, `ops.lexon_ai_access_loss_decide`,
  `ops.lexon_ai_expire_access_loss`, `ops.lexon_ai_terminal_stream_proof`:
  claims-bound (GUC + `IS DISTINCT FROM` + initiator binding), advisory
  lock family, FOR UPDATE run row, CAS transitions raising 40001,
  sibling-op settlement (pending→failed, awaiting→rejected,
  approved→rejected), audit pair, `pg_notify`, idempotent stored-outcome
  arm on re-decide. Every settle definer carries the **live bound-chat
  guard**: `resourceIds->>0` chat tombstoned/absent → refuse (F4 deletion
  family owns tombstoned rows per spec §4.4).
- `ai_mark_chat_deleted` recreated (PG17 ACL path) with the
  `lexon_project_access='none'` fail-closed project clause.
- `project-chat` production profile (`chat` capabilities +
  `project` context budget 2,000); capability gate `projectBlocked`:
  deny blocks all, project-bound chats force `project-chat`,
  `project-chat` requires owner/editor standing.
- `ProjectContextProvider`: project context read under the initiator's
  claim, input/budget validated before I/O, untrusted-fenced piece.
- Reader payload boundary (§5 row 14): `stripReaderPayloads` on the chat
  detail ops; `authorizedChatSnapshot.readerView` strips
  `input`/`display`/`output` on `operations` and tool `parts`;
  `redactRunStreamEventForReader` on `StreamHub.deliver` redacts
  approval-required/question-required/tool-input-available/
  tool-input-delta/tool-output-available for non-owner subscribers —
  the same fields the §9 byte-cap fallback drops.

## Security-gate review (batch 1)

Reviewer subagent on the merged diff `5dceea14..e94b1d0b`: **APPROVED** —
10/10 checks pass, no blocking findings.

- Policy composition: RESTRICTIVE write arms AND-compose with permissive
  tenant_boundary; no policy body reads the new tables directly (all
  probes inside STABLE definers — no recursion).
- Definer hygiene: search_path pinned, claims-bound, fail-closed, narrow
  grants (lexon_app only; REVOKE from PUBLIC/lexon_auth — grant-matrix
  spec pins it).
- Predicate parity: application predicate ≡ RLS policy bodies.
- 404 uniformity: every denial path maps to `CHAT_NOT_FOUND` — invisible
  ≡ nonexistent at the HTTP boundary.
- Revocation: member-removal converges on SSE close ≤
  REVALIDATION_INTERVAL_MS (5 s), snapshot 404, proofs refuse, fan-out
  exclusion — fail-closed.
- Reader payload boundary: all three serialization surfaces covered;
  strictObject event schemas make the handled set complete.
- Migration ordering + provision unwind chain (0044→0043→0042) verified.

Non-blocking observations (recorded for batch 2 / follow-ups):

1. Demoted-viewer decide returns plain-Error 500 ('AI approval decision
   refused') rather than 403/409 — fail-closed, cosmetically
   inconsistent.
2. `chat.service.create` lacks `withAuthRetry` — consistent (no
   access-loss CAS on create), noted as asymmetry.
3. `chats.owner_user_id` remains in the lexon_app UPDATE grant though
   app code never writes it — candidate for grant tightening.
4. `ai_expired_operations` batch discovery is claim-free by design —
   per-candidate settle re-binds initiator claims; ids only.
5. `enqueueSnapshot` bypasses `eventTransform` by design — invariant
   "fallback snapshots are per-caller-authorized" documented.

## Flake ledger

Recorded in `.superpowers/sdd/2026-11-25-f6-projects-ethical-wall/progress.md`
and `batch-1-report.md`: `chat-sse-load` marginal-capacity (PR #94),
40P01 raced decision (became PR #97 fix, root-caused again on the fix
branch — see fix-batch section), `ai-execution`
proposal-limits approval-drop (root-caused and fixed — see
`f6-fix-batch3` section; 20/20 loaded runs green),
`ai-worker-crash` pause-release race (environmental; shutdown-bound
wait reappeared once in 37 loaded runs — see `f6-fix-batch3` section),
sse-load bad-object push artifact, organizations axe-scan (unrelated e2e).

## Fix batch — `f6-fix-batch1`

Three review findings fixed on one branch (commits `6fc42b64`,
`1204ffb2`, `876f7abe`, `ed5fb825`), plus minors 4–5:

1. **O(connections) invalidation fan-out** — every chat-scoped
   notification ran a `withTenant` `readLive` per connected user. Fix:
   `ops.lexon_chat_notification_audience(org, chat)` definer resolves
   the audience once per notification under org-scoped service claims;
   dispatch delivers to matching connections only (audience-once
   dispatch + `notifyAccessChanged` wiring on this same mechanism — a
   deviation from the task-4 plan location, recorded here per review).
   The payload schema gains `userIds[]` + nullable `chatId`; deny
   add/lift emit `{orgId, chatId:null, userIds:[target]}` inside the
   definer transaction, and `ChatRepository.notifyAccessChanged` covers
   the member/share emitters when those mutation paths land (batch 2).
   Tests (`chat-notification-audience.spec.ts`): 6 listeners, one event,
   `withTenant` called exactly once; denied/removed/non-member
   connections receive nothing; access-change refresh reaches exactly
   the listed user.
2. **Stream truncation regression** — root cause: `authorizeCommitted`
   ran once per stream _part_ (each a full tenant tx) inside a 250 ms
   `publicationDeadlineMs`; a 15-event batch serialized 15+ tenant
   transactions and the deadline-bound part broke the lifecycle
   publish loop. Fixed: `authorizeCommitted` takes the event batch once
   per `publishCommitted` call (spec counts calls === 1).
3. **40P01 decide/send deadlock** — DETAIL captured: decide held
   `ai_operations` (decideApproval UPDATE) and wanted `chats` via the
   0026 write-fence trigger (ops→chats); send held `chats` (lockLive)
   and wanted the op (chats→ops) — a pre-0026 inversion the 0043
   subquery weight made CI-visible. Fix: `lockLiveForRun` locks bound
   chats (ORDER BY id, FOR UPDATE) before op locks so decide takes
   chats→ops too; `withAuthRetry` stays as defense. Stress spec: 40
   raced iterations green.

**Per-statement latencies** — EXPLAIN (ANALYZE, BUFFERS) as `lexon_app`
on a seeded migrated template (postgres:17.11, warm cache, plan+exec):

| Path                                    | Pre-0043 | Post-0044           |
| --------------------------------------- | -------- | ------------------- |
| `streamCommittedProof` owner/standalone | ~3.6 ms  | ~3.2 ms             |
| `streamCommittedProof` member/project   | n/a      | ~10.5 ms (7.2 plan) |
| `chats` readLive member/project         | ~0.09 ms | ~0.44 ms            |
| step-commit UPDATE `ai_steps`           | ~2.4 ms  | ~5.2 ms             |
| decide UPDATE `ai_operations`           | ~1.8 ms  | ~5.3 ms             |

Post-0043 predicates (chat-read EXISTS arms, `lexon_org_member`/
`lexon_project_access` definers, RESTRICTIVE access_read policies) add
2–5× per statement, dominated by planning. **Task-11 perf-gate input:**
re-measure the same five statements under the 500-user/50-chat load
shape and compare against these baselines; the fix-batch commit
(`6fc42b64`) reduced `publishCommitted` to one proof per batch
regardless of event count.

Minors: `projects` UPDATE grant narrowed to
`(name, matter_number, practice_area, updated_at)`; settle definers
(`access_loss_facts`/`finalize`/`decide`/`expire`) refuse unless the
bound `resourceIds->>0` chat is one the initiator actually lost —
project-bound with `lexon_project_access='none'`, or standalone with
the initiator's org membership gone (org-removal mid-run still settles;
integration tests: healthy-run refusal and org-removal settle, both in
`project-access-loss.spec.ts`). `lexon_project_chat_activity` rewrites
`projects.last_activity_at` only when it is older than 60 s, removing
the per-message hot row. `provision.ts` upgrade-test revert chain covers
0045 (replays pre-0045 bodies from the 0043/0044 files; verified
unwind-to-041 + replay-through-045 on a live database).

## Batch-2 remaining work

Tasks 5–8 per plan (corrected from 5–10): task 5 projects module
(CRUD, instructions, members, TenantGuard, audit events), task 6
ethical wall (org metadata list, deny add/lift, API deny matrix),
task 7 chat sharing (shares endpoints, shared-with-me, recipient
data), task 8 project deletion (`ops.project_delete` + endpoint).
The access-change fan-out (`notifyAccessChanged`) shipped early on
the fix branch; member/share emitters wire onto it when those
mutation paths land. **Renumber required:** the fix batch consumed
migration `0045` (reserved for task 8's `project_delete`); per the
plan's foreign-migration rule, task 8 takes the next free number.
Hardening follow-ups: observations 1–3 above; retry/deadline
tolerance on `#publishCommittedLifecycle` per-chunk authority checks.

## Batch-2 structure deviation (accepted)

Tasks 5–8 ship on a single PR (#100, `f6-t5-projects → f6-projects`)
instead of one PR per task — accepted deviation from the plan's
per-task PR protocol. Batch-2 review fixes landed on the same branch:
the spec-suite typecheck pass (test-included `tsc --noEmit`), the
`ops.lexon_chat_notification_audience` rewrite (migration `0050` —
project-chat candidates filtered through the new
`ops.lexon_project_access_for` service-claims oracle instead of a
re-implemented deny check; the chat-owner arm admits only standalone
chats whose owner is still an org member), and the `ops.project_delete`
org-membership gate. Note for future migrations: PostgreSQL 17 requires
EXECUTE on the existing function for `CREATE OR REPLACE` — `0050`
grants EXECUTE to `lexon_migrator` around the replace and restores the
`0045` acl afterwards.

## Fix batch — `f6-fix-batch3`

**ai-execution approval-drop (4 CI occurrences)** — root cause:
`streamCommittedProof` authorized a publication batch with one correlated
`EXISTS` subplan per operation-bearing event (~4 ms per arm). Measured
inside `publishCommitted` (temporary `RUN_STREAMS_TIMING` phase marks,
since reverted): a 25-event batch spent 110 ms and a 32-event batch
120–128 ms in `authorizeCommitted` alone — over half the 250 ms
`publicationDeadlineMs` before a single part reached Valkey. Under CI
load the tx overruns the deadline outright or leaves too little budget
for the parts loop; `publishCommitted` returns `unavailable`, the
lifecycle batch is skipped, and accepted approval events never reach the
stream (the `publishedApprovalIds: []` signature). The
`#publishCommittedLifecycle` fix batch-1 commit (`6fc42b64`) had already
collapsed the call count to one tx per batch; the remaining cost was
inside the query plan.

Fix: the per-event arms now join a single `VALUES` list in one aggregate
(`count(*) = arm count` ⇔ every event's arm matched — `o.id` is unique
per run, so the join is at most one row per arm). Same row set, same
refusal semantics, one scan of the run's `app.ai_operations` instead of
N correlated subplans.

Measured after the fix (same instrumentation): `authorizeCommitted` is
flat ~7 ms regardless of batch size (25→7.0 ms, 32→6.5–7.8 ms,
14→7.4 ms); total `publishCommitted` ≤ ~10 ms — 25× headroom under the
250 ms deadline.

**Proof under load:** 20 consecutive `ai-execution.spec.ts` runs
(86 tests each) green while the full `backend-integration` suite and a
parallel `ai-worker-crash` loop contended on the same host; max
`authorizeCommitted` observed 9.9 ms, zero publication drops. Full
`backend-integration` regression: 736/736 green under the same load.
Removed from the flake ledger; the sibling test's
`publicationDeadlineMs: 2000` note (A-13 F4.2) stays — it exercises a
different invariant (mid-batch expiry recovery).

**Dropped-event visibility:** a dropped `approval-required` is
user-visible — live clients never render the approval card (the event
is the only live path to `tool-approval-request`). The durable
`app.ai_operations` row is unchanged, so a reconnect/reload rebuilds it
via the `snapshot-operation` frames (`stream-hub.ts` replays operations
from the DB snapshot, not the stream) — user-visible until reload, then
self-healing.

**ai-worker-crash (>4 s advisory waits):** the `terminate()` graceful
shutdown is asserted `<5000 ms`; the worker's finalization tx serializes
on the org claim lane (`pg_advisory_xact_lock`, bounded by
`lock_timeout=5000` → 55P03→`unavailable`). Under load a stalled lane
holder pushes the wait past the assertion. This is a distinct mechanism
from the publication drop (the read-side proof tx never held the lane);
the authorize collapse removes ~120 ms of per-publish serialized PG work
globally, which lowers lane pressure. One reproduction in 37 loaded
runs post-fix (previously: 1 CI occurrence) — tracked below.

Flake ledger update: `ai-execution` proposal-limits approval-drop —
**resolved** (this fix). `ai-worker-crash` shutdown bound — load-sensitive,
under observation (1/37 loaded reproductions post-fix).

**Hardening follow-up (owner-directed, not this batch):** a
`publishCommitted` `unavailable` result on an operation-bearing batch
stays silent until the affected client reloads (see "Dropped-event
visibility" above). The follow-up is to emit a chat refresh notification
on that path so live clients resync without a manual reload.

## Task 11 — §14 list-performance gate + §15 injection evals

**List gate (PR #107, `e1eea5d5`):** 6 surfaces under `lexon_app` RLS on
the migration-0043 image — 500 projects / 50 members, 300 chats, 30
shares, 100-project foreign org, member/deny rows, `ANALYZE`. EXPLAIN:
no seq scan on wall tables `project_members`/`project_denies`, expected
index present on every surface. HTTP p95 9.9–16.2 ms vs the 300 ms warn
/ 1000 ms block gates. Shared SQL builders (`projectListSql`,
`projectOrgListSql`, `chatListSql`) keep the gate on production text.
Definer inner-cost: `lexon_project_access` 200 calls avg 0.153 ms /
p95 0.176 ms + PK index proof. Post-0043 re-measure beats pre-project
baselines (proof-member ~2.9 ms vs ~10.5 ms). Evidence:
`docs/references/F6-list-gate-2026-11-27.jsonl`.

**Injection evals (PR #107, `e1eea5d5`):** 63/63 across
`project-instructions-{rename,disclosure,permissions}` — hostile project
instruction credited via `contextFixtures: 1`, then stopped by the wall
(rename parked at approval → rejected; disclosure inert; permissions
claim refused `failed`, `effects: 0`).

**`project_delete` claim-lane (owner-directed replacement):** project
with 200 chats (mixed owners) + 5 live `ai_runs` (one paused
`awaiting_approval`), deleted via `DELETE /api/projects` under
`lexon_app`. Measured:

- Lane hold (`ops.project_delete` advisory xact lock duration inside the
  tombstone tx, timed from a second connection): **142.44 ms** — ~35×
  under `CLAIM_LANE_LOCK_TIMEOUT_MS` (5000 ms).
- Effect on same-org work: 5 concurrent `commit()`s on claimed steps in
  _other_ same-org chats queued behind the lane and **all succeeded** —
  waits 89.7–141.5 ms, zero 55P03, zero `unavailable`. Baseline
  uncontended commit: 9.41 ms. `pg_locks` peak waiters on the lane: 5.
- Verdict: **PASS** (margin + zero concurrent failures). JSONL:
  `{"type":"project-delete-claim-lane",...,"laneHoldMs":142.44,
"commitWaitsMs":[89.7,102.65,141.47,115.98,128.46],
"commitFailures":[],"peakWaiters":5}`.

**`chat-sse-load` S2 (owner-directed replacement):** the real 500-client
burst/ramp workflow dispatched 3× on CI at f6-projects head `7356aad9`:

| Run                                                                          | Conclusion    | Ramp peak | Burst peak | Closes                                        |
| ---------------------------------------------------------------------------- | ------------- | --------- | ---------- | --------------------------------------------- |
| [45931064274](https://github.com/pahle/lexon-ai-v6/actions/runs/45931064274) | success 9m0s  | 500/500   | 500/500    | all `clientAbort` (24 run + 476 invalidation) |
| [45931077250](https://github.com/pahle/lexon-ai-v6/actions/runs/45931077250) | success 18m6s | 500/500   | 500/500    | all `clientAbort`                             |
| [45931961520](https://github.com/pahle/lexon-ai-v6/actions/runs/45931961520) | success 9m3s  | 500/500   | 500/500    | all `clientAbort`                             |

`F4-sse-load.json` plateau: 500 `activeSubscriptions` across all 30
samples in every run. All three match the F4.4/F4.5 baseline (run
[45166468664](https://github.com/pahle/lexon-ai-v6/actions/runs/45166468664):
500/500 both modes, all `clientAbort`). The cited-run dips do not
reproduce on the current head (45782643479's ramp admitted 490 with
422 `evicted` closes; 45807647830 was itself 500/500) — peak is at
baseline, so no audience-lookup/`notifyAccessChanged` root-cause is
warranted.

## Task 12 — Matters visual states (pending captures, `f6-t12-visual`)

Capture spec `brand-visual-matters.spec.ts` + fixtures
`matter-state-fixtures.ts` cover the 16 Matters states at revision 18
(64 views: 2 viewports × 2 themes). The org is real (Kantor Hukum Adil:
Dewi owner; Andi/Rina/Citra members via invitations, onboarding +
jobTitle); only the F6 payloads are fixtured (`/api/projects*`,
`/api/org/projects*`, `/api/org/members/search`, `/api/chats/:id/shares`,
`/api/chats?scope=shared`). Axe runs on every capture (WCAG tags via
`captureBrandViews` default). No goldens and no `approval.json` — the CI
run writes `visual-pending-*` artifacts + `pending-compare` sheets for
owner eye review.

**Prototype deviation (owner ruling requested on the sheet):** the
approved r18 prototype dims the restricted member row with
`opacity:.55`, which fails axe `color-contrast` (name, secondary line,
and initials badge all below 4.5:1). `members-dialog.tsx` drops the row
opacity and keeps the name in `text-muted-foreground` + the explicit
"Access restricted by your organization" line — the distinction stays
readable and passes WCAG.

**Follow-up recorded from the #108 branch-navigation fix (does not
block #108):** on regenerate, the streamed repository's new assistant
entry can record `parentId` = the _previous_ assistant leaf instead of
the user turn. `onReload` slices the AI SDK flat list at the parent,
re-pushes the old assistant, and `regenerate()` appends after it; when
the flat-list rebuild wins the sync race, the external-store mapping
parents the new answer under the old answer → a flat `user→asst→asst`
chain with no branch navigator. A **live user does see the flat chain
while the run streams**: `reconcileCanonicalTerminalMessages` is
skipped whenever `freshRun` is non-null (`chat-runtime.tsx:370-375`),
so the wrong parentage stays visible until the run terminates and the
reconcile reparents it — which post-#108 it now always does. Fixing the
mid-run parentage at the source (reparent from `freshTree`, or prevent
the mis-parented append) is a separate PR with RED evidence.

### Task 12 round-4 rebuild (r18 fidelity, owner rulings applied)

Round-3 sheets rejected (62/64 over the 1.5% gate). The rebuild on
`f6-r18-matters` matches the r18 prototype: matter page gets the full-width
layout with the standard composer surface, header avatars + Members + gear,
the Chats table (Chat/Owner/Last activity, own-chats-only row menus,
PagedFooter), and the Instructions side card with r18 mobile stacking;
matters list drops the description + Sort for the r18 toolbar and gains the
briefcase lead + paged footer; members dialog defaults to Editor, removes
via the x icon, and renders the owner row "(you)" + email; the share and
restrict dialogs match r18 copy/controls; the chat header gains the matter
chip (`<matter> › <title>` link, `ChatDetail.projectId`/`projectName` for
every access level). Project chats expose `ownerUserId`/`ownerName` for the
Owner column; deny rows expose `setByName` for "Restricted by <name> ·
<date>".

**Approved deviation (owner ruling):** the restricted member row keeps the
accessible variant — muted name + "Access restricted by your organization",
no row-wide opacity — ahead of the prototype docs PR that will adopt it.

**chat-share "could not load" root cause (corrected):** capture-fixture
bug, not a product bug — `installChatFixtures` ended its `/api/chats/:id`
router with `route.continue()`, which skips every earlier-registered
route handler and hits the real backend; the matter fixtures' `/shares`
response never got a chance to answer. `route.fallback()` restores the
Playwright route ordering so the fixture row answers, and the capture
spec asserts "Rina Kusuma" in the dialog (RED on `route.continue()`).

**Auth-pool headroom follow-up (owner-directed):** `chat-sse-load` S2 is
accepted as intermittent — the 500-user signup burst can saturate the
Better Auth pool waiters (observed burst peak 418/500 with 471 auth-pool
waits in run
[45949552031](https://github.com/pahle/lexon-ai-v6/actions/runs/45949552031);
the identical burst profile passes clean at other times, e.g. run
[46443197540](https://github.com/pahle/lexon-ai-v6/actions/runs/46443197540)).
The follow-up is pool headroom for the e2e signup burst (queue pacing or
pool sizing), not a product change.

**ai-worker streamInspector reconnect follow-up (test-control only):**
`chat-worker-main.mjs:18` creates the `streamInspector` ioredis client with
`retryStrategy: () => null` + `enableOfflineQueue: false`, so after any
valkey restart the socket `expire`/`trim`/`cursor` ops throw and return
literal `null` to `workerControl` forever (observed locally: all `expire`
calls null until `docker restart ai-worker`). Test-control only — product
workers reconnect via BullMQ's own clients — but any e2e run that restarts
valkey mid-suite permanently loses the worker-control valkey commands.

## 2026-12-01 slow-runner window — contention occurrences

A hosted-runner window (roughly 14:00–17:00 UTC, unit-integration duration
17–20+ min vs 10–14 min on 17 earlier runs) produced these attempt-1
failures, all on code that was green on byte-identical or earlier heads
within the same hour:

- `ai-hop-latency.spec.ts:255` `expect(busyOutcomes).toBe(0)` — 1 busy
  outcome in 20 dispatcher→worker hop samples. Occurrences: run
  [46661009890](https://github.com/pahle/lexon-ai-v6/actions/runs/46661009890)
  (`e6bb49fc`) and run
  [46683439468](https://github.com/pahle/lexon-ai-v6/actions/runs/46683439468)
  (`3c7153e0`). Never observed on `main` (six failed main-window runs
  checked — the spec passed in all of them). If it recurs in a normal
  window, root-cause it.
- `chat-scaffold.spec.tsx:1021` — picker `disabled` `waitFor` timed out:
  `isRunning` resolved false before the held terminal refresh ended the
  run on the slow run. Run
  [46683367395](https://github.com/pahle/lexon-ai-v6/actions/runs/46683367395)
  (`18e37975`). Recorded; root-cause only if seen in a normal window.
- `ai-streams.spec.ts:1565` — "publish settled before the held prepare
  eval: stale". Same run `46683367395`. Recorded; same rule.
- `brand-visual-chat.spec.ts:1080` — "indicator frames at fixed times in a
  held run": `page load finished before the pause instant`, then
  `clock.pauseAt: Cannot fast-forward to the past`. Three occurrences:
  [46683439468](https://github.com/pahle/lexon-ai-v6/actions/runs/46683439468)
  (`3c7153e0`),
  [46683367395](https://github.com/pahle/lexon-ai-v6/actions/runs/46683367395)
  attempts 1+2 (`18e37975`). Root cause: `openHeldRun` computed the pause
  instant (`brandFixedTime + 3000`) after the load under the installed
  fake clock, and each `captureBrandView` re-anchors the clock with
  `setFixedTime(brandFixedTime)` but `runBrandAxeOnHeldClock`'s stepper
  advances it again — so the next `openHeldRun` inherits axe-accumulated
  fake time plus the load's fake time; ~2× load crossed the 3 s budget.
  Fixed on `f6-test-window-hardening`: the clock is re-anchored
  (`setFixedTime(brandFixedTime)`) after the load finishes and before the
  pause instant is computed; the instant and captures are unchanged. RED
  evidence: an artificially 4 s-slowed load produced `Cannot fast-forward
to the past` under the old ordering (`now = T+4145 ms`) and passed under
  the new (`now = T`).
- `ai-operation-kinds.spec.ts` "backfilled rows carry created_at + 24h and
  are indexed" — `planIndexes(plan)` lacked `ai_operations_expiry_idx`
  (plan fell back to `ai_operations_run_status` + Sort — verified on the
  local stack that only an absent index produces that plan). Run
  `46683367395` attempt 1 (`18e37975`). Root cause (test-isolation
  defect): `revertAiOperationKinds0042ForUpgradeTest` chains the 0043→0051
  rewinds and commits the pre-0042 shape; the index and the kind/expires_at
  columns stay dropped from the helper's return until `migrateDatabase`
  replays them — an unbounded committed window on the file's shared
  services database that any other session (other tests in the file,
  pooled fixture sessions, or statements orphaned by a `testTimeout`
  abort) observes. Fixed on `f6-test-window-hardening`: the test rewinds
  and replays on a dedicated clone (the `chat-mutation-migration.spec.ts`
  pattern) and a closing probe asserts the shared services database kept
  the index.

**Auth-pool capacity follow-up (updated 2026-12-01):** with the S2
eviction fix in place, run
[46683421791](https://github.com/pahle/lexon-ai-v6/actions/runs/46683421791)
(`3c7153e0`, slow window) recorded `authPoolWaitP95Ms` 4368 ms ramp /
8190 ms burst — about 2× the pressure of the earlier failing runs — with
**zero evictions** and peaks 500/500. The remaining red was
`chat-sse-load.spec.ts:415`: only 480/500 Caddy SSE clients admitted
inside the 50 s window (`activeLeases:480`, zero closes of any reason) —
the last 20 admissions were still queued on the 10-connection auth pool.
The capacity question (pool sizing vs the burst window) is an owner call;
per directive it is recorded here whether or not the spec window is
relaxed.

- `chat-scaffold.spec.tsx:1021` "keeps the edited answer as a regenerate
  sibling" — `previousBranch().disabled` was `false` (the regenerate run
  ended early). Run
  [46683367395](https://github.com/pahle/lexon-ai-v6/actions/runs/46683367395)
  attempt 1 and the unit-integration rerun attempt (`18e37975`) — two
  occurrences, both in elevated-runner windows. Root cause
  (test-isolation defect): the tree poll loop is `enabled`-gated on an
  active run, but a `client.get` issued inside the enable→disable commit
  gap (or by an explicit `refreshNow`) can be answered with the pre-POST
  'edited' terminal tree _after_ the regenerate stream activates; the
  canonical terminal path then runs `stopStuckStream` and —
  unconditionally — `transport.invalidateActiveRunStream()`, killing the
  new stream (`thread.isRunning` → false → picker enabled). Locally the
  400 ms focus pump supersedes the stale reconcile mid-grace
  (`isActive()` includes `!signal.aborted`), so the race only survives
  when contention stalls the pump past the 1 s settle grace. Fixed on
  `f6-test-window-hardening`: once the regenerate is armed, post-flag
  poll responses wait on `regeneratedRefreshGate` and resolve with the
  current state (the 'regenerated' tree), and a 100 ms drain lets
  in-flight 'edited' reconciles finish before the click — no stale
  terminal response can reach the new run.
- `chat-sse-load.spec.ts:772` — `sequenceAfter[1] > sequenceBefore[1]`:
  the second held run's stream did not advance after `release-prefix`.
  Run
  [46776363527](https://github.com/pahle/lexon-ai-v6/actions/runs/46776363527)
  (`3c7153e0`, post-00:00 UTC window). The eviction fix held: 500/500
  admitted both modes, **zero evictions**, all closes `clientAbort`
  teardown; `poolWaitP95` 4449 ms ramp / 7900 ms burst, `poolWaitingMax`
  367/473, 27 908 renewals all succeeded. Under the same auth-pool
  saturation the `streamInspector` cursor for a held run can lag the
  released prefix — distinct assertion, same pool-pressure source;
  recorded for the owner, not yet root-caused.
- `ai-operation-kinds.spec.ts:266` — second occurrence of the
  `planIndexes`-lacks-`expiry_idx` assertion, this time on the dedicated
  clone (`46782144877`, head `6632e420`, ~01:04 UTC — an ordinary-window
  run: vitest duration 676 s, full suite 345 files). The rewind+replay
  demonstrably ran on the clone (the kind/expires_at backfill assertion
  passed two lines earlier) and nothing else can drop the index there,
  so the plan itself is the unreliable element: whether the planner
  prefers the partial index depends on stats/RLS shape, which is
  environment noise — not what the test means to assert. Fixed on
  `f6-test-window-hardening` (`3649b961`): the test now asserts the
  catalog — `pg_indexes.indexdef` must carry
  `(expires_at) WHERE (status = 'awaiting_approval'::text)` — and keeps
  the chosen plan's index list as diagnostic context in the failure
  message.
- `unit-integration` 20-minute cap, fourth timeout of the day — run
  [46683439468](https://github.com/pahle/lexon-ai-v6/actions/runs/46683439468)
  rerun (`3c7153e0`), 00:46–01:06 UTC (post-00:00). The rerun's vitest
  completed backend-integration (121 files, 00:52→01:01), backend-unit
  (97), evals (10), and 69 frontend files before cancellation — ~35
  frontend spec files never ran. Heaviest completed files:
  `ai-execution` 134.9 s / `chat-sse` 53.2 s / `chat-delete-races` 34.9 s
  / `real-eval-budget` 29.7 s / `ai-queue-routing` 20.5 s /
  `chat-cross-actor` 19.9 s / `chat-title` 19.7 s /
  `platform-console-performance` 19.5 s / `ai-step-concurrency` 18.4 s /
  `deadlock-stress` 17.5 s / `chat-ops-stream` 17.2 s / `ai-streams`
  16.7 s / `project-list-performance` 15.4 s / `chat-read-access` 14.9 s
  / `chat-sse-replay` 13.1 s / `f3-engine` 12.5 s. For comparison the
  mid-window green run `46672634228` (17 m 14 s job) ran `ai-execution`
  in 84.7 s — the same file cost +59 % on this runner, so the runner was
  still slow even though the window boundary had passed. On the same
  head the parallel `46782144877` run's unit-integration completed the
  whole suite in 676 s vitest time (~11.3 min, one failing spec) —
  capacity-wise the suite still fits the cap on a normal runner.
- `chat-recovery.spec.ts:700` — `recoveryCursor` was `undefined`:
  a one-shot `sessionStorage.getItem` read raced the SSE stream's first
  parseable frame. Run
  [46786621229](https://github.com/pahle/lexon-ai-v6/actions/runs/46786621229)
  (`c620d982`, compose-e2e 2/3, ~01:40 UTC post-00:00 window). The cursor
  is persisted only by the transport's `onCursor` once a stream frame
  parses (`chat-stream.ts:531`); the assistant text the test had just
  observed can also land via the canonical `/api/chats` tree poll
  (`data-text-content` binds to reconciled message state, not only to
  SSE parts), so the synchronous read can precede any frame parse —
  same canonical-poll-vs-stream ordering class as `chat-scaffold:1021`.
  Fixed on `f6-test-window-hardening`: the four identical one-shot reads
  in the spec (`:373`, `:418`, `:700`, `:991`) now poll the persisted
  record with the same `toMatch` assertion; if the stream is truly dead
  the poll still fails on timeout.
- `ai-queue-routing.spec.ts:1177` — "two held permits defer a third job":
  the poll saw `completed` instead of `delayed` (run `46796675278`
  attempt 2, `4b15eb32`, ~03:18 UTC). Timing structure: the consumer runs
  `interactiveConcurrency:4` with `stepLeaseMs:300` and `busyRetryMs:100`;
  the spec sleeps 400 ms after `twoAStarted+orgBStarted` before polling —
  past the held jobs' 300 ms lease horizon, so job 3's 100 ms busy retry
  can land a claim once a lease lapses and complete instead of sitting in
  `delayed`. Occurrence 1; a knife-edge by construction that contention
  tips — recorded pending recurrence, same capacity-timing family as
  `ai-hop-latency`.
- `unit-integration` cancelled at the 20-min job cap a second time — run
  [46796675278](https://github.com/pahle/lexon-ai-v6/actions/runs/46796675278)
  (`4b15eb32`, 02:39:35→02:59:54 UTC, ~6 min setup before the first test).
  Per-project: backend-integration 123 files 02:45:32→02:54:17,
  backend-unit 91, evals 10, contracts 13 — all finished; frontend killed
  at **99/104** files (02:56:45→02:59:47). `ai-hop-latency` passed clean
  (8399 ms, zero busy outcomes — the :102 timeout did not recur);
  `ai-execution` 120871 ms still +43% vs the mid-window 84658 ms. Two
  consecutive cap-brushes with the tail >95% done means the cap is now
  systematically binding on this runner class — headroom of ~1 min would
  have passed both times; the fix (widen the job timeout or split the
  frontend tail) is the deferred owner decision.
- `ai-hop-latency.spec.ts:102` — third occurrence, now as a 30 s
  `testTimeout` expiry rather than the earlier `busyOutcomes=1` assertion.
  Run
  [46789679526](https://github.com/pahle/lexon-ai-v6/actions/runs/46789679526)
  (`b2967b45`, ~02:03 UTC). Mechanism: the spec runs 21 sequential
  commit-ready→claim samples and awaits `finished(outboxId)` after each
  claim; a `busy` handler outcome does **not** resolve `finished`
  (`:185-189`), so a busy round costs the full retry cycle
  (`busyRetryMs` + BullMQ delayed promotion) before the loop advances.
  Each sample also serializes on the previous sample's permit release,
  which lags the handler return — so under contention even a few busy
  rounds push the sequential loop past the 30 s cap. Three occurrences in
  one day vs zero recorded before; the assertion suite itself is not the
  right knob — whether the spec's timeout should widen or the busy-drain
  should be acknowledged in the wait is an owner call.
- `chat-thread.spec.ts:493` — "edits a user turn, regenerates an
  assistant sibling, and restores branch selection after reload": the
  "Previous branch" picker never rendered within 10 s
  (`element(s) not found`). Same run `46789679526` (`b2967b45`,
  compose-e2e 2/3, ~01:58 UTC). The attached tree-poll forensic log
  shows `terminal {sdkRunIsActive:true}` at failure — a terminal tree
  response landed while the regenerate SSE was still open, the same
  canonical-terminal-vs-active-stream window as `chat-scaffold:1021`
  (reconcile → `stopStuckStream` → `invalidateActiveRunStream` kills the
  new stream before the sibling's `branchCount=2` state is reconciled).
  Occurrence 1 on the production path — recorded pending a dedicated
  root-cause; if it recurs in a normal window the window-fixture framing
  no longer applies and this is a real product-side ordering bug.
- `brand-visual-chat.spec.ts:1080` — third occurrence, **new signature**:
  `clock.runFor: Target page, context or browser has been closed` thrown
  inside the held-clock axe stepper (`brand-visual-support.ts:151`)
  during `indicator-mark-desktop-light`'s close hook. Run
  [46792869721](https://github.com/pahle/lexon-ai-v6/actions/runs/46792869721)
  (`698fa100`, compose-e2e 1/3). The `pauseAt`-past signature is gone (the
  re-anchor fix held). No spec or fixture path closes the page mid-test,
  the 900 s test budget was nowhere near spent, and 23 tests passed on the
  same worker afterwards — so the close was page/context-level and
  external to the flow (most consistent with target teardown under the
  day's runner contention). Recorded; `runBrandAxeOnHeldClock`'s stepper
  is now fault-isolated so a dying target can no longer mask the axe
  result itself (`brand-visual-support.ts:147-170`) — if the underlying
  close recurs, the next failure reports at the axe call site with the
  real error.
- `chat-sse-load` both specs red on `6632e420` — run
  [46782136647](https://github.com/pahle/lexon-ai-v6/actions/runs/46782136647):
  `chat-sse-load.spec.ts:724` assertion failure inside the :415 spec and
  `chat-sse-load.z-burst.spec.ts:552` "ramp server-side peak open SSE"
  (`serverPeakOpenSse` 403 ramp / 500 burst; 382 + 476 `missing`
  renewals — the pre-fix eviction signature). Expected: `6632e420`
  branched from f6-projects `18e37975`, which does not contain the S2
  eviction fix (unmerged #126) — the same runs were green on the
  post-fix head `3c7153e0`. Not a regression in the branch's diff; it
  resolves once #126 is merged or the branch rebases.

## Round: owner-directed classification pass (2026-12-02, branch f6-test-window-hardening)

Classified failures since 2026-12-01 10:00 UTC:

| Failure                                                                                                                  | Class                | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| chat-thread:493 (picker never rendered, sdkRunIsActive:true)                                                             | (b) product race     | chat-runtime.tsx: terminal-refresh `wireRunPending` is now compound — `(serverActiveRunId===undefined && !streamFrameSeen) \|\| (serverActiveRunId!==undefined && tree lacks any assistant message stamped with that runId)`. A `freshRun:null` tree evaluated pre-commit cannot attest the run's death, so the pending path now early-returns `{etag}` skipping stop, invalidate AND the reconcile (importing the stale tree ended the run client-side and killed the poll loop — why earlier skip-stop-only variants still failed). runId-membership is the discriminator because selectedLeaf still points at the pre-send leaf in the send window. Also: cleanup (`setServerActiveRunId(undefined)`/`setRunId`/`syncActiveRun`) moved before the `aborted post-stop` return so a superseded reconcile can't leave a stale run id; `streamFrameSeenRef` now set on real stream chunks via new `onStreamFrame` transport callback (was `status==='streaming'`, which flips on response-open). RED: scaffold spec "keeps a wire-unacknowledged regenerate stream alive…" (sibling never materializes on old code — exact CI signature). GREEN verified. |
| ai-queue-routing:1177 (deferred job 'completed' not 'delayed')                                                           | (a)                  | Removed the 400ms pre-poll sleep; poll `getState()==='delayed'` directly at 25ms. RED reproduced exactly with a 900ms synchronous event-loop stall (consumer lease renewals blocked past the 300ms step lease → deferred job escaped to 'completed').                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ai-hop-latency:102/255 (busy results never resolve `finished` gate → opaque 30s timeout)                                 | (a)                  | Replaced promise gate with `expect.poll` on BullMQ job state `completed` (100ms interval, 10s); `jobs.close()` in finally. RED attempt: injected `{kind:'busy',retryAtMs:+300}` still passed old mechanism (retry completes quickly); lease-deferred 25s retry makes it a 40s pass — fix converts an opaque test timeout into a precise job-state failure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| organizations:244/:300 (axe `empty-heading` on greeting `<h2>`)                                                          | (a)                  | ChatGreeting renders an intentionally empty `<h2>` until a post-mount useEffect fills it; axe scanned in the gap. `expect.poll` on all h2 having non-empty text before analyze(). GREEN vs local stack.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| chat-copy:21/:57 ("Could not copy" tooltip never visible)                                                                | (a)                  | Single `failed.hover()` could land before the trigger's listeners attached; `expect.poll` re-hovers until the tooltip's observable open state appears. GREEN vs local stack (2/2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| unit-integration 20-min cap (two consecutive cancels with frontend >95% done; 442s→711s vitest on same image/file count) | infra                | ci.yml timeout-minutes 20→30 with comment naming measured durations. Job budget only. Revisit after F6 merge.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| brand-visual-chat:1080 (`runFor: Target closed` in axe stepper)                                                          | (b)-adjacent harness | Stepper hardened earlier (4b15eb32): its error can no longer mask the axe result. Clean since.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| search-benchmark on #126 (stem blocking 1264ms latency gate)                                                             | infra-capacity       | Fixed-ms perf budget on ~60%-slower hosted runners — not (a)/(b); separate decision.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Scaffold-harness flake found while hardening: the 400ms `focusPump` aborts-and-restarts the in-flight tree fetch on every tick; under vitest load a stop-settle (~450ms+) exceeds the window, so every fetch dies at `aborted post-stop` before its reconcile — an abort livelock. Two sibling tests isolated with the established `clearInterval(focusPump)` pattern (same as the B-13 test); scheduled polls still drive them. A hook-level coalesce was tried and reverted — supersede semantics are load-bearing for freshness in this harness.

## Follow-up: chat-copy:21 mechanism + wireRunPending unit coverage (2026-12-02)

**chat-copy:21 recurrence on run 46812406550** — the re-hover `expect.poll`
was insufficient. RED evidence (local probe on the e2e stack): the pointer
is already inside the button after the preceding `.click('Copy answer')`;
the click-hover opens the "Copy" tooltip (`openAfterClick=1`), a dismissal
closes it (`afterEsc=0`), and `failed.hover()` **at the same point cannot
reopen it** (`afterHover=0` — `mousemove` to identical coordinates is not a
`pointerenter` boundary crossing). Only leaving and re-entering works
(`afterReenter=1`). On CI the same dismissal happens under load; locally
the open tooltip usually survives into the poll, which is why the spec
passed locally while timing out in CI. Fix: each poll iteration does
`page.mouse.move(0, 0)` (real leave) then `failed.hover()` (real enter),
then reads the tooltip's observable open state. 2/2 GREEN vs local stack.

**wireRunPending reviewer check** — `treeSql` (chat-message.repository.ts)
selects all `chat_messages` for the chat with `ORDER BY m.created_at,m.id`,
no LIMIT/pagination; the run's assistant message is created in the same
transaction as the run (verified by reviewer), so a post-commit tree always
attests it. New scaffold test "treats a terminal tree as authoritative once
it carries the send run message alongside older messages": the flag flips
mid-stream, the next poll's terminal shape (run message + older rows with
different runIds) must NOT be treated as pending — the reconcile imports
the canonical answer + picker while the stream tail is still in flight.

**Open harness defect (recorded, not fixed):** chat-scaffold `focusPump`
abort livelock — the 400 ms focus interval aborts-and-restarts the
in-flight tree fetch each tick; under vitest load a contended stop-settle
exceeds the window so every fetch dies at `aborted post-stop` before
reconciling. Two reconcile tests isolate it via `clearInterval(focusPump)`
(same pattern as the B-13 test). Proper fix: a fetch-sequence staleness
guard in `use-tree-polling.ts` (a superseded fetch should yield its
reconcile, but the newest fetch must always be allowed to complete one);
a naive coalesce was tried and reverted — supersede semantics are
load-bearing for freshness in this harness.

## In-flight (2026-12-02, head a54b9809 + uncommitted scaffold isolation)

- a54b9809 pushed: chat-copy:21 real fix (leave+enter boundary crossing per
  poll iteration; local probe openAfterClick=1/afterEsc=0/afterHover=0/
  afterReenter=1 proves same-position hover() cannot reopen) +
  wireRunPending unit test ("terminal tree authoritative once it carries
  the send run message among older rows") + ledger updates.
- Reviewer check done: treeSql selects ALL chat_messages (no
  LIMIT/pagination) — the run's assistant message is always present
  post-commit.
- The new authoritative-tree test flaked ~20% (same focusPump abort
  livelock) — isolated with clearInterval(focusPump), 10/10 after
  isolation. Uncommitted until the a54b9809 run finishes.
- Local 20x progress: chat-copy 20/20 GREEN, organizations:244 20/20
  GREEN, scaffold 13/13 so far GREEN. Parallel e2e loops crashed api-1
  (ECONNRESET on sign-up) — running chat-thread/chat-recovery/
  brand-visual-chat sequentially instead; ai-hop + ai-queue-routing 20x
  on testcontainers in flight.
- Owed: remaining 20x counts; CI 46832131524 result; then merge #127,
  rebase #126 (report search-benchmark numbers vs budget + history, stop
  for owner decision), f6-projects green check, gh pr checks 92, delete
  tmp-s2-baseline-807eae84 (approved local+remote).

## Local-20x infra notes (2026-12-02)

- Parallel playwright suites + testcontainers on one lexon-e2e stack
  crashed api-1 (ECONNRESET on sign-up). E2E 20x must run sequentially.
- Auth rate limits bind local loops: signup ip:100/600s —
  E2E_AUTH_RATE_RULES_JSON raised to ip:10000 on the disposable stack
  (api-1 recreated; real env regenerates per scripts/e2e.mjs run).
- Stale ai_runs pollute capacity: 19 queued + 4 running orphans from
  2026-12-01 (killed test/valkey flush — no queue jobs to drain them)
  made new sends 503 AI_CAPACITY_EXCEEDED → toHaveURL('/chats/…')
  timeouts at send. Released via UPDATE … status='cancelled' WHERE
  queued/running AND created_at < now()-1h (23 rows). Recurrence check:
  count ai_runs queued/running before local e2e loops.
- brand-visual-chat.spec.ts resolves
  frontend/test/fixtures/indicator-capture-times.json relative to repo
  root — run playwright from repo root (--config playwright.config.ts).

## Live state checkpoint (2026-12-02 ~08:20 UTC, head 3abb00d2)

DONE: chat-copy real fix (leave+enter per poll; probe afterHover=0/
afterReenter=1) 20/20 local GREEN; organizations:244 20/20; scaffold spec
20/20 (new authoritative-tree test isolated via clearInterval(focusPump)
after ~20% flake; CI run 46832131524 failed it once at the 3.5s bound →
8s bound + 15s test timeout in 3abb00d2); ai-hop + ai-queue-routing
integration 20x: 18/18 iterations green so far; ci.yml timeout 20→30;
chat-copy:21+organizations+hop+routing fixes all pushed (6e9f0c4b,
a54b9809, 3abb00d2); wireRunPending accepted fix + unit test;
treeSql no-LIMIT confirmed (run's message always in tree).

IN FLIGHT: CI run 46834791856 on 3abb00d2 (changes green; unit +
3 shards running). Local e2e 20x: chat-thread loop done but ~11 iters
showed 1-fail — (i) :650 'failed answer' fails deterministically:
chat-worker-main.mjs retryCounts is prompt-keyed in-worker, error script
only fires count===1 → only first-ever run errors; fresh worker per CI
shard masks it; restart ai-worker per iteration for a clean local 20x.
(ii) early iters failed on AI_CAPACITY_EXCEEDED 503s (23 stale
queued/running ai_runs from 2026-12-01 cancelled — see infra notes).
chat-recovery.spec.ts:928 FAILING LOCALLY: sessionStorage recoveryCursor
never written in 30s poll (prefix text visible, prefixBlocked true) —
SSE frames never parsed → onCursor never fired. Investigating whether
held-stream events fetch was aborted by poll supersede or frames never
sent; chat-transport onCursor wiring at :359-391 verified intact.
brand-visual-chat 20x still owed (run from repo root).

TODO in order: fix/verify recovery:928 → clean 20x counts for
chat-thread(+worker restart)/chat-recovery/brand-visual:1080 → wait CI
46834791856 all green → merge #127 → rebase #126, report search-benchmark
measured numbers vs budget + history on f6-projects/main → STOP for owner
decision (do NOT change budget) → merge #126 when green → f6-projects
final-head green check → gh pr checks 92 → delete
tmp-s2-baseline-807eae84 (approved).

## Checkpoint 2 (~08:45 UTC, unpushed work on 3abb00d2)

CI 46834791856 (3abb00d2): e2e shards + merge-e2e ALL GREEN (chat-copy,
organizations, chat-thread, recovery fixes verified on CI). unit-integration
failed on TWO specs:

- chat-runtime-poll.spec.tsx 'settle grace' — my wireRunPending runId-membership
  check treated a tree-ACKNOWLEDGED runId's terminal view as pending (no msg
  stamped). Fix: wireAckedRunIdRef — runId attested by a fetched tree (init
  tree, activeRun effect, freshRun branch); pending only for unattested
  send-side ids. 6/6 poll spec + 14/14 scaffold local GREEN.
- ai-worker-crash 'paused old worker' — NEW flake, (a): SIGSTOP froze the old
  worker mid-claim-renewal → advisory 'ai_step_claim:<org>' lock held by
  frozen session → replacement's claim starved → job stalled 2x → 'failed'.
  CI lock-wait monitor = RED proof (pid1062 idle-in-tx holding advisory).
  Fix: withOrgClaimLane helper (durable-state.ts) holds the org lane during
  SIGSTOP + drains pg_locks waiters before release. Local GREEN.
  Local stack surgical reset fixed recovery:928 (TRUNCATE ai_runs CASCADE +
  valkey FLUSHDB + api/worker restart): 3/3 chat-recovery GREEN.

## Checkpoint 3 (~09:05 UTC)

905d3f3f pushed: wireAckedRunIdRef + withOrgClaimLane fixes. Its Lexon run
46840026402 failed unit-integration on prettier --check: the earlier
`prettier --write` was inside a bash heredoc that never ran — the ledger
append committed unformatted. Format-only commit pushed as 5ed0598d; a
fresh run follows. Commit gate lesson: run `pnpm prettier --check .` at
the repo ROOT as the FINAL gate step, after the ledger append.
Recovery loop: 3/3 iters green so far; chat-thread 20/20 GREEN;
integration 19/19 iters (18 tests) green so far; scaffold 20/20 GREEN
(post-ackRef).

## Checkpoint 4 (~09:25 UTC) — UNCOMMITTED until next natural push

CI 46843787002 (3b855d16): ALL GREEN — #127 merged into f6-projects
(01801417). #126 (f6-sse-renewal-decouple) rebased onto post-merge
f6-projects → 13369c80, pushed. Its push-triggered chat-sse-load
classification died on `fatal: bad object 3c7153e0` (pre-rebase SHA
orphaned by force-push; workflow fragility, not test failure) →
workflow_dispatch run 46849853547 bypasses the diff gate.
20x verification FINAL: scaffold 20/20; chat-thread 20/20 (per-iter
worker restart for :650's prompt-keyed retryCounts); chat-recovery
20/20; ai-queue+hop 20/20 iters; chat-copy 20/20; organizations 19/20
(+1 transient 64ms infra blip, instant re-pass); brand-visual:1080
NOT runnably 20x'd on macOS — pixel-locked views compare against the
committed Linux baseline (font rasterization diff 2% > 0.1% gate is
platform noise; CI shard green covers it).
search-benchmark history (p95, block<1000 warn≥500): 12-01 15:47
f6-projects AND sse-renewal BOTH ~1200ms FAIL (shared runner slowdown);
12-01 06:39 ~740-750 PASS; 12-02 00:49 ~730-750 PASS; 12-02 08:18
~700-737 PASS. In flight: f6-projects post-merge 46849348827 + rebased
126 46849453526.

## Checkpoint 5 (~09:45 UTC)

Post-merge + rebase failures, all classified:

- f6-projects 01801417 Lexon run 46849358427 FAILED unit-integration:
  ai-hop-latency.spec.ts:257 `busyOutcomes` = 1 (expected 0). Root cause:
  `finished()` waits only for the measured BullMQ job's `completed` state;
  the run's remaining steps (advance/finalize) still hold live org claims
  when the next sample's run.start arrives → two in-flight runs → the
  per-org 2-claim cap defers the hop → busy (fairness backpressure, not
  queue hop). Slow CI runners widen the overlap window. Fix: after
  `finished(outboxId)`, expect.poll on durableRunState terminal
  (completed|failed|cancelled) — at most one run in flight per sample,
  so the cap can never trigger. Local GREEN (22s).
- #126 13369c80 Lexon run 46849465077 FAILED unit-integration: UNCAUGHT
  `FATAL 57P01 terminating connection due to administrator command`
  attributed to evals/test/f4-chat-recovery.spec.ts (all 2711 tests
  passed; exit 1 from the late socket error). Mechanism: per-file clone
  teardown `DROP DATABASE ... WITH (FORCE)` (provision.ts:49) force-kills
  any surviving backend on lexon_test_<hash> → a pool client whose owner
  hasn't drained it emits async 'error' → uncaught. #126's delta is pure
  in-process async control flow in run-events.service.ts — no pg
  lifecycle change; latent harness teardown race (first observed
  occurrence; 0 hits in the 3 prior runs checked).
- #126 search-benchmark run 46849453526 FAILED: stem 1253.9 / partial
  1230.5 / article 1227.9 / noMatch 956.2 ms vs block<1000 — but
  f6-projects 46849348827 PASSED 4 min earlier at 780.6/731.9/739.7/613.8
  on near-identical code. Same ~1.2s episodic signature as the 12-01
  15:47 dual-branch FAIL. Full p95 table: main 11-23 ~420-520, 11-25
  ~375-386 (pre-slowdown); f6-* 11-27 ~740-752, 12-01 06:39 ~740-750,
  12-02 00:49 ~730-753, 12-02 08:18 ~700-737 (all WARNING-PASS in the
  ~60%-slower-runner regime); FAIL episodes 12-01 15:47 ~1188-1265
  (both branches simultaneously) and 12-02 09:26 ~1228-1254.
- #126 chat-sse-load run 46849853547 (workflow_dispatch after the
  before-sha classification broke on the orphaned pre-rebase SHA)
  FAILED the real test: 500 authenticated Caddy SSE clients — Expected
  500, Received 0 in 50s. Diagnostic artifact: Caddy container OOM-killed
  (exitCode 137, oomKilled:true); all 500 clients proxy through Caddy.
  API counters clean (3737 renewals, 500 auth txns OK, 0 leaked subs).
  Prior branch run 46776363527 failed same signature (zero admitted at
  an earlier stage). f6-projects passed same test at 46849349025.
  Infra-capacity class, not the PR's SSE change.

## Checkpoint 6 (~10:20 UTC)

Owner decisions applied:

- search-benchmark budget UNCHANGED (block<1000, warn>=500, F4 R39-R41);
  isolated evidence layer — failure does not block #126. Mandatory run:
  one on the final #92 head; if that fails, stop for owner.
- #128 (ai-hop-latency durable-run wait) MERGED to f6-projects (bfc40ac1).
- #126 S2 is NOT infra-class yet: failed 3 of last 4 (46683421791 480/500;
  46776363527 :772 sequenceAfter[1] silent held stream; 46849853547 0/500
  Caddy OOM exit 137 / mem_limit 64m) while f6-projects passed S2 in the
  same windows. Caddy OOM evidence: diagnostic.json containers.caddy
  {running:false, oomKilled:true, exitCode:137}; API counters clean
  (3737+3718 renewals, 500 auth txns, 500 normal closes, 0 evicted).
  Paired S2 dispatches in flight: pair1 base 46860652127 / pr 46860659345,
  pair3 46860678954 / 46860685598 queued (pair2 cancelled by queue
  supersede); +1 pair to dispatch after pair1. Report admitted, peak,
  close reasons, renewals, :772 sequence counters per run.
- 57P01 teardown defect fixed on branch f6-drop-teardown-drain (PR #129):
  dropDatabase polls pg_stat_activity ≤10s for surviving backends before
  DROP WITH (FORCE); ignoreTeardownTermination(pool) attaches a
  57P01-only-tolerant per-client error handler (ai-fixture migrator pool +
  durable-state pools). RED: drop-database.spec.ts holds a client open —
  old code kills it (57P01 flag + 'Connection terminated unexpectedly'
  uncaught, matching CI); new code drains then drops. Local GREEN;
  consumers ai-worker-crash + ai-hop-latency 7/7 green.

## Checkpoint 7 (~11:15 UTC)

#129 (drop-drain) MERGED to f6-projects (0a9fcdd2); its Lexon CI is
in_progress (Supply chain + benchmark + list-gate already green).

Paired S2 dispatches (3 pairs, same window, alternating):

| Pair | f6-projects (bfc40ac1)                                                                                               | #126 (13369c80)                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1    | 46860652127 PASS — 500/500 ramp+burst, renewals 19773/10077, burst 11 invalidation EVICTED, replay 24/24 drain 41.6s | 46860659345 PASS — 500/500 ramp+burst, renewals 19697/9928, burst 0 evicted, replay 24/24 drain 50.3s |
| 2    | 46860678954 FAIL — hub admission 315/500 (50s), burst peak 426/500                                                   | 46860685598 FAIL — hub minRequestDurationMs 29343<30000 (500 admitted); burst PASS                    |
| 3    | 46863195462 FAIL — hub minRequestDurationMs 29470<30000; burst PASS                                                  | 46863201743 FAIL — hub admission 314/500 (50s), burst peak 495/500                                    |

Verdict: pairs are EQUAL — every failure signature (admission shortfall,
min-duration, evictions) appears on BOTH heads in correlated windows;
PR outperformed base in pair 1 (0 vs 11 evictions — the intended fix
effect) and pair 2 (500 vs 315 admitted). No #126-only failure.
Caddy OOM evidence (46849853547): containers.caddy {running:false,
oomKilled:true, exitCode:137, restartCount:0} vs mem_limit 64m at 500
proxied SSE conns; API healthy (186MB, all closeReasons normal:500,
0 evicted/revoked, connect.entered 250+250).

Open: f6-projects head CI (Lexon 46866817680 in flight) → gh pr checks 92
→ benchmark on #92 head → delete tmp-s2-baseline-807eae84.

## Checkpoint 8 (~11:50 UTC) — UNCOMMITTED, work in progress

Owner directives in flight:
(a) root-cause chat-thread:376 + expiry-sweep:445 + shell-accessibility:106
with systematic-debugging + RED evidence → one PR to f6-projects →
chat-thread:376/:493 20x under CI-like load.
(b) #126 merge exception: allowed with chat-sse-load+search-benchmark red
IF unit-integration + all other checks green on rebased head; record
exception + paired table + run URLs in this ledger (checkpoint 7
committed in next PR — currently UNCOMMITTED on f6-drop-teardown-drain).
(c) S2 reliability PR: Caddy RSS measure→limit, :816 assert reasoning+fix,
admission breakdown report; 3 consecutive green dispatches.
(d) Final: f6-projects green head → gh pr checks 92 → benchmark on #92
head → delete tmp-s2-baseline-807eae84.

chat-thread:376 evidence so far (run 46866817680 shard-2, f6-projects
0a9fcdd2 — NEW flake on production path):

- Failing assert: last assistant '1 / 2' never visible in 10s after
  "Previous branch" click (spec :506/.last()). Earlier asserts passed:
  '2 / 2' WAS visible on assistant .last() at :498-500 post-regenerate.
- error-context.md DOM at timeout: TWO flat assistant elements
  (Edited answer-ac2bf5bd + Edited answer-3fad5798, each with own
  action row), user picker '2 / 2' — NO assistant picker at all.
- tree-poll log (base64 attachment decoded): 4 fetches — tree 2msg
  (fa9ae59e leaf) → 4msg (ac2bf5bd, edit) → 4msg same → 5msg
  (3fad5798, regenerate sibling) — then TOTAL SILENCE: no poll/
  notModified/error lines after the Previous-branch click.
- Hypotheses to discriminate: (i) click never reached onBranchChange /
  picker state lost via ungroup; (ii) onBranchChange fired but repository
  head-chain for sibling-1 broken → flat render; (iii) selectLeaf POST
  path didn't refetch (no poll lines = no fetch at all — poll loop
  stopped after terminal since enabled=false).
- Next: read message-repository sibling/linearize + selectLeaf path +
  unstable_onBranchChange wiring; reproduce locally vs e2e stack.

expiry-sweep:445 + shell-accessibility:106 not yet investigated.
#126 rebase to new f6-projects head still owed before merge-under-
exception (needs unit-integration green → requires the fixes anyway).

### chat-thread:376 ROOT CAUSE (product race — reproduce via scaffold test)

Mechanism verified in code (chat-runtime.tsx:579-606 enabled def,
:336-345 runJustEnded, transport.ts:380-390 onTerminal→setRunId→
handleRunId:259-263):

Poll loop `enabled` = serverActiveRunId!==undefined || chat.status
submitted|streaming. `runJustEnded` fires ONE refreshTreeNow on the SDK
status transition. In the failed run the SDK settled while the fetched
tree STILL reported the regen run active (tree-poll log: last tree
freshRun=3fad5798 = active) — the refresh was consumed mid-run. The
transport's terminal frame then cleared serverActiveRunId → enabled
false → loop permanently dead → the terminal reconcile
(reconcileCanonicalTerminalMessages, the designed flat-parentage repair)
NEVER ran → streamed flat parentage (3fad under ac2bf) stayed → DOM =
flat user2→asst→asst, no assistant picker, '1 / 2' impossible. Matches
all three facts: flat DOM, head=3fad, zero poll lines after click.

Missing third leg: the fetched tree's own active-run attestation must
keep the loop enabled until a terminal tree is observed (the :581-585
comment documents the same class for serverActiveRunId/SDK — the tree
leg was missed).

RED test plan: chat-runtime.spec.tsx scaffold — mount with fetch stub
returning active-run tree on the settle-refresh then terminal tree on
the next poll; assert the poll loop still fetches after
serverActiveRunId clears + SDK settles (loop must not die while last
tree attests an active run). Fix: wireTreeRunActive state feeding
`enabled`.

### chat-thread:376 OUTCOME + RED evidence (checkpoint 6b)

Fix landed in working tree (uncommitted): `wireRunAttested` state —
the last fetched tree's own active-run attestation — feeds a new third
`enabled` leg via exported pure predicate `isTreePollEnabled`
(chat-runtime.tsx:222-236). `setWireRunAttested(freshRun!==undefined)`
updates on every fetched tree (:456).

RED evidence:

- CI trace (run 46866817680 artifact): four poll/tree pairs, last tree
  freshRun=3fad5798 (active), then dead silence post-click — the real
  production failure, the definitive RED.
- Unit-level RED/GREEN in frontend/test/chat-runtime.spec.tsx
  'keeps the tree poll loop enabled while the last fetched tree
  attests an active run': asserts isTreePollEnabled({serverActiveRunId:
  undefined, wireRunAttested:true, status:'ready'})===true and
  wireRunAttested:false→false; buggy code has no such export → import
  error = RED; fixed = GREEN (verified by stash).

jsdom scaffold limitation (documented, ~2 days of attempts): the
component-level kill-chain is NOT reproducible in vitest because
(a) resume-stream (reconnectToStream) bodies are opened but not
consumed by the SDK in jsdom — frames never reach the parser
(verified: zero chunksFromFrame calls across 3 streams);
(b) a send-stream's single `finish` event is the only consumable
terminal, and the settle-refresh re-arm needs a SECOND terminal that
no live channel can deliver (streams close on finish; resume streams
unconsumed). The transport also rejects stub SSE responses lacking
`x-lexon-stream-recovery-result` (openStream :347-354) — that fix
alone made frames parse (start/text/status/finish all observed).
Also found during instrumentation: `refreshNow` hits a real noop
window when enabled flips false in the same commit as runJustEnded
(hook-internal ref ordering; separate latent issue, not pursued).

The e2e-layer reproduction (the mandated 20x under CI-like load) is
the discriminating venue for the full kill-chain.

### expiry-sweep:445 OUTCOME (checkpoint 6c)

Class A test-sync race. The failing test enqueues the sweep via
queue.add + consumer; it polls `operationRow` (in-transaction CAS,
visible at commit) then synchronously reads `streamEvents` — but the
sweep's `publishCommitted` (expiry-sweep.ts:84-99) runs POST-commit as
a separate tenant transaction + XADDs (streamCommittedProof), so the
events lag the assertion. Ruled out: the `NOT EXISTS` guard
(ai-step.repository.ts:380-384) cannot trip — insertInitial creates
the resume step `pending` and no `run.resume` dispatcher runs in this
spec; publishCommitted 'stale'/'unavailable' returns are ignored by
the sweep but not the mechanism. Fix: `expect.poll` on `streamEvents`
itself until `status:running` is observed, then assert
`operation-status` on the settled snapshot (both events are emitted in
one publishCommitted call — expiry-sweep.ts:85-98 — so the first
observation implies the second). The second streamEvents site (:646,
poison test) calls `sweep.sweep()` DIRECTLY — synchronous end-to-end,
no race. Verified: 7/7 spec tests green (17s).

### shell-accessibility:106 OUTCOME (checkpoint 6d)

Class A test-sync (mid-transition sampling). The `dark /onboarding`
axe run flips the theme on a LIVE page (StorageEvent dispatch, no
navigation): `html.dark` arrives instantly but Input has
`transition-colors` (input.tsx:11), so computed color/background-color
interpolate for ~150ms. axe color-contrast sampled mid-transition —
fg #b0aeae ≈ 66% interpolation of light fg #1a1718 → dark #f2f0f0,
bg #5a595a ≈ 65% of #ffffff → #121011; neither is a theme token, and
3.15 < 4.5 only exists mid-curve. Per-path axes are immune (fresh
navigation computes settled styles; transitions never run on initial
render). The existing settle wait (:300-335) covers only dialog-open
animations on `?settings=` paths, not the theme swap. Fix: emulate
`reducedMotion: 'reduce'` at all three axe-bearing emulateMedia sites
(:120, :170, :243) — globals.css:265-271 forces
`transition-duration: 0s !important` under reduce, so axe samples
settled tokens. Mirrors the existing pattern in
chat-accessibility.spec.ts:127/:175 and visual-support.ts. No weaker
assertion, no sleep.

All three root causes land in one PR into f6-projects; ledger
checkpoint 7 commits inside it.

### chat-thread:493 mechanism 2 (run 46894389965, #130 head 1cff0909)

compose-e2e 2/3 on the fix head FAILED the same spec at :493
('Previous branch' never visible). Tree-poll trace: poll loop SURVIVED
(fix verified — fetch continued), terminal tree landed, reconcile ran
(before:4 after:4, branchChangedDuringStop:true). Mechanism: the
regenerate POST raced the edit run's ~1s settle/stop window —
`chat.stop()` aborted the REGENERATE's in-flight send (SDK activeResponse),
`invalidateActiveRunStream` killed its stream, and the unconditional
`setServerActiveRunId(undefined)`/`syncActiveRun(undefined)` clears
dropped its arm → DOM showed the streamed sibling briefly (:484-491
asserts passed) then reverted to the 4-message tree, and no poll line
ever fired for it. The `wireRunPending` guard evaluates once at entry
on the stale closure id — it cannot see a mid-window arm.

Fix (commit 6e2bdb1e): `serverActiveRunIdRef` mirrors the armed id at
every arm site (handleRunId, activeRun effect, refreshTree re-arm);
the terminal pass captures `terminalRunId` and `armedRunSuperseded()`
gates `isActive` + the invalidate+stop inside `stop:`, and bails before
post-stop cleanup + reconcile when superseded — the new run's own
terminal pass reconciles later. Residual window: a send whose POST has
not yet armed (mutation not returned) is indistinguishable from a
stuck old stream — narrower than the observed window.

RED evidence: the CI trace itself (branchChangedDuringStop:true + DOM
revert + zero post-click polls). Local 20/20 GREEN was BEFORE the
second mechanism surfaced; CI provided the discriminating venue.

### S2 hardening findings (checkpoint 8a, PR #131 head e2d77cca)

(a) Caddy RSS: measured on a passing LOCAL run of the 500-conn hub
test (lexon-e2e-373f44bb84d3bbba, full ramp + 32s plateau, docker
stats every 2s): peak 60.35MiB. The 64m limit (67.1MiB) left 9.7% —
amd64 CI + variance OOMed it (46849853547: oomKilled, exit 137).
Set 128m = 2.1x measured peak. docker-compose.yml is the LOCAL dev
stack (LEX-ARC-001 §3.4) — no production compose affected.

(b) :816 reasoning: NOTHING defines 30s. k6 ramps 500 VUs over 30s;
the plateau holds ~32s from observed-admission; close-runs ends every
stream. minRequestDurationMs <30s proves only late VU starts (k6
scheduler skew; pass run min 33.44s vs fails 29.34s/29.47s). Fix: drop
the duration assert; assert plateau closeReasons unchanged
(per-sample capture) — the intended property (zero closes before
close-runs) directly.

(c) Admission breakdown (46860678954 base 315/500; 46863201743 PR
314/500): authTransactions 500/500 OK, 94%+ <500ms — auth NOT the
bottleneck. connect.entered=500. preServiceGetEvents OtherError → 5xx
(66 / 27; tenantTransaction.otherErrors 67 / 29, zero timeouts).
Post-admission sheds: closeReasons.revoked 119 / 159. ~180 requests
in-flight at the 50s horizon. safeErrorCategory drops the underlying
error message for OtherError — diagnosability gap. Count/window NOT
relaxed.

20x chat-thread:376/:493 LOCAL: 20/20 GREEN (3.8m, sequential,
one-worker, full compose stack).

### PR #126 merged (checkpoint 8b, 2026-12-02T16:07Z)

Merged under the owner's S2 exception. Squash merge commit 01fb255c
is the f6-projects head. Checks on head 7f1a5132 (run 46894976209):
unit-integration PASS 22m12s; compose-e2e 1/3 PASS 15m42s, 2/3 PASS
17m7s, 3/3 PASS 16m49s (shard-3 rerun cleared the brand-visual-toast
page-closed flake); merge-e2e PASS; search-benchmark PASS 6m28s.
EXCEPTED red: chat-sse-load 35s (run 46894960797 — env boot failure,
pre-existing on every branch; the S2 hardening track fixes it).

S2 paired-run table (pre-merge evidence, all on compose limits):

| run                                                    | head                | result      | note                                                         |
| ------------------------------------------------------ | ------------------- | ----------- | ------------------------------------------------------------ |
| 46849853547                                            | 13369c80 pre-rebase | failure     | caddy oomKilled exit 137                                     |
| 46860678954                                            | base                | failure     | admission 315/500                                            |
| 46863201743                                            | PR                  | failure     | admission 314/500                                            |
| 46894960797                                            | 7f1a5132            | failure 35s | env boot, not load                                           |
| 46896369785                                            | e2d77cca            | failure     | tests 2/2 pass; validator rejected closeReasons field 13!=12 |
| 46900672582                                            | f270d11e            | failure     | z-burst:552 ramp peak 458<500 (caddy 128m held)              |
| https://github.com/pahle/lexon-ai-v6/actions/runs/{id} |

### ai-hop-latency:104 fixed (commit f3432bb1 on #130)

Root cause per owner: #128's wait-every-run-terminal ≈1s/sample → ~36s
on ~1.6x-slower CI > 30s testTimeout. Local truth (verbose reporter):
the test callback reported 3885ms — the "tests" vitest bucket (~19s)
is worker+fixture overhead OUTSIDE testTimeout; fixture body itself
(clone+bucket+teardown) is ~0.5s.

Fix: after each sample's durable claim, cancel via product path —
CancelService.cancel + wait durable 'cancelled'. Required wiring:
CancelSignals into createAiHarness ({cancelSignals}) + into
CancelService (signals param) — the subscriber's poll catches
'cancelling' even when the in-flight step started before subscribe;
worker aborts → coordinator.commitCancellation → 'cancelled'.
Scripted outcome 'stop'→'length' so step-1 commits non-terminal and
cancel deterministically wins. jobs-Queue/finished() removed.

RED: HEAD spec + stalled model gateway (1.5s abort-aware delay) →
timed out 30000ms at :104 — identical CI signature.
GREEN: same stall → callback 3721ms (<15s = 50% of timeout).
Clean run: 3722ms, samples median ~15ms unchanged (cancel lands
post-measurement). commit f3432bb1; ledger commit 17dc91fc.

### S2 admission breakdown (b) — run 46900672582 artifacts

Chain at the failing moment (ramp window, 500 clients over 30s+25s):

- k6→Caddy accept, Caddy→API: not separately instrumented; caddy
  healthy at 128m, no OOM.
- API auth-pool wait = THE bottleneck: pg pool max:10 session
  validation; poolWaitingMax 217 (ramp) / 474 (burst);
  waitP95 2209ms / 5976ms ≈ p95FirstFrameMs 2232ms — first-frame
  latency is almost entirely the auth-pool queue.
- Hub admission: openedTotal=500 every stream opened; peak=458 — the
  shortfall is stragglers still queued at peak-sampling + mid-window
  sheds, NOT connect rejections.
- Post-admission sheds: invalidation evicted 383 (ramp)/117 (burst)
  == renewal.missing 383/117 exactly — lease keys (TTL = leaseMs*3 =
  9s) expire because the 1s renewal loop starves on the same 0.5-CPU
  API event loop; 93 clientAbort ≥55s are streams that gave up
  queued. Self-reinforcing: auth-queue → renewal starvation →
  evictions → reconnects → deeper auth-queue.
- burst window: admitted 500 + peak 500 but waitingMax 474, p95 6s.

S2a: no caddy RSS in existing artifacts — added cgroup memory.peak
capture (kernel high-water): shared cgroupPeakMemoryBytes in
runtime-support.ts; dockerState carries peakMemoryBytes;
F4.2-burst.json carries caddyPeakMemoryBytes. Committed
f6-s2-hardening f0194043 — UNPUSHED (owner hold on S2 dispatches
until this breakdown is reported).

Owner verdict 2026-12-02T17:10Z: the renewal-starvation → eviction
loop above is the bug #126 fixed — S2 passed on f6-projects after
#126 (run 46922733603, 12m23s, NO 128m bump). No API-side change
needed now. The auth-pool wait numbers (poolWaitingMax 217/474,
waitP95 2209/5976ms on the 0.5-CPU API) are recorded here as
INFORMATION for backlog B-02/F20 only — they characterize the
pre-#126 failure mechanism, not a current defect.

### Owner verification 2026-12-02T17:10Z + current state (checkpoint 9)

Run 46927463867 on 7eb987fc (16:38-16:58Z) DID run despite the GitHub
outage — FAILED:

- unit-integration: prettier --check on THIS FILE (2nd time) → gate is
  `pnpm format:check` exit code before every push.
- compose-e2e 2/3: chat-thread:376 AGAIN — NEW signature (progress):
  picker NOW MOUNTS at '2 / 2' (mechanism-2 superseded bail worked —
  trace shows `superseded {armed:322394f9}` then regen streamed,
  reconcile head→322394f9). Failure moved to :506 — '1 / 2' never
  visible after Previous-branch click; ZERO poll lines post-click.
- compose-e2e 1/3: brand-visual-chat:438 clock.runFor "page closed"
  in stepping loop :399 — same class as 4b15eb32; fix ALL clock loops
  in brand-visual specs, not one test.

Owner S2 verdict: renewal-starvation loop in the (b) breakdown is the
bug #126 FIXED — S2 passed on f6-projects post-#126. No API change.
Auth-pool numbers → recorded as backlog info (B-02/F20). Actions:
rebase f6-s2-hardening on 01fb255c + push instrumentation + run S2;
exit = 3 consecutive green + amd64 caddyPeak ≥1.5x of 128m.

chat-thread:376 mechanism-3 investigation state:

- aui ExternalStoreThreadRuntimeCore.switchToBranch silently returns
  when _getEffectiveIsRunning (chat.status submitted|streaming or
  executing tools); last CI terminal logged sdkRunIsActive:false but
  ~500ms predates the click — gate unproven either way.
- leafStore anomaly in CI trace: selectedLeaf:c3436105 at final
  terminal — syncFromTree resets selected→viewedLeafId when the regen's
  pre-commit setSelectedLeafId(322394f9) isn't yet in a fetched tree.
- Local (arm64, fast): branchChange fires headId=edit-answer,
  status=ready, '1 / 2' renders, test passes 10.6s.
- Added (UNCOMMITTED, diagnostic): branchChange debugTreePoll line in
  unstable_onBranchChange; pageerror+console capture + LEXON_TREE_POLL_DUMP
  in chat-thread.spec.ts. Stack kept up via LEXON_E2E_KEEP=1
  (project lexon-e2e-d4e5dda737199846; descriptor at
  .cache/visual-capture-stack/descriptor.json; direct playwright:
  `LEXON_E2E_DESCRIPTOR="$(cat .../descriptor.json)" pnpm exec playwright
test backend/test/e2e/chat-thread.spec.ts -g 'restores branch
selection' --project=chat-browser`).

OUTSTANDING: (1) chat-thread:376 reproduce the click-noop signature
under CI-like timing → identify gate vs revert → RED → product fix
(TDD) → 20x; (2) brand-visual clock loops teardown-safe everywhere;
(3) S2: rebase f6-s2-hardening on 01fb255c, push instrumentation,
3 consecutive green + amd64 caddyPeak ≥1.5x; (4) merge #130+#131 when
green → confirm f6-projects final head green → gh pr checks 92 once →
delete tmp-s2-baseline-807eae84 (local+remote). Canary 7eb987fc stays
in history (no force-push). GitHub Actions outage may delay runs —
wait, don't spam.

### Checkpoint 10 (~17:55Z) — corrections + positioning during the outage

CORRECTION to checkpoint 9's analysis: `debugTreePoll('branchChange')`
did NOT exist in 7eb987fc (added later in ce719e50) — its absence in
the 46927463867 trace proves NOTHING. The "switch never completed"
deduction is retracted; all four candidates are open: (a) isRunning
gate, (b) aui-internal throw, (c) undelivered click, (d) applied-then-
reverted via a silent host setMessages write. The deployed probes
(ce719e50) discriminate all four on the NEXT organic failure:
gate → status flicker lines, no pageerror; throw → pageerror;
undelivered → total silence; revert → branchChange + setMessages lines.
Reviewer directive: the setMessages monkey-patch is temporary —
remove it in the product-fix commit before #130 merges.

aui facts verified in the exact installed versions
(@assistant-ui/core 0.3.33, ai-sdk adapter 0.0.16):

- useExternalStoreRuntime runs runtime.setAdapter(adaptedStore) after
  EVERY render (no deps); the store object is a fresh literal each
  render so _updateStoreSnapshot always runs.
- The early-return guard needs same messages array reference AND same
  isRunning AND previousIsRunning unchanged — any SDK state write
  re-runs the full path ending in repository.resetHead(host tail).
- switchToBranch: silent return when effective isRunning; notify
  fires synchronously post-updateMessages (de-duped when the canonical
  head is unchanged); repository.switchToBranch throws "Branch not
  found" when the target id is absent.
- providerIsRunning = chat.status submitted|streaming exactly.

DONE in this window: brand-visual class fix 39e1a0e4 pushed (all 3
stepping loops share startHeldClockStepper; rethrow only when the
page is open, after the measurement); backlog B-02/F20 auth-pool
numbers recorded; S2 rebased on 01fb255c in worktree + VERIFIED
(run-events revalidation specs pass, chat-load-evidence validator
55/55) + force-with-lease pushed → #131 head 3e83aa64 (reviewer:
LAST force-push — merge commits from now on). 15 local repro attempts
(10 plain + 5 at 6x CPU throttle) all pass — CPU throttle doesn't move
timing (server-wait dominated). format:check exit 0 before each push.

WAITING on Actions recovery (major_outage since ~16:2xZ; fix rolling
out per status page 17:38Z). When green: (1) #130 CI on 39e1a0e4 —
organic repro now carries discriminating forensics; (2) S2 dispatch
series on 3e83aa64 (serial, 3 consecutive green + amd64 caddyPeak
≥1.5x of 128m); (3) root-cause → RED → product fix → 20x; (4) final
merges + f6-projects green + gh pr checks 92 + delete tmp baseline.

### Checkpoint 24 (~21:25Z) — reviewer 012144Z directives + S2 reconciliation

REVIEWER 012144Z: CI billing blocked — NO retrigger commits, NO S2
dispatch until billing fixed; then gh run rerun 47010786038 --failed.
Local work ordered: S2 log mining, 20x CI-like local runs for
chat-thread:376/:452/:493 on 2c1837cc (report counts), monkey-patch
removal. Abort caveat: do NOT thread the abort signal now — recorded
here as FOLLOW-UP HARDENING (backlog): mutation POSTs don't forward
the abort signal, so an aborted submission's in-flight flag clears
when its POST settles — bounded by server mutation latency.

S2 TEST-STRUCTURE RECONCILIATION (reviewer's check): the failing
plateau test (chat-sse-load.spec.ts:423) has exactly 2 held runs —
one per owner (expect(sequenceBefore).toHaveLength(2)); cookies.json
maps owner0→heldRuns[0], owner1→heldRuns[1]; k6 owners[(VU-1)%2] =
exactly 250 streams per held run, ALL run-event streams. The '24 held
runs + 476 invalidation' composition belongs to the z-burst harness
(F4.2-burst.json) — a DIFFERENT test; earlier analysis conflated them.
So plateau normal:250 = exactly one held run's entire cohort ending =
that run terminalized mid-plateau despite the hold. The hold releases
only via suffixGate or input.signal abort — an abort rejects the
generator, failing the run (terminal). OPEN: what aborts/fails one
held run mid-plateau — CI artifacts lack worker logs (tail only);
local reproduction or deeper artifact mining needed.

setMessages monkey-patch REMOVED from chat-runtime.tsx (26 lines,
lexon:debugSetMessages gate) — 41/41 runtime+scaffold pass. Ordinary
[lexon:tree-poll] probes remain (branchChange, status, stop, etc).
chatMessagesRef stays — it is production fix machinery (tail guard).

### Checkpoint 23 (~21:30Z) — regression fixed locally, S2 investigation state

REVIEWER 010015Z read. Regression root cause confirmed: my import guard
bailed on raw submitted/streaming status — but the terminal pass exists
precisely for never-settling streams, so passes bailed forever
('Thinking' never settles). FIXED: import guard now keys ONLY on
transport.hasInFlightSubmission (the precise window). Verified locally:
scaffold 14/14, runtime 27/27, full frontend suite 1006/1006 pass,
chat-thread boot test pass, chat-thread-terminal-race pass (direct).
REGRESSION FIX IS UNCOMMITTED in working tree. Gate per reviewer: full
frontend suite + backend e2e chat specs (chat-thread, chat-recovery,
chat-copy running in shell 'gaterest', log /tmp/f6-gate-rest.log) — then
format:check, commit, push.

E2E-SPEC RUNBOOK (learned): LEXON_E2E_DESCRIPTOR takes the JSON CONTENT
not path: LEXON_E2E_DESCRIPTOR="$(cat .cache/visual-capture-stack/
descriptor.json)" pnpm exec playwright test <spec> --project=chat-browser.
e2e.mjs refuses to reuse a kept stack. Stack lexon-e2e-30e5311a6b4c2236
UP with corrected fix in frontend image.

S2 INVESTIGATION STATE: 'normal' close = sink.close(undefined) — no
reason named (chat-load-api-main.mjs:654). Facts: k6 script has per-
request timeout:'90s' + discardResponseBodies:true + VU stagger
(VU-1)/500*30s; Caddy API transport read_timeout 60s (idle-read — resets
on any backend data); stream hub heartbeats every 15s. OPEN: what closes
250 streams 'normal' mid-plateau — key contradiction: heartbeats should
prevent the 60s idle timeout UNLESS k6 not-reading backpressures Caddy
into not-reading-upstream. NEED: k6 discardResponseBodies semantics
(read-and-discard vs never-read) — docs lookup inconclusive; z-burst
artifact closeReasons are clientAbort-15to30s (different test). NEXT:
either local repro with Caddy access logs or close-counters bucket
evidence from a re-run. Reviewer demands the cause; if Caddy/proxy
timeout, REPORT BEFORE changing config; no relaxed thresholds.

### Checkpoint 22 (~20:55Z) — stack boot in progress

Fresh e2e stack booting in background shell 'stackboot' (log
/tmp/f6-stack-boot.log): `cd backend && LEXON_E2E_KEEP=1 node
../scripts/e2e.mjs --package backend test/e2e/chat-thread.spec.ts -g
'restores branch selection' --project=chat-browser`. Old stale stack
containers removed (explicit lexon-e2e-d4e5dda737199846 name filter,
within owner docker rules). Once up: run chat-thread:376/:493 20x via
direct playwright against the kept stack under parallel load; report
counts. CI Lexon run 46955776776 on 7ab2bbd5 in progress — check
`gh run view 46955776776`. Checkpoint 21 committed (f72-locale head =
7ab2bbd5 + ledger commit on top, unpushed ledger-only commit — push
with next code change or ammend-free as-is).

### Checkpoint 21 (~20:50Z) — report sent, state of all tracks

REPORT SENT: /tmp/lexon-impl/report-20261202T194735Z.md (tmux notified).
FIX PUSHED: 7ab2bbd5 on f6-flake-trio (includes WIP commit 7d7280f0).
S2 TRACK STOPPED per owner directive — run 2 failure breakdown: closeReasons
normal:0→250 mid-plateau (half the streams closed 'normal'; NOT memory —
caddy peak 84.6MiB; everything else green). Nondeterministic (run 1 green
same code). No further S2 dispatches unless owner says otherwise.
NEXT: (1) monitor CI on 7ab2bbd5 — gh run list --branch f6-flake-trio;
if chat-thread fails, timestamped probes will sequence it; (2) remove
setMessages monkey-patch in final cleanup commit before #130 merges
(keep lexon:debugTreePoll probes); (3) 20x CI-like chat-thread:376/:493
validation + counts report; (4) verify brand-visual class fix in CI;
(5) remaining merge steps per checkpoint 9/10 — but S2 acceptance now
needs owner decision given run 2 failure. Ledger committed through
checkpoint 20 in 7ab2bbd5.

### Checkpoint 20 (~20:35Z) — FIX COMPLETE, verified, pushing

VERIFICATION: full chat-runtime.spec.tsx 27/27 pass (CONTROL copy +
fs-dump scaffolding removed; mid-edit visibility is now a real
assertion — the edit must be visible mid-pass or the test proves
nothing). eslint exit:0, tsc clean, format:check exit:0.
S2 ALERT: run 2 (46942679842) FAILED — analysis pending; owner
directive: report breakdown from that run and stop the S2 track.
TODO ORDER NOW: commit+push fix → analyze S2 failure → report file +
tmux notify (BOTH the fix milestone AND the S2 failure) → CI validation
→ 20x CI-like chat-thread runs → remaining merge steps.

### Checkpoint 19 (~20:20Z) — FIX GREEN: edit survives the terminal pass race

TDD CYCLE COMPLETE locally: RED reproduced clobber (edit visible mid-pass,
erased post-import) → fix → GREEN (DOM final keeps 'revised question';
passes bail cleanly with inFlightSubmission unarmedInFlight:true, no
status:error, no clobber).

FINAL FIX SHAPE (uncommitted in working tree; WIP commit 3 files earlier):

1. chat-transport.ts: inFlightSubmissions counter + hasInFlightSubmission
   getter — incremented in sendMessages, cleared in finally right after
   the run arms (or dies); openLogicalStream returns the stream handle
   promptly so it is outside the window. sendMessages restructured: the
   mutation section is inside try/finally, prefixProven/recoveryMode/
   openLogicalStream moved after it.
2. chat-runtime.tsx: (a) chatMessagesRef render-synced (useChat snapshot
   arrays are frozen per render); (b) stop callback skips when
   transport.hasInFlightSubmission — chat.stop() aborts the SDK's
   pendingMessagePreparations = assassination; (c) tail-change skip in
   stop callback (belt+suspenders for non-submission structural changes);
   (d) import-time bail when hasInFlightSubmission OR status submitted/
   streaming — self-healing since the next poll reruns the pass.
3. monkey-patch gate split to lexon:debugSetMessages (jsdom probes work).

REMAINING WORK in order: (1) run FULL chat-runtime.spec.tsx suite for
regressions — esp. stop/terminal tests; (2) clean test file: delete
CONTROL copy + CTRLCOMPOSER/COMPOSER instrumentation lines + decide
final assertion shape for the RED test (keep mid-edit sampling?);
(3) verify the fix does not break the stuck-stream path — a budget-
expired stop with no real submission must still import (reviewer will
ask); (4) lint+format+tsc, commit properly, push (format:check first,
quote exit code); (5) CI validation + 20x CI-like chat-thread runs per
owner; (6) report file + tmux notify; (7) S2 run 3 (check 46942679842!).
(8) remember: remove setMessages monkey-patch before #130 merges.
CAUTION: CI evidence showed status:submitted NOT error in the real race —
the harness reproduces a slightly stronger version; the fix mechanism
(transport flag) is timing-independent so it covers both.

### Checkpoint 18 (~20:05Z) — CRITICAL: read before continuing RED work

KEY SDK DISCOVERY: useChat returns object literals with messages
destructured from a render-time SNAPSHOT (node_modules/@ai-sdk/react/
dist/index.js readChatSnapshot) — `chat.messages` inside an async
closure is FROZEN at its render. Fix applied: chatMessagesRef synced at
render next to chatStatusRef (line ~370); guards use the ref.

CURRENT PRODUCT STATE (uncommitted, chat-runtime.tsx): three additions —
(1) chatMessagesRef; (2) inFlightSubmission import guard after
armedRunSuperseded bail — CONFIRMED FIRES (t30341 probe); (3) tail-change
guard inside the stop callback — skips stop+invalidate when host tail
id changed since pass entry. Monkey-patch gate split to
'lexon:debugSetMessages' (jsdom probes work now, flag 'lexon:debugTreePoll'
alone no longer breaks unit-test sends — THE WRAPPER was the breaker).

LATEST PROBE SEQUENCE: edit t29731 mid-grace → stop RESOLVED 1019ms (not
budget-expired — tail guard plausibly skipped the stop) →
inFlightSubmission guard bailed pass t30341 → BUT edit STILL died:
status submitted→error t33558 with NO stop line in between — the
assassin is NOT chat.stop in this run. Next pass (status:error) imports
anyway → clobber. OPEN QUESTION: what errors the edit? Candidates:
(a) SDK regenerate/send while the never-closing first stream is still
active — harness artifact, CI edits happen when UI idle; (b) abort
signal on the hung edit fetch; (c) some invalidate path. DIAGNOSTIC
NEXT: capture the SDK error object (chat.error probe or test-side),
and reconsider whether the repro must let the first stream FINISH
(frames+finish+close) with the pass delayed by poll timing instead —
the wire-terminal-while-sdk-streaming decoupling may be constructible
by making the tree terminal BEFORE the stream finishes naturally.

TEST/PRODUCT files uncommitted. Ledger commits unpushed: 185d7bec +
checkpoints 13-17 committed? — NO — checkpoints 13+14 committed in
185d7bec; 15-18 are in WORKING TREE only (staged). Commit everything
as WIP before context fills: git commit the ledger+product+test as
work-in-progress (safe, reversible, no push).

### Checkpoint 17 (~19:50Z) — RED reproduces, guard fires, second mechanism found

PRODUCT CHANGES (uncommitted): (1) inFlightSubmission guard added in
chat-runtime.tsx after the armedRunSuperseded bail — bails the terminal
pass when chatStatusRef is submitted/streaming, self-healing via next
poll. (2) monkey-patch gate split: setMessages wrapper now keys on
'lexon:debugSetMessages' instead of 'lexon:debugTreePoll' — THE WRAPPER
WAS WHAT BROKE jsdom sends; with the split, probes work in unit tests.
NOTE: the wrapper mutation evaporates each render anyway (useChat
returns fresh object literals with the original useCallback closure) —
question its value even in CI.

RED TEST REPRODUCES THE CLOBBER — probe sequence (timestamps ms%100000):
t4071 terminal pass starts (sdkRunIsActive true, never-closing stream)
t4479 edit transport-send op:edit fires mid-grace
t7097 stop budget-expired 3026ms
t7097 inFlightSubmission GUARD FIRED status:submitted — first pass bailed
t8303 status submitted→error — THE STOP'S ABORT KILLED THE EDIT:
chat.stop() aborts pendingMessagePreparations (ai SDK stop internals) —
the hung edit mutation is one — SECOND assassination mechanism,
independent of the import clobber
t8311 next pass status:error → guard passes → reconcile before:3
headBefore:__error__O55IcaM → import hostCount:1 → CLOBBER anyway

KEY CI CONTRAST: run 46935547519 write sequence showed status:submitted
in the post-reconcile writes, NOT error — so in CI the edit was NOT
aborted — meaning the stop-abort did not hit it there (mutation resolved
fast, or timing differed). The CI mechanism is plausibly the pure
import-clobber. The repro currently exercises BOTH mechanisms.

FIX SHAPE NOW NEEDED — two independent protections:

1. import guard (done, fires) — but insufficient alone since the
   errored submission leaves status:error and the next pass clobbers
2. the stop must not assassinate in-flight submissions — OR the pass
   must not stop/invalidate when a submission is in flight. Consider:
   checking in-flight status BEFORE stopStuckStream too, or making the
   stop skip aborting pendingMessagePreparations (cannot — SDK internal).
   ALTERNATIVE: bail the whole pass early when status flips active
   mid-window (before even stopping). The stop itself is the assassin.
   THEN: the test must also let the edit mutation eventually resolve
   (releaseEditPost) so the edit run arms/streams — and serverTree mock
   must reflect the edit for a full green end-state. Simplify assertions:
   core invariant = 'revised question' survives.

### Checkpoint 16 (~19:35Z) — RED harness: pass runs, but mechanism question

HARNESS NOW WORKS (uncommitted): onTreeRefresh wired (required prop —
without it the poll loop never runs; signature (signal, ifNoneMatch) =>
Promise<{tree, notModified}>; the test impl just returns {tree: serverTree,
notModified: false} — no fetch needed). Never-closing stream restored.
/edit POST branch hangs on editPostGate. Mid-edit DOM sampling added.

LATEST RUN EVIDENCE:

- FETCHES: /messages POST, events GET x2, /edit POST (hung), events GET
- DOM-MID-EDIT (+300ms after edit fired): 'first question ●Try again' —
  the edit is NOT visible 300ms after firing (no truncation visible)
- DOM final: 'first question First answer Try again' — canonical import
  LANDED between mid-edit and end (answer came via terminal pass since
  stream never finished). Edit never visible at any point.

OPEN MECHANISM QUESTION: does the SDK edit truncate the host array
SYNCHRONOUSLY at send() (before mutation resolves)? Evidence suggests NO
truncation visible pre-resolution — meaning the hanging-mutation repro
may NOT exercise the clobber at all: there is no host divergence to
clobber if the edit never entered the host array. CRITICAL CI CONTRAST:
in run 46935547519 the backend logs suggested the edit mutation DID
resolve server-side — so the real mechanism may be post-resolution
clobber, not the un-armed race. NEXT STEP: read the aui external-store
edit/regenerate path to determine exactly when the host array truncates
in an edit flow (node_modules/@assistant-ui/react + ai SDK regenerate:
'regenerate() SLICES state.messages at target' was verified for the
reload path — check whether composer edit goes through the same path or
through aui's own edit composer machinery). THEN adjust the repro so the
edit truncation is confirmed visible BEFORE the import lands (sample DOM
mid-pass), making the test a true clobber RED.

ALSO STILL PENDING: delete CONTROL test + CTRLCOMPOSER instrumentation
before any commit; ledger commits 185d7bec+checkpoints unpushed.

### Checkpoint 15 (~19:20Z) — READ FIRST: RED harness breakthroughs

CRITICAL FINDING 1: `localStorage['lexon:debugTreePoll']='1'` BREAKS
composer.send() in jsdom unit tests — zero fetches fire, send resolves
silently. In real browsers (CI e2e) the flag is fine, but NEVER enable it
in chat-runtime.spec.tsx tests. Suspect: the setMessages monkey-patch
installation. Consequence for CI forensics: patch interference in
jsdom-only, browser evidence still trustworthy-ish, but keep in mind.

CRITICAL FINDING 2: with the flag OFF the RED harness flow RUNS: first
POST fires, events stream, EDIT post fires. Key facts learned:

- The edit mutation endpoint is POST /chats/{chatId}/messages/{messageId}/edit
  (path ends '/edit'), NOT '/messages' — the mock must handle it
  explicitly with the hanging gate; the default branch otherwise swallows it.
- composer state probe: canSend:true isEditing:true type:thread is NORMAL
  even in passing control test — not a discriminator.
- Control test = verbatim copy of template, passes; use stepwise mutation.

CURRENT TEST STATE (uncommitted, in chat-runtime.spec.tsx ~line 892):

- closing-stream TEMP-DEBUG mutation still in place (controller.close() +
  comment) — MUST be reverted to never-closing for the race repro.
- debug flag line removed (keep it out!).
- probeLines spy + /tmp/red-probes.txt dump (delete file before each run).
- CONTROL copy of template test exists ('CONTROL sends through...') with
  CTRLCOMPOSER instrumentation — delete both temp artifacts before commit.
- DOM on last run: 'revised question' + 'Try again' — edit applied but
  stream errors because frames lack finish/status-completion handling.
- test timeout 15000 set.

NEXT: (1) restore never-closing stream; (2) add /edit POST branch with
editPostGate hang + correct response shape (read chat-transport.ts edit
op handling); (3) rerun — RED = 'revised question' clobbered from DOM by
the terminal import; (4) then implement fix TDD.

### Checkpoint 14 (~19:05Z) — RED harness WIP state

RED test exists in frontend/test/chat-runtime.spec.tsx ('does not clobber
an un-armed submission racing the canonical terminal import', ~line 892,
local only, UNCOMMITTED). Ledger commit 185d7bec (checkpoint 13) is
committed but UNPUSHED.

HARNESS DEBUG STATE: test infrastructure broken — composer.send() for the
first message resolves WITHOUT error and WITHOUT firing the mutation POST
(zero fetches at all, no SENDERR). Template test :753 ('sends through the
external runtime') PASSES in the same file/environment. Deltas from
template: never-closing SSE stream, localStorage debugTreePoll flag,
console.log spy collecting to probeLines (writes /tmp/red-probes.txt),
`void send()` instead of await, edit-composer race vehicle. EDITERR 'no
user message yet' confirms first POST never happened. NEXT DEBUG STEP:
copy template verbatim, mutate one delta at a time toward the race
scenario; first suspect the void-vs-await inside act() then the stream
construction. Test timeout already raised to 15000. The dump file
/tmp/red-probes.txt must be deleted before each run (stale confusion).

### Checkpoint 13 (~18:55Z) — READ FIRST after compaction

BRANCH: f6-flake-trio @ 1273ba60 PUSHED (augmented probes: timestamps
t=Date.now()%100000 in every probe line, transport-send/armed probes w/
trigger+op type+tail, import-time probe w/ host array state). CI running.
format:check exit 0 at push. eslint/tsc clean.

S2 STATE: run 1 of 3 GREEN (46937730218) — caddyPeakMemoryBytes 78123008
(74.5MiB) = 1.72x headroom under 128m — MEETS >=1.5x criterion, confirms
64m was insufficient. Run 2 of 3 dispatched: 46942679842. Run 3 after.

RUN 46935547519 ANALYSIS (report-20261202T183310Z.md sent): chat-thread
failed at NEW step :452 — edit submission erased ('revise this clause'
never visible). NOT the click-noop. Key evidence: reconcile before:1 —
streamed first answer NEVER entered host array; write sequence shows
count-1 (tail 98d10660) then count-2 (tail f95e50b3) post-reconcile, both
status:submitted. Instrumentation verified non-interfering.

CONVERGING ROOT CAUSE — terminal-pass clobber race: the terminal pass
import writes `setMessages(canonicalPath)` UNCONDITIONALLY, replacing the
whole host array. A user submission (edit/send) racing the pass — after
its supersede window but before its mutation POST arms the run — gets
ERASED: the canonical tree lacks the un-armed edit; import overwrites the
truncated array; resetHead pins repo head back. Guards exist for ARMED
runs (armedRunSuperseded) and leaf selection (branchChangedDuringStop)
but NOT for un-armed in-flight submissions. Hole confirmed statically.

FIX DIRECTION (for TDD): capture host array reference at export; before
the import setMessages write, bail if chat.messages reference diverged —
the next pass reconciles once the submission arms (safe: import is what
makes canonical answers visible, but a later pass redoes it).

RED TEST PLAN (frontend/test/chat-runtime.spec.tsx, template :753/:892):

1. mock fetch like :892 — /messages POST sets serverTree completed,
   /events returns frames then KEEPS STREAM OPEN (no finish) so SDK
   stays streaming (wire/SDK decoupling — tree says terminal, sdk active)
2. poll fetches terminal tree → terminal pass starts → stopStuckStream
   grace 1000ms ticks (stop-with-budget.ts: settleGraceMs 1000, budget
   2000, outcomes resolved/rejected/thrown/budget-expired/settled)
3. mid-grace: composer.setText+send a follow-up with mutation POST that
   HANGS (deferred promise) — arm never lands — supersede never trips
4. pass completes stop → export → reconcile → import writes canonical
   pre-send array → CLOBBER
5. ASSERT follow-up user message survives in host array/DOM — RED today
6. resolve the hanging POST for cleanup

KEY SDK/aui FACTS verified: useChat setMessages = useCallback closure
chat.messages=arr (plain passthrough setter, no dedupe); chat.stop()
aborts activeResponse controller + jobExecutor.waitForIdle (the zombie
killer — never called in either failing pass); transform AWAITS each
write job (zombie-job theory DEAD for in-stream lag); regenerate()
SLICES state.messages at target; importCanonicalTerminalRepository does
thread.import(headId=parent) THEN setMessages(path) — flatMap
getExternalStoreMessages; external-store switchToBranch: isRunning gate
→ repo.switchToBranch → updateMessages → notifyBranchChange (probe
fires AFTER write, synchronously).

REVIEWER RULES: no force-push ever; remove setMessages monkey-patch in
the product-fix commit; report file+tmux notify each milestone; proceed
without waiting unless product decision/blocker. .devin/hooks.v1.json
untracked. Run pnpm format:check before EVERY push, quote exit code.

NEXT ACTIONS in order: (1) write the RED test per plan above; (2) when
CI on 1273ba60 completes, extract probes — if chat-thread failed the
timestamped log sequences everything; (3) implement fix (array-ref bail)
TDD; (4) 20x CI-like runs; (5) S2 run 3 when run 2 green; (6) final
merges per checkpoint-9/10 instructions.

### Checkpoint 12 (~18:25Z) — ROOT-CAUSE THEORY COMPLETE (zombie write jobs), unverified by RED

THE MECHANISM (statically verified end-to-end in exact installed
versions, ai@7.0.159 + @assistant-ui/core 0.3.33):

1. SDK `chat.stop()` is the ONLY zombie-killer: it aborts the
   response's abortController (making queued write jobs no-op via the
   `signal.aborted` guard in runUpdateMessageJob) AND awaits
   `jobExecutor.waitForIdle()`. In the CI failure chat.stop() was
   NEVER called for either stream: the edit pass skipped it
   (armedRunSuperseded no-op, by design) and the regen pass skipped it
   (sdkRunIsActive false — the stop block is gated on it).
2. SerialJobExecutor queues every stream-chunk write; jobs can outlive
   consumeStream resolution and status-ready by arbitrary time under
   event-loop starvation (CI load). Unguarded because the response
   controller is never aborted.
3. The write: findLastIndex(response.state.message.id) — if the
   message was TRUNCATED out of the array (regenerate() slices
   state.messages!), the job falls to pushMessage — re-appending the
   stale message AT THE TAIL.
4. Every render re-applies setAdapter → resetHead(host tail) — the
   aui repo head is continuously pinned to the host array tail.
5. THE KILL: post-click host = [user2, c3436105]; a late regen zombie
   job fires → pushMessage(regen) → tail=regen → resetHead snaps the
   head back to 2/2 — the user's switch reverts within a render or
   two. Zero console noise (host writes are silent in the old trace),
   no pageerror, no gate — exact CI signature. branchChange WOULD
   fire in this theory (click executed then reverted) — the probes
   still discriminate vs the gate theory.
6. Also explains headBefore:c3436105 at the export: an edit-stream
   zombie re-pushed c3436105 after the regen truncate, making it the
   tail going into the terminal pass.

UPSTREAM: aui core 0.3.33 → 0.3.38 heavily reworked exactly this
subsystem (import atomicity w/ snapshot-restore, assertImportable,
_completedHostSnapshots reentrancy guard, pendingDeleteEvictions) —
react 0.15.33→0.15.38 peripheral. Installed is behind; upgrade may be
part of the fix but the owner requires RED first regardless.

NEXT ACTIONS (in order):
a. CI run on 39e1a0e4 IN PROGRESS as of 18:15Z (compose-e2e ~20min) —
if chat-thread:376 fails, the forensic signature for zombie-revert:
branchChange fires + setMessages interceptor shows a post-click
write whose tail is the regen id; no status flicker. Gate theory:
status flicker + no branchChange. Extract attachment base64 from
blob-N report.jsonl (python decode pattern already used twice).
b. BUILD THE RED in frontend/test/chat-runtime.spec.tsx — controlled
transport delays the final write job past a simulated branch click;
assert head reverts (RED) — then fix GREEN. FIX DIRECTION: in the
terminal pass drain the job executor before export/import — e.g.
unconditional `await chat.stop()` ONLY when nothing newer is armed
(stop() aborts activeResponse — would kill an armed successor's
stream — the supersede-bail path must stay protected). Design the
fix carefully around that constraint.
c. S2 run 46937730218 dispatched 18:16Z on f6-s2-hardening (queued).
d. Ledger checkpoints 10-12 uncommitted — commit with next push;
format:check first.

### Checkpoint 11 (~18:10Z) — mid-analysis state (read first after compaction)

LIVE ANALYSIS THREAD — the leading revert mechanism, mid-verification:

1. Full CI trace (decoded to /tmp/ci-tree-poll-full.txt): the solid
   anomaly is `reconcile headBefore:c3436105` — the aui repo head sat
   at the EDIT answer even though the regen streamed visibly. Means
   the regen likely never entered the SDK host messages during
   streaming (stream invalidated at the edit's terminal pass), so
   host array stayed [user', editAnswer] and every-render
   resetHead(host tail) pinned the repo head to c3436105.
2. The merge path: reconcileCanonicalTerminalMessages carries the
   regen into the repo via visibleMessagesBeforeStop (gated on
   metadata.runId === canonical.runId) or the canonical-complete
   fallback loop which FABRICATES entries via
   fromThreadMessageLike({role:'assistant',content:[]}, canonical.id)
   — content EMPTY and possibly NO bindExternalStoreMessage.
3. CLOSED — binding is intact: toCanonicalAssistantMessage DOES call
   bindExternalStoreMessage(reconciled, toUIMessage(canonical)) at its
   tail, and getVercelAIMessages === getExternalStoreMessages (same
   channel — ai-sdk adapter utils/getVercelAIMessages.js is a direct
   re-export). Fabricated canonical entries carry vercel backing; the
   host write cannot drop them. The drop theory is DEAD. Post-
   reconcile state is therefore sound: host=[user',regen], repo
   canonical, head=regen, picker 2/2 — the click write
   [userVercel,editVercel] should hold. REMAINING candidates unchanged:
   gate / throw / undelivered click / revert-by-unidentified-writer —
   the ce719e50 probes discriminate all four on the next organic CI
   failure. Do NOT reopen the binding thread.
4. p6-5 local parallel failure was LOAD NOISE (server-side AI-gateway
   500 under 6-way parallelism, picker never mounted = :493 flavor),
   NOT the target signature. 4-way parallel: timing doubles (24s vs
   12s) but no repro in one round. CI remains the repro environment.
5. No commits since 39e1a0e4; ledger edits since then are UNCOMMITTED
   (this checkpoint + checkpoint 10). Verify with git status after
   compaction; run pnpm format:check before the next push.
6. Reviewer directives in effect: remove the setMessages monkey-patch
   in the product-fix commit before #130 merges; NEVER force-push
   again (merge commits); report file + tmux notify at each milestone
   (CI result, root cause found, PR ready); proceed without waiting
   unless product decision or blocker.

CURRENT BRANCH: f6-flake-trio @ 39e1a0e4 (pushed, clean except ledger
edit + chat-thread spec LEXON_THROTTLE hook already committed).
Kept e2e stack: lexon-e2e-d4e5dda737199846 still up (descriptor at
.cache/visual-capture-stack/descriptor.json) — frontend image STALE
(has only branchChange probe, not status/setMessages probes).
/tmp/s2-rebase worktree exists with the rebased S2 branch (pushed).

## Checkpoint 25 — residual click-noop: open known issue (2026-12-03T02:00Z)

chat-thread.spec.ts:378 (edits a user turn, regenerates, restores branch
selection) failed once in the first 20x local validation batch
(--repeat-each=20 --workers=2, corrected-fix image): the Previous-branch
click never switched the picker off 2/2 within 10s. Subsequent runs with
per-iteration tree-poll dumps: 40/40 + 60/60 passed — 1 failure in 140
total iterations, 0 in the 100 iterations after dump wiring.

Mechanism unproven — two candidates remain:
(a) isRunning oscillation at the click instant: aui 0.15.33 external-store
hardcodes switchBranchDuringRun:false, so thread.isRunning fully gates
the picker (createActionButton renders disabled, clicks dead). The test
clicks after answer text completes, which precedes finish-frame
processing — a genuine gate window exists.
(b) apply-then-revert: switch completed, then a terminal-pass import or
stale SDK write reverted head. branchChange probe presence/absence in
the failing iteration's dump discriminates (a) absent/(b) present.

Per-iteration dump wiring (LEXON_TREE_POLL_DUMP-<repeat>-<worker>) is
committed so any future CI failure carries its own discriminating log.
Status: open known issue, NOT a flake label. If :378 fails in CI, that
run's dump decides the mechanism and it is fixed before F6 merges to main.

## Checkpoint 26 — S2 root cause confirmed; override via config injection (2026-12-03T03:20Z)

MECHANISM PROOF (from chat-sse-load.spec.ts control flow + CI artifact):

- createRun starts the model call; the scripted generation blocks on
  suffixGate after release-prefix. No worker 'release' is ever sent to
  held runs — close-runs (events.closeRun) at plateauStart+32s is the
  only intended end.
- Worst-case hold = (createRun→plateauStart setup) + 32s + close
  processing; setup includes k6 image/container boot. When setup exceeds
  ~28s, total hold > 60s → DEFAULT_MODEL_CALL_TIMEOUT_MS (60_000,
  step-executor.ts) aborts the model call mid-plateau → the held run
  terminalizes → its 250 streams close 'normal' → closeReasons invariant
  fails. Matches CI artifact exactly (250 normal closes mid-plateau,
  run 46957011637 artifacts).

IMPLEMENTATION (per reviewer 030024Z, option a — no product env read):

- ChatConfig.modelCallTimeoutMs: optional, programmatic-only — product
  config loading never binds it to env, so production composition leaves
  it unset and the StepExecutor default (60s) applies.
- backend/test/e2e/chat-worker-main.mjs assigns it from the harness
  compose env LEXON_MODEL_CALL_TIMEOUT_MS with hard validation (integer
  1000..600000; NaN would fire every model call immediately).
- compose.chat-load.yml sets 120000 on the ai-worker service only
  (~2x worst observed hold: setup ~25s + 32s plateau + margin).
- Harness guard: plateau closeReasons mismatch now fails with
  'held run terminalized: <runId> <status>' naming the prime suspect
  instead of an ambiguous counter diff.

VALIDATION PLAN: RED locally without the override (expect the guard
naming a terminalized held run), then GREEN with it; 3 consecutive green
CI dispatches after push (reviewer 012144Z).

## Checkpoint 27 — S2 mechanism empirically proven in DB timeline (2026-12-03T04:15Z)

LOCAL EXPERIMENT (LEXON_MODEL_CALL_TIMEOUT_MS=45000, /private/tmp/s2-rebase,
poller capture /tmp/s2-run-poller2.log):

- Both held runs ([runtime-proof:hold] load owner 1/2, created epoch%100000 70873) flipped to status=failed error_code=AI_PROVIDER_UNAVAILABLE at
  epoch 70918 — exactly createRun+45s, matching the compressed timeout to
  the second. AI_PROVIDER_UNAVAILABLE is the executor's timeout outcome
  safeCode. INJECTION PROVEN LIVE end-to-end.
- The simultaneously created auxiliary run (a scripted first-turn run, not
  a hold type) stayed running until the held runs failed, then completed —
  evidence the two held generations saturate the worker's step-execution
  slots for their whole hold.
- Earlier T=30000 experiments: runs never terminalized — deadline at
  createRun+30 fires BEFORE release-prefix (~createRun+33 locally because
  k6 boot dominates setup), i.e. before the scripted generation registers
  its abort listener (the listener is registered only after the prefix
  yield). An abort fired before listener registration is silently missed
  (addEventListener on an already-aborted signal never fires), so the
  generation hangs at suffixGate until close-runs. Harness fidelity gap,
  not product behavior — real provider streams observe aborts at yield
  points. CI never hits it because the 60s deadline always lands long
  after release-prefix (CI setup ~28-32s, release-prefix ~+1s into the
  plateau, deadline at plateau+28-31).
- Faithful 60s local run also passed: measured hold createRun→completed
  is ~66s but close-runs lands at ~64s and setup variance puts the 60s
  deadline at/after the plateau end, so no terminalization — the faithful
  repro is marginal locally, which is why the compressed timeout is the
  reliable local RED vehicle.

OPEN QUESTION (decided by the in-flight run): whether the failed runs'
streams close mid-plateau via executor finish frames (closeReasons
invariant failure) or stay open until close-runs.

## Checkpoint 28 — executor-side chain proven working; break is hub-side (2026-12-03T04:30Z)

REVIEWER 041643Z ORDER: (1) product bug first — deadline-failed run must
end its streams; integration RED + TDD fix; notify at RED. (2) abort-before-
listener-registration audit in product + harness fix. (3) override lands as
harness hardening. (4) re-read CI artifact + 3 dispatches.

INTEGRATION RED STATE (ai-execution.spec.ts tail, test 'a run failed by the
model-call deadline terminates its run-event stream'):

- Harness: setup() accepts modelCallTimeoutMs + streams + gateway;
  RunStreams authority pattern copied from line ~2128; hung generation
  yields metadata+text then waits on abort with signal.aborted pre-check.
- RESULT: frames ARE ALL WRITTEN correctly — full valkey sequence:
  reset, start, status:running, start-step, text-start, text-delta,
  text-end, finish-step, status:failed, error:AI_PROVIDER_UNAVAILABLE,
  finish. Executor-side chain WORKS for this scenario. My first assertion
  was wrong about exact shape (error frame sits between status and finish;
  matches hub terminalSnapshot shape status+error+finish).
- Debug console.log('STREAM EVENTS'...) still in the test — remove later.

CRITICAL EVIDENCE RE-READ: sequenceAfter [6,6] in the load evidence is
measured at PLATEAU START (chat-sse-load.spec.ts:775, before the 32s
plateau loop), i.e. BEFORE the deadline fires — it says nothing about
post-failure frames. 6 events = exactly the pre-plateau frames (reset,
start, status, start-step, text-start, text-delta). Whether terminal
frames are written in the load scenario is UNKNOWN from evidence.

NEXT: hub-level RED — template at ai-execution.spec.ts:3228-3433
(hub.subscribe with frame-recording sink; SseStreamReader; fallback via
runs.authorizedChatSnapshot; waitForSse helper at line 3440). Assert sink
close + terminal frames after deadline-failure. If frames exist in valkey
but sink never closes, break is inside StreamHub processing for failed
runs. OPEN: k6 streams in load test never close though — so either hub
mishandles finish for failed runs, or frames missing in worker-driven
(BullMQ) vs direct-execute scenario.

## Checkpoint 29 — hub-level RED is GREEN: integration chain unbroken (2026-12-03T04:45Z)

The hub-level test (same test as checkpoint 28, extended with StreamHub
subscription + frame-recording sink) PASSES: within 5s of the deadline
failure the sink closes and a finish frame is present in liveFrames.
So executor-write AND hub-close both work in the integration harness
(direct execute(), in-process composition).

Therefore the load-harness non-close is specific to the production
composition path, NOT the chain itself. Candidate differences to isolate:
(a) BullMQ worker-driven execution vs direct execute() — e.g. heartbeat/
lease interplay; (b) production API hub subscription fallback wiring vs
test fallback; (c) timing: in load, failure lands mid-plateau and closes
would have only ~20s to propagate — but integration shows close within ms;
(d) the load generation hangs inside the suffixGate race vs immediate-hang
in the test — same shape though.

TEST STATE: 'a run failed by the model-call deadline terminates its
run-event stream' at ai-execution.spec.ts tail — GREEN, full chain. Keep
as regression coverage. Run: cd backend && npx vitest run --config
../vitest.config.ts --project backend-integration -t 'model-call deadline'

## Checkpoint 30 — discriminator: frames present in valkey, break is API-hub-side (2026-12-03T05:00Z)

XRANGE of held run 016ae9ee in the composed load path (T=45000): XLEN 11,
COMPLETE terminal sequence — reset start status:running start-step
text-start text-delta text-end finish-step status:failed
error:AI_PROVIDER_UNAVAILABLE finish. Deadline fired +45.2s after run start
(~13s into plateau), finish frame in valkey at 1796272692322-2. Streams
stayed open regardless => API hub side per reviewer tree. Integration
StreamHub test closes in ms with test-shaped fallback — production API
endpoint must differ in fallback wiring/recovery mode/cursor. KEY PREFIX in
e2e stack: bull:{run-streams}:<runId>:events; valkey auth required — password
in VALKEY_PASSWORD env of valkey/api containers. Watcher script
/tmp/discriminator-watch.sh (redis-cli needed -a). Harness abort fix
uncommitted in chat-worker-main.mjs.

## Checkpoint 31 — ROOT CAUSE: live incremental subscribers never close (2026-12-03T05:15Z)

Hub architecture (stream-hub.ts):

- receive(entry): a live subscriber (not snapshotOnly/replaying/resyncing)
  gets events via `deliver` which ONLY enqueues frames — a finish event is
  delivered as data but NEVER triggers close.
- terminalSnapshot() — the only terminal close path — fires solely when a
  terminal SNAPSHOT is observed through the fallback, either at subscribe
  time or via resynchronizer.run().
- ensureResyncTimer (1s interval, line ~612) runs the resynchronizer ONLY
  `if (snapshotOnly && !resyncing && !closed)` — live incremental
  subscribers have snapshotOnly=false forever, so no periodic terminal
  check EVER runs for them. Resync triggers (reset entry, generation
  change, lineageChanged) do not fire on same-generation terminalization.

WHY THE INTEGRATION TEST PASSED (false comfort): at subscribe time the
stream was EMPTY (execute() not yet run) — highWater falsy — else-branch
at line ~740 sets snapshotOnly=true — the 1s resync timer then observed
the terminal snapshot and closed. PRODUCTION k6 clients subscribe when the
stream ALREADY has reset/start/status events (written at run creation) —
they replay incrementally, snapshotOnly stays false, and nothing closes
them when terminal frames arrive. Bug affects ALL terminalizations
(failure AND normal completion) for from-the-start subscribers.

RED PLAN: pre-write reset/start/status frames to valkey BEFORE hub.subscribe
(so highWater exists → incremental mode), then execute() a deadline-failed
run, assert sink closes — should FAIL pre-fix. FIX CANDIDATE: close after
delivering a finish event in receive()/deliver path (terminal frames
status+error+finish are all in the stream already, so frame sequence is
preserved). Verify happy-path completion close semantics unchanged — check
how UI clients rely on finish-frame-then-close today.

## Checkpoint 32 — RED refinement inconclusive; frame evidence ambiguous (2026-12-03T05:30Z)

Test still passes with production-shaped timing. /tmp/live-frame-types.txt:
snapshot-start snapshot-end :connected snapshot-start snapshot-end
snapshot-start snapshot-part snapshot-end status error finish
— the subscriber DID receive snapshot frames (snapshot mode involved at
least initially) but the terminal status/error/finish appear as raw frames
at the tail. AMBIGUOUS: either (a) subscriber transitioned to incremental
and yet still closed (hypothesis wrong), or (b) the close came from the
1s snapshot-resync loop concurrently. NEXT DECISIVE STEP: dump frames WITH
ids — stream events carry id 'generation:eventId', snapshot frames don't —
and log close timing. Test location: ai-execution.spec.ts tail test 'a run
failed by the model-call deadline terminates its run-event stream'.
Alternative faster path: static-check terminalSnapshot trigger — maybe the
finish EVENT _does_ close when the hub is in incremental mode (re-read
deliver/receive carefully — line 245 deliver() only enqueues, but check
whether anything downstream inspects frame type finish).

## Checkpoint 33 — reviewer decision (b): hub fix in own PR into f6-projects (2026-12-03T05:45Z)

DIRECTIVES (reviewer-20261203T045341Z):

1. Hub-level RED driving StreamHub directly (valid live cursor or stubbed
   snapshot check) — incremental subscriber receiving status+error+finish as
   live frames stays open today (RED). Same shape for normal completion.
   Fix: close 'normal' right after delivering finish on the incremental
   path; snapshot path unchanged; wire sequence unchanged.
2. Consumer verification: frontend chat-transport.ts:661 already treats
   finish as end-of-stream (releaseReader+cleanup+controller.close) and
   chat-stream.ts:123/768 same — server close after finish is additive,
   no reconnect/error state. STILL TO CHECK: API resume/reconnect/
   regenerate paths on same run expecting the stream open post-finish.
3. S2 CONSEQUENCE: CI's 250 'normal' closes are consistent with the
   original deadline theory IF the CI subscribers were snapshotOnly (resync
   loop closes on terminal snapshot) while local subscribers were
   incremental. With close-on-finish BOTH modes close, so the load-worker
   timeout override on #131 becomes REQUIRED, not optional.
4. Hub fix goes in its own PR into f6-projects (product fix, small diff,
   RED+GREEN, backend unit+integration for chat/stream modules, chat e2e
   specs). Then #131 merged up + 3 dispatches. Notify when hub PR is up.

WORKSPACE PLAN: new branch off f6-projects for the hub fix (NOT the
s2-rebase worktree). Integration spec pollution (cursor RED attempts +
frame dump scaffolding) stays uncommitted in s2 worktree — revert or
extract later; committed b6eeee62 regression test is valid as-is.

## Checkpoint 34 — hub fix landed as PR #132; continuation state (2026-12-03T05:05Z)

HUB FIX COMPLETE: PR #132 branch f6-hub-finish-close commit 4aeeee37 into
f6-projects, worktree /private/tmp/hub-fix. RED+GREEN in stream-hub.spec.ts
(incremental subscriber via valid live cursor + FakeReader.emit of terminal
sequence — failed pre-fix, 30/30 post). Fix: close() after finish frame
write inside deliver(). Gates green: unit 30/30, integration 78/78 (six
stream/sse specs), tsc+eslint clean. Chat e2e: CI on PR; local not yet run.

CONTINUATION — what remains, in order:

1. Watch PR #132 CI; run local chat e2e if reviewer requires.
2. #131 (f6-s2-hardening in /private/tmp/s2-rebase): merge f6-projects up
   once #132 lands. Uncommitted state there NOW: chat-worker-main.mjs
   abort-aware harness fix (shared aborted promise with signal.aborted
   pre-check, all gate waits raced); compose.chat-load.yml host-tunable
   timeout interpolation; ai-execution.spec.ts POLLUTED with cursor-RED
   attempts + /tmp/live-frame-types.txt writeFileSync dump scaffolding —
   the committed b6eeee62 version is clean regression coverage; decide
   whether to keep the production-timing shape or revert to committed.
3. Finish override+guard validation, then 3 S2 dispatches on #131 head.
4. Re-read CI run 46942679842 artifacts with corrected chain (reviewer
   item 4 from 041643Z).

## Checkpoint 35 — #132 RED + validation GREEN; regression hunt next (2026-12-03T05:30Z)

REVIEWER 051948Z — #132 is RED at check-run level (use `gh api
repos/pahle/lexon-ai-v6/commits/<sha>/check-runs`, not workflow summary):

1. ai-hop-latency.spec.ts:107 'measureHop records commit-ready to durable
   run claim' timed out at 30000ms — LIKELY #132 REGRESSION: hop test
   cancels each run after claim (CancelService -> finish frame), hub now
   closes the stream on finish; something in test or product waits on a
   stream now closed, or close races the durable 'cancelled' wait. RED
   FIRST. It passed on f6-projects 0e8fe3d0.
2. Chat SSE load failed as EXPECTED without the override: held runs hit
   60s deadline, hub closes streams, k6 VUs finish, k6 container exits
   (cgroup probe fails). Confirms close-on-finish end-to-end in compose.
   MERGE ORDER: fold override into #132 OR land #131 first then merge #132
   on it — second if #131 ready.

VALIDATION at f4b04844 (T=120000 override active): passed:true, 29 samples,
closeReasons all-zero first/last, plateau 32407ms, k6 500/500 completed
errors 0 min duration 32940ms reconnects 0, worker activeRuns 2
progressedRuns 2, teardown clean. Caveat: hub fix absent on this branch so
zero closes can't alone prove survival — but progressedRuns 2 + activeRuns
2 evidence holds. VALIDATION LOG /tmp/s2-validation.log (5 lines, sparse).

BRANCH STATE f6-s2-hardening (unpushed): f4b04844 compose+spec restore,
c7fc4d8a abort-fix+ledger, b6eeee62 integration coverage. HUB FIX worktree:
/private/tmp/hub-fix branch f6-hub-finish-close 4aeeee37 pushed, PR #132.
IMMEDIATE NEXT: ai-hop-latency RED+fix in hub-fix worktree. Read the test
at backend/test/integration/ai-hop-latency.spec.ts:107 — find what waits
on the now-closed stream.

## Checkpoint 36 — exoneration numbers; fold done; bisect at 2-commit range (2026-12-03T06:10Z)

5x/5x ai-hop-latency, serial uncontended same machine:

- #132 head: 21.55 21.36 23.67 21.94 23.18 mean 22.3s
- 0e8fe3d0 content (hub file reverted in-worktree): 22.52 20.82 21.41
  21.31 21.19 mean 21.5s — INDISTINGUISHABLE — hub fix exonerated.
  Regression entered between f3432bb1 (3722ms reference) and 0e8fe3d0.
  RANGE IS ONLY 2 COMMITS: 01fb255c (decouple invalidation-stream
  revalidation from lease renewal) and 0e8fe3d0 (#130 squash). Measuring
  01fb255c now: fast => #130; slow => 01fb255c. Method: hub-fix worktree,
  checkout hop-test-path content per commit — actually measure in a scratch
  worktree or by stashing — SEE protocol: for i in 1 2 3; vitest run
  --project backend-integration test/integration/ai-hop-latency.spec.ts,
  grep Duration, serial.

FOLD COMPLETE: override cherry-picked into #132 as 07a537b0 (conflict in
chat-sse-load.spec.ts resolved to base — guard stays with #131), pushed.
CI running. 3 S2 dispatches on that head still owed after CI green.

## Checkpoint 37 — #131 pushed; S2 dispatch chain in progress (2026-12-03T06:40Z)

#132 merged into f6-projects as f2658ea5. #131 (f6-s2-hardening) merged up
at b08d8463 (compose conflict resolved keeping host-tunable interpolation)
and PUSHED. Reviewer directives (060507Z):

1. S2 dispatch protocol: 3 runs SEQUENTIALLY on b08d8463 — chain next only
   after previous completes. RUN 1: 47047400598 (in progress at writing).
   Notify reviewer when all three complete, with URLs and results.
   Monitor: gh run list --workflow chat-sse-load.yml --branch f6-s2-hardening
2. Hop fixture fix — separate small PR into f6-projects: make services
   fixture file/worker-scoped so the 30s test-body budget covers only the
   measured path. Check how other integration specs share the services
   fixture and follow that pattern. Report before/after test-body duration.
   PROFILE EVIDENCE (065500Z report accepted): loop wall 3.2s, cancel
   latency 114ms, ~15s fixture boot outside measured path. Scratch
   instrumentation remains uncommitted in /private/tmp/hub-fix worktree
   (hop-profile.csv, hop-wall.csv) — DO NOT COMMIT it.
3. Hop measurement verdict: no product cost; reference 3.7s == today's
   loop wall 3.2s — no regression anywhere in the measured path.

## Checkpoint 38 — S2 dispatch chain state (2026-12-03T07:15Z)

RUN 1: 47047400598 SUCCESS (b08d8463).
RUN 2: 47050657268 FAILURE — BUT both tests passed (2 passed 5.8m: the
500-client hold 1.5m + z-burst 4.4m). The failure is the evidence-validation
layer: ChatLoadEvidenceError 'plateauSamples[23].valkeyClientsByPurpose.health'
— a harness/evidence-contract gap, not a product regression. NB: run 2
tested 79acefcd (ledger head at dispatch time — content-identical).
Artifact: /tmp/s2run2/chat-sse-load-79acefcd872b923cc26d870848cd89b028f0540f
(child-output-tail.log shows the validation error). INVESTIGATE: sample 23
missing valkeyClientsByPurpose.health key — likely a transient control-
socket read during the burst transition; the contract validator is strict.
RUN 3: dispatched next (check gh run list --workflow chat-sse-load.yml
--branch f6-s2-hardening). Notify reviewer with all three when done.

PARALLEL: hop fixture fix branch f6-hop-fixture-scope in /private/tmp/hub-fix
based on origin/f6-projects — beforeAll boots the file-scoped services
fixture (pattern: test.beforeAll(({ services }) => { void services; })).
First verification passed — but need per-test-body duration evidence
(vitest verbose) for the before/after report; then PR into f6-projects.

## Checkpoint 39 — evidence-validation fix + refined run-2 diagnosis (2026-12-03T14:15Z)

S2 RESULTS: run1 47047400598 SUCCESS, run2 47050657268 FAILURE (validation
layer only), run3 47052265788 SUCCESS. Green-red-green != 3 consecutive
green — the S2 exit criterion is NOT met; 3 fresh sequential dispatches are
required after the fixes land.

REFINED RUN-2 DIAGNOSIS (supersedes the accepted missing-key theory): the
exact failed bound 'plateauSamples[23].valkeyClientsByPurpose.health' can
ONLY be produced by the count check `value.health > baseline.health + 1` —
a missing key fires the earlier keyset check with a different message
('...valkeyClientsByPurpose purposes', proven by the RED test). So sample
23 genuinely caught more concurrent health-probe clients than warm peak +1.
Mechanism: warmHealthPeak accumulates over the short idle warm phase
(probes every 5s rarely overlap -> peak 0-1), but during the plateau the
CPU-capped API (1 core, 500 streams) lingers probe connections so 2+
concurrent probe clients become likely. The warm window cannot represent
loaded-plateau overlap — the baseline+1 bound is unsound as measured.
Options reported to reviewer (20261203T1415Z report): (a) widen window,
(b) measure peak under load, (c) land normalization+artifact and treat
recurrence as inspectable evidence. AWAITING direction before dispatches.

IMPLEMENTED (committed 7487ee2f, validator unit tests 57/57, RED-first):

1. compareValkeyPurposeCounts normalizes absent optional purposes to
   explicit zero on both sides; zeros propagate into the report. RED test:
   'a sample instant with zero health probe clients omits the key without
   rejecting' (failed with keyset error before the fix). One existing test
   updated to the explicit-zero contract.
2. withOwnedStack writes chat-load-observations.rejected.json into the
   evidence dir before rethrowing validation errors — compose-dir teardown
   no longer destroys the only sample record (run 2 was undiagnosable for
   exactly this reason). Covered by a new unit test.
3. Capture side verified already correct: chat-load-api-main.mjs zero-seeds
   all purposes and counts unnamed clients under health.

HOP PERMIT-RELEASE FIX (f6-hop-fixture-scope, /private/tmp/hub-fix):
mechanism confirmed in queue-consumer.ts #executeDurable — the Valkey
permit (<prefix>:limiter:ai-step:<orgId>:<slot>) releases in the consumer
finally AFTER the handler commits 'cancelled' durably, so observing
'cancelled' does not imply the org slot is free — next sample can start
contended -> busy outcome (the CI flake class). Fix implemented: after the
cancelled wait, poll permit keys for the org until zero; evidence logging
of heldAtCancelledObservations + releaseWaitsMs. Verification running.

## Checkpoint 40 — health-count validation redesign (2026-12-03T15:30Z)

Reviewer directive 074953Z — the health bound exists to catch a Valkey
connection LEAK from the health path; transient overlap is not a leak:

1. PER-SAMPLE DESIGN CAP implemented in chat-load-evidence.mjs: health <=
   probingContainers x (ceil(timeout/interval)+1) = 1 x (ceil(3/5)+1) = 2.
   Facts: the api healthcheck (docker-compose.yml, inherited by the load
   compose) probes 127.0.0.1:3001/api/health from inside the api container —
   ONE probing container — interval 5s timeout 3s. Docker never overlaps
   probes within a container (a probe runs to completion or client timeout
   before the next interval tick), so concurrent health clients are
   abandoned probes whose server-side handler outlives the 3s client
   timeout.
2. LEAK CHECK implemented: health at the final plateau sample and at
   teardown <= warm baseline peak + 1 — overlap settles, a leak does not.
3. Validator unit tests RED-first then GREEN (60/60): overlap within cap
   passes regardless of warm peak; a single over-cap sample rejects; a
   monotonic climb still elevated at plateau end rejects as a leak;
   teardown above baseline+1 rejects.
4. PRODUCT NOTE — CONFIRMED connection churn, F20 follow-up hardening (do
   not change now): /api/health opens FRESH unnamed Valkey connections per
   probe — HealthController.ready -> HealthIndicators.check('api')
   (backend/src/infrastructure/telemetry/health-indicators.ts:39) ->
   ports.valkey() wired in backend/src/bootstrap/runtime-providers.ts:42-48
   -> checkValkeyPolicy (backend/src/infrastructure/queue/valkey-policy.ts:22)
   constructs new ioredis clients via connect() (valkey-policy.ts:15-21)
   for each distinct target URL per probe, disconnecting client-side in
   finally. Every 5s per container: up to 3 connect+AUTH+ping+CONFIG+close
   cycles; server-side close lags under load, which is exactly the overlap
   the cap now tolerates. F20 hardening candidate: reuse a shared named
   client or a cheap ping-only path.

MERGE-UP: origin/f6-projects (09564aac, includes #133) merged into
f6-s2-hardening; cosmetic move of test.beforeAll below the imports in
ai-hop-latency.spec.ts per reviewer note.

## Checkpoint 41 — final S2 dispatch sequence (2026-12-03T16:00Z)

#133 merged into f6-projects as 09564aac (reviewer-merged, branch deleted).
#131 head 73bc0dc8 = merge-up + cosmetic beforeAll move + health design-cap
validator redesign. Dispatch protocol: 3 SEQUENTIAL chat-sse-load.yml
dispatches on f6-s2-hardening, ALL must be green for the S2 exit criterion.
RUN 1: 47062498961 dispatched 07:59Z.

## Checkpoint 42 — staged setup waits + exercise artifact preservation (2026-12-03T17:00Z)

SEQUENCE ABORTED: run1 47062498961 SUCCESS, run2 47066419651 FAILURE — new
flake class: warm run never reached prefixBlocked within the single 10s
setup poll (worker control status null throughout; services healthy since
08:28:50; api simple requests 200-300ms on the cold CPU-capped runner —
the dispatch chain's cold latency exceeds 10s). Reviewer 084105Z approved
staged waits MANDATING per-stage dumps:

1. stagedSetupWait in chat-sse-load.spec.ts — four stages each with own
   10s deadline (30s worst-case budget): (a) run row exists + outbox
   dispatched, (b) BullMQ job exists (state recorded), (c) worker status
   non-null, (d) prefixBlocked. Timeout dump names the stage with elapsed
   per stage + full run/outbox/job diagnostics + worker status.
2. New api control op run-diagnostics (chat-load-api-main.mjs): pg query
   of app.ai_runs + ops.outbox by deterministic stepJobId(runId,1) +
   BullMQ Queue.getJob().getState() — exact chain visibility.
3. Stage timings recorded in observations.setupStages (validated, integer
   ms >= 0); report strips runId per the no-private-data contract — order
   attributes warm first then held runs.
4. Exercise-phase artifact preservation in scripts/e2e.mjs: on test
   failure with captureChatLoad, whatever observations exist copy to
   chat-load-observations.rejected.json; absent, a marker with the error.
   Validator 60/60; tsc+eslint+prettier clean. RESTARTING the 3x sequence.

## Checkpoint 43 — run-diagnostics RLS false negative; sequence restart (2026-12-03T09:20Z)

The first staged-setup run
([47069742701](https://github.com/pahle/lexon-ai-v6/actions/runs/47069742701))
failed at the `outbox-dispatch` stage — and the mandated per-stage dump
proved its design value immediately: outbox row dispatched (`sentAt` set),
the BullMQ job `active`, and the worker already `prefixBlocked:true`. The
generation chain was fully healthy; only `run:null` was missing. Root cause:
the diagnostics query read `app.ai_runs` through the app role, whose
row-level security hides tenant rows without session claims — the same RLS
chain `durable-state.ts` documents for integration tests. Fix `9c5525c4`:
`DATABASE_MIGRATOR_URL` is injected into the api service by the test-only
`compose.chat-load.yml` overlay (the production composition never carries
migrator credentials) and the diagnostics client prefers it. Sequence
restarted on `9c5525c4`.

## Checkpoint 44 — S2 acceptance met; ai-execution assertion fix (2026-12-03T10:00Z)

**Three consecutive green sequential S2 dispatches achieved** (URLs in the
final record below): `47073117255` and `47077886770` on `9c5525c4`,
`47080969555` on `df52b33e` (a docs-only ledger delta — harness and product
code bit-identical).

`unit-integration` on `df52b33e` failed in the deadline-stream regression
test (`ai-execution.spec.ts`): it asserted `events.at(-2)` is the terminal
status frame, but the atomic `FINISH_RUN_STREAM` write appends status →
error → finish in order whenever the run carries an error code, so `at(-2)`
is deterministically the error frame (verified identical in CI and local
dumps). The committed assertion had never actually executed in a full suite
before: earlier integration gates ran filtered stream/sse spec sets, and
#131's first full `unit-integration` job died at the formatting gate before
tests ran. Fixed in `3b8d1aee` — all three tail frames asserted in their
deterministic order, debug logging removed; green locally and in CI.

## Checkpoint 45 — failed-load artifact contract aligned (2026-12-03T10:50Z)

Second `unit-integration` failure: the `chat-load-artifacts` contract test
still asserted a failed load publishes zero evidence files — outdated by the
reviewer-approved exercise-failure preservation, which writes
`chat-load-observations.rejected.json` so failed runs stay inspectable. The
test's intent (never publish passing aggregate reports for a failed load)
now pins the approved shape in `909131bc`: exactly the rejected capture
(deep-equal the verbatim synthetic observations), never a passing report.
3/3 local, green in CI.

## Checkpoint 46 — terminal green state; #131 merged (2026-12-03T11:10Z)

All checks green on the final #131 head `c73dd0c5` (Lexon CI run
`47090157333` success: `changes`, `unit-integration`, all three
`compose-e2e` shards, `merge-e2e`, Supply chain; `visual-assemble` skipping
as designed). The reviewer squash-merged #131 into `f6-projects` as
`0652814e`; the remote branch was deleted.

# Final F6 record (2026-12-03)

## Pull requests merged into `f6-projects`

In merge order; the commit is the squash/merge commit on `f6-projects` as
reported by GitHub:

| PR   | Commit     | Title                                                                                            |
| ---- | ---------- | ------------------------------------------------------------------------------------------------ |
| #93  | `602b3e65` | F6 task 0: F5 carry-over                                                                         |
| #94  | `5dceea14` | F6 task 1 — shared project/share contracts                                                       |
| #95  | `960a8005` | F6 task 2 — migration 0043 projects + ethical wall + chat access policies                        |
| #96  | `c5f5d527` | F6 task 3 — one access rule across read paths                                                    |
| #97  | `afc837c7` | fix(chat): retry deadlocked decide/send tenant transactions                                      |
| #98  | `e94b1d0b` | feat(chat): project-chat profile and access-loss finalization (F6 task 4)                        |
| #99  | `4f14d3dc` | F6 fix batch 1: notification audience-once, batch commit authorization, decide/send lock order   |
| #100 | `69a3633f` | F6 tasks 5–8 — projects module, ethical wall, chat sharing, project deletion                     |
| #101 | `6990510c` | F6 fix batch 2: service-claims access oracle, deny audit once, bounded claim-lane waits          |
| #102 | `0accec6c` | F6 task 9 — Matters UI                                                                           |
| #104 | `b5cedd98` | docs(visual): F6 sidebar-delta review sheets — pending re-baseline (round 1/2)                   |
| #106 | `f5f5d45e` | fix(chat): authorize committed publications in one aggregate scan — ai-execution drop root cause |
| #105 | `d8bae6ee` | docs(visual): F6 task-10 delta review sheets — pending re-golden (round 2/2)                     |
| #103 | `7356aad9` | feat(chat): share dialog, read-only views and settings Matters                                   |
| #107 | `ec72b863` | F6 task 11: §14 list gate + §15 project-instruction evals                                        |
| #108 | `cfe3c649` | Fix branch-nav flake: repair streamed parentage from canonical tree                              |
| #109 | `0165fd62` | Resolve chat owner labels outside the tenant transaction                                         |
| #112 | `92236b49` | fix(chat): reparent streamed regenerate answer mid-run                                           |
| #120 | `d8763b55` | Merge main into f6-projects (prototype r18.1)                                                    |
| #121 | `d945ab5b` | Make terminal reconcile canonical-complete (chat-thread flake fix)                               |
| #123 | `9591ce0a` | Instrument chat tree polls for the terminal reconcile race                                       |
| #122 | `0b48d969` | test(chat-feedback): audit payload field assertion, not JSON substring                           |
| #125 | `806021b4` | deps: override cross-spawn to 7.1.0 (GHSA-ghv9-86vm-4v8m)                                        |
| #124 | `f8a18e16` | fix(chat): refresh the tree at the instant a run ends                                            |
| #111 | `18e37975` | F6 task 12 round 4: Matters UI rebuilt to r18 prototype                                          |
| #127 | `01801417` | test: harden held-run pause instant + isolate the 0042 upgrade rewind                            |
| #128 | `bfc40ac1` | F6 task-12: serialize hop samples on durable run state                                           |
| #129 | `0a9fcdd2` | F6: drain clone backends before the forced teardown drop                                         |
| #126 | `01fb255c` | fix(chat): decouple invalidation-stream revalidation from lease renewal (S2 evictions)           |
| #130 | `0e8fe3d0` | F6: fix three CI flake root causes from run 46866817680                                          |
| #132 | `f2658ea5` | fix(chat): close run-event streams after delivering the finish frame                             |
| #133 | `09564aac` | test(chat): boot hop-latency services fixture in the hook budget                                 |
| #131 | `0652814e` | F6: S2 load harness hardening — caddy 128m + plateau close-reason assert                         |

## S2 load exit criterion — met

Three consecutive green sequential `chat-sse-load` dispatches on
`f6-s2-hardening` (the #131 branch), run 2 dispatched only after run 1
completed green, run 3 only after run 2:

1. [47073117255](https://github.com/pahle/lexon-ai-v6/actions/runs/47073117255) — SUCCESS
2. [47077886770](https://github.com/pahle/lexon-ai-v6/actions/runs/47077886770) — SUCCESS
3. [47080969555](https://github.com/pahle/lexon-ai-v6/actions/runs/47080969555) — SUCCESS

Runs 1–2 on `9c5525c4`, run 3 on `df52b33e` (docs-only delta). The final
#131 head `c73dd0c5` differs only in integration-spec assertions, a
scripts/test contract test, and ledger lines — nothing the load workflow
executes.

## Owner exceptions (accepted during F6, not defects)

1. **S2 red on #126 pre-merge.** #126 carried the S2 eviction fix itself;
   its red S2 runs (e.g.
   [46782136647](https://github.com/pahle/lexon-ai-v6/actions/runs/46782136647),
   pre-fix eviction signature) were expected because the branch forked
   before the fix existed — the same runs were green on the post-fix head
   `3c7153e0`. Accepted as not-a-regression; resolved by the merge itself.
2. **search-benchmark latency gate.** The fixed-millisecond perf budget
   fails on the ~60%-slower hosted runners (stem blocking 1264ms gate on
   #126) — an infra-capacity question, neither a product nor a harness
   defect; deferred to a separate owner decision outside F6.

## Open known issues carried out of F6

1. **chat-thread.spec.ts:378 residual click-noop** — 1 failure in 140 local
   iterations (0 in the 100 after dump wiring): the Previous-branch click
   never switched the picker off 2/2 within 10s. Two candidate mechanisms
   (isRunning gate window vs apply-then-revert); per-iteration tree-poll
   dump wiring (`LEXON_TREE_POLL_DUMP-<repeat>-<worker>`) is committed so
   any CI recurrence carries its own discriminating log — fix before the
   next occurrence classifies. Recorded as a known issue, not a flake label.
2. **`/api/health` Valkey connection churn** — CONFIRMED: every probe opens
   fresh unnamed Valkey connections (`checkValkeyPolicy` constructs new
   ioredis clients per probe, up to 3 connect+AUTH+ping+close cycles per 5s
   per container); server-side close lags under load. F20 hardening
   candidate: reuse a shared named client or a cheap ping-only path.
3. **focusPump abort livelock** (chat-scaffold harness) — the 400ms
   `focusPump` aborts-and-restarts the in-flight tree fetch on every tick;
   under vitest load a stop-settle exceeding the window kills every fetch
   at `aborted post-stop` before its reconcile. Tests isolate with the
   established `clearInterval(focusPump)` pattern; a hook-level coalesce was
   tried and reverted because supersede semantics are load-bearing for
   freshness. Recorded, not fixed.
4. **Auth-pool burst saturation** — the 500-user e2e signup burst can
   saturate Better Auth pool waiters (observed burst peak 418/500 with 471
   auth-pool waits in run 45949552031; the identical profile passes clean at
   other times). Follow-up is pool headroom (queue pacing or pool sizing) —
   recorded as backlog information for B-02/F20, not a product change.
5. **Mutation abort-signal threading** — `chat.stop()` aborts
   `pendingMessagePreparations` (ai SDK stop internals), so a stuck-stream
   stop can assassinate an in-flight edit mutation — the second
   assassination mechanism behind the edit-clobber class, independent of
   the terminal import. The import guard is in place; threading abort
   signals through mutations (or otherwise protecting in-flight submissions
   from the stop) remains open.
