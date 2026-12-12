# F17 Usage, quotas & audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver exact OpenRouter usage reconciliation, organization monthly credit quotas with admission enforcement, content-free audit read/search/export APIs, and the approved Settings/organization UI.

**Architecture:** Extend the existing `app.usage_events` ledger and `ops.audit_events` append-only store rather than duplicating them. Enforce quota once inside `RunService.startWithin` before run insert; reconcile missing costs hourly in the AI worker; expose audit through RLS-backed PostgreSQL visibility and asynchronous worker-produced CSV files.

**Tech Stack:** NestJS 12, PostgreSQL 17/Drizzle migrations, BullMQ/outbox workers, Zod 4 contracts, Next.js 16/React 19, Tailwind/shadcn patterns.

**Spec:** `docs/superpowers/specs/2026-12-12-f17-usage-quotas-audit-design.md`

## Global Constraints

- Exact dependency pins already installed; no new dependency is added unless the owner approves a LEX-TS-001 revision first.
- K3 only in usage/audit/export: ids, enums, timestamps, counts, exact decimal credits; never prompts, outputs, document names/text, search queries, or tool payload content.
- Migration numbers are reserved `0101`–`0106`; `0091`–`0100` remain available to Track A/F11. Recheck `origin/main` and `origin/f11-web-research` before writing the first migration.
- Docker/Compose local runs use `COMPOSE_PROJECT_NAME=lexon-f17-*` and ports 13000+; CI compose lanes are authoritative.
- TDD: production code only after a failing test. Backend verification includes focused integration specs, backend typecheck, file-scoped eslint; frontend verification includes focused Vitest/browser tests and lint/typecheck.
- Task PRs target `f17-usage-quotas-audit`; self-merge only when required CI is fully green on the exact head.

## Review Focus

1. A successful stream whose provider metadata omits cost must remain useful but be reconciled exactly rather than estimated.
2. At exactly 80% quota, admission must warn and proceed; at exactly 100%, it must block before any run/step/outbox row exists.
3. A user belonging to multiple organizations must see their own cross-org activity without gaining org-admin visibility into those orgs.
4. CSV values beginning with spreadsheet formula characters must not become executable formulas even though expected values are ids/enums.
5. Membership revocation between export request and download must revoke access even if the object already exists.

---

### Task 1: Prototype r26 and STOP (b) adjudication

**Files:**

- Create: `docs/prototype/f17-r26/` or the repository’s established prototype location/naming pattern confirmed before implementation
- Modify: `docs/references/F17-acceptance.md`
- Test: prototype consistency/static checks if established

**Interfaces:**

- Consumes the contracts and product decisions in the spec; it does not consume backend implementation.
- Produces four adjudicated surfaces listed in spec §8.

- [ ] Build static prototype r26 for My activity, organization Usage, organization Audit, and quota warning/blocking UX in light/dark and desktop/mobile states.
- [ ] Run established prototype validation and inspect captures locally.
- [ ] Update acceptance evidence and send the single `[TRACK-B F17]` STOP (b) notification; wait for owner adjudication before product UI implementation.

### Task 2: Usage reconciliation database and OpenRouter metadata client

**Files:**

- Create: `backend/drizzle/0101_usage_reconciliation.sql`
- Modify: `backend/drizzle/meta/_journal.json`, `backend/src/infrastructure/db/schema.ts`, `backend/src/infrastructure/db/testing/provision.ts`
- Create: `backend/src/infrastructure/ai/openrouter-generation-client.ts`
- Test: `backend/test/integration/usage-reconciliation-repository.spec.ts`, `backend/src/infrastructure/ai/openrouter-generation-client.spec.ts`

**Interfaces:**

- Produces `OpenRouterGenerationClient.fetchMetadata(generationId): Promise<GenerationMetadata | null>` where metadata has validated `id`, `totalCost`, optional token counts/provider/model.
- Produces repository methods `listReconciliationCandidates(tx, now, limit)` and `applyReconciliation(tx, attemptId, metadata)`.

- [ ] Write failing repository tests for candidate selection, immutable exact cost preservation, missing-cost backfill, idempotency, and no prompt/content fields.
- [ ] Run focused tests and confirm they fail because migration/client/repository methods do not exist.
- [ ] Write migration `0101` adding reconciliation bookkeeping (`reconciled_at`, `reconciliation_attempts`, `reconciliation_error_code` as justified) and indexes; update Drizzle schema/journal/provision replay.
- [ ] Implement strict generation metadata client using server fetch, bearer key injection outside the client API, timeout, response schema validation, and never `/generation/content`.
- [ ] Implement repository methods.
- [ ] Run focused integration/unit tests, backend typecheck, and file-scoped eslint.
- [ ] Commit and open task PR to the integration branch.

