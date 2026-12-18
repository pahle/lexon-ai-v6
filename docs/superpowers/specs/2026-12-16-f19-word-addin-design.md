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

| Source, version/date read                                                                                                                                                                                                                                                                                                                          | Verified fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Design consequence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Microsoft Learn, `Word.Range.insertOoxml`, WordApi 1.1, read 2026-12-17: `https://learn.microsoft.com/en-us/javascript/api/word/word.range`                                                                                                                                                                                                        | `insertOoxml(ooxml, insertLocation)` exists on ranges/bodies/paragraphs/content controls and accepts Replace/Start/End/Before/After.                                                                                                                                                                                                                                                                                                                                                                            | Primary insertion path sends a flat-OPC OOXML string and uses `Replace` only after target verification.                                                                                                                                                                                                                                                                                                                                                                                                |
| Microsoft Learn, manage tracked changes in Word, WordApi 1.4, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/word/manage-tracked-changes`                                                                                                                                                                                  | `Document.changeTrackingMode` supports Off/TrackAll/TrackMineOnly in WordApi 1.4.                                                                                                                                                                                                                                                                                                                                                                                                                               | Fallback enables `TrackMineOnly` only for the insertion operation and restores the document's prior mode afterward.                                                                                                                                                                                                                                                                                                                                                                                    |
| Microsoft Learn, `Word.Range.insertComment`, WordApi 1.4, read 2026-12-17: `https://learn.microsoft.com/en-us/javascript/api/word/word.range`                                                                                                                                                                                                      | `insertComment` is available in WordApi 1.4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Fallback always attaches the exact provenance comment `Suggested by Lexon AI` to the inserted replacement range.                                                                                                                                                                                                                                                                                                                                                                                       |
| Microsoft Learn, Dialog API `displayDialogAsync`/`messageParent`, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins`                                                                                                                                                                     | HTTPS is mandatory. The dialog starts on the add-in domain and may redirect cross-domain. `messageParent` accepts a string payload (stringified JSON is supported) and crosses domains only when Dialog Origin 1.1 is supported; cross-origin delivery requires the exact target origin and parent event args expose `message` plus `origin` only on supporting clients. Microsoft also warns that a cross-domain dialog/parent pair can be blocked when Cross-Origin-Opener-Policy is configured incompatibly. | Auth starts on static add-in HTML and redirects to the Lexon web sign-in handoff. The authenticated web handoff sends the ticket directly with cross-domain `messageParent` using the exact add-in `targetOrigin`, and the pane accepts it only when the sender `origin` exactly matches the configured web origin. The ticket never travels in a URL query, fragment, redirect, or stored browser state. Unsupported DialogOrigin clients fail closed rather than accepting unauthenticated messages. |
| RFC 9110 HTTP Semantics, STD 97, read 2026-12-17: `https://httpwg.org/specs/rfc9110.html`                                                                                                                                                                                                                                                          | URI fragments are not part of HTTP request targets, and redirect handling has standardized fragment inheritance behavior when `Location` has no fragment.                                                                                                                                                                                                                                                                                                                                                       | Only the non-credential handoff state is carried in a URL fragment so it is not sent in HTTP request targets. The one-time ticket is never carried in any URL component; direct `messageParent` transport is required instead.                                                                                                                                                                                                                                                                         |
| Microsoft Learn, Office application-specific API error handling and `OfficeExtension.Error`, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/testing/application-specific-api-error-handling`                                                                                                                               | `context.sync()` batches are asynchronous and not transactional: commands before a failing command may already have been applied, while later commands do not execute.                                                                                                                                                                                                                                                                                                                                          | Mutation batches are minimized and isolated. After an `insertOoxml` compatibility failure, the target is re-read; fallback runs only when it is byte-for-byte unchanged. Tracking-mode changes and restoration are separate batches, and restoration is attempted even when fallback insertion or tracking-mode activation fails. Mixed/unknown states never silently fall back.                                                                                                                       |
| Microsoft Learn, Office Add-in XML manifest task-pane examples/version overrides and AppDomains behavior, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/xml-manifest-overview` and `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/add-in-manifests`                                                | Manifest needs stable GUID `Id`, version, provider, locale, display/description/icon/support URLs, Word `Document` host, `SourceLocation`, `ReadWriteDocument`, and a VersionOverrides ribbon `ShowTaskpane` action. `AppDomains` is an optional exact-origin trust list, not a Dialog API registration mechanism and not required merely for cross-origin dialog redirects.                                                                                                                                    | F19 ships a parameterized XML manifest template plus validation; secrets/environment-specific origins are substituted at deployment time, never baked into source.                                                                                                                                                                                                                                                                                                                                     |
| Microsoft Learn, Office Add-in browser/webview runtimes and legacy-webview guidance, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/concepts/browsers-used-by-office-web-add-ins` and `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/support-ie-11`                                                         | Current desktop/mobile hosts use WebView2, WKWebView, Chrome, or the user's modern browser, but some older volume-licensed perpetual combinations still use Trident/EdgeHTML; Microsoft recommends at least a graceful failure there.                                                                                                                                                                                                                                                                           | Version 1 supports modern browser runtimes only. Legacy Trident/EdgeHTML and hosts missing required streaming/crypto primitives receive an explicit unsupported-host state before authentication or mutation rather than a partially broken session.                                                                                                                                                                                                                                                   |
| Microsoft Learn, `OfficeExtension.TrackedObjects`, `Word.Range.track`, and `Word.run` object overloads, read 2026-12-17: `https://learn.microsoft.com/en-us/javascript/api/office/officeextension.trackedobjects`, `https://learn.microsoft.com/en-us/javascript/api/word/word.range`, and `https://learn.microsoft.com/en-us/javascript/api/word` | Tracked Word proxy objects can be retained outside the original `.run` batch, automatically adjust to surrounding document changes, must be released when no longer needed, and `Word.run` can resume from an existing object/context. Word search input is separately documented as limited to 255 characters.                                                                                                                                                                                                 | Production target resolution reuses the original tracked selection/range instead of treating the current selection as authority or searching the whole document. Loss of the tracked handle fails closed and requires reselection/rerun; the 255-character search limit is not part of the primary trust path.                                                                                                                                                                                         |
| Microsoft Learn, Office Add-in runtimes and persisted browser storage, read 2026-12-17: `https://learn.microsoft.com/en-us/office/dev/add-ins/testing/runtimes` and `https://learn.microsoft.com/en-us/office/dev/add-ins/develop/persisting-add-in-state-and-settings`                                                                            | Browser runtimes support web storage; separate add-in runtime processes are treated as separate sessions, so `sessionStorage` is not shared between them, while profile-level browser storage can persist across add-in instances and can be cleared.                                                                                                                                                                                                                                                           | A rotating refresh grant must not be shared through profile-level `localStorage` across concurrent task panes. The proposed default is per-instance `sessionStorage` with memory-only degradation when unavailable; independent instances receive independent session families.                                                                                                                                                                                                                        |
| Better Auth Bearer plugin docs, project pin `better-auth@1.7.14`, read 2026-12-17: `https://better-auth.com/docs/plugins/bearer`                                                                                                                                                                                                                   | Bearer auth is intended for non-cookie API clients; clients send `Authorization: Bearer`; server-side `getSession` accepts those headers; docs warn careless bearer handling is security-sensitive.                                                                                                                                                                                                                                                                                                             | The Word add-in uses bearer authentication only; tokens are never cookies. Existing server-side channel validation remains authoritative.                                                                                                                                                                                                                                                                                                                                                              |
| Better Auth session-management docs, `better-auth@1.7.14`, read 2026-12-17: `https://better-auth.com/docs/concepts/session-management`                                                                                                                                                                                                             | Sessions are server-side rows with expiration and revocation APIs. Cookie cache can delay revocation; database-backed revocation is the strong path.                                                                                                                                                                                                                                                                                                                                                            | Sign-out and admin/offboarding revoke server-side sessions. The existing `hardExpiresAt`/channel enforcement is retained; no cookie cache is introduced for add-in sessions.                                                                                                                                                                                                                                                                                                                           |
| Installed backend source, read 2026-12-17                                                                                                                                                                                                                                                                                                          | `/api/identity/bearer-sessions` already issues a short-lived bearer session from a verified cookie session through `SessionService.issueBearer`, binds it to the selected active organization and MFA facts, stores a `hardExpiresAt` (default 900 seconds), labels it `bearer`, and fails closed on channel mismatch.                                                                                                                                                                                          | F19 reuses this hardened issuance machinery inside the ticket-exchange service instead of inventing a parallel Better Auth token mechanism.                                                                                                                                                                                                                                                                                                                                                            |
| Webpack configuration documentation, pin `webpack@5.113.0`, read 2026-12-17: `https://webpack.js.org/configuration/`                                                                                                                                                                                                                               | Production mode, `devtool: false`, static output files, loader/plugin configuration, and `output.clean` are first-class configuration. Eval devtool modes are opt-in, not required.                                                                                                                                                                                                                                                                                                                             | Build is deterministic static assets, `devtool: false`; CSP compatibility is tested by scanning emitted HTML/JS. No runtime eval or inline application script is allowed.                                                                                                                                                                                                                                                                                                                              |
| npm publication metadata checked 2026-12-17                                                                                                                                                                                                                                                                                                        | `@types/office-js@1.0.618` published 2026-11-21; `webpack@5.113.0` 2026-11-19; `webpack-cli@7.3.3` 2026-12-08; React 19.3.1 line already used by frontend. Newer React 19.3.4 was too new under the seven-day rule.                                                                                                                                                                                                                                                                                             | Exact pins satisfy the freshness policy; do not upgrade React in this slice.                                                                                                                                                                                                                                                                                                                                                                                                                           |

