## Where we are

**2026-12-19 — FULL AUDIT DONE; ROADMAP FROZEN; NEXT IS "F-Core: Golden Path" REPAIR.**

Owner review found Lexon far below the reference despite 20/20 slices closed.
Full audit (6 Devin SWE-2.1 Max reports + live side-by-side browser tests
Lexon `localhost:3010` vs the reference app) is in
`reviews/2026-12-19-full-audit/` (`r1-process` … `r6-parity`). Verdict: not a
total failure, but mis-weighted — built as a compliance artifact with a UI,
not a legal workspace with compliance controls.

Live-test findings (core golden path broken):
- Document Q&A on a Ready document fails ("no matches", asks user to upload).
  Root cause: FTS-only retrieval with `websearch_to_tsquery` AND semantics —
  natural questions return 0 rows; plus retrieval hits superseded versions,
  DOCX tables not extracted, PDF reading order, OCR chunk renumbering (r5).
- Chat says it cannot produce .docx although F14 editor exists.
- No upload from composer or personal Library; only matter upload works.
- ~157 HTTP 500 `ERR_HTTP_HEADERS_SENT` in 15 min; logs lack URL.
- Skill plumbing ("Loaded skill: …") leaks into answers.
- Matter page is an admin dashboard, not a 3-panel explorer/viewer/chat;
  citations navigate away instead of opening a side panel.
- ~32 frontend defects (r4), ~25 backend defects (r5).

Owner decisions (2026-12-19):
1. **Spec change for retrieval approved** — whole-document read when it fits
   + FTS OR/ranked; embeddings deferred (LEX-ARC-001 §4.3 change-history row
   in the C1 brief PR).
2. F19 already closed (no pause needed). **No new breadth slices** (F15/F16
   stay deferred) until the golden path passes side-by-side with the reference.
3. **Stay clean room** (no fork of the reference).

Owner decisions (2026-12-19, later):
- Target: "comparable or better on core workflows, judged side by side",
  not 100% identical.
- Controlled parallelism with headless Devin SWE-2.1 Max (several leads may
  each fan out implementers). **Brief generator may merge to `main`** (squash)
  after its own review + golden path (owner delegated merge authority).
- tmux `lexon`/`lexon2` killed (idle). Other tmux sessions (`brief`, `lev-*`)
  are not ours — leave them.
- `impeccable` to be used for the frontend consistency sweep.

Running now:
- Parity matrix: 4 headless Devin read-only agents (M1 chat, M2 matters &
  documents, M3 structured work, M4 platform & shell). Output in the session
  scratchpad `parity/m1..m4.md` → to be synthesized into
  `notes/parity-matrix.md`.
- C1 lead (headless Devin, worktree `/private/tmp/lexon-c1`, branch
  `c1-documents-in-chat`): spec + plan with Tracks 0/A/B/C/D, Track 0
  shared contracts. Then fan out 4 implementers.
- C1 brief merged: PR #364 → `ef949d6c`.

**Program strategy locked (owner delegated, 2026-12-19): `playbooks/parity-program.md`.**
Vertical feature slices F (foundation) → V1 Chat (C1 is its first part) → V2
Matters/Docs → V3 Tabular → V4 Workflows/Skills/Memory → V5 Word → V6
Governance → V7 Playbooks → V8 Indonesian legal sources. Brief generator runs
the side-by-side gate and merges; owner approves visual baselines once per
slice. Horizontal sweeps S1–S4 finish, merge once, then retire.

C1 integration branch `c1-documents-in-chat`: Tracks B, A, D merged (`26c220b3`),
typecheck green; Track C still running. Sweeps S1/S2/S3 done (branches
`sweep-1..3`), S4 resumed. Brief drafts running for C2 (chat parity), F
(foundation), V2 (matters/docs/library), V3 (tabular) → scratchpad `briefs/`.

**BLOCKER (2026-12-19):** main is effectively red: required check compose-e2e (2/3)
fails consistently on `chat-thread.spec.ts:684` (retry/cancel). Admin merge is
also blocked by branch protection. Hotfix agent running in
`/private/tmp/lexon-fix-e2e` (branch `fix-chat-retry-e2e`). Docs PRs waiting on
it: #365 (PRODUCT/DESIGN.md), #366 (F, C2, V2, V3 briefs + roadmap). Sweep
batch `sweep-batch-1` (S1–S4 merged) is being fixed for 11 unit failures.

Status 2026-12-19 14:10 WIB:
- C1 integration complete (A–D merged). A Fusion review **blocked** it with 26 findings (`reviews/C1-fusion-review-1.md`); a fix agent is running.
- H1 (owner bugs OB-001..008) is PR #369; the Fusion review said "merge after fixes" and those fixes are running.
- PR #368 (e2e race fix) is in CI. Docs PRs #365/#366 (now F, C2, C2.1, V2–V6 briefs) and sweep PR #367 wait for main to go green.
- F lead is done: 5 tracks running (migrations 0217/0218).
- C2 lead is done (Track 0 `060f0b84`, migrations 0212–0216); its tracks start after C1 passes re-review.
- Bug-bash: bb1 found 51 bugs, bb3 found 40; bb2 was resumed. Fusion triage of all of them goes into the ledger next.

## Next actions

0. **C1 brief written:** draft PR #364 (`brief-c1-documents-in-chat`):
   `docs/briefs/C1-documents-in-chat.md` + LEX-ARC-001 v1.11 §4.3 + README
   core-repair table. Notes: `notes/C1-documents-in-chat.md`. Waiting for the
   owner to answer the 2 brief open questions (readiness wait bound, default
   90 s; standalone-chat upload folder) and merge. Then the implementer runs
   `Brainstorm slice C1 using docs/briefs/C1-documents-in-chat.md`.