### Task 3: Hourly reconciliation worker sweep

**Files:**

- Create: `backend/src/modules/usage/usage-reconciliation.service.ts`
- Modify: `backend/src/modules/usage/usage.module.ts`, AI worker module composition/entrypoint wiring, `backend/src/modules/usage/index.ts`
- Test: `backend/test/integration/usage-reconciliation-worker.spec.ts`, `backend/test/unit/usage-reconciliation.spec.ts` (or nearest established location)

**Interfaces:**

- Consumes Task 2 client/repository.
- Produces `UsageReconciliationService.sweep(now): Promise<{scanned:number;backfilled:number;failed:number;skipped:number}>`.

- [ ] Write failing tests for bounded batches, advisory-lock single-flight behavior, retry backoff, malformed metadata rejection, idempotent re-run, audit `usage.reconciliation_completed.v1`, and proof `/generation/content` is never requested.
- [ ] Implement service and hourly scheduling in the AI worker only; use bounded timeout/backoff and K3 telemetry.
- [ ] Wire module exports/composition without loading it into document-worker.
- [ ] Run tests/typecheck/eslint; commit and PR.

### Task 4: Organization quota storage, contracts, and settings service

**Files:**

- Create: `backend/drizzle/0102_usage_quotas.sql`
- Modify: schema/journal/provision, `shared/src/` contracts, `backend/src/modules/usage/`
- Create: `backend/src/modules/usage/quota.service.ts`, controller
- Test: `backend/test/integration/usage-quota-repository.spec.ts`, `backend/test/integration/usage-quota-api.spec.ts`, shared contract unit tests

**Interfaces:**

- Produces `UsageQuotaService.getSummary(actor): Promise<UsageSummary>`.
- Produces `UsageQuotaService.setMonthlyLimit(actor, limitCredits:string|null): Promise<UsageSummary>`.
- `UsageSummary = {orgId, periodStart, usedCredits, monthlyCreditLimit:string|null, ratioBasisPoints:number|null, thresholdState:'normal'|'warning'|'exceeded'|'unlimited'}`.

- [ ] Write failing RLS/API tests for owner/admin write, member read-only, inactive org denial, exact decimal validation, unlimited null, immediate visibility after update, and `organization.quota_changed.v1` audit metadata.
- [ ] Write migration `0102` with RLS forced and no DELETE grant; update schema/provision.
- [ ] Implement repository/service/controller and shared Zod contracts.
- [ ] Run focused tests/typecheck/eslint; commit and PR.

### Task 5: Run-admission quota enforcement and boundary matrix

**Files:**

- Modify: `backend/src/modules/chat/run.service.ts`, error mapping/controller response path, `shared/src/` error contracts
- Create: `backend/src/modules/usage/quota-admission.ts`
- Test: `backend/test/integration/run-quota-admission.spec.ts`, chat API regression tests

**Interfaces:**

- Consumes Task 4 `UsageQuotaService`.
- Produces `assertRunAdmission(tx, orgId): Promise<QuotaAdmission>` where result is `{state:'normal'|'warning', usageCredits, monthlyCreditLimit, ratioBasisPoints}` or throws `OrgQuotaExceededError`.
- API error code is exactly `org_quota_exceeded`.

- [ ] Write failing integration tests for exact 79/80/100/101 percent boundaries, unlimited, zero budget, missing costs, immediate raise/lower, typed error payload, and proof blocked admission inserts no `ai_runs`, `ai_steps`, or outbox rows.
- [ ] Write concurrency test proving same-org admissions serialize on the org advisory xact lock while in-flight execution is unaffected.
- [ ] Implement exact decimal/basis-point calculation and org-scoped advisory xact lock in `RunService.startWithin` after route resolution and before run insert.
- [ ] Audit `organization.quota_admission.v1` for warning/block only; propagate warning metadata through successful start response without breaking existing clients.
- [ ] Run focused tests/typecheck/eslint; commit and PR.

### Task 6: Audit read model and taxonomy migration

**Files:**

- Create: `backend/drizzle/0103_audit_read_model.sql`, `backend/drizzle/0105_f17_audit_taxonomy.sql`
- Modify: audit event schema/service/repository, provision replay
- Test: `backend/test/integration/audit-read-rls.spec.ts`, `backend/test/integration/audit-append-only.spec.ts`, taxonomy validation tests

