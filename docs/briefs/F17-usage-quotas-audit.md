# F17 — Usage, quotas & audit

## Goal

Give Lexon three production-grade governance capabilities in one slice:

1. **Usage recording & cost metering** — every AI run/step records exact token
   counts and cost credits (from OpenRouter usage accounting) as K3-safe
   metadata, queryable per user and per organization.
2. **Per-organization quotas** — an optional monthly credit budget per org,
   enforced at run admission: warning at 80%, hard block on new runs at 100%,
   with instant self-service adjustment by org admins.
3. **Audit log** — append-only, content-free audit records of access, AI
   actions, exports, and permission changes, viewable by org owners/admins
   (org scope) and by every user ("My activity"), plus an asynchronous CSV
   export.

These are the LEX-ARC-001 §3.2 "Usage & Quotas" and "Audit" rows; the reserved
`backend/src/modules/usage/` and `.../audit/` module slots get filled. F18
(retention, deletion, personal data export) builds on this slice — F17 must not
pre-close any of its design space.

## Users and permissions

- **Every user:** sees "My activity" (own audit events) and own usage summary.
  Triggering an audit CSV export of one's own activity is allowed.
- **Org Owner/Admin:** additionally sees the organization's audit log (all
  members' events in that org), org usage aggregation, quota settings, and can
  export the org audit CSV. Cannot see event *content* — the audit store holds
  none by design.
- **Regular members** can never read other members' events or org aggregates.
- Audit writes are system-internal; no user or admin can edit or delete audit
  rows (append-only, RLS-forced, no UPDATE/DELETE grants).

## Decisions settled for this slice

1. **Metering source of truth: OpenRouter `usage.cost`** (verified
   2026-12-12: every response carries token counts and cost in credits
   automatically; no price table is maintained). Persist per AI run/step:
   org id, user id, run/step ids, model, input/output/reasoning/cached token
   counts, cost credits, timestamp — never prompts or outputs. A generation-id
   lookup (`GET /api/v1/generation`) is the reconciliation fallback.
2. **One metering hook at the engine's step-commit boundary** covers chat and
   project-chat runs and is reusable by later engines (subagents F12, tabular
   F13). Metering never blocks or delays the stream: recording happens in the
   step commit or a fire-and-forget outbox-style follow-up; failures are
   logged K3-only and retried by a reconciliation job (hourly, scanning recent
   runs missing usage rows).
3. **Quota model:** per-org monthly budget in OpenRouter credits, default
   *unset* (unlimited). Enforcement at **run admission** (never mid-stream):
   - ≥ 80% of budget: non-blocking warning surfaced to org admins in the
     response metadata/UI;
   - ≥ 100%: new runs rejected with a typed, honest error
     (`org_quota_exceeded`) telling exactly what happened and who can raise
     the limit; in-flight runs always finish.
   - Org admins adjust the budget self-service, effective immediately; every
     change is audited. Rate limiting (Valkey) is unchanged — quotas are
     budget caps, not rate caps.
   - Month boundary: calendar month UTC; usage windows computed server-side.
4. **Audit taxonomy:** append-only rows of ids + metadata only (actor, action,
   status, target ids, surface, model, small detail json — no content, no
   prompts, no document text, no search queries). Write paths: auth events
   (sign-in/out, 2FA changes), permission/sharing changes (chat shares,
   matter membership, workflow shares, org membership/roles), document access
   and lifecycle actions, AI run completion/failure (async job, following the
   reference pattern so streaming never blocks), exports, quota changes, and
   memory/workflow mutations — exact enumeration settled in the spec.
5. **Audit reads:** "My activity" (own events, all orgs) for everyone; org
   audit log for org owner/admin only, re-verified server-side per request.
   Actor search never leaks identities from orgs the caller doesn't
   administer. Pagination 50/page; strict filter validation.
6. **CSV export:** asynchronous job (worker) producing a CSV with proper cell
   escaping, downloaded through an authenticated API endpoint with short-lived
   availability; the export event itself is audited. Org export restricted to
   owner/admin; personal export (own activity) for everyone. (The F18
   *personal data archive* is a different, larger artifact — out of scope.)
7. **Storage:** two new append-only tables (`usage_records` or similar,
   `audit_events`) with RLS enabled+forced; migrations are append-only at the
   next free numbers. Audit/usage writes use the tenant context of the acting
   user/org; system jobs use the narrowest role available.
8. **K3 observability:** usage/audit rows are already metadata — but note
   quota/audit events in telemetry only as typed kinds, never with titles or
   user-entered text.

## In scope

### Backend & storage

- Migrations: usage records table, audit events table, RLS policies, indexes
  (user+time, org+time), append-only enforcement triggers.
- Usage module: metering hook in the run engine, usage aggregation queries
  (per-user, per-org, monthly windows), reconciliation job for missing rows.
- Quota service: org budget CRUD (admin-only), admission-time check integrated
  into run start (both chat and project-chat), warning/block contract events,
  self-service adjustment REST.
- Audit module: internal `recordAudit` service used across modules per the
  taxonomy, async chat-turn audit job, read APIs (my activity, org log, actor
  search), CSV export job + download endpoint.
- Settings/org-admin REST for quota management.

### Frontend & visual governance

