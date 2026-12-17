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
| Static Webpack 5 CSP-safe bundle                                                 | `pnpm --filter @lexon/word-add-in build` passes. S1 scan: no inline scripts, no `eval()` or `new Function`, external Office.js and `taskpane.js`, files `taskpane.html`, `dialog-callback.html`, `manifest.xml`; compatible with F20 Caddy CSP. The manifest has no unnecessary `AppDomains` trust entry because cross-origin Dialog redirects do not require one.                                                                                                                                                                                                    |
| Package isolation                                                                | Boundary fixtures pass: `@lexon/word-add-in` may import `@lexon/contracts`, not backend/frontend; database-driver imports are denied.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Required design artifacts                                                        | `docs/superpowers/specs/2026-12-16-f19-word-addin-design.md` and `docs/superpowers/plans/2026-12-16-f19-word-addin.md` written before product implementation. The handoff design keeps tickets out of URLs/redirects/cookies/storage/logs by using direct Dialog Origin 1.1 stringified-JSON `messageParent` transport with exact target and sender origin validation.                                                                                                                                                                                                |
| Migration discipline                                                             | No migration added in STOP (a). F19 range 0200-0219 remains reserved and must be rechecked against `origin/main` at implementation time.                                                                                                                                                                                                                                                                                                                                                                                                                              |

## STOP (b) — prototype fidelity

Status: not started. Required prototype revision is r32: 320-360 px narrow task
pane, approximately 480 px docked pane, light and dark themes. Required states:
signed-out, signing-in/error, chat with selection context, approval/redline
card, applied confirmation/fallback, history, organization switcher, and
version-upgrade banner. Product task-pane UI remains blocked until approval.

## STOP (c) — vertical implementation

Status: not started. Required evidence: backend handoff ticket and Bearer auth,
direct Dialog Origin 1.1 ticket transport, validated non-secret runtime
configuration, narrow `LEXON_ADDIN_HOST` CORS, `X-Lexon-Addin-Version`
compatibility behavior, route-inventory CORS limited to explicit add-in machine
endpoints plus run events/cancel, the snapshot-bound run operation decision
route, and chat read routes; org-composite forced-RLS tables with fail-closed
tenant context and narrow `lexon_app` grants; per-instance refresh storage that
cannot race concurrent task panes; explicit sign-out and organization switch;
`word_chat` run profile/context/tool providers with zero core-engine branches;
server-filtered Quick Actions/Skills, Deep thinking, and history/new-chat
switching; fetch-based Bearer SSE with `Last-Event-ID`/cancel/replay;
byte-exact 16,384-token inactive envelope; F5 snapshot-bound insertion approval
before any OOXML generation; attributed OOXML endpoint through the F14 worker
pool; tracked-single-paragraph target resolution with release/lost-handle
behavior; modern-runtime capability detection; F17 usage/quota/audit; F18
retention/deletion/Legal Hold zero-orphan convergence including Word-issued
Bearer sessions; negative cross-tenant/revoked/replayed-ticket/cross-origin
tests; and synthetic Word prompt-injection evals.

## STOP (d) — hardening, real Word validation, and adversarial review

Status: not started. Required evidence: real Linux Chromium Playwright execution
of the built Webpack bundle against live frontend/backend services with a
deterministic mock Office host; sign-in through revocation and both insertion
paths; WCAG 2.2 AA axe zero violations; Linux visual captures pixel-adjudicated
before baseline promotion; real Word desktop/web validation across the supported
modern WebView2/WKWebView runtime matrix with legacy runtimes limited to
graceful unsupported-host evidence where representable; adversarial review of
per-instance token storage, direct message origin, replay, refresh reuse and
multi-instance rotation races, version skew, tracked-range loss, approval
snapshot binding, and local document drift.

## STOP (e) — merge closeout

Status: not started. Required evidence: visual baselines promoted only through
the governance script after adjudication, migrations strictly inside 0200-0219,
branch `0 behind origin/main`, final exact-head CI matrix green, and explicit
owner merge authorization.
