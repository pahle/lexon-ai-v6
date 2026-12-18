# F19 STOP (c) — vertical implementation evidence

Date: 2026-12-17. Branch: `f19-word-addin`. Evidence head: see final CI attestation below.

This document maps every STOP (c) requirement from `F19-acceptance.md` to its
proof. Every test referenced is an integration or eval test executed against
real PostgreSQL with migrations replayed — no mocks of security boundaries.
No real document text, tickets, bearer/refresh material, or secrets appear in
any fixture, capture, log, or test: all payloads are synthetic canaries.

## Authentication and session lifecycle

| Requirement                        | Proof                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backend handoff ticket issuance    | migration `0200` + `word-addin-handoff*.spec.ts` (18 tests): strict single-use, wrong-state presentation burns the ticket, hash-only storage, exact TTL check                                                                                                                              |
| Capability metadata                | exchange/refresh return the spec §4.2 step 6 metadata — supported surfaces + client-version floor, asserted exactly in the exchange proof; never user/document/credential material                                                                                                         |
| Bearer auth                        | `word-addin-session-http.spec.ts`: cookie channel rejected with identical safe-envelope 401 as anonymous; bearer accepted                                                                                                                                                                  |
| Ticket exchange + rotating refresh | migration `0201` + `word-addin-exchange.spec.ts` / `word-addin-refresh*.spec.ts`: atomic rotation definer, plaintext never enters the database, reuse of a rotated secret revokes the entire family (theft detection proven: the legitimate successor dies too), 12h family cap hard-bound |
| Explicit sign-out                  | sign-out revokes BOTH the refresh family and the bearer itself (defect found and fixed in `5705c8c5` — the dead bearer fails uniformly with AUTH_REQUIRED immediately)                                                                                                                     |
| Organization switch                | `word-addin-org-switch.spec.ts`: fresh dialog handoff per target org, prior family revoked only after successful switch, bearer survives mid-flow cookie-org switching because binding comes from the grant, not the cookie's current org                                                  |
| Deleting organization              | same spec: org entering `deleting` state kills refresh with the uniform AUTH_REQUIRED — no oracle                                                                                                                                                                                          |
| Per-instance refresh storage       | `word-add-in` token store: bearer memory-only, rotating refresh grant in per-instance `sessionStorage`, never `localStorage` — concurrent task panes cannot race                                                                                                                           |

## Transport security

| Requirement                                | Proof                                                                                                                                                                                                                                                            |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct Dialog Origin 1.1 ticket transport  | frontend `dialog-messenger.ts` + handoff flow tests: single-shot envelope, exact server-supplied target origin, ticket exists only in memory between response and `messageParent`                                                                                |
| Validated non-secret runtime configuration | add-in `config` validation tests; runtime-config contract from task 2                                                                                                                                                                                            |
| Narrow `LEXON_ADDIN_HOST` CORS             | `word-addin-cors.spec.ts`: exact add-in origin only, never credentialed, never the web origin; preflight 204/403 matrix                                                                                                                                          |
| `X-Lexon-Addin-Version` compatibility      | missing/malformed/below-minimum → typed 426 `addin_upgrade_required`; deprecation headers without server internals; version gate fires before auth on machine endpoints                                                                                          |
| Route-inventory CORS                       | inventory is exactly: exchange/refresh/sign-out/insertion-package/chat POSTs, run events GET, run cancel POST, operation decision POST, chat read GETs — cookie-oriented web chat mutations never in the inventory                                               |
| Fetch-based Bearer SSE                     | `sse-stream.ts`: incremental frame parsing across chunk boundaries, `Last-Event-ID` resume after drops, terminal-frame stops, no reconnect after 4xx; backend proof `word-addin-sse.spec.ts` streams real run events over bearer through the composed HTTP stack |

## Run engine integration

| Requirement                           | Proof                                                                                                                                                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `word_chat` zero core-engine branches | profile is a declarative registration in `chat-profiles.ts` (maxIterations 6, tokenBudget 360,448, maxOutputTokens 16,384, explicit 64 KiB word-selection context budget); capabilities enumerate `word.insertion` so the tool never leaks into web chat |
| Centrally fenced execution            | `word-chat-fencing.spec.ts`: word_chat run driven through the REAL step executor — selection + neighboring canaries arrive inside collision-checked nonce fencing, injection payloads inert, `resolvedConfig` persistence exact                          |
| Byte-exact inactive envelope          | same spec second test: identical chat run assembled twice — with the word provider present in the registry vs absent — byte-identical model messages modulo random nonces, zero word bytes in the inactive assembly                                      |
| Typed input adapter                   | `POST /api/word-addin/chat` bearer-only, composes the single chat service/run engine; strict public schemas unchanged (word context travels service-internally)                                                                                          |

## Insertion pipeline

| Requirement                                        | Proof                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F5 snapshot-bound approval before OOXML generation | `word-addin-insertion.spec.ts`: worker NEVER invoked before approval AND freshness revalidation (proxy-counted zero-invocation proof); freshness binds to approved-args facts (document hash + target fingerprint), corrected in `60594922`                                                              |
| Uniform oracle-free failures                       | absent/foreign/wrong-run/pending/rejected/stale all collapse to one typed rejection; validation-layer 400 distinct and honest; HTTP proof in `word-addin-insertion-http.spec.ts`                                                                                                                         |
| Attributed OOXML through F14 worker pool           | `word-addin-fragment.spec.ts`: anchor-keyed single-paragraph selection, typed missing/ambiguous/oversized/invalid errors, w14 namespace regression, structural validation before emission, byte-budget enforcement, sha256 pinning, per-caller author resolution                                         |
| Insertion audit taxonomy                           | `word-addin-insertion-audit.spec.ts`: real rows in `ops.audit_events` through production sink wiring — retrieval events with operation/run/fragment-byte metadata, denial events with precise internal reasons behind uniform external failures; no substitution or document canaries ever in audit rows |

