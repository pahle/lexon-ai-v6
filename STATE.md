## Where we are

**F10 + F20 + F17 + F18 + F11 + F21 + F12 shipped on `main` (7 full slices). Active parallel wave: Track A → W3 F14 (DOCX Editor), Track B → W4 F13 (Tabular Review). Both implementers active on `SWE-2.1 Max` and both watchdogs running.**

- `main` at `409d8311` (PR #358 — F13 Tabular Review brief merged on top of F12 final closeout PR #357 `e3e1066c` and F12 Subagents PR #320 `85061f61`).
- Owner standing order (2026-12-14): when a slice closes, automatically research, write + merge the next roadmap slice brief, and kick off the freed track without waiting for pre-approval to start brief creation.
- Shipped slices on `main`:
  - **F10 Workflows & Quick Actions** (`0eac4a0c`, PR #256)
  - **F20 Production Operations** (`3de8a1b8` + acceptance `7f7e3a3c`)
  - **F17 Usage, quotas & audit** (`7c92ea62` + acceptance `d1108f38`)
  - **F18 Retention, deletion & personal data export** (`70e5a92b` + acceptance `4f1ada61` + #315 test clock-race fix `bdea635a`)
  - **F11 Web research** (`437c5f1c`, PR #281 + #314 read-pill fixture fidelity `1e9d0ebd`; stale PR #283 closed)
  - **F21 Skills** (`1eb359f9`, PR #319 + final ledger `8ec36055`, PR #342; migrations `0125–0132`, prototype r28, 680 baselines promoted)
  - **F12 Subagents** (`85061f61`, PR #320 + final closeout `e3e1066c`, PR #357; migrations `0140–0146`, prototype r29, 32 baselines promoted, production SSE FIFO admission semaphore PR #353, post-merge `main` matrix & `chat-sse-load` green)
- **Track A (`tmux lexon`, SWE-2.1 Max, watchdog PID `87097`):** **W3 F14 DOCX Editor** (worktree `/private/tmp/lexon-f14`, branch `f14-docx-editor`).
  - Brief merged via PR #344 (`56ff98a2`). Migration block: **`0160–0179`**. Prototype: **revision 30**.
  - Status: STOP (a) APPROVED (`7639963f`). STOP (b) prototype r30 APPROVED IN FULL (`243f8895`, PR #354 merged). STOP (c) backend + evals + F18 lifecycle APPROVED IN FULL (`352c215b`, PR #355; migrations `0160–0172`). **STOP (d) browser E2E + 40/40 Linux visual captures APPROVED IN FULL 2026-12-16** (PR #356 exact head `388ab87d`, 6 key comparison sheets pixel-inspected; intentional real-product differences, persistent rail, mobile document-first order, retirement of obsolete central F4.1 `document-docx-preview`/`document-preview-preparing` ready-DOCX assumptions, and library versions-UI follow-up scope all explicitly ruled; pre-authorized to promote 40 F14 baselines via governance script, verify green CI, merge #356 → `f14-docx-editor`, and deliver **STOP (e)**).
- **Track B (`tmux lexon2`, SWE-2.1 Max, watchdog PID `26600`):** **W4 F13 Tabular Review** KICKED OFF 2026-12-16 (worktree `/private/tmp/lexon-f13`, branch `f13-tabular-review`, kickoff `/tmp/lexon-f13-start.md`).
  - Brief merged via PR #358 (`409d8311`): Spike S4 (50 docs × 20 cols), aged dependency pins (`@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, `exceljs@4.4.0` strictly confined to `document-worker` with formula-injection neutralization & size bounds), one-call-per-document structured-output batching + automatic splitting, verified per-cell F8 citations, `review:{id}` SSE streaming, `tabular_chat` run profile + context provider (byte-exact 16,384 inactive envelope), within-org sharing, F17 usage/quotas/audit, F18 zero-orphan deletion convergence + Legal Hold.
  - Migration block: **`0180–0199`**. Prototype: **revision 31**.
  - Status: **STOP (a) (Spike S4 + spec + plan) APPROVED IN FULL & STOP (b) (prototype r31 + LEX-DS-001 v3.7) APPROVED IN FULL 2026-12-16** (PR #359 exact head `03432785eba4437457f0120768c6e216e4b3fef5`, all 8 CI checks green, 8/8 key prototype states pixel-inspected across desktop 1440px + mobile 390px, light & dark). Proceeding with TDD backend + evals + F18 lifecycle (Tasks 1–16, migrations `0180–0199`) toward **STOP (c)**.
- Roadmap remaining after F14∥F13: **W4 F19 (Word add-in)** on Track A as soon as F14 closes (last active roadmap slice!). Deferred: F15 (Playbooks), F16 (MCP connectors).
- Reviewer rules: checkpoint-only (STOP gates a–e), never per-task; implementers ALWAYS on `--model swe-2-1-max` (SWE-2.1 Max is free).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both restarted and active for `lexon` and `lexon2`.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

## Next actions

1. Adjudicate **STOP (e)** (final merge authorization to `main`) for **F14 (DOCX Editor)** (Track A) when delivered; once F14 closes, auto-kickoff **F19 (Word add-in)** on Track A.
2. Adjudicate **STOP (c)** (backend + evals + F18 lifecycle) for **F13 (Tabular Review)** (Track B) when delivered.
3. Follow-up backlog: (a) pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4); (b) optional SSE load-window harness hardening candidates archived in `/Users/pahle/Developer/Work/lexon-ai-v6/.cache/f12-closeout/sse-load-window-analysis.md`.
4. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

## Open questions for the owner

None blocking.
