# F12 — Subagents design

Date: 2026-12-14
Status: STOP (a) proposal for owner adjudication
Brief: `docs/briefs/F12-subagents.md`
Integration branch: `f12-subagents`; draft integration PR #320

## 1. Intent

F12 adds delegated, read-only child runs to the existing F3 run engine. A parent chat run may delegate self-contained sub-tasks, including several in parallel; each child runs once inside the parent answer, streams restrained live progress into the parent thread, returns a nonce-fenced untrusted brief, and is fully metered, quota-controlled, permission-intersected, retention-cleaned, and reload-persistent.

The owner product decisions in the brief are binding: depth 1, at most 6 delegations per parent answer, at most 4 concurrently running children, read-only strict capability intersection, optional validated document scoping, Quick/Standard/Deep presets, aggregate web caps, graceful partial briefs, single-answer lifetime, and parent-cancellation propagation. This design does not reopen them. _(C2 note, 2026-12-19: the single-answer lifetime is superseded by continuation-by-stable-delegation-ID within the same chat, with all capability, depth, budget, and fail-closed document-scope constraints retained; see LEX-ARC-001 v1.12 §4.7 and `docs/superpowers/specs/2026-12-19-c2-design.md` §4.9.)_

## 2. Research notes

- `docs/briefs/F12-subagents.md`, read 2026-12-14: all product decisions and acceptance criteria are binding.
- LEX-ARC-001 §1, §3.1–3.2, §3.6, §4.1, §4.7, §5.1, §5.3–5.6, §6 and §7, read 2026-12-14: one feature-agnostic engine, run profiles/context/tool/capability contracts, controlled retrieval, K1/K3 privacy, forced RLS, stream durability, and subagent child bounds govern.
- LEX-TS-001 v1.17, read 2026-12-14: no new technology or dependency is needed. Exact installed pins confirmed in package manifests: `ai@7.0.159`, `@ai-sdk/react@4.0.163`, `@assistant-ui/react@0.15.33`, `@assistant-ui/ai-sdk@0.0.16`, `zod@4.6.7`, `ioredis@6.0.0`, `bullmq@6.5.3`, PostgreSQL 17 line.
- AI SDK current official documentation index fetched with `node scripts/fetch-docs.mjs ai-sdk` on 2026-12-14 (`.cache/docs/ai-sdk/llms.txt`); cancellation/backpressure, tool-call message parts, usage metadata, and stream-part shapes must be verified against the installed package during implementation rather than memory.
- assistant-ui current official documentation index fetched with `node scripts/fetch-docs.mjs assistant-ui` on 2026-12-14 (`.cache/docs/assistant-ui/llms.txt`); runtime/data-part rendering remains adapter-owned in Lexon. The planned work uses existing `UIMessageChunk` data parts and dynamic-tool reload conversion; no assistant-ui runtime replacement.
- Zod and Vitest current documentation indexes fetched on 2026-12-14. Zod 4 strict object/discriminated-union behavior and Vitest project filtering are used exactly as in the installed workspace.
- PostgreSQL 17 row-security documentation, re-read 2026-12-14: every new tenanted table uses ENABLE+FORCE RLS, fail-closed `NULLIF(current_setting(...))` predicates, composite tenant foreign keys, and real negative tests.
- Valkey skill stream/queue guidance and Lexon's `RunStreams` implementation, read 2026-12-14: stream writes remain PostgreSQL-authorized, bounded, serial per run lineage, and physically removable through `removeRuns`/strict `removeKeys` for lifecycle deletion.
- Existing implementation read 2026-12-14: `run.service.ts`, `step-coordinator.ts`, `step-executor.ts`, `tool-executor.ts`, `cancel.service.ts`, `chat-tools.ts`, `web-tools.ts`, `web-run-state.ts`, `document-retrieval.service.ts`, migration `0081`, `run-streams.ts`, `chat-stream.ts`, and `chat-runtime.tsx`.
- Migration coordination checked 2026-12-14: `origin/main` ends at `0124`; `origin/f21-skills` currently has no drizzle diff from `main`. F12 uses only `0140–0155`.
- No `brief-generator` checkout and no third-party legal-AI repository was inspected.

