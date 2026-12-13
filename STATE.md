## Where we are

**F10 + F20 + F17 shipped to `main`; F11 implementing on Track A. Track B free — F18 brief is next critical path.**

- `main` at `7c92ea62` (F17 merged) + evidence `d1108f38` — F10 workflows (`0eac4a0c`), F20 production ops (`3de8a1b8` + acceptance `7f7e3a3c`), F11 brief (`74cb58b0`), F17 brief (`5b96e9a9`, PR #282).
- **Track A (`tmux lexon`, SWE-2.1 Max):** F11 Web research implementing; STOP (a) APPROVED 2026-12-12 (spec `2026-12-12-f11-web-research-design.md`, PR #283): provider settled to **Tavily** behind SearchProvider port (Brave free tier verified ended Feb 2026 — prepaid+card+attribution; Tavily free 1,000 credits/mo no card), defuddle 0.19.13 + linkedom 0.18.15 pins approved, SSE may carry query/URL to owning client but never into logs/telemetry. Migration 0091 assigned to F11. STOP (b) APPROVED 2026-12-12 — prototype r25 adjudicated visually (search/page pills, error honesty, features settings all conform; PR #293). Migration note: T6 took 0091, T7 renumbered 0092. Now in T8 pills + T7 frontend + emission tests toward STOP (c)/(d).
- **Track B (`tmux lexon2`):** F17 CLOSED 2026-12-12 — merged `7c92ea62`, evidence `d1108f38`, all cleanup done. F18 KICKED OFF 2026-12-12 — brief merged (PR #301), owner decisions binding (unlimited default/opt-in retention, pre-sweep warning+list, legal hold matter-owner+org-admin, immediate self-service account deletion). Migration block 0106+ assigned. STOP (a) APPROVED 2026-12-12 (PR #303 head cf413d5c): schemaVersion-2 ledger union (v1 byte-compat), 7-day warning flow, legal hold fail-closed incl. project cascade, crypto-shredding readback verification, fflate export. STOP (c) APPROVED 2026-12-14 — backend+tests adjudicated (PR #311 head 44091ea5 green; hold invariant verified in code; export-ciphertext cleanup + duplicate-admission corrections root-caused; narrow-seam-not-registry deviation accepted). STOP (d) adjudicated 2026-12-14 with ONE fix-round item: org-delete mobile backup-window copy clipped mid-glyph at capture bottom — investigate framing-vs-overflow, recapture anchored (F17 export-card discipline). Deviations accepted-documented: date format, inline-vs-pill delete badge, stacked mobile buttons (F10 pattern). F18 CLOSED 2026-12-14 — squash merge 70e5a92b to main, byte-identical tree, post-merge matrix green, cleanup complete. **F18 Retention/deletion/export is the fifth completed slice.** Track B free — lexon2 watchdog stopped deliberately 2026-12-14 (false-positive nudges post-closure); restart it with the next slice kickoff. Next slice TBD (F12 depends on F11; F21 brief queued for Track A post-F11). One carried flake noted: F10 workflow-indicator test nondeterministic (passed pre-merge + local 24/24; single retry in post-merge) — add to flake watchlist.
- **F21 Skills:** owner-approved concept — after F11, before F12; v1 = SKILL.md + text references only; zip import/export + file attachments v2. Brief not yet written. Research basis: Legora public product pages + open Agent Skills spec (`agentskills.io`). Distinguishing design: workflows = single-procedure invocation; skills = composable modular expertise, progressive disclosure, multi-skill per task, usable across chat/workflows/subagents/tabular/docx/word-add-in.
- Roadmap (owner-approved 4 waves): W1 F11∥F20 ✓, W2 F12∥F17 (F17 pulled forward early since F20 finished fast — F12 brief not yet written), W3 F14∥F18, W4 F13∥F19. F21 insertion point: after F11 completes on Track A.
- Reviewer rules: checkpoint-only (STOP gates), never per-task; implementers ALWAYS on `--model swe-2-1-max` (Fusion caused a quota incident — never again); SWE-2.1 Max is free per owner.
- Watchdog monitors both `lexon` and `lexon2` (`~/.config/devin/hooks/lexon-watchdog.sh`) — rewritten 2026-12-12: pure screen-state detection (no gh), idle 4min -> nudge every 6min.
- OPERATIONAL LESSON (2026-12-12): after pasting any verdict/message into an implementer tmux, ALWAYS verify delivery by grepping the pane for distinctive text before treating it as delivered — long pastes can silently fail when racing the implementer's turn end. Also keep verdict resends short.

OPERATIONAL LESSON (2026-12-14): lexon2 exhibits progress-summary-stops — ends its turn after each chunk report even with work explicitly remaining. Corrective instruction delivered: a progress summary is never a stopping point; turns may only end at task completion rolling into the next unblocked task, or at genuine reviewer gates. Watchdogs remain the backstop.

## CRITICAL — F11 adjudication queue (reviewer's next active work)

F11 implementer front-ran the gate cadence (kept implementing through the wave instead of idling — evidence now exists for gates never formally adjudicated). Its session hit context exhaustion 2026-12-12 ~19:25Z and will compact; checkpoint `/tmp/lexon-f11/checkpoint-f11.md` is durable. Reviewer acknowledgement pasted + verified.

**The adjudication queue, in order:**
1. ~~Envelope adjudication~~ RULED 2026-12-12/14: option (b) capability-conditional instruction assembly (version id = contract revision not bytes, two variants both v7) + SUPPLEMENT per-family envelopes: memory/base/chat stay exactly 16,384; webresearch lens family 17,500 (floor 17,431+margin) with per-family dispatch for the request ceiling. Documented as reviewer adjudication under delegation, owner may override.
2. ~~STOP (c) retroactive review~~ APPROVED 2026-12-14 — conformance matrix S1-S18 verified, privacy-critical gate bypass + access-gate defects root-caused. Chain merge order 292→294→293→295→296 once envelope fix propagates.
3. ~~STOP (d)~~ ADJUDICATED COMPLETE 2026-12-14 — pixel inspection confirmed residual decomposition honest (sub-pixel drift amplified on text-dense mobile, no real divergence); deviation rulings: candidates 2/4/5 accepted-documented, 3 moot-by-mk4, 1 implemented; NEW deviation found by reviewer (error pill lacks "— answering from existing knowledge" suffix) accepted-documented; nav-regression baseline update AFTER chain merge.
4. ALL REMAINING GATES RULED 2026-12-14 in one batch: lens envelope re-sized 17,500→**20,000** (full-run max 19,089 + variance margin; shrink path closed-intrinsic); mk4 32 pendings promotion AUTHORIZED; STOP (e) APPROVED (lane 49046965513 green on exact head 6d3f319b verified); merge authorization GRANTED conditional on main catch-up via rehearsed recon-scratch + exact-head green; nav ordering ACCEPTED as final (interim = r25-inherited). Implementer executing toward merge of PR #281. Real-provider gate = owner-only post-merge dispatch.

Open PRs to check: 281 (integration), 292, 293, 294, 295, 296. Ledger: F11-acceptance.md on integration branch is STALE ("STOP (a) in progress") — real evidence lives in the packet + task branches; require ledger finalization before merge.

## Next actions

1. Write F18 (retention/deletion/personal-data-export) brief — research first, then owner scope questions (retention defaults, legal hold UX, account/org deletion flows are business decisions).
2. Write F21 Skills brief for Track A queue after F11.
3. Review F11 STOP checkpoints as they arrive.
4. Later: F12 subagents brief.

## Open questions for the owner

None blocking. Pre-decided under delegation (owner may override at any STOP):
- F17 quota enforcement: 80% warn / 100% admission block / org-admin self-service raise; calendar-month UTC windows; credits displayed as "OpenRouter credits".
