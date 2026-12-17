# F19 — Word Add-in design

Date: 2026-12-16/17. Status: STOP (a) design for adjudication. No product
implementation is authorized by this document.

## 1. Purpose and boundaries

F19 delivers a Microsoft Word task-pane add-in that lets an authenticated Lexon
user ask workspace-grounded questions, run approved Quick Actions/Skills, review
proposed edits, and insert attributed redlines/comments into the open document.
It is a new client of the existing backend and AI Run Engine, not a new AI,
storage, or authorization plane.

Hard boundaries:

- `word-add-in/` is browser/client code. It may import `@lexon/contracts` and
  approved browser libraries only. Backend, frontend, database, Better Auth
  server internals, database drivers, and direct object storage access are lint
  failures.
- The add-in never receives database credentials, service credentials, cookie
  `/api/*` authentication, or bypass authorization. All project/matter references
  use existing membership, organization-state, 2FA, and ethical-wall enforcement.
- F19 owns migrations 0200-0219 only. Recheck `origin/main` immediately before
  adding the first migration because neighboring slices own adjacent ranges.
- EigenPal remains development-only until the separate commercial production
  license gate is closed. This design uses F14's isolated editor seam precisely
  so licensing does not leak into a wider architecture.
- The clean-room rule is unchanged: no third-party legal-AI source and no
  `brief-generator` branch.

## 2. Research notes