## 3. Spike S1 result and implications

`node scripts/f19-s1-spike/run.mjs` passes and rewrites
`docs/references/F19-s1-spike/results.json` without document text.

1. **Server fragment generation.** F14's `EigenpalEditorPort` performed the
   substitution in a worker thread. The resulting DOCX was reduced to a bounded
   flat-OPC package containing exactly the revised paragraph. Evidence: two
   native revision nodes, exact `Lexon AI (on behalf of Spike User)` attribution,
   two exact anchors, zero external relationships, and namespace-well-formed
   output whose exact byte count is recorded in `results.json` against a
   65,536-byte spike budget; the exact duration is recorded in `results.json`.
   Network primitives were hard-failed before loading the worker; completion evidences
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
- `infra`: F20 static hosting already serves the bundle. F19 adds narrow
  deployment manifest substitution, a versioned non-secret runtime configuration
  asset, and backend CORS allowance for `LEXON_ADDIN_HOST` on explicitly
  designated add-in endpoints. `LEXON_ADDIN_HOST` is the bare static-host DNS
  name used by Caddy; the browser origin for manifest substitution, Dialog
  `targetOrigin`, and CORS is exactly `https://${LEXON_ADDIN_HOST}`, represented
  in templates as `LEXON_ADDIN_ORIGIN`. Deployment must not add a
  Cross-Origin-Opener-Policy configuration that Microsoft documents as
  incompatible with cross-domain Dialog API messaging without revalidating the
  handoff.

  The add-in derives its own origin from `window.location.origin`; it does not
  trust a client-supplied origin. Deployment renders a no-store/no-cache
  `runtime-config.json` beside the static bundle containing only non-secret
  environment facts required for bootstrap, initially the exact HTTPS Lexon
  web/API origin. The immutable add-in build version remains compiled into the
  client rather than trusted from mutable configuration. The client parses the
  asset with the shared Zod contract before authentication or API use and fails
  closed on unresolved placeholders, non-HTTPS origins, extra URL paths, or
  malformed values. The web handoff uses the backend-supplied exact add-in
  target origin, never an origin supplied by the dialog or task pane.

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
   The issuance response also carries the server-configured exact add-in target
   origin as non-secret bootstrap metadata; client-supplied target origins are
   never trusted for `messageParent`.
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
   secret. The proposed default is `sessionStorage` scoped to the individual
   task-pane browsing context, not shared `localStorage`: Microsoft documents
   browser storage as profile-scoped across add-in instances and separate
   runtimes as separate sessions. Sharing one rotating refresh token through
   `localStorage` would let two concurrently open Word windows race the same
   grant; strict reuse detection would then revoke a legitimate family. Each
   task-pane instance therefore signs in independently and owns an independent
   bearer/refresh family. If a host does not persist `sessionStorage` across a
   reload, the client degrades to memory-only reauthentication rather than
   falling back to shared `localStorage`. The explicit adjudication alternatives
   are memory-only refresh everywhere or shared `localStorage` only if a
   reviewer-approved cross-instance coordination design eliminates rotation
   races without weakening reuse revocation.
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
bearer authentication. Snapshot-bound approval decisions use the existing
channel-safe run operation decision endpoint; cookie-oriented web chat mutation
endpoints remain outside the add-in CORS inventory.

