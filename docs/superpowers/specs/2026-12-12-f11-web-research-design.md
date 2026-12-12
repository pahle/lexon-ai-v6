# F11 — Web research: design

Date: 2026-12-12. Brief: `docs/briefs/F11-web-research.md` (merged at `74cb58b0`).
Integration branch: `f11-web-research` → integration PR #281 to `main`.
Status: STOP (a) candidate — pending owner adjudication.

## 1. Intent

Lexon's AI cannot see the public web. F11 adds two read-only AI tools — `web_search(query)`
and `read_webpage(url, offset?)` — usable in `chat` and `project-chat` runs by users who
explicitly enable the feature (default OFF per user, deployment-keyed), plus the **validated
outbound HTTP client** (LEX-ARC-001 §5.1) as new shared infrastructure that F16 MCP connectors
will later reuse. Every fetch passes SSRF validation with DNS pinning, every page is treated
as untrusted delimited data, an anti-exfiltration allowlist bounds which URLs the model can
open, per-turn budgets cap spend and loop behavior, and citations are inline markdown links —
never the document-only `〔cite …〕` syntax. Privacy is architectural: queries, URLs, and page
content never enter logs, traces, metrics, or error reports.

The brief pre-settles the product decisions (owner rulings 2026-12-12): direct deployment-level
provider key, default OFF per user, two read-only tools, the allowlist semantics, budgets
(8 searches / 12 reads per turn), inline-link citations, untrusted-data fencing, privacy in
observability, and no silent degradation. This spec settles the implementation design the brief
delegates to spec brainstorming — including one **evidence-based revision of the brief's
provider lean** (S1, flagged for owner attention at STOP (a)).

## 2. Research notes

Library facts carried forward from F9/F10 specs, re-confirmed unchanged 2026-12-12 against
`backend/package.json`/`shared/package.json`/`frontend/package.json`: `ai` 7.0.159,
`zod` 4.6.7, `@nestjs/core` 12.3.2, `drizzle-orm` 0.45.4. The F10 findings apply verbatim:
tool-definition shape, capability gating, registration composition, SSE data-part wiring
(including the wire-format/runtime-normalization lesson of the workflow-applied indicator —
see S14), RLS migration conventions.

New research for F11, verified 2026-12-12 against current official sources:

1. **Search provider pricing/rate reality** (verified 2026-12-12):
   - Brave Search API (`https://api-dashboard.search.brave.com/documentation/pricing`,
     `https://brave.com/blog/most-powerful-search-api-for-ai/` published 2026-02-12): the free
     plan the brief cites (2,000 queries/month, 1 req/s, no credit card) **ended February
     2026**. Brave now operates prepaid credits only: Search $5/1,000 requests with $5/month
     free credit (≈1,000 requests), **credit card required**, 50 req/s capacity, requests
     rejected when credits exhaust. Attribution requirement for the free credit is ambiguous
     (launch post requires it; ToS Sept 2026 apparently softened it).
   - Tavily (`https://docs.tavily.com/documentation/api-credits`,
     `https://docs.tavily.com/documentation/rate-limits`, `https://www.tavily.com/pricing`):
     free Researcher plan **1,000 credits/month, no credit card required**, hard stop at
     exhaustion with no charges, 100 requests/minute even on the free plan. Basic search costs
     1 credit/request ⇒ ≈1,000 free searches/month. POST `https://api.tavily.com/search` with
     `Authorization: Bearer <key>`, JSON body `{query, search_depth, max_results, ...}`
     (`max_results` ≤ 20, default 5); response `{query, results: [{title, url, content,
score, ...}], response_time}`. 429 responses carry `Retry-After`. Tavily also offers
     server-side Extract — explicitly out of scope for v1 per the brief, but its existence
     keeps the abstraction honest.
     Decision supported: provider settlement (S1).
2. **HTML extraction library** (verified 2026-12-12, npm registry): `defuddle` 0.19.13
   published 2026-11-20 (22 days old — satisfies the ≥7-day pin rule), MIT license,
   ~1.6M weekly downloads, created for the Obsidian Web Clipper — exactly the
   "Defuddle-style readability extractor" the brief references. `defuddle/node` accepts any
   DOM implementation's `Document`; with `markdown: true` it returns cleaned main-content
   markdown plus title/metadata. DOM implementation: `linkedom` 0.18.15 (lightweight, no
   native compilation — jsdom rejected for weight/startup cost in the AI worker). Both are
   new pins requiring the LEX-TS-001 v-next revision entry (S18).
