## Where we are

**F10 + F20 + F17 + F18 + F11 ALL SHIPPED AND GREEN ON `main`! Both tracks are now free and deliberately standing down (both watchdogs stopped) awaiting the next slice briefs.**

- `main` at `437c5f1c` (F11 merged, all 5 post-merge workflows green: Lexon `49109234896`, Supply chain `49109234670`, F6 list gate `49109234530`, Chat SSE load `49109234570`, F4 search benchmark `49109234646`).
- Shipped slices on `main`:
  - **F10 Workflows & Quick Actions** (`0eac4a0c`, PR #256)
  - **F20 Production Operations** (`3de8a1b8` + acceptance `7f7e3a3c`)
  - **F17 Usage, quotas & audit** (`7c92ea62` + acceptance `d1108f38`)
  - **F18 Retention, deletion & personal data export** (`70e5a92b` + acceptance `4f1ada61`)
  - **F11 Web research** (`437c5f1c`, PR #281 — lens envelope 20,000, mk4 + complete-class 216 union-chrome baselines promoted)
- **Track A (`tmux lexon`, SWE-2.1 Max):** F11 CLOSED 2026-12-14. Watchdog stopped deliberately; stand-down sent. Two post-merge follow-up PRs opened by implementer before stand-down:
  - **PR #314** (`f11-read-title-fixtures`, head `1983f6c9`): MERGEABLE, fully green — ruled read-pill fixture fidelity update (4 `chat-web-page-read` baselines).
  - **PR #315** (`f18-test-clock-race-fix`, head `bd421355`): 1-file fix for F18 `personal_export_jobs_check1` volatile `clock_timestamp()` microsecond race in `f18-organization-deletion-completion.spec.ts`. `unit-integration` passed; `compose-e2e (2/3)` rerun triggered (`49128591997`).
  - Stale PR #283 (`f11-spec-plan`) still open — can be closed.
  - Owner-only post-merge optional item: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).
- **Track B (`tmux lexon2`, SWE-2.1 Max):** F18 CLOSED 2026-12-14. Watchdog stopped deliberately; stand-down sent.
- **Next slices (both tracks ready once briefs are written & merged):**
  - **Track A → F21 Skills:** owner-approved concept (after F11, before F12); v1 = `SKILL.md` + text references only; zip import/export + file attachments v2. Research basis: Legora public product pages + open Agent Skills spec (`agentskills.io`). Distinguishing design: workflows = single-procedure invocation; skills = composable modular expertise, progressive disclosure, multi-skill per task, usable across chat/workflows/subagents/tabular/docx/word-add-in.
  - **Track B → F12 Subagents:** unblocked now that F11 is merged on `main`.
- Roadmap (owner-approved 4 waves + F21 insertion): W1 F11∥F20 ✓, W2 F12∥F17 (F17 ✓, F21 inserted after F11, F12 now unblocked), W3 F14∥F18 (F18 ✓), W4 F13∥F19.
- Reviewer rules: checkpoint-only (STOP gates), never per-task; implementers ALWAYS on `--model swe-2-1-max` (Fusion caused a quota incident — never again); SWE-2.1 Max is free per owner.
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — both currently stopped while tracks are between slices; restart each watchdog when kicking off the next slice.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text.
  - `lexon2` progress-summary-stop tendency: reinforce "progress summary is not a stopping point" at kickoff.
  - Flake watchlist: F10 workflow-indicator test nondeterministic; `platform-console-api.spec.ts:220` provisioning timeout; F18 `clock_timestamp()` microsecond race (fixed in PR #315).

## Next actions

1. Merge follow-up PRs #314 (green) and #315 (once rerun green), and close stale PR #283.
2. Write **F21 Skills** brief (research + owner scope questions if any → PR → merge → kickoff Track A + restart `lexon` watchdog).
3. Write **F12 Subagents** brief (research + owner scope questions → PR → merge → kickoff Track B + restart `lexon2` watchdog).

## Open questions for the owner

None blocking yet; scope questions for F21 Skills and F12 Subagents will follow research.