Registering `word_chat` must not alter the inactive web-chat prompt envelope.
The base real-eval input envelope remains byte-exact at 16,384 tokens whenever
Word capabilities are inactive; Word instructions/context providers are absent
unless the `word_chat` profile is selected.

Organization switching for a multi-organization user is explicit. Version 1
uses the dialog handoff again for the newly selected organization and revokes
the prior bearer/refresh family after successful switch; it does not silently
rebind an existing bearer session across tenants.

### 4.5 Host/runtime compatibility

Version 1 supports Office on the web in current browsers and desktop/mobile
Office hosts that use current WebView2, WKWebView, or Chromium-class browser
runtimes. Required runtime capabilities are modern JavaScript, Web Crypto,
`fetch` with streaming response bodies, `ReadableStream`, `AbortController`,
storage APIs, and Dialog Origin 1.1 for the sign-in handoff. WordApi 1.1 is the
minimum for the primary OOXML insertion path; WordApi 1.4 is required only for
the tracked-change/comment fallback. Legacy Trident/EdgeHTML webviews are not
supported.

A small externally loaded compatibility bootstrap runs before privileged
authentication or mutation. It is intentionally separate from the modern React
bundle: a legacy-tolerant script can feature-detect the required runtime
primitives and host requirement sets, render a clear unsupported-host/upgrade
state, and load the modern bundle only when detection passes. A parse-level
failure in the modern bundle therefore cannot become a blank partial session.
Capability detection never silently disables security checks. If neither an
OOXML-capable path nor the WordApi 1.4 fallback is available, chat may still be
available but insertion is honestly disabled and fails closed. The exact
supported-host matrix is validated in real Word during STOP (d).