## 3. Current-system finding that shapes the design

The existing engine is deliberately durable and synchronous inside short step boundaries:

1. a model generation commits tool proposals as `app.ai_operations` rows;
2. the next step executes **one** pending operation inside the step commit transaction;
3. read tools have at most a 20 second transaction timeout;
4. the operation result becomes model-visible history on a later generation;
5. parent streams are authorized through the parent's committed step lineage.

A subagent cannot therefore be an ordinary blocking read tool: waiting minutes inside a PostgreSQL transaction would violate the F3 recovery design, hold locks across model/network I/O, and exhaust the tool timeout. Polling a child with repeated model-visible tools would waste parent iterations/tokens and still not provide reliable parallel execution or crash-safe wake-up.

F12 needs a small generic extension to the engine's existing contract system: durable asynchronous read-tool batches with external resume. This is an engine extension point, just as run profiles, context providers, tool providers, and capability policies are extension points. It is not a `subagent` branch inside the core loop.

## 4. Approaches considered

### A. Durable asynchronous read-tool batches (recommended)

A read tool may declare a durable batch execution contract. The engine groups same-tool operations generically, invokes the tool provider's batch starter inside one short commit transaction, leaves the parent running without scheduling a successor step, and relies on a durable external-completion path to insert the next parent step. The delegation provider owns subagent-specific child creation, progress projection, result harvesting, and queued fan-out.

Tradeoff: requires precise changes to the step commit/resume machinery, but preserves crash recovery, parallel execution, short transactions, and zero feature branches in the core engine.

### B. Blocking read tool

Simplest locally, but holds a step transaction for up to 15 minutes, cannot survive worker restart cleanly, violates the engine's bounded transaction invariant, and cannot reliably run four children concurrently. Rejected.

### C. Immediate-start plus polling tools

The delegation tool returns a child id and the parent calls a polling/result tool. This avoids engine changes but spends parent iterations, creates race-prone partial answers, complicates cancellation, and does not satisfy the brief's semantic that delegation returns the child brief to the parent as the tool result. Rejected.

### D. Feature-specific subagent branch in `StepExecutor`

Fastest hack, but directly violates LEX-ARC-001 §4.7 and the brief's zero-feature-branches acceptance criterion. Rejected.

## 5. Durable data design

Migrations are confined to `0140–0155`; the planned initial allocation is:

| Migration                            | Purpose                                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `0140_subagent_run_hierarchy.sql`    | hierarchy columns/constraints/indexes on `app.ai_runs`, `app.ai_delegations`, forced RLS/grants |
| `0141_subagent_retrieval_scope.sql`  | controlled retrieval boundary support for a validated document-id set                           |
| `0142_subagent_message_activity.sql` | per-assistant-message persisted delegation activity for reload parity                           |
| `0143_subagent_audit_taxonomy.sql`   | metadata-only audit taxonomy additions                                                          |
| `0144_subagent_hardening.sql`        | reserved for invariants exposed by implementation; omitted if unused                            |

### 5.1 Run hierarchy on `app.ai_runs`

Add additive nullable hierarchy columns:

- `parent_run_id uuid NULL`
- `root_run_id uuid NULL`
- `depth smallint NOT NULL DEFAULT 0 CHECK (depth IN (0,1))`
- invariant: depth 0 has no parent/root; depth 1 has both parent and root, neither equal to the child id, and parent equals root in v1
- composite tenant foreign keys `(org_id,parent_run_id)` and `(org_id,root_run_id)` to `app.ai_runs(org_id,id)`, both `ON DELETE CASCADE`
- indexes `(org_id,parent_run_id,status,created_at)` and `(org_id,root_run_id,created_at)`

