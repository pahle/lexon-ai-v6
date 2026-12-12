# F17 — Usage, quotas & audit design

Date: 2026-12-12
Status: STOP (a) design for owner review
Brief: `docs/briefs/F17-usage-quotas-audit.md`

## 1. Existing-system finding that shapes the design

The brief assumes the usage and audit tables still have to be created. The current codebase already has most of the write-side metering substrate:

- `app.usage_events` (`backend/drizzle/0023_usage_events.sql`) already has RLS enabled and forced, and already stores exactly the permitted K3 metering shape: attempt/run/step ids, org/user ids, model, requested/observed provider, estimated/reserved/reported input/output/cached/reasoning tokens, `cost_usd`, OpenRouter `generation_id`, outcome, and timestamps. It stores no prompt, output, document text, query, or message content.
- `backend/src/infrastructure/ai/provider-stream.ts` already extracts `providerMetadata.openrouter.usage.cost`, `providerMetadata.openrouter.id`, provider, prompt/completion/cached/reasoning token counts, rejects invalid negative/non-finite cost, and normalizes the numeric provider cost into a decimal string without maintaining any price table.
- `backend/src/infrastructure/ai/model-gateway.ts` reads provider metadata only at the terminal `finish` stream event, and `AttemptService.settle` is called by the step coordinator inside the step-commit transaction boundary. That satisfies the “one metering hook at the engine step-commit boundary, not the streaming hot path” invariant.
- `ops.audit_events` (`backend/drizzle/0005_audit.sql`) already is append-oriented and content-free, with insert-time taxonomy validation, direct INSERT-only access for `lexon_app`, and no SELECT/UPDATE/DELETE grants.

F17 therefore must not duplicate these tables. The correct slice is:

1. complete reconciliation and operational correctness of the existing exact-cost ledger;
2. add monthly organization quota state and one admission check before a run row is created;
3. upgrade the existing audit table for safe read/export use (RLS forced, SELECT policy, append-only enforcement triggers), extend its taxonomy, and expose personal/org-admin APIs;
4. build asynchronous CSV export and the Settings/organization UI.

This is a correction to the brief’s greenfield wording, not a divergence from its product requirements.

## 2. Research notes

- OpenRouter Usage Accounting, read 2026-12-12: <https://openrouter.ai/docs/cookbook/administration/usage-accounting>. Decision supported: OpenRouter returns input/output/cached/reasoning token counts and `usage.cost` in terminal streaming responses automatically; never compute prices locally.
- OpenRouter generation metadata API, read 2026-12-12: <https://openrouter.ai/docs/api/api-reference/generations/get-request-&-usage-metadata-for-a-generation>. Decision supported: `GET /api/v1/generation?id=…` returns `total_cost`, `usage`, token counts, provider/model/finish metadata. Reconciliation may use this endpoint only; never call `/generation/content`.
- OpenRouter cost tutorial, read 2026-12-12: <https://openrouter.ai/blog/tutorials/llm-cost-per-customer/>. Decision supported: record `usage.cost` as each request finishes, use generation lookup for reconciliation, do not use the key-level endpoint as a per-request meter.
- `@openrouter/ai-sdk-provider` repository usage-accounting documentation, read 2026-12-12: <https://github.com/OpenRouterTeam/ai-sdk-provider>. Decision supported: exact cost is exposed as `result.providerMetadata.openrouter.usage.cost`; provider-specific metadata complements the AI SDK usage object.
- Installed provider inspection, `@openrouter/ai-sdk-provider@3.1.0` with `ai@7.0.159`, read 2026-12-12 in `node_modules`: the stream parser copies terminal `usage.cost` into `providerMetadata.openrouter.usage.cost` and the generation id into `providerMetadata.openrouter.id`; this is already consumed by Lexon’s `readProviderUsage`.
- PostgreSQL 17 row-security documentation, read 2026-12-12: <https://www.postgresql.org/docs/17/ddl-rowsecurity.html>. Decision supported: FORCE ROW LEVEL SECURITY applies even to the table owner; read policies themselves must encode the exact personal/organization-admin visibility rules.
- Current `origin/main` migration state checked 2026-12-12: latest migration is `0090_workflows_audit.sql`. Track A branch `origin/f11-web-research` (`dd05eb37fb7c87a61c76c056f3b7f08c205716a8`) also ends at `0090`; it currently has no `0091+` migration.

