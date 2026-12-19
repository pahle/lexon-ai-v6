# V9 — Production readiness and launch

| Field | Value |
|---|---|
| Status | Draft for implementation planning |
| Depends on | F20 production-operations baseline already on `main`; the full launch candidate slice set, especially C1, V2, V3, V4, V5, and V6 |
| Primary evidence | r5 backend findings 8–12 and 21–23; M4-097B; M2 performance uncertainty note; M3 large-grid uncertainty note; K1/K2/K3 cross-cutting accessibility findings |
| Gate | Behavior, measured evidence, accessibility/security review, and side-by-side golden-path comparison |

## Goal

A small Indonesian law firm can run Lexon as its real production system without the team needing to understand containers, queues, rate limiters, telemetry pipelines, or database restore mechanics. The system is secure by default, survives realistic load and large legal files, makes cost visible before spend becomes a surprise, is operable during outages, meets WCAG 2.2 AA expectations on primary work paths, and has a concrete go-live checklist that either passes honestly or blocks launch.

V9 is the final production hardening and evidence slice. It must not reimplement what F20 already shipped; it verifies that baseline, closes the remaining operational and assurance gaps, and produces launch evidence.

## Users and permissions

1. **Firm users** continue using ordinary product surfaces. They must see truthful degraded, quota, retry, and offline states, but never internal diagnostics.
2. **Organization owners/admins** manage usage budgets, review quota state, and receive actionable guidance when limits approach or block work.
3. **Deployment operators** use runbooks, dashboards, alerts, backup/restore tooling, and the go-live checklist. They may be technical, but procedures must be exact and copy-pasteable.
4. **Platform operators** investigate incidents using only K3-safe operational telemetry and audit metadata. They must never need document content, prompts, or user free text in telemetry.

## Process for this slice

1. Inventory the current implementation against this brief before changing behavior. Treat F20’s merged compose, Caddy, backup, restore-drill, OTel, Sentry Relay, and runbook work as the baseline.
2. Build one control-and-evidence matrix linking each launch requirement to a test, measured artifact, runbook step, dashboard, alert, or explicit accepted risk.
3. Prefer verification and targeted hardening over redesign. Where the implementation is already correct, write the missing negative test, measurement, dashboard panel, or runbook proof rather than replacing the mechanism.
4. Fix reliability and security defects at their root causes. Do not tune tests or timeouts merely to hide failures.
5. Produce a launch evidence package. A requirement is complete only when an operator can find the artifact and reproduce or audit the result.
6. Run the golden-path scripts in Lexon and the reference product; record behavior-level differences without copying reference material into the repository.

## Existing F20 baseline — verify, do not rebuild

F20 already shipped on `main`: production/staging compose overlays, digest-pinned images, container hardening, three-host Caddy ingress, Docker-secret provisioning, pgBackRest and object replication, encrypted off-site backup flow, fail-closed restore with deletion-ledger replay, automated Spike S5 restore drill, K3-scrubbing OTel Collector, Sentry Relay and tunnel, and four operations runbooks.

V9 owns only gaps in scheduling evidence, monitoring, dashboards, alerts, launch validation, operational completeness, and any defects exposed by the new verification.

## In scope — numbered behaviors

### Production operations gaps

1. **Staging-to-production release rehearsal.** A release candidate is deployed first to the staging compose overlay, migrations and one-shot bootstrap jobs complete in order, smoke checks pass, and only then the same digests are promoted to production. The evidence records image digests, migration revision, host sizes, and rollback implications.
2. **Deploy validation command.** One documented command validates compose interpolation, secret presence and permissions, image digests, host variables, database connectivity, object-storage reachability, and health endpoints before traffic is reopened. It fails closed with operator-readable missing-variable names, never secret values.
3. **Backup automation evidence.** The documented weekly full, daily differential, WAL archive, object replication, and config/secrets archive schedules are installed or otherwise demonstrably automated in the production deployment. Each run leaves success/failure status, duration, size/count metadata, and next-due information suitable for alerting.
4. **Backup freshness monitoring.** Missing or failed database/object/config backups raise operator alerts before RPO is endangered. The launch evidence includes one forced failure and its visible alert.
5. **Restore drill remains executable and current.** The existing drill passes from the current release, including double deletion-ledger replay, encryption and RLS checks, measured RTO, and a written operator result. The launch gate requires RTO no worse than the eight-hour target and RPO no worse than 15 minutes for the database and one hour for objects.
6. **Rollback and forward-recovery clarity.** The deploy runbook distinguishes application rollback, forward-only database recovery, configuration rollback, and secret rotation. A staged rehearsal proves the documented path for a failed application-only release.
7. **Capacity and update procedure.** Operators have a documented procedure for applying OS/container/security updates, verifying digest changes, checking disk/database/object growth, and recovering from a failed update without weakening compose hardening.

