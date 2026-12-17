# F19 — Word Add-in acceptance evidence

Status date: 2026-12-17. This file records evidence only; STOP approvals are
never self-applied.

## STOP (a) — Spike S1 + spec + plan

Status: **PENDING ADJUDICATION**.

| Requirement                                                                      | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Office.js/Dialog/Better Auth/Webpack research pinned and dated                   | `docs/superpowers/specs/2026-12-16-f19-word-addin-design.md` research notes record URL, exact version/API surface, date read, and design consequence. Exact dependency pins are in `word-add-in/package.json`.                                                                                                                                                                                                                                                                                                                                                        |
| Server-side attributed OOXML fragments through F14 isolated `EigenpalEditorPort` | `node scripts/f19-s1-spike/run.mjs` passed. `docs/references/F19-s1-spike/results.json`: two native revisions, exact `Lexon AI (on behalf of Spike User)` author, 1,200-byte flat-OPC fragment under the 65,536-byte budget, zero external relationships, SHA-256 recorded without document text.                                                                                                                                                                                                                                                                     |
| Zero editor network egress                                                       | The S1 worker wrapper hard-fails fetch, HTTP(S), TCP/TLS, and DNS before importing the production editor worker; the attributed mutation and fragment derivation completed successfully. This extends, rather than replaces, F14 S1 zero-egress evidence. EigenPal production licensing remains open.                                                                                                                                                                                                                                                                 |
| `OfficeHostPort` insertion and fallback proof                                    | `word-add-in/test/office-host-port.spec.ts` passes: primary `insertOoxml(..., Replace)`, automatic WordApi 1.4 tracked-change/comment fallback with prior-mode restoration even when insertion or tracking activation fails, non-atomic-batch state verification, compatibility-failure fallback, stale target fail-closed, unsupported fallback fail-closed, restore-failure mixed-state detection, and no fallback when post-failure target state is unknown. Real Word desktop/web insertion remains later STOP evidence because CI cannot execute Microsoft Word. |
| Static Webpack 5 CSP-safe bundle                                                 | `pnpm --filter @lexon/word-add-in build` passes. S1 scan: no inline scripts, no `eval()` or `new Function`, external Office.js and `taskpane.js`, files `taskpane.html`, `dialog-callback.html`, `manifest.xml`; compatible with F20 Caddy CSP.                                                                                                                                                                                                                                                                                                                       |
| Package isolation                                                                | Boundary fixtures pass: `@lexon/word-add-in` may import `@lexon/contracts`, not backend/frontend; database-driver imports are denied.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Required design artifacts                                                        | `docs/superpowers/specs/2026-12-16-f19-word-addin-design.md` and `docs/superpowers/plans/2026-12-16-f19-word-addin.md` written before product implementation.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Migration discipline                                                             | No migration added in STOP (a). F19 range 0200-0219 remains reserved and must be rechecked against `origin/main` at implementation time.                                                                                                                                                                                                                                                                                                                                                                                                                              |

## STOP (b) — prototype fidelity

Status: not started. Required prototype revision is r32: 320-360 px narrow task
pane, approximately 480 px docked pane, light and dark themes.

## STOP (c) — vertical implementation

Status: not started.

## STOP (d) — hardening, real Word validation, and adversarial review

Status: not started.

## STOP (e) — merge closeout

Status: not started.
