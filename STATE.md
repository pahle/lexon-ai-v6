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
  - Status: STOP (a) APPROVED 2026-12-15 (PR #345 head `7639963f`). **STOP (b) prototype r30 APPROVED IN FULL 2026-12-16** (PR #354 exact head `243f8895`, all CI lanes green; pixel-adjudicated across editing, suggesting/tracked changes, conflict dark, AI edits, mobile chat approval, desktop dark chat edit card — zero changes). **PR #355 (`f14-stop-c-backend`, head `a9f4475f`)** open for **STOP (c)** (migrations `0160–0171`, 372 backend test files / 2,479 tests green locally, 7/7 deterministic + mocked real-eval `edit-document` cases green, F18 lifecycle 6/6 green); `compose-e2e 1–3` & `merge-e2e` already green, waiting on `unit-integration` before STOP (c) adjudication.
- **Track B (`tmux lexon2`, SWE-2.1 Max):** **F12 Subagents** KICKED OFF 2026-12-14 (worktree `/private/tmp/lexon-f12`, branch `f12-subagents`, kickoff `/tmp/lexon-f12-start.md`).
  - Owner decisions binding in brief: `depth = 1`; max 6 delegations/answer, max 4 concurrent; read-only in v1 via strict capability intersection with parent; optional validated `documentIds` scoping; 3 effort presets (Quick/Standard/Deep) with final tool-less step for graceful partial brief; single-answer lifetime inheriting F18 retention/deletion (no 30-day continuation table in v1); live SSE `data-subagent` streaming + reload parity; 100% F17 usage metering + quota admission + parent cancellation propagation.
  - Migration block: **`0140–0155`**. Prototype: **revision 29**.
  - Status: STOP (a) APPROVED (`67ae488b`). STOP (b) APPROVED (`0f14e017`). STOP (c) APPROVED (`fb189d72`). **STOP (d) APPROVED WITH 1 FOCUSED FIX ROUND 2026-12-16** (PR #320 exact head `5702a9e3`, all 11 CI checks green; pixel-adjudicated across running, parallel, expanded-dark, partial-mobile, failed; F10/F21/F8 shell cascade, F4 `Thinking…`, 640px measure, `completed in N steps`, and `Model` row approved). Approved landing both off-branch POCs (`active-progress` derivation-only reload parity + optional canonical `activitySummary` inside bounded JSONB, zero migrations) in one fix round, with pre-authorization to promote the 32 F12 visual baselines via `scripts/visual-promote-pending.mjs` once fix-round exact-head CI is green, then open **STOP (e)** merge authorization for PR #320 into `main`.
- Roadmap remaining after F21∥F12: W3 F14 (DOCX Editor), W4 F13 (Tabular Review) ∥ F19 (Word add-in). Deferred: F15 (Playbooks), F16 (MCP connectors).
- Reviewer rules: checkpoint-only (STOP gates a–e), never per-task; implementers ALWAYS on `--model swe-2-1-max` (SWE-2.1 Max is free).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both restarted and active for `lexon` and `lexon2`.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

## Next actions

1. Adjudicate **STOP (c)** (PR #355, backend + evals + F18 lifecycle) for **F14 (DOCX Editor)** (Track A) as soon as `unit-integration` finishes.
2. Adjudicate **STOP (e)** (final merge authorization for PR #320 into `main`) for **F12 (Subagents)** (Track B) once the 1 focused fix round + baseline promotion completes; immediately auto-kickoff **F13 (Tabular Review)** on Track B after F12 merges.
3. Follow-up backlog: investigate pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4).
4. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

## Open questions for the owner

None blocking.