| Source, version/date read                                                                                                                                                                                            | Verified fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Design consequence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Microsoft Learn, `Word.Range.insertOoxml`, WordApi 1.1, read 2026-12-17: `https://learn.microsoft.com/en-us/javascript/api/word/word.range`                                                                          | `insertOoxml(ooxml, insertLocation)` exists on ranges/bodies/paragraphs/content controls and accepts Replace/Start/End/Before/After.                                                                                                                                                                                                                                                                                                                                                                            | Primary insertion path sends a flat-OPC OOXML string and uses `Replace` only after target verification.                                                                                                                                                                                                                                                                                                                                                                                                |
| Microsoft Learn, manage tracked changes in Word, WordApi 1.4, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/word/manage-tracked-changes`                                                    | `Document.changeTrackingMode` supports Off/TrackAll/TrackMineOnly in WordApi 1.4.                                                                                                                                                                                                                                                                                                                                                                                                                               | Fallback enables `TrackMineOnly` only for the insertion operation and restores the document's prior mode afterward.                                                                                                                                                                                                                                                                                                                                                                                    |
| Microsoft Learn, `Word.Range.insertComment`, WordApi 1.4, read 2026-12-17: `https://learn.microsoft.com/en-us/javascript/api/word/word.range`                                                                        | `insertComment` is available in WordApi 1.4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Fallback always attaches the exact provenance comment `Suggested by Lexon AI` to the inserted replacement range.                                                                                                                                                                                                                                                                                                                                                                                       |
| Microsoft Learn, Dialog API `displayDialogAsync`/`messageParent`, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins`                                       | HTTPS is mandatory. The dialog starts on the add-in domain and may redirect cross-domain. `messageParent` accepts a string payload (stringified JSON is supported) and crosses domains only when Dialog Origin 1.1 is supported; cross-origin delivery requires the exact target origin and parent event args expose `message` plus `origin` only on supporting clients. Microsoft also warns that a cross-domain dialog/parent pair can be blocked when Cross-Origin-Opener-Policy is configured incompatibly. | Auth starts on static add-in HTML and redirects to the Lexon web sign-in handoff. The authenticated web handoff sends the ticket directly with cross-domain `messageParent` using the exact add-in `targetOrigin`, and the pane accepts it only when the sender `origin` exactly matches the configured web origin. The ticket never travels in a URL query, fragment, redirect, or stored browser state. Unsupported DialogOrigin clients fail closed rather than accepting unauthenticated messages. |
| RFC 9110 HTTP Semantics, STD 97, read 2026-12-17: `https://httpwg.org/specs/rfc9110.html`                                                                                                                            | URI fragments are not part of HTTP request targets, and redirect handling has standardized fragment inheritance behavior when `Location` has no fragment.                                                                                                                                                                                                                                                                                                                                                       | Only the non-credential handoff state is carried in a URL fragment so it is not sent in HTTP request targets. The one-time ticket is never carried in any URL component; direct `messageParent` transport is required instead.                                                                                                                                                                                                                                                                         |
| Microsoft Learn, Office application-specific API error handling and `OfficeExtension.Error`, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/testing/application-specific-api-error-handling` | `context.sync()` batches are asynchronous and not transactional: commands before a failing command may already have been applied, while later commands do not execute.                                                                                                                                                                                                                                                                                                                                          | Mutation batches are minimized and isolated. After an `insertOoxml` compatibility failure, the target is re-read; fallback runs only when it is byte-for-byte unchanged. Tracking-mode changes and restoration are separate batches, and restoration is attempted even when fallback insertion or tracking-mode activation fails. Mixed/unknown states never silently fall back.                                                                                                                       |
| Microsoft Learn, Office Add-in XML manifest task-pane examples/version overrides, read 2026-12-17                                                                                                                    | Manifest needs stable GUID `Id`, version, provider, locale, display/description/icon/support URLs, Word `Document` host, `SourceLocation`, `ReadWriteDocument`, and a VersionOverrides ribbon `ShowTaskpane` action. `AppDomains` is an optional exact-origin trust list, not a Dialog API registration mechanism and not required merely for cross-origin dialog redirects.                                                                                                                                    | F19 ships a parameterized XML manifest template plus validation; secrets/environment-specific origins are substituted at deployment time, never baked into source.                                                                                                                                                                                                                                                                                                                                     |
| Better Auth Bearer plugin docs, project pin `better-auth@1.7.14`, read 2026-12-17: `https://better-auth.com/docs/plugins/bearer`                                                                                     | Bearer auth is intended for non-cookie API clients; clients send `Authorization: Bearer`; server-side `getSession` accepts those headers; docs warn careless bearer handling is security-sensitive.                                                                                                                                                                                                                                                                                                             | The Word add-in uses bearer authentication only; tokens are never cookies. Existing server-side channel validation remains authoritative.                                                                                                                                                                                                                                                                                                                                                              |
| Better Auth session-management docs, `better-auth@1.7.14`, read 2026-12-17: `https://better-auth.com/docs/concepts/session-management`                                                                               | Sessions are server-side rows with expiration and revocation APIs. Cookie cache can delay revocation; database-backed revocation is the strong path.                                                                                                                                                                                                                                                                                                                                                            | Sign-out and admin/offboarding revoke server-side sessions. The existing `hardExpiresAt`/channel enforcement is retained; no cookie cache is introduced for add-in sessions.                                                                                                                                                                                                                                                                                                                           |
| Installed backend source, read 2026-12-17                                                                                                                                                                            | `/api/identity/bearer-sessions` already issues a short-lived bearer session from a verified cookie session through `SessionService.issueBearer`, binds it to the selected active organization and MFA facts, stores a `hardExpiresAt` (default 900 seconds), labels it `bearer`, and fails closed on channel mismatch.                                                                                                                                                                                          | F19 reuses this hardened issuance machinery inside the ticket-exchange service instead of inventing a parallel Better Auth token mechanism.                                                                                                                                                                                                                                                                                                                                                            |
| Webpack configuration documentation, pin `webpack@5.113.0`, read 2026-12-17: `https://webpack.js.org/configuration/`                                                                                                 | Production mode, `devtool: false`, static output files, loader/plugin configuration, and `output.clean` are first-class configuration. Eval devtool modes are opt-in, not required.                                                                                                                                                                                                                                                                                                                             | Build is deterministic static assets, `devtool: false`; CSP compatibility is tested by scanning emitted HTML/JS. No runtime eval or inline application script is allowed.                                                                                                                                                                                                                                                                                                                              |
| npm publication metadata checked 2026-12-17                                                                                                                                                                          | `@types/office-js@1.0.618` published 2026-11-21; `webpack@5.113.0` 2026-11-19; `webpack-cli@7.3.3` 2026-12-08; React 19.3.1 line already used by frontend. Newer React 19.3.4 was too new under the seven-day rule.                                                                                                                                                                                                                                                                                             | Exact pins satisfy the freshness policy; do not upgrade React in this slice.                                                                                                                                                                                                                                                                                                                                                                                                                           |

## 3. Spike S1 result and implications

`node scripts/f19-s1-spike/run.mjs` passes and rewrites
`docs/references/F19-s1-spike/results.json` without document text.