1. Phase 1 overall: upload from composer/library;
   retrieval truth (decision 1, current-version only, DOCX tables, PDF order,
   stable chunk/citation identity); chat → DOCX via F14; citation side panel;
   fix 500s + request logging; hide skill plumbing; matter as 3-panel
   workspace. Acceptance = a scripted golden path run side-by-side with the
   reference, judged by behavior, not pixel baselines.
2. Phase 2: consistency sweep (r4 bug list + `impeccable` pass).
3. Phase 3: process change — interaction-spec research notes (every control
   and transition), one blocking golden-path gate, pixel baselines demoted to
   regression-only. Update `playbooks/write-brief.md` accordingly.
4. Screenshots from the audit are NOT committed (public repo; they show the
   owner's reference-app account). Local copy only in the session scratchpad.

## Open questions for the owner

Non-blocking until V8 starts (V8 brief open questions):
1. Who are the named corpus editor(s) and the counsel reviewer who sign the source reviews?
2. Approval of the seed manifest: 30–60 instruments, about 50 MA decisions, and the as-of date. The brief generator will propose the list.
3. Official bulk/export mechanisms for V8b (deferred).

Answered 2026-12-19: (a) retrieval Phase 1 = whole-document read when it fits
the model budget + FTS fixed to OR/ranked matching; embeddings deferred until
the golden path passes. (b) Phase 1 split into three briefs, each gated by a
side-by-side golden-path run before the next: **C1** upload everywhere +
retrieval truth + 500s/logging + hide skill plumbing; **C2** chat→DOCX via
F14 + citation side panel; **C3** matter as 3-panel workspace.

## Previous state (before audit)

**ALL 20 / 20 ACTIVE ROADMAP SLICES SHIPPED & VERIFIED GREEN ON `main` (100%)! F10 + F20 + F17 + F18 + F11 + F21 + F12 + F14 + F13 + F19 all CLOSED on `main`. Both Track A (`lexon`) and Track B (`lexon2`) completed & all watchdogs stopped. Next phase: full owner-led bug & polish sweep across Lexon.**

- `main` at `921dcd87` (PR #363 — **F19 Word Add-in CLOSED**, all 5 post-merge `main` workflows green: `Lexon` 50396428071, `Supply chain` 50396427833, `F6 list gate` 50396427938, `F4 search benchmark` 50396427800, `Chat SSE load` 50396427786).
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
  - **F13 Tabular Review** (`1a96917e`, PR #359; migrations `0180–0183`, prototype r31, 508 baselines promoted [32 F13 + 476 sidebar cascade], live OpenRouter calibration Run `50138191321` at `$0.0000919` on global ZDR `azure`, all 5 post-merge `main` workflows green, remote branch & worktrees cleaned up)
  - **F19 Word Add-in** (`921dcd87`, PR #363 + brief `056252ac` PR #362; migrations `0200–0206`, prototype r32, 60/60 Linux PNGs pixel-inspected via artifact `17243582621`, 0 axe WCAG 2.2 AA violations, 4,681/4,681 unit-integration passed, all 5 post-merge `main` workflows green, remote branch & worktree cleaned up)
- **Track A (`tmux lexon`):** **COMPLETED** — F19 CLOSED on `main` (`921dcd87`); watchdog stopped.
- **Track B (`tmux lexon2`):** **COMPLETED** — F13 CLOSED on `main` (`1a96917e`); watchdog stopped.
- Roadmap remaining: **0 active slices remaining (100% complete)!** Ready for full owner-led bug & polish sweep across the entire Lexon product. Deferred: F15 (Playbooks), F16 (MCP connectors).
- Watchdogs (`~/.config/devin/hooks/lexon-watchdog.sh`) — all stopped cleanly now that the active roadmap is 100% closed.
- Operational lessons banked:
  - Always verify tmux paste delivery by grepping the pane for distinctive text; keep pastes short (point to `/tmp/*-start.md`).
  - `lexon2` progress-summary-stop tendency: reinforced in F12 kickoff.
  - Real-eval 16,384 envelope discipline: both F21 and F12 must use F11's capability-conditional instruction/catalog assembly so inactive runs add zero tokens.
  - Prettier format gate: always run `prettier --write` after scripted ledger appends.

### Next actions (superseded)

1. **Begin full owner-led bug & polish sweep** across the entire Lexon workspace (owner is currently testing live on `http://localhost:3010`).
2. Follow-up backlog for polish sweep: (a) pre-existing F8 `retrieval-citations.spec.ts` shard-2 flake rate (2-of-4); (b) SSE-recovery compositional stall hardening (priority lane/deadline for latency-critical snapshot reads + client heartbeat watchdog + logging; PR #359 comments `7823402305`/`7823550784`) & optional SSE load-window harness hardening candidates archived in `/Users/pahle/Developer/Work/lexon-ai-v6/.cache/f12-closeout/sse-load-window-analysis.md`; (c) upgrade OpenRouter to Business/Enterprise if US/EU regional pinning (`us.openrouter.ai` / `azure/us`) is needed for production; (d) multi-point live estimator recalibration; (e) dedicated F19 `mixed_state` acknowledgment banner + reject-path terminal UX hardening (design archived in `/tmp/f19-stop-e-status.md`); (f) F14 library versions UI parity.
3. Optional owner-only post-merge item from F11: manual dispatch of `.github/workflows/real-evals.yml` on `main` (requires OpenRouter key).

### Open questions (superseded)

None blocking.