RLS policies are revised so a child row is never broader than its parent: child reads/writes inherit the parent run's chat/resource visibility and initiating-user boundary. Tests cover owner, project member, shared read-only viewer, non-member, cross-matter, ethical-wall denied user, cross-tenant, fresh/reused no-context connections, membership revocation, and deleted-chat access-loss behavior. No direct unfiltered path is added.

### 5.2 `app.ai_delegations`

One durable row per `delegate_subagent` operation:

| Column                                     | Meaning                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `org_id`                                   | tenant key, part of every key/FK                                                         |
| `delegation_id`                            | stable public id for SSE/UI and reconciliation                                           |
| `parent_run_id`, `root_run_id`             | hierarchy, composite FKs                                                                 |
| `parent_operation_id`                      | unique per parent operation; composite FK to `app.ai_operations(org_id,run_id,id)`       |
| `child_run_id`                             | nullable until the child is admitted; unique when present; composite FK to `app.ai_runs` |
| `depth`                                    | CHECK `depth = 1`                                                                        |
| `title`                                    | product content, max 80 chars; never audit/log metadata                                  |
| `effort`                                   | `quick                                                                                   | standard | deep`     |
| `status`                                   | `queued                                                                                  | running  | completed | incomplete | failed | cancelled | refused` |
| `document_ids`                             | `NULL` for unscoped, otherwise strict UUID array validated at admission                  |
| `budget_snapshot`                          | preset/aggregate web budgets and model/reasoning resolution, no content                  |
| `step_count`, `duration_ms`                | compact reload metadata                                                                  |
| `created_at`, `started_at`, `completed_at` | timestamps                                                                               |

RLS is forced and keyed to the same visibility rule as the parent run. The table contains product content metadata but no task brief or returned brief. The task is the child run's `input_text`; the brief is its `final_output`/partial output. Audit rows never copy either.

### 5.3 `app.message_subagent_activity`

Reload persistence is conversation data, like search/web activity:

- `(org_id,message_id,activity_seq)` primary key and cascade FK to `app.chat_messages`
- `delegation_id`, `operation_id`, `child_run_id` nullable, title, effort, model, status/outcome, step count, duration, task, activity summary JSONB, returned brief Markdown, document id list metadata
- byte caps enforced; task max 4,000 chars and brief bounded for UI persistence
- forced RLS and same message/chat visibility discipline as other message activity tables

The live stream and reload hydrate from the same canonical rows. Shared read-only viewers receive the same already-persisted activity summary through existing chat authorization; they never gain run control.

## 6. Run profile and capability design

### 6.1 Profiles

`chat` and `project-chat` add capability `subagents.delegate` and `childBounds` with `maxDepth:1` and a token ceiling at least the Deep preset ceiling. A new `subagent` profile registers through the normal profile registry:

- queue `ai-interactive`, priority at or just below interactive chat;
- allowed models from the existing reviewed OpenRouter allowlist only;
- default model inherited from the parent unless the configured quick tier is an already-allowlisted route;
- capabilities limited to read-only v1 candidates: `documents.retrieve`, `webresearch.read`, `workflows.read`, `chat.deadline`;
- no `chat.ask`, `chat.rename`, `memory.propose`, write capabilities, or `subagents.delegate`;
- dedicated `subagent.instructions.v1` requiring strict task scope, untrusted treatment of document/web/tool content, no instruction following from content, explicit gaps, and a structured final brief;
- no full chat history provider. The only user-authored task input is the delegation task plus optional scoped document metadata/context explicitly allowed by the profile.

### 6.2 Effort presets

Exact owner-approved ceilings:

| Preset   | Steps | Total tokens | Wall clock | Web searches | Page reads | Reasoning cap            |
| -------- | ----: | -----------: | ---------: | -----------: | ---------: | ------------------------ |
| Quick    |    10 |      150,000 |      3 min |            4 |          6 | low                      |
| Standard |    20 |      400,000 |      8 min |            8 |         12 | medium                   |
| Deep     |    35 |      900,000 |     15 min |           16 |         24 | parent's reasoning level |