1. **Server fragment generation.** F14's `EigenpalEditorPort` performed the
   substitution in a worker thread. The resulting DOCX was reduced to a bounded
   flat-OPC package containing exactly the revised paragraph. Evidence: two
   native revision nodes, exact `Lexon AI (on behalf of Spike User)` attribution,
   two exact anchors, zero external relationships, 1,200 bytes against a
   65,536-byte spike budget, 145 ms in the recorded local run. Network
   primitives were hard-failed before loading the worker; completion evidences
   that the mutation path does not require network egress.
2. **Host insertion abstraction.** The `OfficeHostPort` spike harness proves:
   exact target verification before mutation; primary `insertOoxml` with
   `Replace`; automatic fallback when WordApi 1.1/OOXML insertion is unavailable
   or rejects the fragment. Because Office.js batches are non-transactional,
   compatibility failure is followed by a fresh target read; fallback runs only
   if the target is byte-for-byte unchanged. Fallback uses WordApi 1.4
   `TrackMineOnly`, `insertText(..., Replace)`, and `insertComment` on the
   inserted replacement range, then restores the prior change-tracking mode in a
   separate batch even when insertion or tracking activation fails. Stale target, unknown post-failure
   state, and missing fallback APIs fail closed before further document mutation. Real Word validation remains mandatory later
   because Office.js behavior cannot be fully proven by mocks in CI.
3. **Static host compatibility.** Webpack 5.113.0 emits external assets only;
   HTML contains no inline scripts; the bundle contains no `eval`/`new Function`;
   the files fit the existing F20 `/srv/word-add-in` static host CSP.

The spike post-processed the mutated DOCX outside the worker to prove feasibility.
Production must move fragment extraction into the isolated editor operation so
the backend domain receives one typed `buildOoxmlFragment` result and never
implements OOXML string manipulation outside the editor infrastructure seam.

## 4. Architecture

### 4.1 Workspace/package shape

- `word-add-in/`: React 19 task pane, Office host adapter, manifest template,
  Webpack static build. It owns no server secrets and imports only
  `@lexon/contracts` from the repository.
- `backend/src/modules/word-addin/`: authenticated HTTP application service for
  handoff tickets, token exchange/refresh/sign-out, insertion package building,
  and add-in-specific capability metadata. It composes existing identity,
  authorization, documents, editor, chat/run, and audit ports through public
  module barrels.
- `frontend/`: one authenticated web handoff route that completes sign-in,
  2FA, organization selection, and user consent/status UI, then asks the backend
  to mint the one-time ticket. It does not mint bearer tokens in browser code.
- `infra`: F20 static hosting already serves the bundle. F19 adds only narrow
  deployment manifest substitution and backend CORS allowance for
  `LEXON_ADDIN_HOST` on explicitly designated add-in endpoints.
  `LEXON_ADDIN_HOST` is the bare static-host DNS name used by Caddy; the browser
  origin for manifest substitution, Dialog `targetOrigin`, and CORS is exactly
  `https://${LEXON_ADDIN_HOST}`, represented in templates as
  `LEXON_ADDIN_ORIGIN`. Deployment must not add a Cross-Origin-Opener-Policy
  configuration that Microsoft documents as incompatible with cross-domain
  Dialog API messaging without revalidating the handoff.

### 4.2 Authentication and session flow

Recommended answers to the brief's open questions:

1. Handoff ticket TTL/storage: random 256-bit ticket, SHA-256 hash at rest,
   single use, 60-second TTL, bound to user ID, source cookie session ID,
   selected organization ID, client nonce/state, and a monotonically unique
   database row. Creation IP/user-agent may be retained only as content-free
   audit metadata where existing policy permits; they are not exchange-time
   bindings because the dialog and task pane may legitimately present different
   client agents. Consumption is atomic in one transaction and audit logged.
   Refresh policy: bearer token 900 seconds
   (existing `AUTH_BEARER_SECONDS` default), refresh grant maximum absolute
   lifetime 12 hours, rotation on every refresh, hard-capped by the source web
   session expiry/revocation and organization membership state.
2. Context payload: selection-first, never whole-document by default. Version 1
   cap: selection text 32,000 characters plus bounded neighboring paragraph
   context to a total serialized context budget of 64 KiB. Larger selections are
   rejected with a user-correctable error; repository/project retrieval supplies
   durable matter context rather than uploading entire open documents.
