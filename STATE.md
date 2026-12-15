## Where we are

**F10 + F20 + F17 + F18 + F11 + F21 shipped on `main` (6 full slices). Track A is free after F21 closeout (next up: W3 F14 DOCX Editor); Track B → F12 (Subagents) actively implementing toward STOP (c).**

- `main` at `1eb359f9` (PR #319 — F21 Skills merged on top of #318 briefs `0e09166f`; final ledger closeout PR #342 in flight).
- Shipped slices on `main`:
  - **F10 Workflows & Quick Actions** (`0eac4a0c`, PR #256)
  - **F20 Production Operations** (`3de8a1b8` + acceptance `7f7e3a3c`)
  - **F17 Usage, quotas & audit** (`7c92ea62` + acceptance `d1108f38`)
  - **F18 Retention, deletion & personal data export** (`70e5a92b` + acceptance `4f1ada61` + #315 test clock-race fix `bdea635a`)
  - **F11 Web research** (`437c5f1c`, PR #281 + #314 read-pill fixture fidelity `1e9d0ebd`; stale PR #283 closed)
  - **F21 Skills** (`1eb359f9`, PR #319; migrations `0125–0132`, prototype r28, 680 baselines promoted; final ledger PR #342 in flight)
- **Track A (`tmux lexon`, SWE-2.1 Max):** **F21 Skills CLOSED** on `main` (`1eb359f9`); finishing ledger PR #342, then free for **W3 F14 (DOCX Editor)** once brief is ready.
- **Track B (`tmux lexon2`, SWE-2.1 Max):** **F12 Subagents** KICKED OFF 2026-12-14 (worktree `/private/tmp/lexon-f12`, branch `f12-subagents`, kickoff `/tmp/lexon-f12-start.md`).
  - Owner decisions binding in brief: `depth = 1`; max 6 delegations/answer, max 4 concurrent; read-only in v1 via strict capability intersection with parent; optional validated `documentIds` scoping; 3 effort presets (Quick/Standard/Deep) with final tool-less step for graceful partial brief; single-answer lifetime inheriting F18 retention/deletion (no 30-day continuation table in v1); live SSE `data-subagent` streaming + reload parity; 100% F17 usage metering + quota admission + parent cancellation propagation.
  - Migration block: **`0140–0155`**. Prototype: **revision 29**.
  - Status: STOP (a) APPROVED 2026-12-14 (PR #324 head 67ae488b) in full — Approach A generic durable async read-tool batch + exact-once RunContinuationService, SQL security-definer documentIds scoping (0141), Valkey atomic aggregate web budget 24/36, F17 atomic quota admission, F18 child-hierarchy cleanup. Operational notes: follow r27 source/prototype.src.html convention for r29, disable subagents.delegate on base/memory eval families. STOP (b) APPROVED 2026-12-14 — prototype r29 (PR #325 head 0f14e017) adjudicated visually across running/parallel(4+2)/expanded/partial(mobile)/failed; zero changes. Merged into `f12-subagents`: #324, #325, #326 (schema 0140), #328 (profile/instructions). Open PR #330 (`f12-engine`, head `b7442c6e`). Post-outage resumed 2026-12-14 in `/private/tmp/lexon-f12` (`SWE-2.1 Max`, watchdog PID 3995) toward STOP (c).
- Roadmap remaining after F21∥F12: W3 F14 (DOCX Editor), W4 F13 (Tabular Review) ∥ F19 (Word add-in). Deferred: F15 (Playbooks), F16 (MCP connectors).
- Reviewer rules: checkpoint-only (STOP gates a–e), never per-task; implementers ALWAYS on `--model swe-2-1-max` (SWE-2.1 Max is free).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both restarted and active for `lexon` and `lexon2`.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

## Next actions

1. Research & prepare scope questions / brief for **W3 F14 (DOCX Editor)** for Track A (awaiting owner go-ahead).
2. Adjudicate **STOP (c)** (backend + evals) for **F12 (Subagents)** (Track B) when delivered.
3. Follow-up backlog: investigate pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4).
4. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

## Open questions for the owner

None blocking.