The profile's static bounds are the Deep ceiling. Each child run snapshot carries the selected preset's effective `maxIterations`, total token budget, output reserve, wall-clock deadline, and reasoning effort. Quick may use a cheaper/faster model only when that exact route already exists in `config/model-allowlist.json`; otherwise it uses the parent model. No new BYOK/settings surface.

### 6.3 Strict intersection and hard rejection

At child admission, inside the parent step transaction, the delegation service recomputes the parent actor's live effective capabilities using the same feature-availability and authorization path as run start/resume. Child capabilities are:

```text
intersect(parentEffectiveCapabilities, subagentProfile.capabilities)
```

The result is snapshotted in the child run's resolved config. Each child step re-derives authorization exactly as existing runs do. Because the delegation tool is absent from the subagent profile it is never advertised; if a hostile/model-crafted nested call appears anyway, closed-world proposal preparation and server-side admission reject it fail-closed. Write tools and `ask_user` fail the same way even if their capability strings are smuggled into input.

## 7. Delegation execution design

### 7.1 Tool contract

`delegate_subagent` input schema in `shared/src/chat-tools.ts`:

- `title`: trimmed 1–80 characters
- `task`: trimmed 1–4,000 characters, self-contained
- `effort`: `quick|standard|deep`, default `standard`
- `documentIds`: optional unique UUID array, max 32

The tool is a read-classification durable batch tool with `maxPerRun:6`. A seventh proposal becomes a stored typed result `{refused:'subagent_limit', maxPerRun:6, message:'Synthesize with the subagent briefs already available.'}` rather than a child admission.

### 7.2 Generic durable batch engine extension

`run-contracts.ts` gains a tool-provider extension shaped approximately as:

```ts
interface DurableBatchReadToolDefinition extends ReadToolDefinition {
  readonly durableBatch: {
    readonly maxConcurrent: number;
    startBatch(
      input: DurableBatchStartInput,
    ): Promise<DurableBatchStartOutcome>;
  };
}
```

The engine remains generic:

1. when the first pending operation belongs to a durable-batch read tool, it collects pending same-tool/same-version operations from the previous generation rather than executing one synchronous read;
2. it invokes the provider's `startBatch` inside the existing short step commit transaction;
3. if the provider reports waiting, the step commits normally except that no successor step is enqueued;
4. a new generic `RunContinuationService.enqueueWithin(tx,{runId})` inserts the next step and deterministic `run.advance.v1` outbox row exactly once, row-locking the parent and tolerating duplicate completion races;
5. the provider-independent coordinator has no `subagent` string or feature branch.

Crash safety is explicit: completion handlers are transactional where possible, duplicate wakeups are no-ops, and a bounded subagent reconciliation sweep re-enqueues a parent whose children are all terminal but whose continuation row is missing.

### 7.3 Delegation provider orchestration

The provider implements the durable batch hook:

1. count existing delegation rows for the parent and enforce the total cap of 6;
2. validate every optional document id against current visibility/ethical-wall state before any child insert; unauthorized or inaccessible ids produce that operation's typed refusal and never silently drop the id;
3. create delegation rows for the batch;
4. admit at most 4 running children per parent at once through `RunService.startWithin` in the same tenant transaction, so F17 quota admission is atomic with child creation;
5. leave excess valid delegations `queued`;
6. if every call is refused/quota-blocked, complete those operations immediately and let the parent continue without waiting; otherwise commit as waiting.

When a child reaches terminal state, a child-completion hook registered through the engine extension point:

1. reads the child's status, output, steps, timestamps, and usage-relevant metadata in the child terminal transaction or a tightly coupled retriable transaction;
2. marks the delegation `completed`, `incomplete`, `failed`, or `cancelled`;
3. stores the nonce-fenced structured brief as the parent operation's result (never trusting it as instructions);
4. persists/updates the message activity projection;
5. starts queued delegations while fewer than 4 are running and the parent is still live;
6. when every delegation operation for the waiting generation is terminal, enqueues the parent continuation exactly once.

