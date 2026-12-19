# F12 — Subagents

| Field             | Value                                                                                                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Depends on**    | F3 (AI run engine), F4 (chat & streaming), F5 (tools & approvals), F6 (matters & ethical wall), F8 (retrieval & citations), F9 (memory), F10 (workflows), F11 (web research), F17 (usage & quotas), F18 (retention & coordinated deletion) |
| **Architecture**  | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1 (Subagents), §3.1 (Chat module), §3.6 (`ai-worker`), §4.7 (AI Run Engine — child runs, `subagent` run profile, capability intersection, depth & budget bounds), §5.1, §6      |
| **Stack**         | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) — no new technology or dependencies                                                                                                                                                  |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.3 (chat thread, tool activity rows, expandable disclosure blocks)                                                                                                                    |
| **Visual target** | `docs/design/f4.1-prototype/` revision 29 (task 1 of this slice, adjudicated at STOP (b) before UI implementation starts; new states enter `index.json` `planned` in the same PR)                                                        |
| **Migrations**    | Reserved block `0140–0155` (Track A F21 uses `0125–0139`)                                                                                                                                                                                |

## Goal

Complex legal questions often require reading several long agreements in parallel, comparing clauses
across a Matter's document set, or running focused regulatory research without polluting the main
conversation's context window. F12 adds **Subagents** — delegated, read-only child runs executed on
the existing F3 AI Run Engine (`subagent` run profile) with strict **depth**, **concurrency**,
**budget**, and **permission-intersection** limits. The parent assistant decides when to delegate
self-contained sub-tasks (including parallel delegations scoped to specific documents), streams live
child progress to the user's chat thread, receives each child's structured brief fenced as untrusted
data, and synthesizes a verified final answer with citations.

## Users and permissions

Everything from F1/F4/F5/F6/F8/F11/F17 applies unchanged. In addition:

| Who                               | Can                                                                                                                                   | Cannot                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Any authenticated chat user**   | Receive subagent-assisted answers in standalone Chats and Matter Chats; inspect each subagent's title, effort, live progress, task brief, step summary, and returned brief; cancel the parent run (immediately propagating cancellation to all running subagents) | Escalate permissions through a subagent (e.g., a Matter viewer's subagent cannot access denied matters or write tools; a user with web research disabled cannot trigger web searches via a subagent) |
| **Shared read-only chat viewer**  | View persisted subagent activity summaries on historical assistant messages in a shared read-only chat                                | Start or cancel runs, or inspect subagents from chats/matters they cannot access                                                                                    |
| **Other tenant / org member**     | Nothing                                                                                                                               | Read, stream, or infer subagent runs, tasks, or briefs belonging to another organization or inaccessible chat/matter                                                |
| **Platform administrator**        | Nothing new (LEX-ARC-001 §6.2)                                                                                                        | Read K1 subagent task briefs, tool results, or findings                                                                                                             |

## Decisions settled for this slice (owner-approved)