### 4.6 Client version compatibility

Contracts in `shared/src/word-addin.ts` are versioned. Every add-in API request
carries `X-Lexon-Addin-Version` with the immutable add-in build version. Backend
middleware parses it strictly and compares it with server-maintained minimum and
deprecated-version metadata. Compatible-but-old clients receive non-blocking
upgrade metadata; incompatible clients receive a typed `addin_upgrade_required`
failure. The task pane renders a clear non-crashing upgrade banner/state in both
cases and never silently disables security or insertion behavior. CORS
preflight for designated add-in endpoints explicitly permits this header.

### 4.7 Suggestion and insertion pipeline

1. Word insertion is an approval-required write operation in the `word_chat`
   client tool provider, using the existing F5 run-engine approval mechanism.
   The stored operation snapshot hash binds the user/organization/run, linked
   document/version facts, exact target text, adjacent context, proposed
   substitution/comment operations, target fingerprint, and insertion intent.
   Validation enriches the operation with display-only target scope and edit
   summary metadata. The add-in renders that scope, summary, rationale, expiry,
   and Approve/Reject controls above the composer. Enter alone never approves.
2. The approval decision uses the existing exact
   `POST /api/runs/{runId}/operations/{operationId}/decision` endpoint with the
   bearer token and stored snapshot hash. That endpoint already enforces
   owner-only decisions and applies cookie-origin assertions only to the cookie
   channel, so exposing it to the exact add-in origin does not weaken web chat
   cookie protections. Rejection, expiration, or a changed snapshot means no
   OOXML generation and zero document changes.
3. Approval resumes the run and records approved client-execution intent; the
   run itself does not mutate either the server document or the user's local
   Word document. If the open document is not already a repository document,
   the user must explicitly save/link it first; F19 does not silently upload
   whole local documents.
4. The insertion-package endpoint is not a general OOXML generator and does not
   persist fragment bytes. When the add-in calls it with an operation/run
   reference, the endpoint revalidates the approved snapshot, bearer session,
   user, organization, document/version freshness, target fingerprint, and
   Legal Hold/ethical-wall state; retrieves the server-side document bytes
   through existing authorization; and invokes a new editor-port operation in
   the F14 isolated worker. The worker performs substitution and constructs the
   flat-OPC fragment, returning fragment bytes/hash, revision anchors,
   attribution, byte size, and normalized target fingerprint for that response.
   Only content-free hashes, counts, timing, and outcome metadata are audited.
5. Repeated package retrieval for the same approved operation is idempotent for
   network recovery only while every input and freshness fact is unchanged.
   Regeneration is semantic, not byte-identical: the S1 spike demonstrates that
   native revision `w:date` attributes record actual generation time, so bytes
   and hashes legitimately differ across generations of the same approved
   operation — correct tracked-revision semantics, not instability. Correctness
   never depends on byte identity: the approved snapshot, exact target text,
   document version freshness, and the impossibility of a second exact-match
   insertion are the guards. Per-generation hashes are accurate audit event
   metadata; nothing binds a canonical fragment hash. Conflicting, stale, or
   unapproved references fail uniformly.