**Interfaces:**

- Produces `AuditRepository.listPersonal(tx, query): Promise<AuditPage>` and `listOrganization(tx, query): Promise<AuditPage>`.
- `AuditPage` uses cursor pagination by `(occurredAt,eventId)` and content-free rows.

- [ ] Write failing database tests: zero rows without tenant context, actor/subject cross-org personal visibility, admin active-org visibility, member denial, platform rows not visible to unrelated admins, cursor determinism, and no identity leakage outside administered orgs.
- [ ] Write append-only tests for denied UPDATE/DELETE/TRUNCATE including trigger enforcement even under privileged test setup.
- [ ] Write taxonomy tests for the exact new F17 event types and rejection of unknown metadata keys/content-like keys.
- [ ] Implement migrations in dependency order (`0103`, then `0105`) preserving all existing type literals; update validation schema in application and SQL consistently.
- [ ] Implement repositories and indexes.
- [ ] Run focused tests/typecheck/eslint; commit and PR.

### Task 7: Audit query APIs, actor search, CSV export jobs

**Files:**

- Create: `backend/drizzle/0104_audit_exports.sql`
- Modify: audit module/controller/service, shared contracts, storage wiring, worker composition
- Create: export worker/service files as decomposition requires
- Test: API integration tests, actor-search tests, export worker tests, CSV escaping tests

**Interfaces:**

- Produces endpoints exactly as spec §6.3.
- `AuditExportJob` states are `queued|running|completed|failed|expired`.
- CSV columns exactly `event_id,version,type,occurred_at,outcome,actor_user_id,subject_user_id,session_id,org_id,invitation_id,member_id,request_id,metadata_json`.

- [ ] Write failing tests for every endpoint authorization path, active-org mismatch, cursor/filter validation, org-scoped actor search, and no global identity oracle.
- [ ] Write failing CSV tests for commas/quotes/CRLF escaping, canonical metadata JSON, formula-prefix protection, large cursor batches, expiry, revoked membership, and audit request/finish/download events.
- [ ] Implement migration `0104`, contracts, controllers/services, worker, encrypted object persistence, and expiry sweep.
- [ ] Run focused tests/typecheck/eslint; commit and PR.

### Task 8: Settings and organization UI implementation

**Files:**

- Modify: `frontend/src/components/settings/settings-url.ts`, `settings-navigation.tsx`, `settings-dialog.tsx`
- Create: usage/activity/audit settings components and typed API clients under established frontend patterns
- Test: `frontend/test/settings-usage.spec.tsx`, `settings-activity.spec.tsx`, `settings-audit.spec.tsx` (names adapted to existing conventions)

**Interfaces:**

- Consumes backend APIs from Tasks 4–7 and adjudicated prototype r26 from Task 1.
- Does not touch Track A files: web-research tools, web search/read activity pills, Features settings toggle.

- [ ] Write failing unit/component tests for navigation visibility by role/org kind, usage editor validation, unlimited/read-only states, audit filters/pagination, export asynchronous states, and quota warning/error rendering.
- [ ] Implement UI exactly matching approved r26 and existing settings dialog accessibility/focus restoration patterns.
- [ ] Run frontend focused tests, typecheck, eslint, and build as scoped.
- [ ] Commit and PR.

### Task 9: Acceptance evidence, Linux capture sheets, final integration

**Files:**

- Modify: `docs/references/F17-acceptance.md`, `/tmp/lexon-f17/checkpoint-f17.md`
- Test: final visual/browser/integration matrix evidence

- [ ] Reconcile with latest `origin/main`; if Track A consumed overlapping migrations, renumber F17 migrations once and update journal/provision/tests.
- [ ] Run required Linux visual capture sheets for approved surfaces; send STOP (d).
- [ ] After owner approval, push final integration head, monitor required matrix including merge-e2e and visual lanes, fix genuine failures only.
- [ ] Send STOP (e) only when exact head is fully green; after merge authorization, execute the same cleanup/endgame discipline used for F20.

## Self-review

Spec coverage: Task 1 covers prototype adjudication; Tasks 2–3 exact-cost reconciliation; Tasks 4–5 quotas/admission; Tasks 6–7 audit read/search/export; Task 8 UI; Task 9 integration/evidence. Migration `0106` is intentionally conditional hardening. The plan deliberately avoids duplicating existing usage/audit storage and avoids Track A surfaces.