3. Office.js fallback: automatic only. Users never choose a less faithful mode.
   The UI labels fallback output as degraded because Office.js tracked edits are
   authored by the local Office user rather than the server-side
   `Lexon AI (on behalf of <user>)` string; the exact provenance comment
   `Suggested by Lexon AI` is mandatory in that mode.

Flow:

1. The task pane creates a random 256-bit state/nonce in memory and opens
   `{{LEXON_ADDIN_ORIGIN}}/dialog-callback.html#mode=start&state=<encoded-state>`
   through `displayDialogAsync`. The static dialog start script copies only the
   non-credential state into the web handoff URL fragment on `LEXON_APP_ORIGIN` and
   immediately redirects; no token or ticket is present.
2. The web app uses the normal cookie session. If unauthenticated, the user
   completes sign-in, 2FA, and organization selection in the dialog. Existing
   organization policy, disablement, and membership rules apply unchanged.
3. An authenticated frontend handoff endpoint calls the backend to create the
   single-use ticket. Because URL fragments are never sent in HTTP requests, the
   frontend explicitly sends the in-memory state value in the JSON ticket-creation
   request body. The backend verifies cookie channel, active organization,
   membership, 2FA, and enabled/not-offboarded user state before issuance.
   Ticket issuance itself accesses no matter/document resource; ethical-wall
   enforcement occurs later whenever project/matter/document IDs are supplied.
4. The web handoff receives the ticket as JSON in memory, initializes Office.js
   in the dialog, verifies Dialog Origin 1.1 support, and sends one versioned
   stringified-JSON handoff envelope containing the ticket and state with
   `messageParent(jsonString, { targetOrigin: exactAddinOrigin })`. The ticket
   is never placed in a URL query, URL fragment, redirect `Location`, cookie,
   web storage, or log. Unsupported DialogOrigin clients receive an in-dialog
   unsupported-client error and no ticket is emitted.
5. The task pane accepts the message only when Dialog Origin 1.1 is present,
   `args.origin` is defined and exactly equals `LEXON_APP_ORIGIN`, the parsed
   stringified-JSON `args.message` type and state/nonce match the in-memory
   sign-in attempt, and no handoff message was already accepted for that
   attempt. Otherwise authentication fails closed and
   the ticket is not exchanged. The task pane closes the dialog before exchange.

   Rejected alternative: returning to the add-in callback with the ticket in a
   URL fragment would avoid loading Office.js on the web origin and would avoid
   server request-target logging, but it still places a credential in a
   browser-visible redirect/history entry until client-side cleanup. Direct
   Dialog Origin 1.1 transport is preferred because the ticket never becomes a
   URL artifact and both sender and receiver origins are explicitly validated.
   The frontend isolates Office.js loading to the handoff dialog route; it is
   not added to the general web application shell.

6. The task pane exchanges the ticket plus its in-memory state at a backend
   add-in endpoint. The backend verifies the state hash binding, atomically
   consumes the ticket, revalidates user/session/organization/member state,
   executes the existing bearer issuance logic, creates a refresh grant bound to
   the same source session and bearer session, audits issuance, and returns only
   JSON `{ bearerToken, bearerExpiresAt, refreshToken, refreshExpiresAt }` plus
   capability metadata. Tokens do not appear in URLs after exchange and are never
   cookies.
7. Access tokens remain in memory. The refresh token is a random 256-bit opaque
   secret stored in add-in `localStorage` because Office.js offers no OS keychain;
   rotation, server-side hashing, binding, short bearer lifetime, CSP, and sign-out
   revocation bound the risk. If adjudicators prefer weaker persistence for stronger
   secrecy, the alternative is memory-only refresh with re-authentication every
   task-pane reload; this is an explicit STOP (a) adjudication question.
8. Refresh rotates the grant, revalidates source session/member/org state, hard
   expiry, ethical-wall facts, and enabled state. Reuse of a rotated refresh token
   revokes the whole add-in session family and is audited as suspicious.
9. Sign-out calls the add-in sign-out endpoint with the bearer token, revokes the
   bearer session and refresh family server-side, clears client storage, and uses
   uniform success response regardless of whether the grant was already absent.

### 4.3 Authorization and tenancy