6. Version 1 insertion targets exactly one paragraph-local range. When
   selection context is first captured, the add-in resolves the containing
   target paragraph, stores its exact text/fingerprint, and tracks that
   paragraph range with Office.js. Multi-paragraph or structural selections may
   be chat context, but they are not insertion targets in v1; the user must
   narrow the selection or rerun. Approval resumes the tracked object context
   through the `Word.run` object overload, reloads the paragraph text, and
   requires an exact match before mutation. The current selection at approval
   time is never authority, and v1 does not search the whole document or attempt
   character-offset subrange reconstruction as the primary trust path. This
   avoids Word's 255-character search-input limit and handles selection focus
   loss. The tracked object is released after terminal outcome, sign-out, or
   abandonment. If the task pane reloads or the tracked handle is invalidated,
   insertion fails closed and the user must reselect/rerun. The S1 harness
   intentionally proves insertion and fallback mechanics with a simplified
   supplied-target seam; the production tracked-paragraph resolution is
   implemented and tested in the product task.
7. Primary insertion: `insertOoxml(fragment, Replace)`. If that operation fails
   for a compatibility reason, re-read the target and run fallback only when it
   is unchanged; otherwise report an unknown mixed state. Fallback: temporary
   `TrackMineOnly` + replacement text + exact `Suggested by Lexon AI`
   provenance comment on the inserted range, restoration of the prior tracking mode even on insertion failure, and
   a clear degraded-mode label.
8. The server does not mark a suggestion applied merely because the run finished;
   the add-in reports insertion outcome through a bearer endpoint bound to the
   same approved operation and session. The outcome endpoint is idempotent for
   byte-identical retry reports and rejects conflicting outcomes. Conflicting
   local edits produce a retryable conflict, never silent overwrite.

### 4.8 OOXML fragment requirements

The fragment is flat OPC XML, not a binary DOCX part. It contains the minimum
relationships and `/word/document.xml` needed for the revised paragraph(s), no
external relationships, no macros, no embedded OLE objects/images in v1, and a
hard byte budget of 65,536 bytes for version 1. Version 1 supports
paragraph-local text substitutions and comments. Tables, numbering,
headers/footers, images, content controls, and multi-paragraph structural
operations are out of scope until separately spiked. Every executable target in
v1 is exactly one tracked paragraph; smaller arbitrary subranges and
multi-paragraph replacements are rejected rather than approximated. Invalid or
unsupported fragments fail before reaching Word. Every fragment must be namespace-well-formed
XML: namespace prefixes used by extracted document content (for example the
`w14` paragraph identity attributes EigenPal emits) must be declared in the
fragment, and validation must parse the fragment rather than trusting string
assembly. Worker execution remains bounded by the
editor-port timeout; the spike-scale integration proof must stay below five
seconds while production latency is observed through content-free metrics.

### 4.9 CSP/static bundle and manifest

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

### 4.10 CORS

CORS is a route-explicit, versioned inventory rather than a prefix-wide or
wildcard allowance. The only routes that may accept the exact
`https://${LEXON_ADDIN_HOST}` browser origin are:

- bearer-only `/api/word-addin/*` machine endpoints that are explicitly marked
  add-in-facing (ticket exchange, refresh, sign-out, capability metadata,
  `word_chat` start, insertion package, and insertion outcome);
- `GET /api/runs/{runId}/events`, `POST /api/runs/{runId}/cancel`, and
  `POST /api/runs/{runId}/operations/{operationId}/decision` for the run
  created through the Word adapter, including snapshot-bound insertion
  approval;
- `GET /api/chats` and `GET /api/chats/{chatId}` for tenant-safe history and
  new-chat switching.

Cookie-only web handoff ticket issuance is same-origin web functionality and is
not in the add-in CORS inventory. Web chat mutation endpoints, all other API
routes, wildcard subdomains, null origins, credentials mode, and cookie-bearing
browser authentication remain rejected. Preflight allows only required
methods/headers (`Authorization`, `Content-Type`, `X-Lexon-Addin-Version`,
`Last-Event-ID`, correlation headers). All other API behavior remains unchanged.

### 4.11 Usage, audit, lifecycle, and evaluation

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
Word-issued bearer sessions are existing `auth.session` rows and must be proven
inside the same session revocation, account deletion, organization deletion,
and offboarding convergence paths rather than treated as a parallel credential
store. Handoff tickets are expired/consumed security artifacts and are purged
without orphans; refresh grants are revoked or expire and are purged according
to the same lifecycle rules. Audit and deletion-ledger rows remain content-free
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
host with no fallback; legacy/unsupported browser runtime; missing streaming or
crypto primitives; lost/invalid tracked target handle; revoked source session;
disabled/offboarded user; inactive organization/member; ethical-wall denial;
cross-tenant IDs; insertion reporting mismatch; conflicting insertion outcome;
incompatible add-in version; quota exhaustion; deleted/held resources;
unapproved or snapshot-mismatched insertion package requests; refresh rotation
races across add-in instances; and lifecycle revocation races. If fallback insertion succeeds but restoring the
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