## 3. Migration numbering coordinated with Track A

Track A owns the lower F11 block. To avoid a race while it has not yet written `0091+`, F17 reserves **0101–0106** and deliberately leaves `0091–0100` available to F11:

| Migration                         | Purpose                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| `0101_usage_reconciliation.sql`   | reconciliation bookkeeping indexes/columns/functions needed by the sweep               |
| `0102_usage_quotas.sql`           | organization monthly credit quota table, RLS, grants, indexes                          |
| `0103_audit_read_model.sql`       | audit RLS/select policy, indexes, append-only triggers, read helper predicates         |
| `0104_audit_exports.sql`          | asynchronous export jobs and object metadata                                           |
| `0105_f17_audit_taxonomy.sql`     | replace audit validation function with existing taxonomy plus F17 event types          |
| `0106_usage_quota_invariants.sql` | final database invariant hardening if implementation exposes a separate follow-up need |

If Track A merges first and consumes any part of `0101+`, F17 renumbers once before integration. If `0106` is unnecessary it is omitted rather than padded.

## 4. Exact-cost metering design

### 4.1 Primary path

Primary extraction remains the existing path:

`OpenRouter terminal usage` → `@openrouter/ai-sdk-provider@3.1.0` `providerMetadata.openrouter.usage` → `readProviderUsage` → `ModelEvent{type:'usage', costUsd}` / terminal `ModelOutcome` → `AttemptService.settle` → `app.usage_events`.

The only metering write hook is the existing settlement at the engine step-commit boundary. No UI streaming event, SSE handler, model-loop iteration, or hot path writes usage rows. The provider cost number is treated as an exact decimal credit amount serialized as a string; no floating-point arithmetic is used for persistence or quota math.

Persisted fields remain ids + K3 metadata only: org/user/run/step/attempt ids, model, provider, token counters, cost, generation id, outcome, timestamps. Prompt, completion, document text, search query, retrieval chunk, tool arguments, and tool results are forbidden.

### 4.2 Reconciliation fallback

An hourly reconciliation worker sweep in the AI worker runtime scans recent `app.usage_events` rows in bounded batches where:

- `generation_id IS NOT NULL`, and
- the row is settled but `cost_usd IS NULL`, or token columns needed for the ledger are missing, or the row remained in a retryable unknown state beyond a grace period.

For each row it calls only `GET https://openrouter.ai/api/v1/generation?id=<generation_id>` with the server OpenRouter key, bounded timeout and backoff. It never calls `/generation/content`. It treats the response as untrusted metadata, validates ids/token counts/cost with strict schemas, and updates only empty or previously unknown ledger fields. `total_cost` is the authoritative credit cost; `usage` is accepted only as a consistency cross-check when both exist. The sweep is idempotent, uses a database advisory lock so only one worker reconciles, records `usage.reconciliation_completed.v1` audit metadata (scanned/backfilled/failed counts, never generation payload), and emits K3 telemetry.

The reconciliation job does not resurrect or change terminal run state; it only completes metering facts. Quota math uses only persisted exact costs. If a row cannot be reconciled, it is marked with a bounded reconciliation failure count/reason code and retried with backoff; it is never silently dropped.

## 5. Quotas

### 5.1 Data model

`app.organization_usage_quotas`:

- `org_id uuid PRIMARY KEY` (RLS tenant key),
- `monthly_credit_limit numeric NULL` (`NULL` means unlimited/unset),
- `warning_threshold_basis_points integer NOT NULL DEFAULT 8000` fixed at 80% for MVP,
- `created_at`, `updated_at`, `updated_by_user_id`.

RLS enabled and forced. `lexon_app` gets SELECT/INSERT/UPDATE, never DELETE. The row is created lazily the first time an owner/admin sets a limit. Amounts use exact decimal strings at the application boundary and `numeric` in PostgreSQL.

### 5.2 Monthly accounting

The accounting month is UTC calendar month. Used credits for admission are:

```sql
SELECT coalesce(sum(cost_usd),0)
FROM app.usage_events
WHERE org_id=$1
  AND coalesce(settled_at, created_at) >= date_trunc('month', now() AT TIME ZONE 'UTC')
  AND outcome IN ('succeeded','failed','unknown')
```

`reserved` rows are excluded because they are not final costs. Failed/unknown rows count only when an exact provider cost exists; reconciled exact values join future admissions. Exact decimal arithmetic happens in SQL/`numeric` or integer micro-credit conversion, never JavaScript floating point.

### 5.3 Admission enforcement integration point

The single enforcement point is `RunService.startWithin` after the profile/model allowlist is resolved but before `ai_runs.insert`. All chat, project chat, add-in, workflow, and future engine starts pass through this method. The check and the run insert happen in the same tenant transaction.

- `<80%`: admit, no warning.
- `>=80% and <100%`: admit and return a typed warning payload from the start service so the initiating controller can surface a non-blocking notice.
- `>=100%`: do not insert run/step/outbox rows; throw a typed `OrgQuotaExceededError` mapped to API error code `org_quota_exceeded` with honest guidance (“raise the monthly credit budget in Organization → Usage or contact an organization admin”). No silent fallback model or partial run.
- Boundary uses exact ratio math: 79/80/100/101 percent integration tests pin behavior.
- In-flight runs never re-check and always finish. Quota is admission-only.

Warning display is derived from the admission result, not client-side recomputation. The API response includes only current usage, budget, ratio basis points, and threshold state; it never includes other tenants’ data.

### 5.4 Self-service budget management

Organization owners and admins can set, raise, lower, or clear the monthly limit from Settings → organization Usage. The update is effective immediately because admission reads the current row in the same database. Every change writes `organization.quota_changed.v1` with actor/org ids and old/new limit metadata. Lowering below current usage does not cancel in-flight work; it only blocks later admissions.

## 6. Audit design

### 6.1 Storage and visibility

F17 keeps `ops.audit_events` as the canonical append-only store. It adds:

- `ALTER TABLE ops.audit_events ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`;
- INSERT policy `WITH CHECK (true)` preserving the existing trusted-writer model while the existing validation trigger remains the taxonomy/content boundary;
- SELECT policy:
  - a row is visible to its actor or subject (`actor_user_id` or `subject_user_id` equals `app.user_id`) across all organizations, powering “My activity” across memberships;
  - a row with `org_id = app.org_id` is visible when `ops.lexon_org_owner_admin(org_id, app.user_id)` is true, powering org-admin audit for the active org only;
- indexes for `(actor_user_id, occurred_at, event_id)`, `(subject_user_id, occurred_at, event_id)`, `(org_id, occurred_at, event_id)`, and `(org_id, type, occurred_at, event_id)`;
- BEFORE UPDATE/DELETE triggers that always raise, plus a TRUNCATE trigger; no UPDATE/DELETE/TRUNCATE grants are added;
- SELECT grant to `lexon_app` only after policies exist.

This preserves cross-org personal activity without leaking org-admin visibility. RLS is the database boundary rather than a convenient controller filter. Platform/system rows with no org remain visible to their own actor/subject but not to organization admins.

### 6.2 Taxonomy

Existing event type literals are retained unchanged so historical rows remain valid:

- identity/account/session: `identity.sign_in_failed.v1`, `identity.sign_in_succeeded.v1`, `identity.account_changed.v1`, `identity.security_changed.v1`, `identity.session_changed.v1`
- organization/membership: `organization.created.v1`, `organization.settings_changed.v1`, `organization.invitation_changed.v1`, `organization.member_departed.v1`, `organization.member_role_changed.v1`
- platform: `platform.admin_setup_invoked.v1`, `platform.admin_activated.v1`, `platform.provisioning_changed.v1`, `platform.organization_members_viewed.v1`, `platform.user_disabled_changed.v1`, `platform.user_sessions_revoked.v1`, `platform.verification_email_resent.v1`, `platform.account_invitation_accepted.v1`
- project/ethical wall: `project.created.v1`, `project.deleted.v1`, `project.deny_added.v1`, `project.deny_lifted.v1`, `project.instructions_changed.v1`, `project.member_added.v1`, `project.member_removed.v1`, `project.member_role_changed.v1`, `project.settings_changed.v1`
- chat/runs/tools: `chat.created.v1`, `chat.renamed.v1`, `chat.message_sent.v1`, `chat.message_edited.v1`, `chat.message_regenerated.v1`, `chat.message_feedback.v1`, `chat.run_started.v1`, `chat.run_finished.v1`, `chat.approval_decided.v1`, `chat.question_decided.v1`, `chat.tool_operation.v1`, `chat.shared.v1`, `chat.share_revoked.v1`
- documents/folders/library: `document.uploaded.v1`, `document.upload_refused.v1`, `document.downloaded.v1`, `document.viewed.v1`, `document.renamed.v1`, `document.moved.v1`, `document.copied.v1`, `document.deleted.v1`, `document.blocked.v1`, `document.version_created.v1`, `document.processing_failed.v1`, `document.ocr_completed.v1`, `document.ocr_failed.v1`, `document.ocr_limit_reached.v1`, `document.preview_failed.v1`, `document.dek_created.v1`, `document.kek_rewrapped.v1`, `folder.created.v1`, `folder.renamed.v1`, `folder.moved.v1`, `folder.deleted.v1`
- memory/workflows: `memory.item_created.v1`, `memory.item_updated.v1`, `memory.item_deleted.v1`, `memory.scope_cleared.v1`, `memory.scope_toggled.v1`, `memory.proposal_rejected.v1`, `memory.proposal_expired.v1`, `workflow.created.v1`, `workflow.updated.v1`, `workflow.deleted.v1`, `workflow.duplicated.v1`, `workflow.shared.v1`, `workflow.share_revoked.v1`, `workflow.visibility_changed.v1`, `quick_action.created.v1`, `quick_action.updated.v1`, `quick_action.deleted.v1`

F17 adds exactly:

| Type                                | Required K3 metadata                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------ |
| `organization.quota_changed.v1`     | action `set                                                                                | raised                                                                                                                   | lowered | cleared`; previous/new monthly credit limit decimal strings or null |
| `organization.quota_admission.v1`   | outcome `warning                                                                           | blocked`; usage/budget decimal strings; ratio basis points; threshold basis points; optional admitted run id for warning |
| `usage.reconciliation_completed.v1` | scanned/backfilled/failed/skipped integer counts; sweep id; bounded error code when failed |
| `audit.export_requested.v1`         | export id; scope `personal                                                                 | organization`; filter kinds; actor filter presence boolean; row-limit version                                            |
| `audit.export_finished.v1`          | export id; scope; status `completed                                                        | failed`; row count/byte count on success or bounded error code on failure                                                |
| `audit.export_downloaded.v1`        | export id; scope; byte count                                                               |

No event stores names/emails/search text/document names/chat text/prompts/tool payloads. Existing metadata allowlists are extended key-by-key; unknown keys remain rejected by the database validation trigger.

### 6.3 Query APIs and actor search

Backend APIs in the Audit module:

- `GET /api/audit/me` — personal activity across all organizations where caller is actor or subject. Cursor pagination by `(occurred_at,event_id)`, bounded filters for type/category/date range/outcome. No actor-search parameter.
- `GET /api/organizations/:orgId/audit` — owner/admin only, active org must match `:orgId`; same cursor/filter contract plus actor filter/search.
- `GET /api/organizations/:orgId/audit/actors?q=…` — owner/admin only. Returns minimal actor choices for identities already visible inside that organization. It never performs a global user search and never returns identities solely because they appear in audit rows of an org the caller does not administer.
- `POST /api/audit/exports` — personal or active-org export request, audit the request, enqueue export job.
- `GET /api/audit/exports` — caller-visible export jobs.
- `GET /api/audit/exports/:id/download` — authorize owner of a personal export or owner/admin of the org export, require unexpired `expires_at`, stream the generated object once available, audit the download.

Org identity display uses existing member/user non-secret columns only. The UI displays display name/email only when the backend already authorizes that org visibility; personal cross-org rows may show organization id/name only if membership visibility permits it.

## 7. Asynchronous CSV export

`app.audit_export_jobs` stores export id, scope, org id/null, requesting user, status `queued|running|completed|failed|expired`, filter snapshot, object key/null, row/byte counts, error code/null, created/started/completed/expires timestamps. RLS forced; personal rows visible to requester, org rows to org owner/admin. No content columns.