- **Settings → Usage** (or the section the prototype settles): own usage
  summary — current month tokens/credits, trend; org admins additionally see
  org aggregate + budget input with save, member breakdown table.
- **Org admin audit view** inside organization settings: filterable timeline
  (actor, action kind, date range), event detail disclosure, export button.
- **"My activity"** view in user settings: same timeline component scoped to
  self.
- **Quota warning/block UX:** inline warning in chat composer area when ≥80%;
  honest blocking error state at 100% with guidance (who to ask / admin path).
- Prototype r26 before any UI implementation; full visual-governance pipeline
  (desktop+mobile, light+dark, Linux capture adjudication).

### Evals & browser E2E

- No model-quality evals needed (non-generative slice); instead: integration
  tests for admission enforcement (79%/80%/100%/101% boundary matrix, in-flight
  runs finishing, self-service raise unblocking immediately), metering
  accuracy against fixture OpenRouter responses, reconciliation backfill,
  audit immutability (UPDATE/DELETE rejected), actor-search isolation.
- Playwright E2E: usage page rendering, org audit filtering, my-activity
  scoping (cross-user invisibility), export flow, quota block UX.

## Out of scope

- Personal data export archive (F18), retention/deletion policies (F18),
  legal hold (F18).
- Per-user quotas, per-matter budgets, or cost chargeback reports.
- Real-time spend dashboards beyond the monthly windows; alerting webhooks.
- BYOK metering (out of MVP scope entirely).
- Changing existing rate-limit behavior.

## User flows

1. Org admin opens org settings → Usage, sees this month's org spend in
   credits and per-member breakdown, sets a 500-credit budget; change appears
   in the org audit log.
2. The org crosses 80%: admins see the warning in the usage page and a quiet
   inline notice when starting chats; work continues.
3. The org crosses 100%: a member starting a new chat run gets the honest
   quota-exceeded error; an in-flight long run completes normally; the admin
   raises the budget and the member retries successfully within seconds.
4. A user opens Settings → My activity, sees their own sign-ins, shares,
   document actions, and AI runs; exports the CSV and receives a download.
5. An org admin filters the org audit log by actor and action kind, opens an
   event detail, exports the org CSV; the export itself appears as a new audit
   row.

## Data and contracts

- Zod contracts in `shared/` for: usage summary responses (windows, totals,
  per-member rows), quota get/put, audit event pages (strict filter schema),
  actor search, export job status/download. All ids + metadata only.
- SSE/API contract for quota admission failures: typed error
  `org_quota_exceeded` with reset/raise guidance; warning metadata on run
  start events.

## Non-functional requirements

- Metering must not measurably affect run latency (record at commit/async).
- Audit writes are fire-and-forget for latency-critical paths but must be
  durable (transactional with the action where the action itself is
  transactional — e.g. sharing changes; async job for chat turns).
- Append-only guarantees proven by tests: UPDATE/DELETE denied at role level
  and trigger level.
- Zero K1/K2 in usage/audit rows, verified by fixture tests scanning for
  canaries; telemetry stays canary-clean (extend F20 proofs if new telemetry
  is emitted).
- Aggregation queries indexed for org+month reads at 1M+ row scale.

## Research first

- Reference behavior notes: brief-generator `notes/f17-reference-research.md`
  (mike audit module behavior; usage/quota greenfield rationale).
- OpenRouter usage accounting docs (verified 2026-12-12): responses always
  include `usage.cost`; `/api/v1/generation` reconciliation lookup.
- AI SDK 7 usage object shape in streaming steps — verify at spec time how
  OpenRouter cost fields surface through `@openrouter/ai-sdk-provider` 3.x
  (may require reading raw provider metadata); pin exact extraction in spec.
- Existing Valkey rate-limit wiring and run-admission path in the current
  codebase; existing org-settings UI patterns (F3) and settings dialog (F9).

## Skills to use

- superpowers brainstorming → spec → plan → TDD; subagents for independent
  tasks; worktrees per task; cadence: STOP (a) spec+plan, STOP (b) prototype
  r26, STOP (c) backend+tests, STOP (d) Linux captures, STOP (e) final matrix.

## Acceptance criteria

1. Exact-cost usage rows recorded for every AI run/step in chat and
   project-chat, reconciled hourly, visible per-user and per-org with correct
   RLS scoping.
2. Quota enforcement boundary matrix green; in-flight runs never die;
   self-service raise unblocks immediately; every enforcement event honest
   and audited.
3. Append-only audit with the settled taxonomy written across modules;
   org-admin and my-activity views + actor search respect visibility; CSV
   export works end-to-end with the export itself audited.
4. UI matches approved prototype across desktop/mobile × light/dark; visual
   baselines promoted through governance.
5. Full CI matrix green at integration; merge to main after STOP (e).

## References

- LEX-ARC-001 §3.2 (Usage & Quotas, Audit rows), §6.3 (audit content-free
  invariant), §3.4 (module slots), §4.7 (engine commit boundary).
- brief-generator `notes/f17-reference-research.md`.
- `docs/references/F3-acceptance.md` (org admin patterns), `F20-acceptance.md`
  (K3 telemetry discipline).

## Open questions

None blocking. Pre-decided under delegation (owner may override at STOP (a)):
80%/100% warn/block enforcement model with self-service raise; calendar-month
UTC windows; credits as the displayed unit (labeled as OpenRouter credits).
