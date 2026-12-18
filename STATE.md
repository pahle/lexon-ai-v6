## Where we are

**F10 + F20 + F17 + F18 + F11 + F21 + F12 + F14 shipped on `main` (8 full slices). Final active parallel wave: Track A → W4 F19 (Word add-in), Track B → W4 F13 (Tabular Review). Both implementers active on `SWE-2.1 Max` and both watchdogs running.**

- `main` at `056252ac` (PR #362 — F19 Word Add-in brief merged on top of F14 final closeout PR #361 `37ba5e5e` and F14 DOCX Editor PR #360 `02700679`).
- Owner standing order (2026-12-14): when a slice closes, automatically research, write + merge the next roadmap slice brief, and kick off the freed track without waiting for pre-approval to start brief creation.
- Shipped slices on `main`:
  - **F10 Workflows & Quick Actions** (`0eac4a0c`, PR #256)
  - **F20 Production Operations** (`3de8a1b8` + acceptance `7f7e3a3c`)
  - **F17 Usage, quotas & audit** (`7c92ea62` + acceptance `d1108f38`)
  - **F18 Retention, deletion & personal data export** (`70e5a92b` + acceptance `4f1ada61` + #315 test clock-race fix `bdea635a`)
  - **F11 Web research** (`437c5f1c`, PR #281 + #314 read-pill fixture fidelity `1e9d0ebd`; stale PR #283 closed)
  - **F21 Skills** (`1eb359f9`, PR #319 + final ledger `8ec36055`, PR #342; migrations `0125–0132`, prototype r28, 680 baselines promoted)
  - **F12 Subagents** (`85061f61`, PR #320 + final closeout `e3e1066c`, PR #357; migrations `0140–0146`, prototype r29, 32 baselines promoted, production SSE FIFO admission semaphore PR #353, post-merge `main` matrix & `chat-sse-load` green)
  - **F14 DOCX Editor** (`02700679`, PR #360 + final closeout `37ba5e5e`, PR #361; migrations `0160–0173`, prototype r30, 40 baselines promoted, both post-merge `main` matrices green, zero `f14-*` remote branches remaining; follow-up: library versions UI parity)
- **Track A (`tmux lexon`, SWE-2.1 Max):** **W4 F19 Word Add-in** KICKED OFF 2026-12-16 (worktree `/private/tmp/lexon-f19`, branch `f19-word-addin`, kickoff `/tmp/lexon-f19-start.md`).
  - Brief merged via PR #362 (`056252ac`): `word-add-in/` Office.js + React 19 + Webpack 5 (`@types/office-js@1.0.618`, `webpack@5.113.0`) static bundle served at `LEXON_ADDIN_HOST`, Office Dialog API Bearer login handoff (single-use encrypted ticket + Better Auth `bearer()`), `word_chat` run profile/context/tool providers (byte-exact 16,384 inactive envelope), server-side attributed OOXML suggestions reusing F14 worker-isolated `EigenpalEditorPort` + `insertOoxml` (with documented Office.js fallback), narrow `LEXON_ADDIN_HOST` CORS, F17 usage/quotas/audit, F18 zero-orphan lifecycle + Legal Hold, hermetic CI testing via `OfficeHostPort`.
  - Migration block: **`0200–0219`**. Prototype: **revision 32**.
  - Status: **STOP (a) AND STOP (c) APPROVED IN FULL** (PR #363 exact head `80ac752e`, 8/8 CI green, migrations `0200–0205` clean & woven into upgrade-replay revert lattice, 63/63 backend integration, 69/69 `word-add-in`, 197/197 shared, 9/9 prompt-injection evals, zero task-pane UI ahead of STOP b). Now building **Task 3 prototype r32 → STOP (b)** before production React task-pane UI + browser E2E (`OfficeHostPort`) → **STOP (d)**.
- **Track B (`tmux lexon2`, SWE-2.1 Max, watchdog PID `70519`):** **W4 F13 Tabular Review** KICKED OFF 2026-12-16 (worktree `/private/tmp/lexon-f13`, branch `f13-tabular-review`, kickoff `/tmp/lexon-f13-start.md`).
  - Brief merged via PR #358 (`409d8311`): Spike S4 (50 docs × 20 cols), aged dependency pins (`@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, `exceljs@4.4.0` strictly confined to `document-worker` with formula-injection neutralization & size bounds), one-call-per-document structured-output batching + automatic splitting, verified per-cell F8 citations, `review:{id}` SSE streaming, `tabular_chat` run profile + context provider (byte-exact 16,384 inactive envelope), within-org sharing, F17 usage/quotas/audit, F18 zero-orphan deletion convergence + Legal Hold.
  - Migration block: **`0180–0199`**. Prototype: **revision 31**.
  - Status: **STOP (a), STOP (b), AND STOP (c) APPROVED IN FULL** (PR #359 exact head `58caf93f`, 8/8 CI green, live OpenRouter calibration Run `50138191321` succeeded at `$0.0000919` on global ZDR `azure`). Adjudicated Q1–Q3 (`#issuecomment-7827173801`): land `generation_id`/`observed_provider` capture fix + structural upfront estimator recalibration (`~400` base + `~115`/col schema), keep conservative per-attempt reservation untouched, defer SSE-recovery compositional stall to post-roadmap polish sweep. Now building **F13 product frontend UI + Playwright E2E + axe + Linux visual captures toward STOP (d)**.
- Roadmap remaining after F19∥F13: **0 active slices remaining!** Once F19 & F13 close on `main`, begin full owner-led bug & polish sweep across the entire Lexon product. Deferred: F15 (Playbooks), F16 (MCP connectors).
- Reviewer rules: checkpoint-only (STOP gates a–e), never per-task; implementers ALWAYS on `--model swe-2-1-max` (SWE-2.1 Max is free).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both restarted and active for `lexon` and `lexon2`.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

## Next actions

1. Adjudicate **STOP (b)** (prototype r32) → then **STOP (d)** (React task-pane UI + `OfficeHostPort` browser E2E + Linux visual captures) for **F19 (Word add-in)** (Track A).
2. Adjudicate **STOP (d)** (product UI + Playwright E2E + Linux visual captures) for **F13 (Tabular Review)** (Track B) when delivered.
3. Once both **F19** and **F13** close on `main`, begin full owner-led bug & polish sweep across the entire Lexon workspace.
4. Follow-up backlog: (a) pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4); (b) SSE-recovery compositional stall hardening (priority lane/deadline for latency-critical snapshot reads + client heartbeat watchdog + logging; PR #359 comments `7823402305`/`7823550784`) & optional SSE load-window harness hardening candidates archived in `/Users/pahle/Developer/Work/lexon-ai-v6/.cache/f12-closeout/sse-load-window-analysis.md`; (c) upgrade OpenRouter to Business/Enterprise if US/EU regional pinning (`us.openrouter.ai` / `azure/us`) is needed for production; (d) multi-point live estimator recalibration.
5. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

## Open questions for the owner

None blocking.