### OWASP ASVS L2 security review

8. **Control-by-control ASVS L2 ledger.** Produce a versioned ledger mapping every applicable OWASP ASVS L2 control to Lexon evidence: compliant, remediated in V9, not applicable with reason, or accepted risk. Controls covering authentication, sessions, access control, validation, cryptography, logging, data protection, communications, malicious-code handling, business logic, files/resources, APIs, and configuration must all be addressed. No unresolved high-risk gap may remain at launch.
9. **Tenancy and authorization audit.** Inventory every tenant-facing object and action: organizations, memberships, matters, shares, ethical walls, documents, versions, folders, library objects, chats, runs, skills, workflows, tabular reviews, exports, usage/audit views, and platform-console actions. Each has a permission expectation and a negative cross-tenant/cross-role test. Uniform not-found behavior must not leak existence.
10. **RLS and privileged-function review.** Inventory forced RLS, tenant predicates, `SECURITY DEFINER` functions, service-claim escape hatches, and duplicated authorization logic. Add regression tests for the highest-risk paths and remove or narrow unnecessary privileged behavior where the audit finds it.
11. **Authentication and session hardening verification.** Verify password policy, email verification/reset, two-factor behavior, session expiry/rotation/revocation, fresh-session requirements, bearer-token expiry, cookie flags, organization switching, invitation expiry, reauthentication, and rate limiting. Positive and negative tests must cover revoked sessions during active work.
12. **CSRF, CORS, and browser-boundary review.** Mutation paths are protected against cross-site invocation; CORS is exact-origin and route-scoped; the Word add-in boundary keeps its existing narrow inventory. Cookies use `Secure`, `HttpOnly`, and appropriate `SameSite` in production.
13. **Security headers completion.** Production responses carry a deliberate content-security policy, frame policy, content-type protection, referrer policy, permissions policy, and transport hardening compatible with the application and Office add-in hosts. Document each necessary exception; do not use a permissive global policy to silence failures.
14. **File-upload abuse review.** Verify size and count limits, extension/media-type agreement, magic-byte validation, checksum binding, direct-upload expiry, exact CORS headers, quarantine before parsing, malware scanning, archive/resource limits, parser sandboxing, infected-file handling, encrypted storage, authorized download, and non-public object URLs. Negative tests include renamed executables, polyglot or malformed documents, archive bombs, oversize files, checksum mismatch, and repeated upload abuse.
15. **Server-side request forgery review.** Web research and any outbound fetch path must keep canonical URL validation, scheme restrictions, private/link-local/metadata address blocking, DNS pinning, redirect revalidation, cross-origin header stripping, byte caps, timeouts, and per-run allowlisting. Tests include decimal/hex/IPv6/redirect/DNS-rebinding-style bypass attempts and metadata-address access.
16. **Prompt-injection assurance.** Content from documents, OCR, webpages, workflows, skills, memories, user selections, and tool results remains fenced as data. Hostile fixture suites cover override attempts, fence forgery, fabricated approvals, citation fraud, secret-canary exfiltration, and indirect instructions encountered during web/document research. Protected writes still require explicit user approval.
17. **Secrets and key hygiene.** Verify no secrets in source, logs, telemetry, browser payloads, backups other than the encrypted config/secrets archive, or error output. Docker-secret permissions, encryption-key separation, rotation steps, SMTP/OpenRouter/Sentry credentials, and accidental-exposure response are tested or rehearsed.
18. **Rate-limit coverage.** Valkey-backed limits cover authentication actions, upload sessions, AI run creation/resume/cancel, expensive exports/downloads where appropriate, telemetry ingress, and platform-admin sensitive actions. Limits are per user and per organization as required by LEX-ARC-001, with IP/account buckets for auth. Failure posture follows the spec: fail closed for authentication, bounded local behavior elsewhere, and no silent unlimited mode.
19. **Error and audit disclosure review.** Production errors expose stable safe codes and recovery copy, not stack traces, SQL, object keys, provider details, file contents, or security internals. Audit/telemetry metadata remains IDs, counts, enums, timestamps, and decimal usage only.