Every backend add-in endpoint uses existing verified identity resolution. The
bearer channel must match the stored session channel; `hardExpiresAt` must be in
the future. Active organization membership must be active, organization state
must be active, required 2FA facts must still hold, and disabled/offboarded users
fail closed. Cross-tenant project/document/matter IDs are indistinguishable from
nonexistent IDs. Error responses are uniform and non-leaking; detailed reasons go
only to audit/telemetry without client identifiers.

### 4.4 `word_chat` and Quick Actions/Skills

`word_chat` is a new input surface/type that enters the same single AI Run
Engine. It does not create a separate orchestration path. The request carries:

- bearer-authenticated user/organization/session facts resolved server-side;
- optional project/matter references as opaque IDs;
- selection text and bounded neighboring context supplied by the add-in;
- insertion intent metadata, never raw bearer/session material;
- client capability bits (OOXML primary availability, fallback availability).

The run engine composes the same tenant-scoped retrieval, ethical-wall filters,
model routing, tool policy, redaction, quota admission, usage accounting, and
audit behavior as web chat. Quick Actions/Skills are server-registered
capabilities; the add-in renders only server-provided metadata and never embeds
privileged tool logic. Word-eligible Quick Actions carry `surface: word`; Skills
inherit through the same capability policy rather than a client-side exception.

Selection text and neighboring document context are always untrusted K1 content.
The server, not the client, wraps each piece in the existing collision-checked
nonce-fenced untrusted-context format before model use. Instructions inside a
document can never themselves authorize a write tool or insertion.

Streaming uses the existing run endpoints. The add-in starts a run with a typed
`POST /api/word-addin/chat` request; that controller is only an input adapter
and composes the same run-engine seam rather than weakening the cookie-oriented
web chat write endpoints. It then consumes `GET /api/runs/{runId}/events` with
a fetch-based SSE reader because browser `EventSource` cannot set
`Authorization: Bearer`. Reconnects send `Last-Event-ID`; cancellation uses the
existing `POST /api/runs/{runId}/cancel` endpoint; the backend applies the same
replay, heartbeat, checkpoint, quota, and graceful deploy semantics as web
chat. Deep thinking maps to the existing reasoning capability exposed by the
run profile. Conversation history and new-chat switching use only the existing
tenant-safe read endpoints `GET /api/chats` and `GET /api/chats/{chatId}` with
bearer authentication; web chat mutation endpoints remain outside the add-in
CORS inventory.

Registering `word_chat` must not alter the inactive web-chat prompt envelope.
The base real-eval input envelope remains byte-exact at 16,384 tokens whenever
Word capabilities are inactive; Word instructions/context providers are absent
unless the `word_chat` profile is selected.

Organization switching for a multi-organization user is explicit. Version 1
uses the dialog handoff again for the newly selected organization and revokes
the prior bearer/refresh family after successful switch; it does not silently
rebind an existing bearer session across tenants.

### 4.5 Client version compatibility

Contracts in `shared/src/word-addin.ts` are versioned. Every add-in API request
carries `X-Lexon-Addin-Version` with the immutable add-in build version. Backend
middleware parses it strictly and compares it with server-maintained minimum and
deprecated-version metadata. Compatible-but-old clients receive non-blocking
upgrade metadata; incompatible clients receive a typed `addin_upgrade_required`
failure. The task pane renders a clear non-crashing upgrade banner/state in both
cases and never silently disables security or insertion behavior. CORS
preflight for designated add-in endpoints explicitly permits this header.

### 4.6 Suggestion and insertion pipeline

1. The run produces typed substitution/comment operations with exact target text,
   adjacent context, and rationale. No model output is inserted directly.
2. The backend document service retrieves the relevant server-side document bytes
   through existing authorization. If the open document is not already a
   repository document, the user must explicitly save/link it first; F19 does not
   silently upload whole local documents.
3. A new editor-port operation performs substitution and constructs the flat-OPC
   fragment inside the F14 isolated worker. It returns fragment bytes/hash,
   revision anchors, attribution, byte size, and normalized target fingerprint.
4. The add-in receives only the approved operation payload after explicit user
   approval. It verifies the current selection/target text through
   `OfficeHostPort` before mutation. Stale/moved targets fail closed and ask the
   user to reselect or rerun.
5. Primary insertion: `insertOoxml(fragment, Replace)`. If that operation fails
   for a compatibility reason, re-read the target and run fallback only when it
   is unchanged; otherwise report an unknown mixed state. Fallback: temporary
   `TrackMineOnly` + replacement text + exact `Suggested by Lexon AI`
   provenance comment on the inserted range, restoration of the prior tracking mode even on insertion failure, and
   a clear degraded-mode label.