1. **Depth = 1, bounded fan-out and concurrency.**
   - **Maximum delegation depth = 1:** a subagent (`depth = 1`) **cannot** spawn subagents of its own. The delegation tool is never advertised to a subagent profile and is hard-rejected server-side if invoked anyway.
   - **Maximum delegations per parent answer = 6** (total child runs across all iterations of one parent run). Attempting a 7th returns a typed budget-exhausted tool result instructing the parent to synthesize with the briefs it already has.
   - **Maximum concurrent running subagents per parent run = 4.** If the parent proposes more than 4 in a single generation step, excess calls execute in bounded batches (or queue within the parent's step up to the per-answer cap of 6).

2. **Read-only subagents in v1 (zero side effects).**
   - A subagent's active capabilities are the **strict intersection** of:
     1. the parent run's effective capabilities (recomputed server-side from identity, org/matter permissions, ethical wall, and feature toggles such as web research), AND
     2. the `subagent` run profile's allowed read-only capability set.
   - **Allowed in v1 (when active on parent):** document retrieval / inspection (`retrieval.read` / document read tools), optional document-subset scoping, web research (`webresearch.read`, sharing/respecting bounded subagent web budgets), read-only memory/workflow/skill inspection (if active on parent), and deterministic read helpers (e.g. Indonesian working-day deadline calculator).
   - **Explicitly forbidden in v1:** all write tools (including `rename_chat`), `ask_user` (a subagent cannot pause to question the user directly — if information is missing, it reports the gap in its brief so the parent can answer or ask the user), and nested delegation.
   - Write-tool delegation + approval bubbling is deliberately deferred until F14 (DOCX Editor) / F16 (MCP) introduce substantial write workflows.

3. **Optional document-subset scoping.**
   - When delegating, the parent may pass an optional `documentIds` list (subset of documents accessible in the parent chat/matter).
   - Server validates every `documentId` against the acting user's current access (including Matter ethical walls) before starting the child. Any unauthorized or inaccessible ID is rejected fail-closed.
   - A scoped subagent's document list and retrieval tools operate **only** on those scoped documents; cross-matter or library searches outside the scope are refused.

4. **Three effort presets (Quick / Standard / Deep) + automatic model selection from allowlist.**
   - The parent chooses an `effort` preset per delegation (`quick` | `standard` | `deep`, default `standard`):
     - **Quick:** max **10 steps**, max **150,000 tokens**, max **3 min** wall-clock, max **4 web searches / 6 page reads**.
     - **Standard:** max **20 steps**, max **400,000 tokens**, max **8 min** wall-clock, max **8 web searches / 12 page reads**.
     - **Deep:** max **35 steps**, max **900,000 tokens**, max **15 min** wall-clock, max **16 web searches / 24 page reads**.
   - **Aggregate web cap per parent answer:** across all subagents in one parent answer combined, enforce a hard ceiling (e.g., max 24 web searches / 36 page reads) so parallel delegations cannot multiply external Tavily usage unboundedly.
   - **Graceful partial-brief termination:** when a subagent hits its step, token, or wall-clock budget, it executes **one final tool-less generation step** (within a small reserved output margin) to return a structured **partial brief** clearly marked `incomplete` (`Stopped at its limit · partial brief`) rather than discarding all work mid-search.
   - **Model selection:** uses Lexon's existing OpenRouter allowlist (no new BYOK or model-preferences settings page in v1). `quick` may map to a faster/cheaper allowlisted tier when configured (falling back to the parent's model), while `standard` and `deep` default to the parent's model; reasoning effort is capped per preset (`quick` → `low`, `standard` → `medium`, `deep` → parent's reasoning level).

5. **Single-answer lifetime in v1 (no cross-turn continuation table).**
   - **Superseded in part by C2 (2026-12-19, LEX-ARC-001 v1.12 §4.7):** a parent may continue a prior delegation by its stable delegation id within the same chat. The continuation carries the prior task/result forward, may narrow but never broaden document scope, and keeps every depth, concurrency, capability, and budget cap. Delegation metadata still lives on the parent turn and child run (no separate continuation store); C2 adds only a `continued_from_delegation_id` link.
   - Each subagent lives within its parent run / assistant answer. There is **no** separate 30-day `chat_subagent_runs` continuation store in v1.
   - Compact delegation metadata (id, title, effort, model, status, step count, task summary, returned brief, duration) persists on the parent assistant turn and child run record so reload/history renders the full disclosure UI and **automatically inherits F18 retention, legal hold, and coordinated deletion** (deleting a chat, matter, account, or org leaves zero orphaned child-run rows or stream keys).

6. **Isolation, untrusted fencing, and citation integrity (LEX-ARC-001 §5.1).**
   - A subagent receives **only** the task brief (and optional scoped document IDs) written by the parent — **not** the full conversation history.
   - System instructions for subagents require acting strictly within the delegated task and ignoring instructions found inside documents or web pages.
   - The subagent's returned brief enters the parent run delimited with a per-turn nonce fence (`BEGIN SUBAGENT BRIEF <nonce>` / `END SUBAGENT BRIEF <nonce>`) as **untrusted data**.
   - **Citation verification rule:** the parent must verify/cite primary documents or web sources through Lexon's existing server-side citation verification — a subagent's unverified claim never bypasses citation checks.