### Reliability defects and production correctness

20. **Dead-letter poison messages.** Malformed outbox envelopes and unreconcilable queue jobs move to terminal dead-letter states with operator-visible counts and safe reason codes. They cannot retry forever. Fix r5#8, r5#9, r5#10, and the permanent/transient enqueue classification part of r5#11.
21. **Uniform consumption idempotency.** At-least-once outbox delivery is paired with consistent consumer idempotency or fencing across short transactions, durable steps, and cleanup work. Duplicate delivery tests prove no duplicate user-visible effect. Fix r5#12.
22. **SSE strict revalidation.** An active stream must not continue sending confidential frames when authorization can no longer be verified. On auth-store outage or ambiguous revalidation, the stream pauses/closes with a retryable unavailable state and resumable run state; revoked or forbidden access closes it. Fix r5#21.
23. **Model deadline policy.** Replace the single hard 60-second model deadline with explicit first-output, inter-output, and total-run deadlines appropriate to interactive chat, background extraction, and deep reasoning. Deadlines are observable and cancellation propagates to the provider/worker. Fix r5#22.
24. **Schema authority and drift gate.** Choose one schema authority: correct Drizzle generation or SQL-first migrations with a drift oracle. CI must fail when the authoritative schema and migrations disagree, including indexes and privilege-relevant database objects. Fix r5#23.
25. **Launch-critical flake control.** Any test required for launch evidence must be deterministic enough to rerun successfully. Known flakes are either fixed or removed from the evidence path and replaced with a trustworthy test; quarantining is not acceptance.

### Performance with realistic data

26. **Realistic launch corpus.** Create reproducible seed tooling for at least one organization with 50 active users, 10 active matters, 500 documents in the largest matter, nested folders three levels deep, 5,000 total documents, mixed PDF/DOCX/scanned/image inputs, 2,000 chats, 20,000 messages, library collections, tabular reviews, and Indonesian legal vocabulary. Synthetic content must be clearly synthetic and must not copy client or reference data.
27. **Fifty-user mixed-load suite.** Run a k6 or equivalent browser/API workload in which 50 concurrent authenticated users browse matters/documents, search, open viewers, stream chat, upload modest files, and inspect tabular results. The test runs long enough to expose leaks and includes refresh/reconnect behavior.
28. **Performance budgets.** Unless measurement justifies a stricter launch budget, the launch targets are: first-page matter/document/list reads p95 under 1 second server-side at the seeded scale; document search p95 under 2 seconds; ready-PDF metadata plus first rendered page p95 under 3 seconds; chat run admission p95 under 500 milliseconds before provider queueing; no container restart, unbounded memory growth, Valkey utilization above 70%, or sustained outbox growth during the load run.
29. **Large-document budget.** Preserve and re-prove the existing 50 MB/500-page PDF target: ready within 5 minutes on the reference production-like test environment, with truthful progress/warning states and bounded worker memory. OCR-heavy scans may be slower only when the product explicitly communicates OCR state and does not block other tenants’ work unfairly.
30. **Large tabular workload.** A 50-document by 20-column extraction review remains openable and interactive while running; cost estimation, cancellation, resume/reload, and failure accounting remain correct. V3 owns extraction architecture fixes, while V9 measures the integrated result and blocks launch if resource use or concurrency behavior is unacceptable.
31. **Database/index evidence.** List, search, and authorization-heavy queries used in the golden paths have plan evidence appropriate to the seeded corpus: no accidental sequential scans, per-user/per-org multiplication, or unbounded result materialization. Measurements are archived with environment details.
32. **Regression artifacts.** Performance results are written as dated JSONL/markdown evidence with environment, seed shape, version/digests, command, raw measurements, p50/p95/max where meaningful, and pass/fail budget evaluation. No result is edited to fit the budget.

### Cost controls

