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

STOP (a) and STOP (b) are approved in full; owner adjudication is recorded in PR comment https://github.com/pahle/lexon-ai-v6/pull/359#issuecomment-7771732867. Tasks 1–3 are complete at commit `7bcccfbd`: contracts/module skeleton, migration `0180` core schema/forced RLS, and central access resolution. Task 4 review/column/row APIs is green locally: `backend/test/integration/tabular-review-api.spec.ts` 3/3, migration/access integration tests 10/10, shared tabular contracts 5/5, backend typecheck passed. Implementation notes: PostgreSQL `INSERT ... RETURNING` cannot combine with RLS access definers that read the newly inserted row, so review creation inserts then selects in a following statement; soft deletion uses the narrow claims-bound `ops.lexon_tabular_review_soft_delete` definer; exact indexed-row validation uses controlled `ops.document_chunk_read(...,0)` rather than direct chunk reads. Task 4 is committed and pushed at exact head `53bc4fbdf77cf1fddb0c7156be941b08a95e3c59`. Next: Task 5 run estimation, quota admission, and enqueueing with RED tests. Research begun: queue producer enforces `ai-interactive`/`ai-batch`, explicit integer priority 1–10; existing chat batch profile uses queue `ai-batch` priority 5. Usage service file is under `backend/src/modules/usage/` (inspect exact filenames next, not `usage-quota.service.ts` at module root). Migrations live in `backend/drizzle`; owned range remains `0180–0199`. Product frontend implementation remains out of scope until STOP (c).