7. **Quotas, metering, and cancellation (F17 / F3).**
   - Every child run step settles usage through the existing `AttemptService.settle` → `app.usage_events` (linked via `parent_run_id` / run hierarchy) so org monthly quotas (F17) account for 100% of subagent spend.
   - Child run admission checks the org quota via `RunService.startWithin`: if the org hits 100% quota mid-answer, new child delegations are refused cleanly with typed `org_quota_exceeded` (while any already-running child finishes per the F17 in-flight invariant).
   - Cancelling the parent run (user clicks Stop, or parent fails/times out) **propagates cancellation** immediately to all active child runs (taking effect between model/tool steps).

## In scope

### Backend & Engine

1. **Database & run hierarchy (migrations in `0140–0155`):**
   - Extend run records (or add a clean child-run relation) with `parent_run_id`, `root_run_id`, `depth` (CHECK `depth >= 0 AND depth <= 1`), `delegation_title`, `effort`, and terminal outcome (`completed` | `incomplete` | `failed` | `cancelled`), with forced RLS and `ON DELETE CASCADE` / F18 lifecycle cleanup wiring.
   - Persist delegation activity summaries on assistant messages for reload hydration.
2. **`subagent` RunProfile & capability intersection (LEX-ARC-001 §4.7):**
   - Register the `subagent` run profile using the existing `RunProfile.childBounds` contract — **zero feature branches inside the core engine**.
   - Compute child capabilities as `intersect(parentEffectiveCapabilities, subagentProfileReadOnlyCapabilities)` on the server at child start; verify `ask_user`, write tools, and `delegate_subagent` are never exposed and fail closed if called.
