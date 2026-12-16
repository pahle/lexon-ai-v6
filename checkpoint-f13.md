# F13 checkpoint

Date: 2026-12-16  
Branch: `f13-tabular-review`  
Current phase: prototype r31 / STOP (b) candidate preparation; product implementation has not begun.

## Completed

- Read F13 brief, architecture seams, F12 design/plan/acceptance examples, migration coordination constraints, and design-system constraints.
- Installed exact aged pins `@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, and `exceljs@4.4.0` for spike/research.
- Produced reproducible content-free Spike S4 evidence under `docs/references/F13-s4-spike/`.
- Wrote STOP (a) design spec and TDD implementation plan.
- Initialized `docs/references/F13-acceptance.md`.
- STOP (a) exact head `e60f3b137401c48c13be5c177384f0bd91d85dea` is green and awaiting human adjudication in PR #359.
- Added prototype revision 31: eight F13 tabular-review states across desktop/mobile × light/dark, registered as 32 planned visual views. Rendered all 32 variants without runtime errors; structural checks confirm 1,000 cells/50 data rows, internal horizontal scrolling, and no page/dialog overflow.
- Scoped axe audit of all 32 r31 variants passes with zero violations after making the grid scroll region keyboard reachable and visibly focused, naming the scroll region, removing mismatched gridcell accessible names, exposing cell status/selection textually and programmatically, naming empty row-action table headers non-visually, and keeping the footer outside the ARIA grid ownership tree. Subsequent pre-adjudication inspection also added keyboard panning for the focused scroll region, kept the drawn selected cell visible on mobile, shortened the grid footer copy, kept the footer pinned to the scroll viewport during horizontal scrolling, and replaced the unstyled native manual-edit checkbox with the Lexon checkbox treatment and connected its visible label/description programmatically.
- Added the proposed LEX-DS-001 v3.7 tabular review matrix pattern so the new grid is not invented outside the design system; it remains subject to STOP (b) adjudication.

## Spike results

- Grid: pass — 112/1,000 cells rendered, p95 frame 16.8 ms, zero long tasks.
- Queue fairness: pass — per-org max 2 active batch jobs, interactive probe p95 1.8 ms.
- Calls/cost/export: pass — exactly 50 calls, emulator cost error 6.7178%, streaming XLSX correct/formula-safe.

## Important caveats

- No live provider credential was available; cost evidence uses a deterministic provider-boundary emulator. Live calibration is mandatory at STOP (c), and reviewers must adjudicate whether emulator evidence is sufficient for STOP (a).
- TanStack Table `/docs/introduction` from the brief returned 404; current v9 entry points are `/docs/overview` and `/docs/framework/react/quick-start`.
- AI SDK 7.0.159 rejects system messages inside `messages`; use `instructions`.
- BullMQ priority is intra-queue only. Fairness requires separate lanes plus application-level per-org Valkey permits.
- ExcelJS is pinned but unmaintained; it must remain document-worker-only. Its vulnerable transitive `unzipper`/`uuid` resolutions are pinned inside the ExcelJS closure to fixed aged versions through pnpm overrides.

## Next action

Commit and push the r31 sticky-footer regression fix, wait for exact-head CI, and post PR evidence. STOP (a) remains pending human adjudication at exact head `e60f3b137401c48c13be5c177384f0bd91d85dea`; its final evidence is in PR comment https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7764104867. The prior STOP (b) candidate `bfb3ad639b43ed0425ed065dd816df54d0d9c851` went green but is superseded by this footer fix. STOP (b) is only ready for review after the new exact-head run is green; it is not granted. Do not begin product implementation before STOP (a) approval, and do not implement frontend product UI before STOP (b) approval.
