# F13 checkpoint

Date: 2026-12-16  
Branch: `f13-tabular-review`  
Current phase: STOP (a) and STOP (b) approved in full; TDD backend/contracts/evals implementation toward STOP (c).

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

STOP (a) and STOP (b) are approved in full; owner adjudication is recorded in PR comment https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7771732867. Tasks 1–4 are complete and pushed through exact head `f67153ec0b4c33df853da1b46a757010668ffd38`. Task 5 run estimation, quota admission, and enqueueing is complete at implementation commit `c17a09f8` (checkpoint commit follows immediately). Verification: tabular API integration 4/4 (the first three passed in the full-file run and the run-admission test passed after correcting only the numeric-string assertion), migration/access integration 10/10, shared contracts 5/5, estimator/job-envelope/job-id unit tests 21/21, backend typecheck passed, backend lint/boundary checks passed including 107 governance checks. Implementation notes: estimate versions fingerprint rows/document versions/sizes, column output/questions/models, grouping, and overwrite mode; run creation validates capability, nonzero target count, estimate version, and `assertRunAdmission` before inserting the run, marking target cells, and appending ids-only `tabular.extract.v1` outbox rows on `ai-batch` priority 8. Deterministic UUIDv5 row job ids come from `tabularExtractionJobId(runId,rowId)`. PostgreSQL numeric values strip trailing zeroes, so tests compare numeric semantic strings rather than fixed-width formatting. Next: Task 6 per-org batch permit and cancellation. Research note: existing `QueueConsumer` durable-step execution already acquires one of two per-org Valkey permits, renews/releases with lease fencing, supplies AbortSignal, and uses delayed re-entry when busy; tabular work should register as durable-step and reuse this rather than inventing a second permit mechanism. Migrations live in `backend/drizzle`; owned range remains `0180–0199`. Product frontend implementation remains out of scope until STOP (c).