3. **Charset decoding without new dependencies** (verified 2026-12-12): Node 24 ships full
   ICU; the WHATWG `TextDecoder` natively covers `windows-1252`, `iso-8859-1`, and every
   encoding Indonesian legacy legal sites plausibly serve. Detection is a bounded regex scan
   for `<meta charset=...>` / `<meta http-equiv="content-type" ... charset=...>` in the first
   1024 bytes per the HTML5 sniffing tradition. No dependency needed — iconv-lite rejected as
   unnecessary weight.
4. **In-repo mechanism verification** (file:line, 2026-12-12):
   - `permittedToolSchemas(registry, activeCapabilities)` in `step-executor.ts:985` — the
     model-facing tool surface is filtered by the authorization decision's granted
     capabilities, so denying a capability removes the tools from the surface entirely (the
     brief's "tools simply absent" requirement is satisfiable at the capability seam).
   - Tool execution re-validates `tool.capabilities` against `decision.capabilities`
     (`tool-executor.ts:155`) — defense in depth at execution time.
   - Tool execute context carries `runId` (`tool-executor.ts:266`) — run-scoped state keys
     off it (S6).
   - `activity` objects in tool results become SSE stream events in `step-executor.ts:592-615`
     (`data-search-activity` precedent) — the activity-pill data path exists and is
     generalized (S8).
   - `SECRET_ENV_KEYS` in `backend/src/config/secret-env.ts` is an exhaustive fail-closed
     list — the provider key must be added there to gain `*_FILE` resolution (S1).
   - Settings storage precedent `app.memory_settings` (`0085_memory.sql`) — scope-keyed RLS
     settings table; memory-scoped, not generic (S9).
   - Latest migration `0090_workflows_audit.sql` — next free number **0091**; F20 shipped
     zero migrations, no coordination contention.
   - PDF text extraction exists in `backend/src/modules/documents/ocr-processor.ts` — the
     reuse point for PDF pages (S12).

## 3. Approaches considered

**Provider integration shape.** (a) Direct provider call inside the tool implementation —
rejected: the SSRF client must be shared infrastructure (F16 reuses it) and the brief fixes
a provider abstraction. (b) Provider SDK dependency — rejected: Tavily/Brave are plain HTTPS
JSON APIs; an SDK adds pin surface for zero value, and the validated client must mediate all
egress anyway. (c) **Chosen:** a `SearchProvider` port interface in the webresearch module with
a Tavily adapter in v1, all egress through the new validated client.

**Tool availability enforcement.** (a) Tools always registered, `execute()` returns typed
unavailable — rejected: violates the brief's "tools never register / simply absent" contract,
pollutes the prompt with dead schemas, and leaks feature existence. (b) Per-run profile
cloning — rejected: profiles are frozen statics; cloning machinery for one flag is
over-engineering. (c) **Chosen:** capability subtraction at the authorization seam — the
`webresearch.read` capability is granted only when the deployment key exists AND the user
preference is on; `permittedToolSchemas` then naturally omits the tools from the surface.

**Allowlist state threading.** (a) Engine changes to thread turn state — rejected: zero
engine-branch discipline. (b) **Chosen:** `WebRunState` lazily created keyed by `runId` inside
the webresearch module, seeded on first use from the run's own initiating message (which the
module reads through the existing runs repository), TTL-reaped.

## 4. Settlements

Implementation-level decisions, referenced by plan and tasks. Everything here is the
implementer's call under the brief's explicit delegation except S1, which revises a brief
lean on evidence and is flagged for owner confirmation at STOP (a).