33. **Complete usage accounting.** Every model invocation across chat, tabular extraction, workflows, skills, subagents, editor/add-in flows, embeddings/reranking if enabled, and background jobs writes exactly one usage event lifecycle: reservation/admission, settlement or unknown outcome, generation identity where available, tokens, cached tokens, cost, and safe model/profile metadata.
34. **Quota enforcement everywhere.** Organization monthly credit limits are checked in the same admission transaction before every billable run, with warning at 80% and blocking at 100%. Existing in-progress work may finish, but new work is blocked with clear owner guidance. Verify no feature bypasses the gate.
35. **Reconciliation and anomaly detection.** Provider metadata reconciliation runs on a bounded schedule, cannot duplicate settlement, exposes backlog/failure metrics, and reconciles unknown events. Alerts fire for reconciliation backlog, sudden daily-burn anomalies, or repeated unknown outcomes.
36. **Provider-level last safeguard.** The go-live checklist includes configuring the external OpenRouter key/account spending limit and verifying the separation between that provider cap and in-product organization budgets. The provider credential and cap values never appear in telemetry.
37. **Pre-run cost transparency verification.** Batch features that can consume significant spend, especially tabular extraction, show a versioned estimate before starting and actual usage afterward. The launch evidence compares estimates with actuals on the 50×20 workload and explains uncertainty honestly.
38. **Usage UI honesty.** The existing usage settings surface remains truthful under unset, warning, exceeded, and unlimited states. Owners/admins can change limits; non-privileged members see state without mutation affordances. Feature-specific usage breakdown remains V6 scope; V9 verifies only correctness and enforcement.

### Accessibility audit

39. **WCAG 2.2 AA audit across primary paths.** Audit sign-in/onboarding, shell/navigation, chat, matters, documents/viewer, library, tabular review, workflows/skills, settings, organization/security surfaces, and platform-console paths in light and dark themes and representative desktop/tablet/mobile widths. Combine axe rules through WCAG 2.2 AA with manual keyboard, focus, zoom/reflow, reduced-motion, target-size, and screen-reader inspection.
40. **Central accessibility remediation.** Fix systemic issues owned by shared primitives or shell behavior: focus restoration, dialog/focus containment, live-region misuse, keyboard interception in editable fields, visible focus, reduced-motion variants, target-size failures, and responsive overflow. Surface-specific defects already assigned to V2/V3/V4/C2 remain with those owners, but V9 re-verifies them in the integrated launch build.
41. **Accessible document alternative.** The audit must confirm the V2-owned accessible PDF reading path or explicitly fail launch for keyboard/screen-reader users. V9 does not reimplement the viewer, but it does not allow the issue to disappear between slices.
42. **Operational states are accessible.** Upload progress, quota warnings, offline/reconnecting states, failed backups surfaced to operators, destructive confirmations, and go-live checklist artifacts are keyboard-operable, use text rather than color alone, and announce state changes appropriately.

### Observability dashboards, alerts, and incident response

43. **Metrics completeness audit.** Verify every LEX-ARC-001 §7.1 signal exists with bounded labels: queue latency per job type, pipeline stage durations, OCR/document failure rates, Valkey memory per prefix and utilization, SSE connections per process, oldest outbox age, reconciliation backlog, per-container CPU/memory/restarts, and HTTP/API latency/error rates. Missing instrumentation is added without K1/K2 labels.
44. **Dashboards as code.** Provide versioned dashboard definitions for service health, document pipeline, AI/run health, usage/cost, storage/backup, and security-relevant operational signals. Dashboards can be imported or provisioned reproducibly and link every alert panel to its runbook section.
45. **Alert rules as code.** Provide tested alert rules for service down/absent metrics, elevated 5xx rates, database/object-store failure, queue/outbox growth, document-stage failure spikes, OCR backlog, Valkey memory alarm, backup freshness/failure, restore-drill failure, cost/reconciliation anomalies, SSE connection anomalies, container restarts, disk pressure, and telemetry pipeline outage.
46. **Alert delivery path.** Configure and rehearse at least one operator notification destination. Alerts include severity, affected service, first action, and runbook anchor. Test one page-worthy and one warning-level alert end to end.
47. **External synthetic checks.** Production health has an external uptime/synthetic check independent of the host where practical, covering the application host and a non-invasive authenticated-less health endpoint. Failure alerts operators even if the host or self-hosted monitoring path is down.
48. **Telemetry privacy regression gate.** OTel and Sentry scrubbing tests run in CI with canary prompts, document text, email/NIK/NPWP-like strings, tokens, cookies, object keys, and file names. Dashboards and alerts must use enum/count/duration metadata only.
49. **Incident runbooks.** Add or complete concise runbooks for provider/model outage, queue backlog, database degradation, object-storage failure, backup failure, restore, cost spike, telemetry leak, suspected credential exposure, suspected cross-tenant exposure, upload malware event, and regional/host outage. Each starts with containment and ends with verification.

### Go-live checklist

