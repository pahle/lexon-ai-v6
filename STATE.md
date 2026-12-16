## Where we are

**F10 + F20 + F17 + F18 + F11 + F21 shipped on `main` (6 full slices). Active parallel wave: Track A → W3 F14 (DOCX Editor), Track B → F12 (Subagents). Both implementers active on `SWE-2.1 Max` and both watchdogs running.**

- `main` at `56ff98a2` (PR #344 — F14 DOCX Editor brief merged on top of F21 final ledger closeout PR #342 `8ec36055` and F21 Skills PR #319 `1eb359f9`).
- Owner standing order (2026-12-14): when a slice closes, automatically research, write + merge the next roadmap slice brief, and kick off the freed track without waiting for pre-approval to start brief creation.
- Shipped slices on `main`:
  - **F10 Workflows & Quick Actions** (`0eac4a0c`, PR #256)
  - **F20 Production Operations** (`3de8a1b8` + acceptance `7f7e3a3c`)
  - **F17 Usage, quotas & audit** (`7c92ea62` + acceptance `d1108f38`)
  - **F18 Retention, deletion & personal data export** (`70e5a92b` + acceptance `4f1ada61` + #315 test clock-race fix `bdea635a`)
  - **F11 Web research** (`437c5f1c`, PR #281 + #314 read-pill fixture fidelity `1e9d0ebd`; stale PR #283 closed)
  - **F21 Skills** (`1eb359f9`, PR #319 + final ledger `8ec36055`, PR #342; migrations `0125–0132`, prototype r28, 680 baselines promoted)
- **Track A (`tmux lexon`, SWE-2.1 Max):** **W3 F14 DOCX Editor** KICKED OFF 2026-12-14 (worktree `/private/tmp/lexon-f14`, branch `f14-docx-editor`, kickoff `/tmp/lexon-f14-start.md`).
  - Brief merged via PR #344 (`56ff98a2`): Spike S1 + EigenPal 2.x (`@docx-editor.dev/*` pinned ≥7 days old, e.g. `2.43.0`) behind `EditorPort` (`shared/` + `frontend/` + `backend/src/modules/editor/`), immutable versions (`origin`/`parent_version_id`/`branch_label`) + encrypted per-user working-draft autosave, single-editor soft lock + `baseVersionId` optimistic conflict branches, OOXML tracked changes & comments, approval-gated attributed AI `edit_document` (`"Lexon AI (on behalf of <user>)"`), DOCX/PDF export, F17 audit events, F18 deletion-lane convergence + Legal Hold, 16,384 inactive envelope discipline.
  - Migration block: **`0160–0179`**. Prototype: **revision 30**.
  - Status: STOP (a) APPROVED (`7639963f`). STOP (b) prototype r30 APPROVED IN FULL (`243f8895`, PR #354 merged). **STOP (c) backend + evals + F18 lifecycle APPROVED IN FULL 2026-12-16** (PR #355 exact head `352c215b`, all 10 CI checks green; migrations `0160–0172` strictly inside owned block `0160–0179`, including `0172` draft reconciliation zero-orphan fix; zero `frontend/src` edits). Proceeding to Tasks 13–15 product frontend DOCX editor adapter, chat approval/decision cards, browser E2E, WCAG 2.2 AA, and Linux visual captures toward **STOP (d)** (no baseline promotion before pixel adjudication).
- **Track B (`tmux lexon2`, SWE-2.1 Max):** **F12 Subagents** KICKED OFF 2026-12-14 (worktree `/private/tmp/lexon-f12`, branch `f12-subagents`, kickoff `/tmp/lexon-f12-start.md`).
  - Owner decisions binding in brief: `depth = 1`; max 6 delegations/answer, max 4 concurrent; read-only in v1 via strict capability intersection with parent; optional validated `documentIds` scoping; 3 effort presets (Quick/Standard/Deep) with final tool-less step for graceful partial brief; single-answer lifetime inheriting F18 retention/deletion (no 30-day continuation table in v1); live SSE `data-subagent` streaming + reload parity; 100% F17 usage metering + quota admission + parent cancellation propagation.
  - Migration block: **`0140–0155`**. Prototype: **revision 29**.
  - Status: STOP (a) APPROVED (`67ae488b`). STOP (b) APPROVED (`0f14e017`). STOP (c) APPROVED (`fb189d72`). STOP (d) APPROVED (`5702a9e3`, fix round `97f50023` green across all workflows, 32/32 baselines promoted via `scripts/visual-promote-pending.mjs`). **STOP (e) MERGE TO MAIN AUTHORIZED 2026-12-16** (PR #320 exact head `d78a430f`, 106 ahead / 0 behind `origin/main`, migrations `0140–0146`, all CI checks green). Executing squash-merge to `main`, post-merge `main` matrix verification, and cleanup. Once `[TRACK-B F12] CLOSED`, auto-research/write/merge **F13 (Tabular Review)** brief and kick off Track B per owner standing order.
- Roadmap remaining after F21∥F12: W3 F14 (DOCX Editor), W4 F13 (Tabular Review) ∥ F19 (Word add-in). Deferred: F15 (Playbooks), F16 (MCP connectors).
- Reviewer rules: checkpoint-only (STOP gates a–e), never per-task; implementers ALWAYS on `--model swe-2-1-max` (SWE-2.1 Max is free).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both restarted and active for `lexon` and `lexon2`.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

## Next actions

1. Adjudicate **STOP (d)** (browser E2E + Linux visual captures, pixel-level review) for **F14 (DOCX Editor)** (Track A) when delivered.
2. Confirm **F12 (Subagents)** post-merge `main` matrix green + closeout, then immediately research, write + merge **F13 (Tabular Review)** brief, and kick off Track B (`lexon2`).
3. Follow-up backlog: investigate pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4).
4. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

## Open questions for the owner

None blocking.