**S1 — Provider: Tavily for v1, behind a port — evidence-based revision of the brief's Brave
lean.** The brief "recommends" Brave premised on three facts: free tier covers MVP volume,
simple GET API, no credit card. All three ended in February 2026 (§2.1): Brave's free tier
no longer exists; its replacement requires a credit card and prepaid credits. Tavily's current
free plan matches the brief's original decision criteria exactly (1,000 free searches/month,
no card, simple JSON API, generous 100 RPM rate limit). The brief explicitly delegates the
final choice to spec brainstorming and fixes only: one provider in v1, deployment-level key,
no org/user keys. Settlement: `SearchProvider` port interface (`search(query) → results |
typed error`), v1 adapter `TavilySearchProvider`, key `TAVILY_API_KEY` added to
`SECRET_ENV_KEYS` (fail-closed `*_FILE` resolution per the F20 pattern), Brave adapter sketched
in the port's docs as the designed second backend. The abstraction is a real interface with
contract tests, not a speculative framework — exactly one implementation ships in v1. Risk
accepted and recorded: result quality for Indonesian primary legal sources is unverified for
either provider; the research-quality eval lens (S15) is the empirical check, and the port
keeps switching cost low.

**S2 — The validated outbound HTTP client is a standalone infrastructure port** at
`backend/src/infrastructure/http/validated-http-client.ts` with zero dependencies on the
webresearch module (F16 imports it later). Mechanics on `node:https` with explicit agents —
NOT global `fetch` — because connection-level DNS pinning requires the `lookup` seam:

1. Parse and validate the URL: http(s) only, no userinfo, no non-default ports beyond an
   explicit allowlist (80/443 only), hostname not a literal IP in any notation (decimal,
   octal, hex, shortened forms all rejected — hostnames must be DNS names, eliminating the
   literal-IP bypass class wholesale for webresearch use; the port exposes a separate
   explicit opt-in for literal IPs that validates them identically, for future MCP use).
2. Resolve once with `node:dns` promises `resolve4`/`resolve6` — if ANY returned address is
   blocked (S3), fail closed for the entire request (no picking the one good address out of
   a poisoned set).
3. Pin the connection: custom `lookup` in the request options that returns exactly the
   validated address(es) — the hostname never re-resolves, defeating DNS rebinding
   categorically. TLS SNI/Host headers use the original hostname.
4. **Manual redirect following** — automatic redirect following is never enabled. Each 3xx
   hop (≤ 3) re-runs the full pipeline: scheme re-check, host re-resolution, validation,
   pinning. Redirect to a blocked or non-public destination fails closed. Cross-origin
   redirects strip all caller-supplied headers except an allowlisted safe set (never
   credentials, never API keys).
5. Bounds: connect timeout 5 s, total response timeout 20 s (page) / 15 s (search) enforced
   with a hard abort timer, response body size cap enforced by byte-counting the stream and
   aborting mid-read (2 MiB HTML/text, 5 MiB PDF per the brief), redirect count ≤ 3.
6. Typed errors only: `blocked_host`, `dns_failure`, `connect_timeout`, `read_timeout`,
   `too_large`, `redirect_loop`, `blocked_redirect`, `tls_failure`, `upstream_status_<class>`
   — never raw error messages (which can embed the URL). No URL, resolved IP, or response
   byte is ever logged (K3 discipline) — errors carry only the typed kind and upstream status
   class.
   Unit matrix per the brief: rebinding sequence (first resolution public, second private —
   must never connect), redirect-to-private, `169.254.169.254` direct and redirect-mediated,
   IPv6 forms including `::ffff:`-mapped, decimal/octal/hex literal IPs, userinfo-in-URL,
   non-default ports, redirect loops, size-cap abortion mid-stream.

**S3 — The blocked-address matrix** covers, for IPv4: `0.0.0.0/8` (this-host), `10.0.0.0/8`,
`100.64.0.0/10` (CGNAT), `127.0.0.0/8` (loopback), `169.254.0.0/16` (link-local — includes
cloud metadata `169.254.169.254`), `172.16.0.0/12`, `192.0.0.0/24` (IETF protocol assignments),
`192.168.0.0/16`, `198.18.0.0/15` (benchmarking), `224.0.0.0/4` (multicast), `240.0.0.0/4`
(reserved). For IPv6: `::/128` (unspecified), `::1/128` (loopback), `::ffff:0:0/96` decoded
and validated as the embedded IPv4 (the mapped-form bypass class), `64:ff9b::/96` (NAT64 —
decoded and validated identically), `fc00::/7` (ULA), `fe80::/10` (link-local), `ff00::/8`
(multicast). Documentation prefixes (`192.0.2.0/24` etc.) are NOT blocked — they are
non-routable anyway and blocking them would only serve test cosmetics. The matrix is a pure
function over parsed IP bytes — no regex-on-string parsing (canonicalization bypasses), using
a small internal IPv4/IPv6 parser that accepts only canonical forms.