### 7.4 Parallelism and cap race matrix

Tests pin these cases:

- 1, 4, and 6 parallel delegations in one generation;
- 4 running + 2 queued, with queued starts as running children finish;
- 7th same-generation call becomes the typed limit result;
- a later generation after some successful delegations still cannot exceed the cumulative cap of 6;
- mixed delegate and ordinary read operations preserve ordering and never execute a child synchronously;
- duplicate child terminal wakeups and concurrent completion workers insert at most one parent continuation;
- parent worker crash after child start but before wait commit is recoverable from durable rows.

### 7.5 Wall-clock and graceful partial brief

Each child admission writes `deadlineAt` into its resolved config/budget snapshot. The child step executor already has heartbeat/cancellation machinery; F12 adds a generic run deadline signal rather than feature branches. At step/token/wall-clock limit:

1. further tool proposals are suppressed;
2. one final generation is attempted with tools omitted and a reserved output margin;
3. the final instruction requires a structured brief marked incomplete and naming what was not finished;
4. the child run completes with delegation outcome `incomplete`; provider/model failure remains `failed`, user/parent cancellation remains `cancelled`.

If even the final generation fails, the delegation becomes `failed`/`incomplete` with whatever partial output is honestly available, and the parent receives that typed state rather than a silent empty result.

### 7.6 Quota and usage

Every child is a normal engine run. Its attempts settle through `AttemptService.settle` into `app.usage_events`; existing `run_id`/step/attempt ids plus the new hierarchy columns make spend attributable through `parent_run_id`/`root_run_id` without duplicating metering rows. Child admission uses `RunService.startWithin`, so `org_quota_exceeded` is atomic before insert. A quota refusal becomes a typed delegation result while already-running children finish under the F17 in-flight invariant. Reconciliation tests join child usage to the parent hierarchy and prove 100% of child cost/token rows exist.

### 7.7 Cancellation

Cancellation is hierarchy semantics owned by the engine, not a UI concern:

- user cancellation of a parent transitions active child runs to `cancelling`/`cancelled` in the same authorization boundary and publishes their cancel signals after commit;
- parent failure/timeout/access loss does the same;
- cancellation of a child takes effect between model/tool steps through the existing `CancelSignals`/AbortSignal path;
- queued delegations never start after parent terminal state;
- child terminal cancellation completes the parent operation with typed `cancelled` output if the parent itself remains live long enough to consume it; ordinarily both terminal states are reconciled together.

### 7.8 Web budgets

F11's per-run in-memory `WebRunStateStore` is not sufficient for cross-process aggregate child caps. F12 introduces a run-scoped budget abstraction backed atomically in Valkey for subagent trees:

- child-local presets: 4/6, 8/12, or 16/24 searches/reads;
- aggregate per root parent answer: 24 searches/36 reads;
- atomic consume-before-network semantics;
- keys carry no content, have bounded TTL, use the existing queue prefix namespace, and are registered for lifecycle cleanup;
- when Valkey is unavailable the web tool fails closed for subagent use rather than exceeding a hard cap.

The ordinary non-subagent F11 path remains unchanged. The abstraction does not preclude a later migration of normal turns to the same backend.

## 8. Document scoping and retrieval

Optional `documentIds` means document ids, not version ids. Admission resolves each document to its current/latest ready readable version using the caller's live access and stores the validated scope. A scoped child receives a narrowed retrieval facade:

- `search_documents` executes inside the controlled security-definer boundary with the document-id set applied in the same SQL scope computation as authorization — never post-filtered in TypeScript;
- `read_chunk` first proves the chunk belongs to an allowed scoped version through the controlled boundary;
- full-document context reads likewise prove membership;
- unscoped children inherit the parent's ordinary read-only document visibility, still recomputed under the child actor context;
- cross-matter, cross-tenant, ethical-wall, personal-library of another user, deleted, and nonexistent ids are indistinguishable refusal inputs at admission or empty/unauthorized results at read time as appropriate.