A worker processes jobs asynchronously:

1. Recompute authorization and active-org context at execution time.
2. Query audit rows in bounded cursor batches through the RLS-visible tenant context.
3. Write CSV with correct RFC-4180-style escaping: quote fields containing comma, quote, CR, LF; double embedded quotes; normalize timestamps to UTC ISO; prefix dangerous spreadsheet formula-leading values (`=`, `+`, `-`, `@`) where applicable even though values are ids/enums.
4. Encrypt/store the object through the existing storage encryption boundary under a non-document key prefix; never write it to a world-readable local path.
5. Mark complete with row/byte counts and a short-lived expiry (MVP: 15 minutes from completion), or failed with a bounded error code.
6. Expired objects are deleted by the export sweep; metadata rows may remain as audit metadata.

CSV columns are fixed and content-free: `event_id,version,type,occurred_at,outcome,actor_user_id,subject_user_id,session_id,org_id,invitation_id,member_id,request_id,metadata_json`. `metadata_json` is canonical JSON already constrained to allowlisted K3 keys.

## 8. UI design and prototype r26

Prototype r26 is a new HTML prototype covering:

1. Settings → Account → **My activity**: cursor-paginated audit table/cards, filters by category/type/outcome/date, empty/loading/error states, export action with asynchronous progress and download-ready state.
2. Settings → organization → **Usage**: current-month used/limit credits, progress state below/at/above 80%, owner/admin editor for monthly limit, member read-only state, unlimited state.
3. Settings → organization → **Audit**: org-admin table, actor picker/search constrained to org actors, filters, export flow.
4. Run-start quota UX: warning notice for 80–99%, typed blocking error for 100%+, both content-free and honest.

The implementation follows the existing settings dialog/navigation patterns and LEX-DS-001; no Track A files (web-research tools, web search/read activity pills, Features settings toggle) are touched. Visual governance remains: prototype review/adjudication at STOP (b), browser captures only after backend implementation, Linux capture sheets at STOP (d), and exact-head visual matrix at STOP (e).

## 9. API/error contracts in `shared/`

Add versioned Zod schemas/types for usage summary/quota, audit event pages, actor search, export jobs, and quota admission metadata. Public API errors use the existing typed error envelope. `org_quota_exceeded` includes `usageCredits`, `monthlyCreditLimit`, `ratioBasisPoints`, and guidance but no internal SQL/provider details. `quota_warning` metadata may accompany successful run-start responses at the chat/application layer; it is informational only.

## 10. Security and abuse cases

- Quota check races: two concurrent admissions can both pass under READ COMMITTED. This is acceptable because quota is a budget control, not a hard financial ledger lock; exact accounting is asynchronously reconciled. To reduce abuse, the check occurs in the same transaction immediately before insert and an org-advisory xact lock serializes admission per org without blocking in-flight execution.
- Cost must never be NaN/negative/Infinity; existing provider extraction rejects invalid cost and marks attempt unknown rather than persisting corrupt values.
- Actor search is org-scoped; no global identity oracle.
- Export authorization is recomputed at execution and download; membership revocation before completion prevents delivery.
- CSV download is short-lived and authenticated; no signed public URL.
- Reconciliation uses metadata endpoint only and never prompts/content.
- Audit metadata validation remains database-enforced; application validation alone is insufficient.

## 11. Acceptance proof outline

- Integration tests reproduce quota boundaries exactly 79/80/100/101%, unlimited state, immediate raise/lower effect, in-flight completion, and concurrent-admission behavior.
- Usage reconciliation tests cover exact terminal cost, missing cost backfill, invalid generation responses, retry backoff, no content endpoint use, and idempotency.
- Audit database tests prove SELECT visibility, RLS without context returns zero rows, owner/admin/member separation, cross-org personal visibility, no global actor leakage, append-only grants/triggers, and taxonomy rejection of unknown metadata.
- CSV tests cover escaping/formula-prefix/canonical metadata, expiry, revoked authorization, export audit events, and large paginated exports.
- UI unit/browser tests plus approved r26 visual captures cover all four prototype surfaces in light/dark and desktop/mobile as required by the established visual governance.