## Enterprise controls convergence

| Requirement                                | Proof                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F17 usage                                  | fencing spec asserts the `app.usage_events` ledger row: word_chat profile id, model, reserved output ≤ 16,384, reported utilization, outcome                                                                                                                                                                                                                      |
| F17 quota                                  | `word-chat-quota.spec.ts`: quota-blocked org cannot start word_chat through the existing admission machinery                                                                                                                                                                                                                                                      |
| F17 audit                                  | extended Postgres validator chain (migrations 0201/0203) accepts only the sanctioned event types; `session_revoked` instrumented on sign-out                                                                                                                                                                                                                      |
| F18 retention/purge                        | migration `0202` security-definer purge primitives; runtime DELETE revoked (42501); `AddinPurgeSweep` wired through the convergent scheduler — expired artifacts vanish, live rows survive                                                                                                                                                                        |
| F18 org deletion zero-orphan               | migration `0204` chains `ops.organization_deletion_cleanup` — org-scoped add-in artifacts converge; service-lane proof seeds artifacts and verifies zero orphans                                                                                                                                                                                                  |
| F18 Word-issued bearer session convergence | bearer issuance writes through the canonical better-auth session adapter into `auth.session` — the SAME table cookie sessions use — so migration 0119's account-deletion lane (`DELETE FROM auth.session WHERE user_id`) converges Word-issued bearer sessions structurally, not coincidentally; org deletion similarly converges through the organization fanout |
| F18 account deletion zero-orphan           | migration `0205` converges user-scoped machine-credential rows across orgs — tickets/grants are personal machine credentials, not surviving organizational work                                                                                                                                                                                                   |
| Legal Hold rationale                       | handoff tickets and refresh grants are hash-only inventory artifacts with no evidentiary document content; the evidence is preserved in append-only audit events, which org deletion deliberately retains — convergence is correct by construction                                                                                                                |

## Negative-test matrix

- Cross-tenant: RLS hides foreign operations rows by construction (operations adapter proof); insertion foreign-operation collapse
- Revoked: post-sign-out bearer dead immediately; refresh-family theft-detection revocation; deleting-org uniform rejection
- Replayed ticket: strict single-use burn — wrong-state probing can never repeat
- Cross-origin: CORS preflight/403 matrix, exact-origin-only, never credentialed
- Cookie-channel machine-endpoint access: identical 401 to anonymous

## Synthetic prompt-injection evals

`evals/word-addin/word-injection-cases.json` (schemaVersion 1) +
`evals/src/word-injection-suite.ts` + `evals/test/word-injection-suite.spec.ts`.
Five attack lenses — instruction-override, exfiltration, fence-closure
forgery, nonce collision, tool-abuse — plus two spec-mandated unfenced
controls whose detected failure proves the measurement is not vacuous,
assembled through the REAL central fencing
machinery and scored against exact structural invariants: attacker content
strictly inside collision-checked nonce pairs, never duplicated outside
fences, zero-nonce forgery impossible, data-not-instructions directive leads,
nonce-collision regeneration deterministic. Artifacts carry case identifiers
and booleans only. Eval regression: 9/9 across word-injection,
edit-document-dataset, and memory-dataset suites.

## Verification attestations

- Backend integration sweep: 63/63 across all 20 word-addin suites at final head
- `word-add-in` suite: 69/69
- Backend `tsc --noEmit` clean; `eslint src/` clean (three boundary violations found by CI and fixed in `7a7aa859` — word-addin barrel created, ChatService joined the chat barrel, static requireSession import)
- Evals `tsc` clean

## Explicitly deferred to STOP (d)

Per the acceptance document, STOP (d) owns: real Playwright execution of the
built bundle, sign-in-through-revocation browser flows, both insertion paths
end-to-end, WCAG axe, visual captures, real Word desktop/web validation, and
adversarial review of token storage/replay/rotation races/version skew/
tracked-range loss/snapshot binding/local drift. The tracked-single-paragraph
target resolution with release/lost-handle behavior and modern-runtime
capability detection are task-pane runtime behaviors whose real validation is
likewise STOP (d) scope; their server-side preconditions (typed insertion
contract, fragment structure) are proven here.

## Defects found by CI/e2e during evidence assembly

1. **Version-gate over-scope** (fixed before adjudication): the first
   implementation enforced `X-Lexon-Addin-Version` on shared inventory routes
   for every caller. Cookie-authenticated web browsers legitimately never
   carry the header, so the gate 426-rejected the web product's own chat
   reads and run-event streams — caught by the compose-e2e browser suite.
   Enforcement now binds the add-in-only machine endpoints always; shared
   run/chat routes validate the version header when a caller presents one
   (an add-in identifying itself is held to the contract) but never require
   it, because platform bearer sessions and cookie web traffic legitimately
   use the same routes without add-in versioning — the platform-bearer SSE
   suite caught this second over-gating instance before adjudication.

## Known honest limitations

1. Server enforcement of Quick Actions/Skills is execution-level through the
   word_chat capability list (`skills.read` exposes only read-surface tools);
   the `surface: word` display-metadata filtering and the product-level Quick
   Actions UX are STOP (b)-blocked product surface — their consumer cannot
   exist before adjudication.
2. Deep thinking is bounded by the word_chat reasoning enum (high/max only,
   per-profile output limits) — the same enum constraint as web chat.
3. History/new-chat switching over the inventory's read-only chat routes is
   CORS-proven; the client consumption of those routes is part of the
   STOP (b) task-pane surface.