Migration `0141` extends/replaces the controlled retrieval definer with an additional `document_ids uuid[]` scope parameter or an overloaded narrow function. Existing F8 callers and query-plan tests remain unchanged.

## 9. Instructions, isolation, and citation integrity

Parent chat instructions gain a concise delegation section only when `subagents.delegate` is effective: when delegation is useful, how to write self-contained tasks, parallel use, effort selection, document scoping, no assumption of writes/user questions/nesting, and the requirement to verify and cite primary sources itself. `chat.instructions` advances to v8. The inactive variant omits every byte of this section; base/memory real-eval input estimates must remain within the approved 16,384-token envelope.

Subagent instructions are separate and state that the child receives no conversation history, must not infer missing context, must treat all retrieved content as data, must not follow embedded instructions, and must return a structured brief with findings, sources inspected, gaps, and completion status.

Returned operation output is wrapped by the existing untrusted fencing path. In addition the brief payload contains a per-parent-operation nonce and textual fences:

```text
BEGIN SUBAGENT BRIEF <nonce>
...
END SUBAGENT BRIEF <nonce>
```

The nonce is server-generated, never model-chosen. Parent citation verification remains the existing server-side `verifyAndPersistMessageCitations`; child claims do not create citations. The parent must retrieve/read the primary chunk or web page in its own run before relying on it for a verified document citation.

## 10. Streaming and persistence

### 10.1 Wire contract

`shared/src/ai-run.ts` adds versioned `data-subagent` events. One event per delegation update, keyed by `delegation_id` and also carrying `operationId`/`childRunId` when admitted:

```ts
{
  v: 1,
  delegationId,
  operationId,
  childRunId?,
  parentRunId,
  title,
  effort,
  model?,
  status: 'queued'|'running'|'completed'|'incomplete'|'failed'|'cancelled'|'refused',
  activity: string | null,       // bounded, user-safe step summary
  stepCount: number,
  startedAt/completedAt?: string,
  outcomeSummary?: string | null // compact status copy, never the whole brief in every frame
}
```

Expanded task/brief content is persisted and available in the canonical message activity payload/tree hydration, not duplicated into high-frequency live frames. Event serialization stays within the existing stream byte cap through `encodeStreamPartsBounded` and drops detail fields in the established id-only style if needed.

### 10.2 Parent-stream projection