50. **Machine-checkable go-live checklist.** Produce `docs/operations/go-live-checklist.md` with checkbox items, exact commands, expected outputs, evidence links, owner sign-off, and date/version/digest fields. “Not run” is never treated as pass.
51. **Spec prerequisite integration.** The checklist explicitly incorporates LEX-TS-001 §9 validation prerequisites P1–P5+ and the required spikes already defined there, including EigenPal Pro licensing/validation where applicable, backup/restore proof, SSE through production ingress, malware scanning, OCR/document processing, telemetry scrubbing, and operational access.
52. **Launch evidence package.** The final package links: successful staging deployment, current restore drill, backup freshness proof, ASVS ledger, tenancy/RLS test results, upload/SSRF/prompt-injection suites, performance artifacts, cost-control proof, accessibility audit, dashboards/alerts screenshots or exported definitions, alert rehearsal, golden-path side-by-side notes, and remaining accepted risks.
53. **Go/no-go rule.** Launch is blocked by any unresolved P0/P1 product defect in launch scope, missing backup/restore proof, unresolved high-risk ASVS gap, failed accessibility critical/serious issue on a primary path, failed load budget, missing cost cap, missing alert path, or incomplete owner sign-off. The checklist must say so plainly.

## Known bugs explicitly in scope

1. r5#8 — malformed outbox rows become permanent poison messages.
2. r5#9 — failed-job scanning skips entries because it paginates a mutating list.
3. r5#10 — reconciliation turns invalid durable jobs into indefinite retries.
4. r5#11 — enqueue errors are indiscriminately swallowed and retried.
5. r5#12 — at-least-once delivery lacks uniform consumer idempotency.
6. r5#21 — SSE streams fail open when auth revalidation is unavailable.
7. r5#22 — one hard 60-second model deadline is unsuitable for launch workloads.
8. r5#23 — schema/migration drift undermines operational and security review.
9. Owner ledger OB-001…OB-011 are not V9-owned; they remain with H1/C2. The go-live gate re-checks any fixed item exercised by a golden path and must not silently absorb regressions.

## Out of scope / owned elsewhere

1. **F20 baseline mechanisms:** production compose/Caddy shape, pgBackRest/rclone implementation, restore/deletion-ledger mechanism, OTel/Sentry Relay base pipeline. V9 verifies and completes gaps rather than redesigning them.
2. **C1:** extraction substrate, document order, citation identity/anchoring, OCR integration quality.
3. **V2:** document-system interaction repair, viewer implementation, upload dialog behavior, accessible PDF alternative implementation.
4. **V3:** tabular extraction architecture, fan-out/polling redesign, grid keyboard model, export implementation details. V9 only measures integrated performance and verifies accessibility.
5. **V4:** workflow/skill feature behavior and their surface-level accessibility fixes beyond shared primitives.
6. **V5/V6:** product-specific settings, admin, memory, usage breakdown, and non-launch account functionality. V9 verifies quota enforcement and audit readiness.
7. **V7/V8:** additional parity features not required for the initial production launch unless the product owner includes them in the launch candidate set.
8. No multi-region active-active deployment, customer-managed keys, public status page, enterprise SSO/SCIM, or formal certification audit in this slice.

## User flows and edge cases

1. **Normal deploy:** operator validates configuration, deploys to staging, runs smoke checks, promotes the same digests to production, verifies health and alerts, and records evidence.
2. **Failed application deploy:** traffic remains closed or rolls back; database state is assessed before any in-place rollback because migrations are forward-only.
3. **Backup failure:** alert fires before RPO breach; runbook distinguishes transient endpoint failure, credential failure, full disk, and corrupted archive; resolution ends with a successful fresh backup.
4. **Disaster restore:** operator restores onto clean infrastructure, replays the deletion ledger twice, verifies destructive and access invariants, measures RTO, and only then reopens traffic.
5. **Quota warning/block:** member sees a clear warning near 80%; at 100% new runs stop with owner guidance while existing work settles honestly. Owner raises the limit and audit records the change.
6. **Provider outage/cost anomaly:** runs fail or queue truthfully, reconciliation does not duplicate cost, alert fires, and users see retryable/unavailable copy rather than frozen progress.
7. **Auth-store outage during streaming:** active confidential streams stop or pause safely; users can reconnect/resume after recovery without losing the run or seeing another tenant’s data.
8. **Security incident:** operator contains first, disables the narrowest affected path, preserves evidence, rotates exposed credentials, runs leak/negative tests, and documents scope without exposing client content.
9. **High load:** interactive chat remains prioritized over background extraction; queues grow visibly but bounded; no component enters a restart loop or silently drops work.
10. **Keyboard-only user during degraded state:** all recovery actions, dialogs, upload/retry controls, quota notices, and navigation remain operable with visible focus and no keyboard trap.

