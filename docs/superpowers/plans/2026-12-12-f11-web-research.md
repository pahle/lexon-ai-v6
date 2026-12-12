# F11 — Web research: implementation plan

Spec: `docs/superpowers/specs/2026-12-12-f11-web-research-design.md` (S-references below).
Integration branch `f11-web-research`, integration PR #281. Every task: TDD RED-first, own
branch `f11-t<N>-*` branched off `f11-web-research` tip, draft PR into `f11-web-research`,
full local validation (lint/typecheck/format/unit+integration where applicable) before
delivery. Migrations append-only, numbered in merge order (next free: 0091).

## T1 — prototype r25 (STOP-b predecessor; parallel with T2)

Update `docs/design/f4.1-prototype/` to revision 25: chat web-search activity pill states
(streaming "Searching the web for …", done with source list, error/unavailable), page-read
pill states ("Reading …" → "Read …" with final URL), Settings > Features section with the
web research toggle + privacy line, all across desktop/mobile × light/dark. Register every
new state `planned` in `docs/references/F4.1-visual/index.json` **in the same PR**; prototype
validation script green. Visual-only, no frontend implementation. Deliver with interpretation
notes for STOP (b).

## T2 — validated HTTP client (parallel with T1)

`backend/src/infrastructure/http/validated-http-client.ts` per S2/S3: canonical-form IP
parser + blocked matrix (IPv4/IPv6 incl. `::ffff:`-mapped and NAT64-decoded forms),
single-resolution DNS pinning through the `lookup` seam, manual redirect following (≤3,
full re-validation per hop, cross-origin header stripping), connect/read timeouts, mid-stream
size-cap abortion, typed errors only, zero logging. Unit matrix per the spec: rebinding
sequence via mocked dns (first resolution public, second private — never connects),
redirect-to-private, `169.254.169.254` direct + redirect-mediated, IPv6 variants, literal-IP
notations (decimal/octal/hex/shortened), userinfo-in-URL, non-default ports, redirect loops,
mid-stream size abortion. Static guard test: no logger/console imports in the module.
RED-first throughout — the matrix exists to fail before the client exists.

## T3 — provider port + Tavily adapter + secrets (needs T2)

`backend/src/modules/webresearch/search-provider.ts`: `SearchProvider` port interface,
`TavilySearchProvider` adapter per S1 (POST api.tavily.com/search through the validated
client — provider egress is SSRF-validated like everything else), query length cap,
typed error taxonomy keyed off status classes (S17), bounded 429 retry honoring
`Retry-After` once, non-http(s) result filtering, ≤10 result cap, zero query/URL logging
(static guard). `TAVILY_API_KEY` into `SECRET_ENV_KEYS` + config module resolution
(`not_configured` when absent — never throws at boot; feature simply dark). Contract tests
against recorded fixture responses; error taxonomy matrix per status code.

## T4 — page reader service (needs T2)

`backend/src/modules/webresearch/page-reader.service.ts` per S12: charset sniff (first 1024
bytes meta scan) + native TextDecoder decode, `%PDF-` magic detection → reuse of the
documents extraction capability (verification task pins the exact function/interface from
`ocr-processor.ts` before writing the integration), defuddle+linkedom extraction to markdown
(S18 pins added to backend package.json + LEX-TS-001 v-next revision entry in this task),
<200-char no-readable-text detection, 20,000-char pagination with `totalLength`/`nextOffset`,
size caps enforced at the client layer. Unit tests with fixture HTML pages: UTF-8,
windows-1252 Indonesian legal-page fixture with `§` characters (the corruption regression
test), charset-meta-in-first-1024 vs late-meta, PDF magic vs content-type-only, extraction
on cluttered markup, pagination boundary arithmetic. LEX-TS-001 revision is part of this
task's diff — pinned versions in the same commit as usage.

## T5 — tools + WebRunState + capability seam (needs T3, T4)