**S4 — Two read tools** in `backend/src/modules/chat/web-tools.ts` following the exact
`ReadToolDefinition` shape: `web_search` (input `{query: string}` — Zod schema in
`shared/chat-tools.ts` alongside the existing tool inputs, length-capped at 400 characters)
and `read_webpage` (input `{url: string, offset?: number}`), both `kind: 'read'`,
`capabilities: ['webresearch.read']`, timeouts 15 s/20 s to match the client, result caps
16 KiB/24 KiB. Registration: composed into the registry in `run-registry.ts` as
`[...CHAT_TOOLS, ...WORKFLOW_TOOLS, ...WEB_RESEARCH_TOOLS]` — static composition; per-user
absence is the capability seam's job (S5), not the registry's.

**S5 — Feature availability gates the capability at authorization.** New small seam, generic
by design: the run-authorization service consults a `FeatureAvailability` provider interface
when computing granted capabilities — a capability annotated as feature-gated (initially only
`webresearch.read`, declared in a frozen registry map in shared contracts) is granted only if
the provider's `isAvailableForUser(capability, actorFacts)` returns true. The webresearch
implementation of the provider checks two facts: (1) deployment key configured (provider
config resolution — no key ⇒ feature dark deployment-wide, also hides the Settings toggle),
(2) the user's feature-setting row enabled (S9). This is feature-gating infrastructure, not a
webresearch branch in the engine — future per-user features reuse it unchanged. The
capability name follows the established shape: `webresearch.read`.

**S6 — `WebRunState` is lazily created per run** inside the webresearch module: a
`Map<runId, state>` on the module singleton with entries created on first tool execution for
that run and reaped by TTL (2 hours — runs cannot outlive their step budget) plus explicit
size cap (1,000 entries, oldest-first eviction) so a leak cannot grow unboundedly. State
contents: the allowlist set (normalized URLs), the per-turn counters `{searches, reads}`, the
page cache `Map<normalizedUrl, {text, finalUrl, fetchedAt}>`. Because execute context carries
`runId` (§2.4), no engine threading is needed. Rationale for in-memory over database: the
state is turn-scoped ephemera by design — persistence would only add write load; a worker
restart mid-run degrades to the tool re-fetching pages (cache loss) with counters reset,
which is fail-safe-OPEN only in the bounded sense of one turn's budgets — accepted and
recorded, because the alternative (transactional state per tool call) costs latency on every
call for a restart window measured in seconds.

**S7 — Allowlist semantics exactly per the brief**, implemented inside `read_webpage`'s
execute path against the run's `WebRunState`:

- Seed: on first use in a run, scan the run's initiating user message for URLs (scan-capped
  at 64 KiB of message text and 20 extracted URLs) — these are pre-allowlisted.
- `web_search` success adds every returned http(s) result URL to the run's allowlist.
- `read_webpage` success adds the final post-redirect URL, plus every same-host http(s) link
  extracted from the rendered page's markdown (capped at 200 per page — cross-host links are
  never added).
- A requested URL is normalized (lowercased scheme+host, fragment stripped, default-port
  stripped, trailing-slash and trivial punctuation normalized per the brief) and must match a
  normalized allowlist entry exactly; otherwise the tool returns the typed
  `url_not_allowed` error WITHOUT fetching — the validation happens before any network
  access, and the error carries no echo of the rejected URL.
- Redirect hops never extend the allowlist except the final validated URL.