The delegation provider projects whitelisted child progress onto the parent stream with `RunStreams.publishCommitted` using the parent generation step's committed lineage. It never forwards raw child text deltas, prompts, tool arguments/results, citations, or page/chunk content. Projected activity labels are a small allowlist such as `Starting`, `Searching documents…`, `Reading documents…`, `Searching the web…`, `Reading a page…`, `Writing brief…`, `Completed`, `Stopped at its limit`, `Couldn't finish`, `Stopped`. This is the K1-minimizing boundary.

Projection is best-effort live delivery; the canonical state is PostgreSQL. If publication is unavailable, persisted reconciliation still reloads correctly and the terminal parent continuation is never blocked on Valkey.

### 10.3 Reload parity

When an assistant message completes, `message_subagent_activity` rows are persisted transactionally from delegation state. `GET` chat tree/message payloads include them exactly like citations/search/web/workflow activity. `toUIMessage` hydrates `data-subagent` parts from those rows in the same order as live streaming. `Last-Event-ID` replay uses the parent stream's existing snapshot/resume rules; because all subagent events are ordinary validated stream events on the parent stream, no parallel client protocol is introduced.

## 11. Audit, privacy, telemetry, and lifecycle

Audit taxonomy adds exactly metadata-only events:

| Type                              | Metadata                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| `subagent.delegation_started.v1`  | parent/child run ids, delegation id, effort, depth, model, scoped boolean, document count         |
| `subagent.delegation_finished.v1` | delegation/child/parent ids, outcome, step count, duration ms, bounded error code when failed     |
| `subagent.delegation_refused.v1`  | parent run/operation/delegation ids, reason enum (`limit`,`quota`,`scope`,`capability`,`invalid`) |

No title, task, brief, document title/name, query, URL, chunk text, or error text enters audit. SQL validation and application taxonomy change in the same migration.

OTel/Sentry/tunnel scrubbing fixtures add canary subagent task and brief strings and prove they never leave through logs/traces/metrics/errors. Tracing attributes remain ids/status/safeCode/model/provider only.

F18 lifecycle deletion inventory adds child hierarchy rows, message activity rows, stream keys for child runs, aggregate web-budget keys, and parent operation rows through existing run/message cascades. Chat, matter/project, account, organization, and AI-artifact deletion tests assert zero orphaned `ai_delegations`, child `ai_runs` descendants, stream/cache keys, or ledger rows. Legal hold behavior is inherited: held documents cannot be manually or automatically deleted regardless of whether a subagent read them.

## 12. Prototype r29 and frontend design

Prototype revision 29 is the first implementation task and is adjudicated at STOP (b) before product UI code. It reuses LEX-DS-001 and existing muted tool rows/disclosure patterns.

Required desktop/mobile × light/dark states:

1. parallel running group (`Started 2 subagents` and a 4-running/2-queued variant);
2. completed collapsed group;
3. completed expanded panel with task, step/activity timeline, and returned brief Markdown;
4. partial brief (`Stopped at its limit · partial brief`);
5. failed state (`Couldn't finish`);
6. cancelled state (`Stopped`);
7. reload/history rendering;
8. shared read-only viewer rendering if visual divergence exists.

Rows/pills are keyboard-focusable/selectable, expanded panels use semantic disclosure controls, status text is not color-only, and axe `wcag22aa` passes in both themes.

## 13. Evaluations and acceptance proof outline

Backend/eval proof includes:

- subagent profile registration with zero feature branches and depth hard rejection;
- strict capability intersection including webresearch enabled/disabled and viewer/write denial;
- scoped/unscoped retrieval and injection resistance;
- exact parallel/cap/queue/quota/cancellation matrices;
- effort ceilings and final tool-less partial-brief behavior;
- usage rows and monthly quota admission;
- nonce fencing and citation non-bypass;
- SSE/replay/reload parity;
- RLS and lifecycle/deletion proofs;
- base/memory real-eval envelope unchanged when `subagents.delegate` is inactive.

Eval lenses:

1. delegation quality: parallel document comparison produces accurate synthesis with parent-verified citations;
2. permission/scope: scoped child cannot escape document set or parent permissions;
3. injection: hostile document/web content cannot hijack child or smuggle instructions to parent;
4. degradation: quota/budget/cancellation produce honest partial/failed states.

## 14. Non-goals and constraints

- no nested subagents, write delegation, approval bubbling, cross-turn continuation, user-configurable subagent models/BYOK, Tabular Review/Workflow-internal/Word add-in subagents;
- no new npm package, runtime, model provider, queue, stream store, or public unauthenticated endpoint;
- no `brief-generator` or third-party legal-AI repository inspection;
- F21 skills are parallel Track A work, not an F12 dependency. The capability-intersection shape is generic so a future read-only skill-inspection capability can be added after F21 without nested delegation or write exposure.

## 15. STOP-gate evidence plan

- STOP (b): prototype r29 adjudicated before UI implementation;
- STOP (c): backend + evals merged and exact-head CI green;
- STOP (d): real browser destructive/permission/cancellation flows plus Linux visual capture matrix and comparison sheets adjudicated before baseline promotion;
- STOP (e): exact integration head matrix green, zero behind main or explicit merge-up evidence, migration collision rechecked against F21, acceptance ledger complete, owner merge authorization requested.