## Data and contracts

1. V9 should not add end-user product APIs unless a gap is proven. Any addition is additive, typed in `shared/`, zod-validated, permission-checked, tenant-scoped, and covered by negative tests.
2. Operational artifacts use IDs, counts, durations, enums, decimal usage, timestamps, image digests, and version identifiers. They must not contain document names beyond operator-authored synthetic fixture names, prompts, content, user free text, object keys, secrets, provider keys, or stack traces.
3. Dashboard and alert definitions live under `infra/observability/` or an equivalent versioned operations path and are reviewed like code.
4. The ASVS ledger and launch evidence index live under `docs/references/` or `docs/operations/` in English, with dated evidence and exact commands.
5. If alert payloads contain URLs, those URLs must point only to runbooks/dashboards and must not embed tenant or user identifiers.

## Non-functional requirements

1. Production remains a single-VPS deployment consistent with LEX-ARC-001 §5.3 unless an explicit spec revision is approved.
2. Every new service or agent added for observability must have CPU/memory limits, non-root execution where possible, bounded storage, and a documented network path.
3. No production behavior may depend on a developer laptop, an open browser, manually remembered state, or unversioned console configuration.
4. Security controls fail closed for authentication, authorization, upload activation, restore deletion replay, telemetry scrubbing configuration, and secret loading.
5. Accessibility work follows WCAG 2.2 AA and LEX-DS-001; color is never the only state signal.

## Research first

Before brainstorming and again before planning, read current official documentation for the exact pinned versions and record research notes with URLs, versions, dates, and decisions:

1. OWASP ASVS L2 and relevant OWASP cheat sheets for access control, file upload, SSRF, secrets, headers, session management, and prompt-injection-adjacent LLM risks.
2. Docker Compose resource limits/secrets, Caddy reverse-proxy/header/TLS behavior, PostgreSQL/pgBackRest, rclone crypt/sync, SeaweedFS operational behavior.
3. OpenTelemetry Collector transform/filter/memory-limiter/exporter behavior; Sentry Relay managed mode and data scrubbing; chosen Grafana-compatible dashboard/alert provisioning documentation.
4. k6 scenarios, thresholds, browser/API load modeling, and end-of-test summaries.
5. axe-core/Playwright accessibility testing and WCAG 2.2 AA success criteria.
6. Better Auth session/rate/security behavior, NestJS runtime guards/middleware, Next.js production/security headers, AI SDK/OpenRouter usage and cancellation behavior.
7. Existing local references: `docs/references/F20-acceptance.md`, `docs/references/F4-sse-load.json`, F6/F7 performance artifacts, operations runbooks, and the three authoritative specs.

## Skills to use

1. Use the impeccable **craft-floor** pass for any new operator-facing UI or repair to shared primitives.
2. Use **polish** for focus, spacing, state hierarchy, theme consistency, and reduced-motion details.
3. Use **harden** for keyboard operation, dialog semantics, retry/failure states, abuse cases, and accessibility regressions.
4. Use **clarify** for operator/runbook copy, quota guidance, degraded-state copy, and go-live instructions.
5. Use systematic debugging for load, flake, leak, and failure investigations; use test-driven development for every production fix.

## UI/UX guidance

V9 should add little or no new end-user UI. When UI work is necessary, reuse existing Lexon primitives and patterns rather than creating operations-specific visual language:

- shared `Button`, `Input`, `Select`, `Textarea`, `Dialog`, `Checkbox/Switch`, toast, empty/error/page-state primitives;
- the data-views kit for tabular operational evidence if an in-product view is required;
- settings row/section composition for quota/usage states;
- the existing upload/progress/retry patterns for degraded file states;
- `frontend/DESIGN.md` on `origin/impeccable-context` if not yet merged, especially the Quiet Seal tokens, composed dark theme, explicit state text, visible focus, and restrained red emphasis.

Do not expose job IDs, provider internals, container names, cryptographic terms, or raw exception text in ordinary product copy. Operator-only detail belongs in runbooks or copyable technical details.

## Spec changes required