`shared/chat-tools.ts` contracts (`WebSearchToolInput`, `ReadWebpageToolInput` — Zod, query
≤400 chars); `backend/src/modules/chat/web-tools.ts` per S4 with `webresearch.read`
capability; `WebRunState` per S6 (lazy per-run, TTL+size-cap reaping); allowlist per S7
(seed scan of the run's initiating message — verification task pins how the module reads it
through the runs repository; scan caps 64 KiB/20 URLs; normalization rules; same-host link
extraction capped at 200/page); budgets per S13 (`BudgetLedger` interface, typed
limit_reached success-results); registration composition in run-registry. The **feature
availability seam** per S5: frozen feature-gated capability registry in shared contracts,
`FeatureAvailability` provider interface consulted at authorization, webresearch
implementation (deployment key + user setting). Integration tests: cross-host link rejection,
attacker-URL-with-canary-in-path never fetched (assert zero outbound calls), redirect-to-
private fails closed end-to-end, budget exhaustion returns typed stop and terminates the
loop, disabled-user runs expose no web tools in the model surface (permittedToolSchemas
level), unconfigured-deployment hides everything. RED-first.

## T6 — instructions v7 + SSE contracts (needs T5)

`chat.instructions.v7` per S11 (exact diff in the task commit message); profile version
bumps; the instructions-version coupling harness updated in the same change (the F9 T4b
lesson). Wire contracts `data-web-search`/`data-web-read` in `shared/ai-run.ts` +
`shared/chat.ts` per S8; verification task confirming the step-executor activity emission is
generic or adding the minimal registry-driven extension — with the constraint that query/URL
flow ONLY onto the owning client's stream, never into logs. Tests: emission shape, reload
persistence of activity events in run history, privacy static guards.

## T7 — settings storage + REST + frontend section (needs T1✓ STOP-b; parallel with T5/T6)

Migration `0091_user_feature_settings.sql` per S9 (additive, RLS force-enabled, self-access
policy); repository + service + REST surface per S10 mirroring the memory-settings precedent
(verification task pins the exact controller shape); `available` computation from deployment
config. Frontend `features` settings section per S10 + r25 prototype. Integration tests:
default OFF, self-only RLS matrix, unavailable-when-unconfigured response shape. axe-clean.

## T8 — frontend activity pills (needs T1✓, T6)

`web-search-activity.tsx`/`web-read-activity.tsx` per S14 — filtering on the NORMALIZED
runtime data-part shape `{type:'data', name:'data-web-search'}` (the F10 indicator lesson —
pinning test reproduces the wire/runtime mismatch regression pattern), wired into the
message-part flow at the search-activity render site (verification task pins it). States
streaming/done/error per r25; outbound links `target="_blank" rel="noopener noreferrer"`;
error copy honest per taxonomy. Keyboard/axe clean.

## T9 — eval lenses + telemetry proofs (needs T6)

Three suites per S15 in `backend/src/evaluation/`: quality (fixture corpus of Indonesian
primary-source scenarios — peraturan.go.id/bpk/jdih shapes), injection (hostile fixture
pages: instruction embedding, exfiltration bait URLs, fabricated citation bait —
canary-checked), honesty (provider down/rejected, budget exhaustion). Conditional tool
composition per the F10 envelope lesson — memory-only surfaces untouched. Telemetry: canary
query/URL extension of the three scrubbing integration specs per S16. Real-eval budget
conformance verified (21/21-style combined gate).

## T10 — browser E2E + captures (needs T7, T8)

Playwright per the brief: Settings toggle enable/disable flows, chat run with mocked provider

- page fixtures (activity pills render correct sources, external-link attributes), disabled-
  user path shows no web activity, unavailable-state copy. Capture states registered pending;
  the two-layer registration lesson (playwright.config testMatch + E2E_SHARD_PLAN) applied in
  the same commit. Linux CI captures → STOP (d) adjudication packet.

## T11 — integration hardening + STOP (e) prep (needs T9, T10)

Ledger finalization in `docs/references/F11-acceptance.md`, final matrix watch, promotion
pipeline staging, merge preparation per the F10 endgame runbook patterns.

## Execution notes

- Parallelism: T1∥T2 start immediately; T3/T4 parallel after T2; T7 parallel with T5/T6.
- The verification tasks embedded in T4/T5/T6/T8/T10 are RED-first investigation steps —
  pin exact integration points before writing integration code.
- Every task carries static privacy guards where it introduces a module boundary.
- Cross-run state is in-memory by design (S6) — tests must cover worker-restart degradation
  behavior at the tool level.