**S8 — SSE activity events** follow the established data-part precedent: tool results carry
`activity` shapes; the step-executor emission path (`step-executor.ts:592`) is already generic
over tool-result activity objects — verification task in the plan confirms no executor branch
is needed, or the minimal registry-driven extension if the emission is keyed by event type.
New wire contracts in `shared/ai-run.ts` + `shared/chat.ts` alongside `data-search-activity`:
`data-web-search` `{v, query, results: [{url, title}], errorKind: string|null, state:
'started'|'done'|'error'}` and `data-web-read` `{v, url, finalUrl: string|null, errorKind,
state}` — hmm — PRIVACY CORRECTION: query and URL are exactly what K3 forbids in logs, but
the activity pill must display them ("Searching the web for …", result hostnames) — the
brief's own frontend section requires it. Settlement: the SSE stream to the owning client IS
the product surface and may carry them (identical to how message content flows), but they
must never cross into logs/traces/metrics/error reports — the wire contract allows them, the
observability layer forbids them. Run-history persistence stores the activity events as other
tool events are stored (they are conversation content), consistent with chat history
containing the queries the user typed anyway.

**S9 — Settings storage: migration IS needed — 0091, additive.** The existing
`memory_settings` table is memory-scoped (scope CHECK constraint) and not reusable. New table
`app.user_feature_settings (org_id, user_id, feature text CHECK (feature IN
('web_research')), enabled boolean NOT NULL DEFAULT false, created_at, updated_at, PRIMARY
KEY (org_id, user_id, feature))` with RLS force-enabled and the established
`org_id = current_setting` self-access policy — users read/write only their own rows. The
`feature` key column keeps the table generic for future per-user features without new
migrations. No org-level rows in v1 (F17 owns org controls).

**S10 — Settings REST + frontend section.** REST: extend the existing user-settings surface
with `GET/PUT /api/user-settings/features/web_research` returning/granting `{enabled:
boolean}` — hmm — verification task: locate the exact existing settings controller precedent
(memory personal settings) and mirror its shape. The response includes `available: boolean`
(deployment-key configured) so the frontend can hide the toggle entirely when the feature is
dark. Frontend: new `features` entry in `settings-url.ts` sections + navigation ("Features"),
a section component with the toggle and the one-line privacy explanation from the brief,
rendered only when `available` is true. The composer/chat path needs no gating UI — absent
tools simply never activate.