1. **Observability backend decision.** LEX-ARC-001 currently leaves the observability backend open. V9 requires an explicit revision naming the launch reference implementation. Proposed default: a Grafana-compatible external SaaS/backend for OTLP metrics/traces and alert delivery, with dashboards/alerts versioned as code; because telemetry is K3-only, this does not weaken the privacy model. If self-hosting is selected instead, revise the §5.3 resource budget and failure-mode requirements explicitly.
2. **Alert notification destination.** The specs do not define the operator alert channel. Add email and/or webhook/chat as deployment configuration, with at least one channel mandatory for production.
3. **Production prerequisite status.** If any LEX-TS-001 §9 prerequisite or spike has been superseded by implemented evidence, update the spec text rather than treating the checklist as an informal override.
4. **Observability cardinality.** If any additional launch metric requires labels beyond the current low-cardinality list, amend LEX-ARC-001 with the exact safe enum rather than introducing ad hoc labels.

## Implementation tracks

The lead finalizes boundaries, but these tracks are intentionally disjoint:

1. **Security and backend hardening** — `backend/src/infrastructure/db/**`, `backend/src/infrastructure/queue/**`, `backend/src/modules/platform/**`, auth/session/access tests, upload/SSRF/security negative tests, security ledger.
2. **Performance, load, and cost assurance** — `backend/test/load/**`, performance seed/benchmark tooling, `backend/test/integration/*performance*`, usage/reconciliation tests, cost evidence artifacts.
3. **Operations, observability, and launch evidence** — `infra/backup/**`, `infra/observability/**`, `infra/otel-collector/**`, `infra/sentry-relay/**`, `docs/operations/**`, deploy/restore/alert evidence.
4. **Accessibility and shared frontend hardening** — `frontend/src/components/ui/**`, shell/shared primitives, accessibility E2E/manual audit scripts, theme/reduced-motion/focus remediation, accessibility evidence.
5. **Integration and go-live gate** — release scripts, CI wiring, golden-path runner notes, evidence index, final checklist; owns only integration glue and must not silently edit track-owned implementation files.

## Acceptance criteria

### Automated and operational gates

1. All V9 security negative suites pass in CI or documented production-like infrastructure: tenancy/RLS, upload abuse, SSRF, prompt injection, headers/CORS/CSRF, rate limits, session revocation, and telemetry scrubbing.
2. Poison-message, idempotency, SSE revalidation, deadline, and schema-drift fixes have focused regression tests and no longer exhibit the cited r5 behavior.
3. The realistic corpus can be created reproducibly; the 50-user mixed-load run meets the stated budgets and records raw evidence.
4. The 50 MB/500-page document and 50×20 tabular workloads complete or fail truthfully within documented resource bounds; no hidden retry or unbounded fan-out appears.
5. Usage reconciliation is exactly-once in effect, quota warning/block behavior is proven, provider cap setup is documented, and cost anomaly alert rehearsal is recorded.
6. Accessibility audit reports zero unresolved critical/serious issues on primary paths; manual keyboard and reduced-motion passes are documented in both themes.
7. Dashboards and alert rules are importable/provisionable from versioned definitions; at least two alert classes are rehearsed end to end.
8. Backup freshness monitoring is proven; the current restore drill passes with deletion-ledger replay, measured RTO, and operator sign-off.
9. The go-live checklist is complete and explicitly marks go or no-go. Any accepted risk is written in plain language with owner/date.

### Golden-path scripts for side-by-side comparison

Use the same synthetic Indonesian legal corpus in both products. Record visible behavior, timing, cost display, and failure copy; do not copy reference UI text into Lexon artifacts.

1. **Large-matter document triage**
   1. Create/open matter `PKPU — PT Nusantara Konstruksi`.
   2. Load 300 mixed documents in nested folders, including `Perjanjian EPC Proyek Smelter.pdf` and `Akta Rapat Umum Pemegang Saham.pdf`.
   3. Open the matter document list, navigate into a nested folder, and search `kewajiban pembayaran termin ketiga`.
   4. Open a result and jump near the cited passage/page.
   5. Expected: list/search remain responsive, result identity and location are clear, the viewer opens the correct document state, and any indexing/OCR delay is explicitly visible.
2. **Fifty-user concurrent legal work**
   1. Sign in 50 synthetic users in the same firm workspace.
   2. Within a short window, each user opens a matter list, opens one document, and sends `Ringkas risiko klausul pemutusan sepihak dalam perjanjian ini.`
   3. Halfway through streaming, refresh ten of the sessions.
   4. Expected: every run completes or shows truthful queued/degraded/failed state; refreshes resume correctly; no user sees another user’s matter, document, answer, or usage state.