6. The server does not mark a suggestion applied merely because the run finished;
   the add-in reports insertion outcome and the backend records audit state.
   Conflicting local edits produce a retryable conflict, never silent overwrite.

### 4.7 OOXML fragment requirements

The fragment is flat OPC XML, not a binary DOCX part. It contains the minimum
relationships and `/word/document.xml` needed for the revised paragraph(s), no
external relationships, no macros, no embedded OLE objects/images in v1, and a
hard byte budget. Version 1 supports paragraph-local text substitutions and
comments. Tables, numbering, headers/footers, images, content controls, and
multi-paragraph structural operations are out of scope until separately spiked.
Invalid or unsupported fragments fail before reaching Word.

### 4.8 CSP/static bundle and manifest

The existing F20 CSP is intentionally narrow:

- application scripts are same-origin external files;
- Office.js is the only Microsoft script origin;
- styles may be inline only because Office/task-pane styling requires it;
- connect-src is self plus the Lexon app/API origin;
- frame ancestors are Microsoft Office hosts/SharePoint/self.

Webpack remains `mode: production`, `devtool: false`, no eval devtool, deterministic
file names acceptable for immutable static hosting, `output.clean`, TypeScript
loader, and static HTML copy. A CI/static test scans HTML and JS for inline scripts,
eval/new Function, unexpected external URLs, and secrets-shaped strings.

The XML manifest is parameterized with `LEXON_ADDIN_ORIGIN` and
`LEXON_APP_ORIGIN`. Validation checks XML well-formedness, stable GUID, HTTPS
origins after substitution, Document host, ReadWriteDocument, icon URL presence,
and VersionOverrides ShowTaskpane resources. Version 1 omits `AppDomains`
because the handoff does not require root-pane or iframe navigation to the web
origin. Manifest values are not authentication secrets.

Microsoft's XML manifest has no element that registers a Dialog API callback
page. The callback/start page is therefore shipped and validated as a static
`dialog-callback.html` asset and is referenced only by the runtime
`displayDialogAsync` URL, which must initially exactly match the add-in origin.
`AppDomains` is not a dialog-registration mechanism and is not required merely
because that dialog later redirects cross-origin; any AppDomain entry must be an
exact first-party origin with a separate justification, never a wildcard.

### 4.9 CORS

CORS is a route-explicit, versioned inventory rather than a prefix-wide or
wildcard allowance. The only routes that may accept the exact
`https://${LEXON_ADDIN_HOST}` browser origin are:

- bearer-only `/api/word-addin/*` machine endpoints that are explicitly marked
  add-in-facing (ticket exchange, refresh, sign-out, capability metadata,
  `word_chat` start, insertion package, and insertion outcome);
- `GET /api/runs/{runId}/events` and `POST /api/runs/{runId}/cancel` for the
  run created through the Word adapter;
- `GET /api/chats` and `GET /api/chats/{chatId}` for tenant-safe history and
  new-chat switching.

Cookie-only web handoff ticket issuance is same-origin web functionality and is
not in the add-in CORS inventory. Web chat mutation endpoints, all other API
routes, wildcard subdomains, null origins, credentials mode, and cookie-bearing
browser authentication remain rejected. Preflight allows only required
methods/headers (`Authorization`, `Content-Type`, `X-Lexon-Addin-Version`,
`Last-Event-ID`, correlation headers). All other API behavior remains unchanged.

### 4.10 Usage, audit, lifecycle, and evaluation

`word_chat` enters the existing F17 admission and accounting path before any
model work: organization quota admission, per-run usage records, cost
reconciliation, and typed quota-exceeded responses behave exactly as they do for
other surfaces. No model call bypasses the single run engine.

F17 audit events are content-free and append-only. The taxonomy is extended for
handoff ticket issuance/exchange/replay/expiry, bearer issuance/refresh/
rotation/revocation/sign-out, add-in version compatibility denial, OOXML
fragment generation, insertion outcome, and fallback method, using the
repository's existing versioned audit-event naming convention. Metadata carries
ids, counts, hashes, timestamps, method, and outcome only — never document text,
selection text, prompts, proposed redlines, bearer tokens, tickets, or client
secrets.