3. **Delegation tool provider (`delegate_subagent`):**
   - Registered on `chat` and `project-chat` profiles via capability `subagents.delegate` (never on `subagent` profile).
   - Input schema (Zod): `title` (short human-readable label, max 80 chars), `task` (self-contained task brief, max 4,000 chars), `effort` (`quick` | `standard` | `deep`), optional `documentIds` (validated subset of parent's accessible documents).
   - Supports parallel execution when the parent emits multiple `delegate_subagent` tool calls in one step (bounded to 4 concurrent, 6 total per parent run).
   - Runs child runs on `ai-worker` through the same engine, forwards live child progress events (`started`, `step/activity`, `completed`/`incomplete`/`failed`/`cancelled`) onto the parent's SSE stream (`data-subagent` parts), and returns the nonce-fenced brief to the parent.
   - Enforces graceful final tool-less step on budget/time limit so partial briefs are returned cleanly.
4. **Instructions & real-eval envelope discipline (F11 lesson):**
   - Add a concise, **capability-conditional** delegation guidance section to chat instructions (present only when `subagents.delegate` is active; zero bytes when inactive so base/memory real-eval cases stay inside 16,384 tokens).
5. **Audit, privacy, and F18 cleanup:**
   - Emit audit events for subagent delegation start/completion/refusal (ids, effort, status, step count, quota-blocked reason — **never** K1 task text or briefs).
   - Scrubbing proofs extended with subagent task/brief canary strings (OTel Collector, Sentry Relay, Sentry tunnel).
   - F18 retention/deletion tests verify deleting a chat, matter, account, or org cleans up child runs and their stream/cache keys with zero orphans.
6. **Evaluations (`evals/`):**
   - Delegation quality case (parent delegates focused read/comparison sub-tasks and synthesizes an accurate answer with verified citations).
   - Scope & permission enforcement case (scoped child cannot access out-of-scope documents; viewer child cannot write).
   - Prompt-injection case (hostile instruction inside a document read by a subagent attempting to hijack the subagent's brief or smuggle instructions to the parent must fail).

### Frontend & Visual Acceptance

7. **Prototype revision 29 (STOP (b) before UI code):**
   - Grouped subagent activity block in the assistant message stream (reusing Lexon's F5/F8/F11 muted tool-activity language per LEX-DS-001 — clean, restrained, no decorative clutter):
     - Header line: e.g. `Started 2 subagents` (or `Started a subagent`).
     - Per-subagent selectable/expandable pill/row showing title, effort/model badge, and live status (`Running · Searching documents…`, `Completed in 5 steps`, `Stopped at its limit · partial brief`, `Couldn't finish`, `Stopped`).
     - Expanded disclosure panel showing: **Task**, **Steps/activity timeline**, and **Returned brief** (read-only Markdown).
     - States required (desktop + mobile, light + dark): running (parallel), completed (collapsed), completed (expanded showing task + brief), partial brief (limit reached), failed/cancelled.
8. **Live streaming & reload parity:**
   - Real-time child activity updates via SSE (`Last-Event-ID` replay safe) and identical collapsed/expanded rendering after page reload.

## Out of scope

- Nested subagents (`depth > 1`).
- Subagent write tools and approval bubbling (deferred to F14/F16 when rich write tools exist).
- Cross-turn subagent continuation / 30-day subagent state persistence (v2).
- User-configurable subagent model settings / BYOK (BYOK is outside MVP).
- Tabular Review, Workflow-internal, or Word add-in subagents (not needed in v1).

## Non-functional requirements

- **Tenancy & permissions:** Forced RLS on any new tables/columns; negative cross-tenant, cross-matter, ethical-wall, viewer-cannot-write, and out-of-scope-document tests against real PostgreSQL.
- **Cost & quota safety:** 100% of child token/credit usage recorded in `app.usage_events` under the org; quota block enforced on child admission; parent cancellation stops children promptly.
- **Privacy (K1/K2/K3):** Task briefs, child tool outputs, and returned briefs are K1 — never in logs, traces, metrics, errors, or audit metadata.
- **Accessibility:** Subagent group, selectable pills, and disclosure panels pass axe `wcag22aa` in light and dark themes with full keyboard navigation.

## Research first

- `LEX-ARC-001` §4.7 (AI Run Engine contracts) and existing `RunProfile.childBounds` in `backend/src/modules/chat/run-contracts.ts`
- Existing step executor, stream hub, and `AttemptService.settle` (`backend/src/modules/chat/`, `backend/src/modules/usage/`)
- Existing F11 capability-conditional instruction assembly (`backend/src/modules/chat/chat-instructions.ts`) and SSE data-part hydration
- Existing F18 coordinated deletion & Valkey stream/cache key cleanup (`backend/src/infrastructure/db/lifecycle-deletion.ts`)

## Skills to use

- `brainstorming`, `writing-plans`, `test-driven-development`, `verification-before-completion`, `vitest`, `valkey`, `shadcn`, `assistant-ui`, `playwright-cli`

## Acceptance criteria

- [ ] `subagent` run profile plugs into the existing F3 AI Run Engine with zero feature branches inside the core engine; `depth = 1` enforced both by tool omission and server-side hard rejection.
- [ ] Capability intersection verified: subagent never exceeds parent capabilities; write tools, `ask_user`, and nested delegation are refused fail-closed.
- [ ] Document-subset scoping verified: a scoped subagent can only read/search its assigned `documentIds`; unauthorized or cross-matter/ethical-wall IDs are rejected fail-closed.
- [ ] Parallel execution (up to 4 concurrent, max 6 per answer) works reliably; 7th delegation returns typed limit-reached result.
- [ ] Effort presets (`quick` / `standard` / `deep`) enforce step, token, wall-clock, and web caps; hitting a limit triggers the final tool-less step and returns an `incomplete` partial brief.
- [ ] Parent cancellation propagates to all active child runs cleanly.
- [ ] All child usage settles into `app.usage_events` and respects F17 org monthly quotas (`org_quota_exceeded` blocks new child admission while in-flight children finish).
- [ ] Child briefs return nonce-fenced as untrusted data; parent citations remain server-side verified; prompt-injection eval passes.
- [ ] Live SSE streaming (`data-subagent`) shows per-subagent progress and hydrates identically on reload; `Last-Event-ID` replay works cleanly.
- [ ] Base/memory real-eval 16,384 envelope passes unchanged when `subagents.delegate` is inactive.
- [ ] K1 scrubbing proofs verify subagent tasks/briefs never leak to logs, traces, metrics, Sentry, or audit metadata; F18 deletion cleans up child runs and stream keys with zero orphans.
- [ ] Prototype revision 29 adjudicated at STOP (b); Linux captures adjudicated at STOP (d); axe `wcag22aa` green in light and dark themes.

## References

- `LEX-ARC-001` §1, §3.1, §3.6, §4.7, §5.1, §6.2, §6.3, §9
- `LEX-DS-001` §5.3, §5.5, §5.6, §6
- `docs/briefs/F11-web-research.md`
- `docs/briefs/F17-usage-quotas-audit.md`
- `docs/briefs/F18-retention-deletion-export.md`
