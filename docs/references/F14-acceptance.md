# F14 — DOCX Editor acceptance evidence

Status date: 2026-12-15. This file records evidence only; STOP approvals are
never self-applied.

## STOP (a) — Spike S1 + spec + plan

Status: **APPROVED** by reviewer verdict on PR #345 exact head `7639963f9458262e311d4268f1ff1e8f02bebd44`. Binding sequencing adjustment: F18 backend lifecycle deletion convergence and zero-orphan integration proof are part of STOP (c).

Spike artifact hygiene: `node-results.json` and `browser-results.json` carry
verification booleans/counts and structural metadata, never fixture document
text, comment bodies, or find/replace strings; the static guard scans for those
strings.

| Requirement                    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EigenPal 2.x aged exact pin    | `@docx-editor.dev/core`, `/react`, `/pro`, `/editor-api` pinned `2.43.0`; npm publication 2026-12-03 documented in `docs/references/F14-s1-spike/README.md`; static guard `scripts/test/f14-s1-spike.spec.mjs`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| No telemetry package / egress  | `@docx-editor.dev/telemetry` absent; Node network attempts `[]` in `node-results.json`; the production-shaped worker lane also records `networkAttempts: []` after patching network primitives before the dynamic `editor-api` import; browser outbound `[]` in `browser-results.json`. Optional `yjs` collaboration peers are explicitly ignored without installing `yjs` because collaboration is out of scope.                                                                                                                                                                                                         |
| OOXML round-trip + attribution | `node-results.json`: table/numbering/header/footer/style survive; `w:ins`/`w:del`, comment/reply/resolved state, exact `Lexon AI (on behalf of Spike User)` attribution, ISO UTC dates, reopen inspection; three pre-existing Lexon preset DOCX assets retain all package parts. Mutation-capture evidence isolates only the new same-author mutation pair, overlapping edits into the author's own pending change fail closed, and a single-half `resolveRevisionBatch` probe resolves only the selected insertion while leaving the deletion, proving replacement halves are not implicitly paired.                     |
| Review identifier behavior     | `browser-results.json`: public revision addresses/ranges are unchanged across save → reload; `useReview` accept/reject return live success booleans, resolve the fixture revisions, and save valid bytes; the same hook creates, replies to, resolves, reopens, and removes a comment thread with live success booleans and expected counts/resolved-state transitions. EigenPal scopes review keys to the open document; save writes canonical `w14` paragraph identities even when legacy source XML lacks them; the spec persists bounded `revision_anchor` structural/public-address metadata, never keys or handles. |
| Server review decisions        | `node-results.json` `automationDecision`: headless `core/automation` lists revisions, reads type/author/date/range plus stable `w14:paraId` endpoints, extracts public addresses through canonical `core/store`, proves fingerprints across save/reload, and `resolveRevisionBatch` accepts both selected handles as one decision with zero remaining; a fresh host also rejects both atomically, restores the original replacement state, removes all revision markup, and saves valid bytes.                                                                                                                            |
| Server isolation boundary      | Spec decision: dedicated bounded Node worker-thread pool. S1 worker path completed attributed mutation plus headless `core/automation` batch accept in the same worker thread and saved valid bytes with zero network attempts; evidence in `node-results.json`.                                                                                                                                                                                                                                                                                                                                                          |
| Design spec                    | `docs/superpowers/specs/2026-12-14-f14-docx-editor-design.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Implementation plan            | `docs/superpowers/plans/2026-12-14-f14-docx-editor.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Production license             | **Open blocker**: EigenPal Pro/editor-api evaluation license permits development/CI only; LEX-TS-001 §9 P1 must close before production/customer use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## STOP (b) — prototype r30

Status: **not started**. Product frontend UI must not begin before adjudication.

## STOP (c) — backend contracts, implementation, evals

Status: **not started**.

## STOP (d) — browser E2E, Linux captures, visual/accessibility proof

Status: **not started**.

## STOP (e) — final acceptance matrix and merge authorization

Status: **not started**.