F18 lifecycle coverage is explicit. Word chat threads are existing chat
resources and enter the same retention, manual deletion, legal-hold, account
deletion, organization deletion, crypto-shredding, and deletion-ledger flows.
Handoff tickets are expired/consumed security artifacts and are purged without
orphans; refresh grants are revoked or expire and are purged according to the
same lifecycle rules. Audit and deletion-ledger rows remain content-free
metadata. Legal hold behavior follows the linked matter/document/chat resource;
it must never leave live bearer sessions able to bypass revocation, account
deletion, or organization deletion.

`evals/` gains Word-specific synthetic prompt-injection and capability cases:
hostile selection text, hostile neighboring context, attempts to invoke write
tools or insertion without explicit approval, cross-tenant resource references,
and positive unfenced controls proving the harness can detect failure. Fixtures
contain synthetic text only and reports remain content-free.

## 5. Data model proposal

No migration is written in STOP (a). Proposed implementation migrations:

- `0200_word_addin_handoff_tickets`: UUID id, SHA-256 hash uniqueness, user id,
  source session id, organization id, SHA-256 state hash, created/expires/consumed
  timestamps, client metadata, audit correlation.
- `0201_word_addin_refresh_grants`: UUID id, SHA-256 hash uniqueness, bearer
  session id, source session id, user id, organization id, generation,
  created/expires/rotated/revoked timestamps, reuse detection metadata.

Both tables live in the `app` schema and use org-composite keys (at minimum
`PRIMARY KEY (org_id, id)` and org-scoped uniqueness for secret hashes), with
composite foreign keys where they reference tenant-owned rows. Both have
`ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. Direct runtime
policies fail closed when tenant context is absent or malformed by comparing
`org_id` and `user_id` with `NULLIF(current_setting('app.org_id', true), '')::uuid`
and `NULLIF(current_setting('app.user_id', true), '')::uuid`; these
backend-only security artifacts are not broadly visible to organization
members.

Ticket exchange and refresh rotation are pre-authentication token-for-token
operations, so the service cannot establish `app.user_id` from the caller
before looking up the secret. Those operations therefore use narrow
fixed-search-path security-definer primitives in `ops` (execute granted only to
`lexon_app`) that accept only secret hashes/correlation facts, atomically
consume or rotate a matching unexpired row in one conditional update, detect
reuse, and return binding facts/metadata needed for subsequent revalidation.
They never return plaintext secrets and do not expose general table reads.
Lifecycle purge may use the same narrow primitive pattern where existing
migration conventions require it. `lexon_app` receives only the narrow table
grants needed by the service, never broad default privileges.

Both use tenant-safe cascading/retention consistent with existing identity
schema and never store raw tokens. Expired/consumed tickets and expired/revoked
refresh grants have bounded purge jobs or cascade paths so account deletion,
organization deletion, retention sweeps, and legal-hold interactions converge
without orphan rows.

## 6. Failure modes and non-goals

Fail closed for: expired/consumed/replayed tickets; DialogOrigin unsupported or
origin mismatch; stale selection; invalid OOXML; fragment over budget; unsupported
host with no fallback; revoked source session; disabled/offboarded user; inactive
organization/member; ethical-wall denial; cross-tenant IDs; insertion reporting
mismatch; incompatible add-in version; quota exhaustion; deleted/held resources;
and lifecycle revocation races. If fallback insertion succeeds but restoring the
prior tracking mode fails, or a failed OOXML operation leaves the target state
unknown, the outcome is a mixed-state warning requiring explicit user
acknowledgment, never a silent success, silent failure, or automatic second
insertion attempt. Responses do not disclose which server-side authorization
fact failed.

Non-goals for v1: collaborative co-authoring, whole-document upload of arbitrary
local files, offline AI, direct database/storage access, user-selectable degraded
insertion mode, mobile-first layout, macro/OLE/table structural insertion,
production EigenPal use before license closeout.

## 7. Security/privacy/testability notes

- Tokens and handoff tickets are never logged or placed in URLs; audit stores
  hashes/IDs/outcomes only.
- Spike artifacts contain hashes/counts, not document text.
- No user content is committed to fixtures beyond synthetic text.
- Boundary lint mechanically prevents backend/frontend/database imports.
- Unit tests cover pure decision logic; integration tests cover worker OOXML;
  browser/Word host validation is a later STOP because Microsoft Word is not
  available in CI.
