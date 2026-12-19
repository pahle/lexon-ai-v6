# End-of-program review list (for the owner)

The owner reviews everything once, at the end. This list records each
autonomous decision and each visual-baseline approval, so nothing is hidden.

| Date | Slice/PR | Decision or approval | Rationale | Evidence |
|---|---|---|---|---|
| 2026-12-19 | Program | Vertical slices F, V1–V9. MCP (V10) on hold | Owner delegation | `playbooks/parity-program.md` |
| 2026-12-19 | C1 | Readiness wait of 90 s; standalone uploads go to the Library root | Owner answers | C1 brief |
| 2026-12-19 | C2 | Typed legal artifacts, no arbitrary HTML/script artifacts | Confidential client data | C2 brief #0 |
| 2026-12-19 | C2 | Model choice from the allowlist; no BYOK | Spec LEX-ARC-001 | C2 brief |
| 2026-12-19 | Docs PRs #365/#366 | Merge without an owner read | Docs only | PRs |
| 2026-12-19 | #367 sweep batch | `/organizations` now redirects to Settings → Members instead of a 404 | No dead page | commit f07dabed |
| 2026-12-19 | CI gate | Until F Track A fixes the root causes, a PR may merge when a rerun of only its failed jobs is green. Each flaky failure goes into the CI flake ledger; tests get no retries | main fails a different e2e test on every run (chat-runtime-proof, word-addin insertion, axe on workflows-dark), so all work was blocked | PR #368 runs 50444861026, 50455812803 |
| 2026-12-19 | Briefs V7–V9 | Drafted with swe-2-1-max. The brief generator reviews each draft. V8 also gets one Fusion critique. The Fusion lead of each slice acts as the critic for the other briefs | Fusion budget; C2/F/V2/V3 briefs drafted on SWE were good | parity-program.md |
| 2026-12-19 | F vs C2 | F keeps LEX-DS-001 3.8 and LEX-ARC-001 1.12, C2 rebases to 3.9/1.13. F migration moves to 0217 (0212–0216 belong to C2). C2 plan must use F's shared sharing instead of the deleted chat-share-dialog | Cross-slice collisions found by the F review | F-fusion-review-1.md |
| 2026-12-19 | PR #367 baselines | Approved the intentional sweep visual changes (sign-in pending, two-factor, usage admin, matters list, matter viewer, chats shared, settings matters, matter memory, skills empty). Rejected chat-skill-activity: its capture is nondeterministic and must be fixed instead. Polish note: the disabled sign-in button text contrast is low, so V6 should re-check it | Reviewed the before/after triptychs | scratchpad visual/pr367 |
