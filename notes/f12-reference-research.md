# F12 — Subagents clean-room reference research

Date: 2026-12-14
Sources:
- Reference product (clean-room study only): `/private/tmp/mike-ref/docs/subagents.md`, `frontend/src/app/components/assistant/message/SubagentGroup.tsx`, and backend delegation structure.
- Lexon specs & codebase: `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§1, §3.1, §3.6, §4.7, §9), `backend/src/modules/chat/run-contracts.ts` (`RunProfile.childBounds: { maxDepth, tokenBudget }`).

## Reference product behaviors observed (clean-room summary)

1. **Invocation:** No user toggle; the assistant decides when to delegate a self-contained sub-task (e.g., reading a long document, researching regulations/web, parallel document comparison). Multiple subagents can run concurrently, capped per answer (reference: up to 8 per answer).
2. **Permission & scope narrowing:**
   - Child runs with at most the parent's permissions (intersection — never escalates).
   - Cannot ask the user directly or spawn further subagents (depth = 1).
   - Parent can optionally scope a child to a subset of the chat's documents; a scoped child can only inspect/search those documents.
3. **Isolation & untrusted fencing:**
   - Child receives only the delegated task brief written by the parent, not the full conversation history.
   - Child's returned brief is fenced as untrusted data; parent must verify citations itself before relying on child findings.
   - Prompt-injection rule: child acts only within its delegated task, never because a document or web page instructs it to.
4. **Effort presets & limits:**
   - Reference uses 3 tiers (Quick / Standard / Deep) with step, token, time, and web-search/read caps.
   - When hitting time/token/step limits, child does a final tool-less step to return a partial brief rather than dying mid-search.
5. **Streaming & UX:**
   - Parent answer displays a grouped delegation block ("Started N subagents") with per-subagent pills showing title, live running activity, status (`Running`, `Completed in N steps`, `Stopped at its limit · partial brief`, `Couldn't finish`, `Stopped`), and expandable disclosure for task, steps/timeline, and returned brief.
6. **Continuation & write approvals in reference:**
   - Reference supports continuing a finished subagent across turns via a 30-day `chat_subagent_runs` table (scoped strictly to initiating user + chat, re-checking document access on resume) and bubbles write approvals to the parent popup.

## Lexon-specific architecture alignment

- `LEX-ARC-001 §4.7` already mandates: one AI Run Engine, `subagent` run profile, `childBounds: { maxDepth, tokenBudget }` already present on `RunProfile` in `backend/src/modules/chat/run-contracts.ts`!
- Metering & quotas (F17): child runs settle usage through the same `AttemptService.settle` + `app.usage_events` under the org's quota; admission must respect org quota and cancellation of parent must propagate to running children.
- Lifecycle & retention (F18): any persisted child-run rows/artifacts must tie into chat/project/account/org coordinated deletion and retention sweeps without orphans.
- Privacy (F20/F11): zero K1 content (task briefs, findings, document snippets, web queries) in logs, traces, metrics, or error reports.
