# F13 checkpoint

Date: 2026-12-16  
Branch: `f13-tabular-review`  
Current phase: STOP (a) candidate preparation; product implementation has not begun.

## Completed

- Read F13 brief, architecture seams, F12 design/plan/acceptance examples, migration coordination constraints, and design-system constraints.
- Installed exact aged pins `@tanstack/react-table@9.3.1`, `@tanstack/react-virtual@3.14.33`, and `exceljs@4.4.0` for spike/research.
- Produced reproducible content-free Spike S4 evidence under `docs/references/F13-s4-spike/`.
- Wrote STOP (a) design spec and TDD implementation plan.
- Initialized `docs/references/F13-acceptance.md`.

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

PR #359 is open. Full CI matrix was green at `2089db31e5b9b423f8d5e11ba818dd93bb9f67bb` after rerun of one unrelated flaky brand-visual shard; final docs-only head CI is being awaited after recording this evidence. Stop for reviewer adjudication after that exact-head run is green. Do not begin product implementation before STOP (a)/(b) approvals.
