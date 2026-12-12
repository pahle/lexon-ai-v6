## Where we are

**F10 + F20 shipped to `main`; F11 and F17 now implementing in parallel on two tracks.**

- `main` at `5b96e9a9` — F10 workflows (`0eac4a0c`), F20 production ops (`3de8a1b8` + acceptance `7f7e3a3c`), F11 brief (`74cb58b0`), F17 brief (`5b96e9a9`, PR #282).
- **Track A (`tmux lexon`, SWE-2.1 Max):** F11 Web research implementing; STOP (a) APPROVED 2026-12-12 (spec `2026-12-12-f11-web-research-design.md`, PR #283): provider settled to **Tavily** behind SearchProvider port (Brave free tier verified ended Feb 2026 — prepaid+card+attribution; Tavily free 1,000 credits/mo no card), defuddle 0.19.13 + linkedom 0.18.15 pins approved, SSE may carry query/URL to owning client but never into logs/telemetry. Migration 0091 assigned to F11. STOP (b) APPROVED 2026-12-12 — prototype r25 adjudicated visually (search/page pills, error honesty, features settings all conform; PR #293). Migration note: T6 took 0091, T7 renumbered 0092. Now in T8 pills + T7 frontend + emission tests toward STOP (c)/(d).
- **Track B (`tmux lexon2`, SWE-2.1 Max):** F17 Usage, quotas & audit implementing; kicked off 2026-12-12 from `/tmp/lexon-f17-start.md` (worktree `/private/tmp/lexon-f17`, branch `f17-usage-quotas-audit`, compose project `lexon-f17-*`, ports 13000+). STOP (a) APPROVED 2026-12-12 (PR #288): design correction approved — reuse existing `app.usage_events`/`ops.audit_events` (verified: metering substrate already exists in provider-stream.ts + AttemptService.settle at step-commit); migration block 0101-0106 reserved (0091-0100 left to F11); single admission point RunService.startWithin + org-advisory xact lock; 6 new audit types; CSV export formula-safe, 15-min expiry, authz recomputed at execution+download. STOP (b) APPROVED 2026-12-12 — prototype r26 adjudicated visually by reviewer (usage admin/warning/blocked/my-activity/org-audit all conform; PR #290 head 93e0bdf9, spec merged 4774a656). STOP (c) APPROVED 2026-12-12 — backend+tests merged (PR #291, head db8531a8 green, merge dc340a94); admission seam/RLS/migrations verified by reviewer. STOP (d) adjudicated 2026-12-12: invariants verified in pixels; accent-red progress bar deviation ACCEPTED (pill+alert carry state); one small fix round before promotion — restore Monthly credit limit input label + Unlimited explainer copy, recapture export mobile variants scrolled to export card. Fix round RE-CHECK PASSED 2026-12-12 (PR #298): label + unlimited copy restored, export mobile evidence closed incl. download-is-audited disclosure. PROMOTION AUTHORIZED — awaiting STOP (e) final matrix.
- **F21 Skills:** owner-approved concept — after F11, before F12; v1 = SKILL.md + text references only; zip import/export + file attachments v2. Brief not yet written. Research basis: Legora public product pages + open Agent Skills spec (`agentskills.io`). Distinguishing design: workflows = single-procedure invocation; skills = composable modular expertise, progressive disclosure, multi-skill per task, usable across chat/workflows/subagents/tabular/docx/word-add-in.
- Roadmap (owner-approved 4 waves): W1 F11∥F20 ✓, W2 F12∥F17 (F17 pulled forward early since F20 finished fast — F12 brief not yet written), W3 F14∥F18, W4 F13∥F19. F21 insertion point: after F11 completes on Track A.
- Reviewer rules: checkpoint-only (STOP gates), never per-task; implementers ALWAYS on `--model swe-2-1-max` (Fusion caused a quota incident — never again); SWE-2.1 Max is free per owner.
- Watchdog monitors both `lexon` and `lexon2` (`~/.config/devin/hooks/lexon-watchdog.sh`) — rewritten 2026-12-12: pure screen-state detection (no gh), idle 4min -> nudge every 6min.
- OPERATIONAL LESSON (2026-12-12): after pasting any verdict/message into an implementer tmux, ALWAYS verify delivery by grepping the pane for distinctive text before treating it as delivered — long pastes can silently fail when racing the implementer's turn end. Also keep verdict resends short.

## Next actions

1. Review STOP (a) notifications from both tracks as they arrive.
2. Write F21 Skills brief (can start now — research notes exist in conversation; write fresh notes file when starting).
3. Later: F12 subagents brief for Track A's queue after F11+F21.

## Open questions for the owner

None blocking. Pre-decided under delegation (owner may override at any STOP):
- F17 quota enforcement: 80% warn / 100% admission block / org-admin self-service raise; calendar-month UTC windows; credits displayed as "OpenRouter credits".