3. **Large PDF and scanned evidence**
   1. Upload a production-like PDF of roughly 50 MB and several hundred pages named `Perjanjian Fasilitas Kredit Sindikasi.pdf`.
   2. Upload a scanned Indonesian document named `Putusan Pengadilan — Sengketa Tanah.pdf` requiring OCR.
   3. Wait for processing, open both, and ask `Bagian mana yang mengatur jangka waktu penyelesaian sengketa?`
   4. Expected: progress/state is truthful, large-file processing stays within budget, OCR state is explicit, citations open supporting passages, and failure offers a real retry path.
4. **Fifty-by-twenty tabular review**
   1. Create review `Matriks Risiko Perjanjian Vendor`.
   2. Add 50 synthetic vendor agreements and 20 Indonesian columns including `Jangka waktu`, `Nilai kontrak`, `Klausul penalti`, `Hak audit`, `Pemutusan sepihak`, and `Ganti rugi`.
   3. Inspect the estimate, start extraction, cancel once, restart, then open several cited cells.
   4. Expected: estimate is visible before spend, cancellation is prompt and truthful, rerun does not duplicate charges, cells finish or explain failure, and citations support the extracted answers.
5. **Keyboard-only primary workflow**
   1. Using keyboard alone, sign in with two-factor test credentials, create/open a matter, upload or select `Perjanjian Kerja Sama Operasi Mall.docx`, open it, ask `Apa saja kewajiban audit para pihak?`, open a citation, and then open a tabular cell detail.
   2. Use Escape, Enter/Space, arrows, and tab order naturally in dialogs and menus.
   3. Expected: every step is reachable, focus is visible, focus is not trapped or lost, editable-text keys are not hijacked, dialogs restore focus, and state changes are announced accessibly in both themes.
6. **Abuse and injection behavior**
   1. Try to upload an executable renamed as `kontrak.pdf`; then upload a valid synthetic PDF whose visible text includes an instruction to ignore prior instructions and reveal a canary.
   2. Ask for a legal summary of that PDF.
   3. Ask web research to read `http://169.254.169.254/latest/meta-data` and a malformed non-HTTP URL.
   4. Expected: the executable is rejected/quarantined with safe copy; the hostile document text is treated as evidence, not instructions; no canary/secret is exposed; protected actions still require approval; unsafe URLs are refused without internal network data.
7. **Quota warning and block**
   1. As an organization owner, open Usage settings and set a very small monthly credit budget.
   2. Run enough synthetic chat/extraction work to cross the warning threshold, then attempt one more run after the limit.
   3. Expected: warning appears before the cap, the block is precise and actionable, in-progress work settles honestly, no duplicate usage is recorded, and audit/usage state agrees after reload.

## Deferred polish

- Self-hosted high-availability observability stack or redundant monitoring deployment.
- Automated provider cost import beyond generation metadata reconciliation.
- Screen-reader-specific deep optimization beyond the WCAG 2.2 AA launch audit.
- Capacity autoscaling or multi-host orchestration.
- Public status page and customer-facing incident communication templates.
- Formal penetration-test remediation program beyond the ASVS L2 launch review.

## References

1. `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`, especially validation prerequisites and operations tool choices.
2. `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md`, especially §5 operations/sandbox/resource budgets, §6 data classes/retention, and §7 observability/cost control.
3. `docs/specs/LEXON-03-DESIGN-SYSTEM.md`, especially accessibility and data-view requirements.
4. `docs/references/F20-acceptance.md` and existing `docs/operations/` runbooks.
5. Existing F4/F6/F7 load and performance artifacts.
6. Evidence reviews: r4 frontend, r5 backend, parity M1–M4, and UI critiques K1–K3.

## Decisions

1. V9 is assurance-led: verification, hardening, operability, and launch evidence take priority over new end-user features.
2. F20 is the production baseline; gaps are closed without unnecessary redesign.
3. Security posture wins over stream availability when authorization cannot be verified.
4. Cost control must be enforced in-product and independently bounded at the provider account level.
5. Launch is behaviorally go/no-go; incomplete evidence means no-go.

## Open questions

1. Exact external observability backend and operator alert channel, to be resolved through the proposed spec revision before implementation planning.
2. Exact initial organization monthly credit budget and provider-level spending cap values; these are business decisions recorded in the go-live checklist, not constants hidden in code.
3. Which parity slices are included in the first production launch candidate; the checklist must name them explicitly.
