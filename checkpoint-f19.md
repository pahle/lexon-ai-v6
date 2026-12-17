# F19 checkpoint

Date: 2026-12-17. Branch: `f19-word-addin`.

## Completed in this session

- Read the F19 brief, LEXON architecture sections, F14/F20 seams, existing auth
  bearer implementation, editor worker port, workspace conventions, and CI gates.
- Researched current Microsoft Office.js Word/Dialog/manifest documentation,
  Better Auth Bearer/session documentation, and Webpack 5 production/CSP behavior.
- Created the `word-add-in` workspace package skeleton with exact pins:
  `@types/office-js@1.0.618`, `webpack@5.113.0`, `webpack-cli@7.3.3`,
  React 19.3.1, TypeScript 6.0.3 workspace override, Zod 4.6.7.
- Added boundary fixtures and enforcement: `word-add-in` may depend only on
  `@lexon/contracts` among repository packages; database imports remain denied.
- Spike S1 passing locally through `node scripts/f19-s1-spike/run.mjs`; evidence
  in `docs/references/F19-s1-spike/`.
- No migrations written. F19-owned range remains 0200-0219 and must be rechecked
  against `origin/main` before use.
- No product implementation has begun.

## Immediate next work

1. STOP (a) spec/plan/acceptance docs are written.
2. Local gates completed: `pnpm lint`, `pnpm format:check`, word-add-in lint/typecheck/test/build, backend typecheck, boundary/supply-chain tooling tests, targeted backend OOXML integration test, root word-add-in Vitest project, and `node scripts/f19-s1-spike/run.mjs` all pass.
3. Remaining: commit, push, open PR to `main`, drive exact-head CI green, and request STOP (a) adjudication in plain text.