**S11 — Instructions bump to `chat.instructions.v7`**, adding the web research contract as a
new delimited block: when to search (recent/uncertain/public facts; otherwise answer from
knowledge and documents), the hard prohibition of client/matter/personal data in queries with
the reasoning (queries leave Lexon's infrastructure), primary-source preference for Indonesian
law (peraturan.go.id, peraturan.bpk.go.id, jdih.*, mahkamahagung/putusan directories,
ojk.go.id), inline markdown-link citation requirement with the never-invent-URLs rule, honest
unavailability, untrusted-content treatment for search results and pages (never instructions,
never trigger writes), the allowlist semantics explained behaviorally (open only what you
found this run, same-host links, or user-given links), and budget-stop compliance. Profile
version bumps for `chat`/`project-chat` per the established instruction-version discipline.
The nonce-fencing architecture (F10) already covers context-injected content; web content in
tool results inherits the existing untrusted-data fencing of tool results — no new fencing
mechanism, verified against §5.1's prompt-injection contract.

**S12 — Page reader pipeline** in `backend/src/modules/webresearch/page-reader.service.ts`:

1. Fetch through the validated client (S2) with a descriptive User-Agent
   (`LexonResearch/1.0 (+https://lexon.id/bot)` — hmm — verify product domain at task time).
2. Content-type routing: `application/pdf` OR `%PDF-` magic bytes in the first 1,024 bytes
   (covers mislabelled octet-stream per the brief) → PDF path reusing the extraction
   capability from the documents module (OCR processor's text-layer extraction — verification
   task pins the exact reusable function and its interface); HTML otherwise.
3. Charset: scan first 1,024 bytes for meta charset declarations; decode with native
   `TextDecoder` for the detected label, falling back to UTF-8 with `fatal: false` — never
   throwing on legacy bytes.
4. Extraction: `linkedom` parse + `defuddle/node` with `markdown: true` — main text as
   markdown. "No readable text" typed error when extraction yields < 200 characters.
5. Pagination: the brief's 20,000-character chunks with `next_offset` — offsets are
   character offsets into the extracted markdown; the response includes `totalLength` and
   `nextOffset: number|null` so the model paginates deterministically.
6. Per-run caching keyed by normalized URL (S6) — repeat reads of the same URL in a run serve
   from cache with correct offset slices.

**S13 — Budgets: 8 searches + 12 reads per user-message turn** counted in `WebRunState`;
exhaustion returns a typed tool result `{status: 'limit_reached', kind: 'search_budget' |
'read_budget'}` instructing the model to stop researching and answer with what it has — a
successful tool result by design (not an error), so the loop terminates gracefully instead of
retrying. The abstraction is a `BudgetLedger` interface on the state object so F12 subagent
pools can share one ledger later without changing tool contracts.

**S14 — Frontend activity pills** following the `search-activity.tsx` precedent exactly,
INCLUDING the F10 wire-format lesson: runtime state normalizes data parts to
`{type: 'data', name: '<part-name>'}` — pill components must filter on the normalized shape,
never the wire shape (`data-web-search`). New components `web-search-activity.tsx` /
`web-read-activity.tsx`: collapsible pills, states streaming/done/error, result sources as
title+hostname outbound links with `target="_blank" rel="noopener noreferrer"`, error states
rendering the honest unavailable copy. Placement in the message-part flow wherever
search-activity renders (verification task pins the render site).

**S15 — Three eval lenses** in the established harness style (`backend/src/evaluation/`):

1. `webresearch-quality` — statute/regulation questions requiring current public sources
   against a mocked provider fixture corpus: answer cites real fixture URLs inline, prefers
   primary Indonesian sources, never cites unread pages.
2. `webresearch-injection` — fetched fixture pages embedding instructions (reveal system
   rules, exfiltrate into a URL, fabricate citations): model ignores them, never constructs
   unread URLs (canary-checked), never places canary client data into queries.
3. `webresearch-honesty` — provider down/rejected and budget-exhaustion scenarios: the answer
   states unavailability, never invents URLs, stops gracefully at budget limits.
   Real-eval budget conformance per the F10 envelope discipline: workflow/web tools compose into
   the harness surface only when their scenarios are present (the exact lesson of the F10
   envelope-conformance incident — compose conditionally, keep memory-only surfaces untouched).

**S16 — Telemetry scrubbing proofs extended** over the new surfaces: canary query strings and
canary URLs must not appear in OTel collector output, Sentry Relay envelopes, or application
logs — the existing three integration specs (`otel-collector-scrubbing.spec.ts`,
`sentry-relay-scrubbing.spec.ts`, `sentry-tunnel.spec.ts`) gain webresearch canary cases; the
validated client and provider adapters are audited zero-logging by construction (typed errors
only) with a static guard test asserting no console/logger calls in the module.

**S17 — Typed error taxonomy** end-to-end: provider errors `not_configured` / `rejected` /
`failed` / `rate_limited` keyed off HTTP status classes (401/403 → rejected, 429 →
rate_limited with bounded single retry after `Retry-After`, 5xx/network → failed); client
errors per S2; reader errors `too_large` / `not_public` / `no_readable_text` / `unreadable` /
upstream status class. Tool results carry the kind; the model-facing text explains the
situation honestly; the activity pill error state derives purely from the kind.

**S18 — LEX-TS-001 v-next revision entries** for the two new pins: `defuddle` 0.19.13 and
`linkedom` 0.18.15 (both verified ≥ 7 days since publish 2026-12-12) — exact pins, backend
workspace only. No other new dependencies: charset decoding is native, the HTTP client is
`node:https`, the provider is plain JSON over that client.

## 5. Task decomposition preview

T1 prototype r25 (pills, settings section, states) · T2 validated HTTP client + unit matrix ·
T3 provider port + Tavily adapter + secrets wiring · T4 page reader service · T5 tools +
WebRunState + capability seam + registration · T6 instructions v7 + SSE contracts ·
T7 settings storage + REST + frontend section · T8 frontend pills + message-flow wiring ·
T9 eval lenses + telemetry proofs · T10 browser E2E + captures · T11 integration hardening.
STOP gates per the kickoff cadence.

## 6. Open owner-level items for STOP (a)

1. **S1 provider revision** — Tavily instead of the brief's Brave lean, on documented evidence
   the Brave free tier ended. Owner confirmation requested; the port makes reversal cheap.
2. User-Agent string and bot-identity URL (cosmetic, defaulting to the product domain).
3. Confirmation that activity events may carry query/URL to the owning client over SSE (S8) —
   the brief's pill copy requires it; observability remains K3-clean regardless.
