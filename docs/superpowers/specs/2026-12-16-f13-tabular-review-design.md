# F13 Tabular Review design

Date: 2026-12-16  
Status: STOP (a) candidate — awaiting human adjudication  
Migration block owned by this slice: `0180–0199` only. Prototype revision: `r31`.

## Intent

Indonesian legal teams need to compare dozens of contracts or diligence documents through a citation-backed matrix without turning each cell into a separate model call or degrading interactive Chat. F13 adds a Tabular Review workspace supporting 50 document rows × 20 typed extraction columns, live progress, verified citations, table-scoped chat, within-organization sharing, and safe asynchronous XLSX export.

The design follows LEX-ARC-001: the API is a producer and authorization boundary; `ai-worker` owns model execution and the feature-agnostic AI Run Engine extension points; `document-worker` alone owns ExcelJS and has no internet access. Matter reviews inherit F6 membership, role, and ethical-wall authorization. Standalone reviews are organization-scoped and shareable only inside the same organization.

## Research notes

| Source                                                                                                                                 |                 Exact version |  Date read | Decision supported                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------: | ---------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm registry metadata                                                                                                                  | `@tanstack/react-table@9.3.1` | 2026-12-16 | Exact pin is MIT and aged.                                                                                                                                                                                                                                                                                                                                             |
| https://tanstack.com/table/latest/docs/framework/react/quick-start                                                                     |               v9 current docs | 2026-12-16 | Use `useTable`, mandatory static `tableFeatures({})`, and `table.FlexRender`; do not use removed v8 assumptions.                                                                                                                                                                                                                                                       |
| https://tanstack.com/table/latest/docs/framework/react/guide/migrating                                                                 |               v9 current docs | 2026-12-16 | Features are opt-in/tree-shaken; avoid `useLegacyTable` for new product UI.                                                                                                                                                                                                                                                                                            |
| https://tanstack.com/virtual/latest/docs/framework/react/react-virtual                                                                 |         `3.14.x` current docs | 2026-12-16 | Use independent vertical/horizontal virtualizers; use `useFlushSync:false` under React 19 where lifecycle flush warnings or rapid streaming appear.                                                                                                                                                                                                                    |
| `docs/references/F13-s4-spike/grid-metrics.json`                                                                                       |          exact installed pins | 2026-12-16 | 50×20 grid virtualization is sufficient: 112/1,000 cells rendered, p95 frame 16.8 ms, zero long tasks in Chromium.                                                                                                                                                                                                                                                     |
| BullMQ prioritized jobs, worker concurrency, global concurrency/rate limit, cancellation, parallelism pages at https://docs.bullmq.io/ |               v6 current docs | 2026-12-16 | BullMQ worker concurrency is local; queue global limits are queue-wide, not org-scoped. Priority is intra-queue only, lower number first, and unprioritized jobs precede prioritized jobs. Therefore use separate `ai-batch`/`ai-interactive` lanes, explicit nonzero batch priority, and application-level Valkey permits per org.                                    |
| `docs/references/F13-s4-spike/queue-fairness-metrics.json`                                                                             |                `bullmq@6.5.3` | 2026-12-16 | Shape keeps per-org active jobs at cap and interactive probe p95 at 1.8 ms under saturated batch load.                                                                                                                                                                                                                                                                 |
| https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data plus installed type/runtime behavior                                    |                  `ai@7.0.159` | 2026-12-16 | Use `generateText` with `instructions` (system messages inside `messages` are rejected), `Output.object({schema})`, and validated `result.output`; structured output participates in step accounting.                                                                                                                                                                  |
| `docs/references/F13-s4-spike/cost-export-metrics.json`                                                                                | `ai@7.0.159`, `exceljs@4.4.0` | 2026-12-16 | One-call-per-document produced exactly 50 calls for 50×20; deterministic cost error 6.7178%; structured outputs validated.                                                                                                                                                                                                                                             |
| ExcelJS raw GitHub README                                                                                                              |                       `4.4.0` | 2026-12-16 | Use streaming `ExcelJS.stream.xlsx.WorkbookWriter`, row `commit()`, worksheet `commit()`, workbook `commit()` for bounded memory. OSV-reported vulnerable transitive `unzipper`/`uuid` resolutions are overridden only inside ExcelJS's dependency closure to fixed aged versions (`0.12.5`/`11.1.1`); real ExcelJS require-path load tests and the export spike pass. |
| Generated XLSX XML inspection in spike                                                                                                 |               `exceljs@4.4.0` | 2026-12-16 | Apostrophe-neutralized `=`, `+`, `-`, `@` strings serialize as string cells with zero `<f>` elements.                                                                                                                                                                                                                                                                  |
| Existing Lexon architecture and code seams                                                                                             |                current `main` | 2026-12-16 | Reuse forced-RLS/composite-key pattern, `withTenant`, F8 citation verification, F12 stream admission/semaphore and stream replay, F17 usage reservation/settlement, F18 deletion lanes, and the existing Valkey permit style.                                                                                                                                          |

A documentation discrepancy is explicitly escalated: the brief's TanStack Table `/docs/introduction` URL returns 404. The maintained v9 entry points are `/docs/overview` and `/docs/framework/react/quick-start`; this is a documentation-path correction, not a dependency-version change.

## Spike S4 outcome and consequence

Spike evidence is committed in `docs/references/F13-s4-spike/` and passes all scripted thresholds. It supports the planned architecture:

1. TanStack Table + TanStack Virtual can handle the target grid with two-axis virtualization and frequent in-place updates.
2. Separate queue lanes plus application-enforced per-org permits can bound batch work without measurable interactive starvation.
3. One structured-output call per document is feasible and produces the required approximate call count.
4. Streaming ExcelJS export can produce bounded formula-safe workbooks in the document-worker boundary.

Limit: no live provider credential was present. Cost evidence uses a deterministic provider-boundary emulator. This is enough to choose the design, but STOP (c) must repeat calibration against actual provider-reported usage and settled `usage_events`; the implementation plan includes that as a blocking acceptance task.

## Goals

- Matter-scoped and standalone reviews with uniform fail-closed authorization.
- Typed columns, exact pinned `document_version_id` rows, and granular stale/retry/manual-edit semantics.
- Default one model call per document row covering all compatible columns.
- Per-cell verified citations using the existing F8 server-side verification pipeline.
- Live `review:{id}` SSE with replay and PostgreSQL snapshot recovery.
- `tabular_chat` implemented only through AI Run Engine profile/context-provider extension points.
- F17 pre-run estimate, quota admission, usage settlement, and audit for every model call.
- Async formula-safe XLSX export strictly inside `document-worker`.
- F18 zero-orphan deletion convergence including streams, export artifacts, shares, cells, chats, and Legal Hold.
- WCAG 2.2 AA, keyboard grid navigation, and non-color status cues.

## Non-goals and anti-goals

- No contract-playbook rule matching (F15), workbook import, subagent delegation, external connectors, Word add-in, or CRDT collaborative editing.
- No feature-specific branches in the core AI Run Engine loop.
- No plaintext K1 in ops tables, logs, metrics, traces, audit metadata, errors, SSE event IDs beyond opaque IDs, or committed artifacts.
- No product frontend implementation before STOP (b) prototype adjudication.
- No migration outside `0180–0199`.

## Approaches considered

### A. Cell-per-job extraction

One job/model call per cell is simple and naturally isolated, but turns the target workload into roughly 1,000 calls. It multiplies cost, prompt duplication, queue pressure, and cache miss volume. Rejected.

### B. Document-per-job extraction with automatic splitting (selected)

One `ai-batch` job represents one document row and normally one structured-output call covering all compatible columns. The worker splits only when schema/model/token constraints require it. This yields about 50 calls for 50×20, preserves a stable cacheable prefix, and keeps cell-level failure isolation by validating and writing cells independently. This is the architecture's stated unit of work and is supported by S4.

### C. Whole-review single call

One call for many documents minimizes call count but creates huge prompts, weak fault isolation, poor cancellation, worse citation mapping, and a single point of failure. Rejected.

### D. BullMQ priority as the only fairness mechanism

Job priority cannot span separate queues and BullMQ Pro group features are not part of the selected OSS dependency. Priority also does not enforce per-org concurrency. Rejected as insufficient; priorities remain useful only within `ai-batch`.

## Detailed design

### Data model

All tables use `app` schema, organization-composite keys/foreign keys, forced RLS through fail-closed `NULLIF(current_setting(...))` predicates, narrow `lexon_app` grants, and the established RLS test pattern. Planned tables:

- `tabular_reviews`: org/id, nullable matter reference, name, creator, timestamps, deletion metadata. Exactly one of matter-scoped or standalone semantics is derived from nullable `matter_id`.
- `tabular_columns`: org/review/id, position, label, extraction question, output type, bounded schema/options metadata, optional model override, version.
- `tabular_rows`: org/review/id, position, pinned `document_version_id`, version.
- `tabular_cells`: org/review/row/column identity, status, typed value JSONB, reasoning, citation payload, verification state, manual-edit metadata, run/model/usage counters, optimistic version.
- `tabular_runs`: org/review/id, status, trigger/cancel actor, estimated and actual call/token/cost counters, cancellation generation, error code.
- `tabular_review_shares`: org/review/user, viewer/editor role, grantor, timestamps.
- `tabular_exports`: org/review/id, status, encrypted object identity, expiry, requester, completion/failure metadata.
- A narrow link table or existing chat-thread metadata connects review-scoped chat threads without duplicating chat messages.

Migration `0180` is reserved for the core schema. Additional migrations in `0181–0199` are append-only and must be collision-checked against `origin/main` immediately before use.

### Authorization

A single `TabularReviewAccessService` resolves a review by opaque ID inside the active org and returns an effective capability set. It enforces:

- Matter reviews: active org match, matter membership, Owner/Editor/Viewer capability, and ethical-wall admission.
- Standalone reviews: owner or active within-org share; organization membership revocation immediately closes access.
- Rows: every document version remains independently accessible and indexed at API admission and again in `ai-worker` immediately before model input construction.
- Export, SSE, chat, mutation, citation, and download routes use the same service. Denied matter, share, tenant, and ethical-wall cases use the established uniform response without revealing existence or metadata.

### API surface

Implement a NestJS `tabular-review` module with versioned Zod contracts in `shared/src/tabular-review.ts`:

- Review CRUD/list.
- Column create/update/reorder/delete.
- Row add/remove/reorder.
- Run estimate/start/cancel and cell retry.
- Manual cell update with optimistic version and explicit overwrite confirmation token where needed.
- Share list/grant/update/revoke.
- Export request/status/download.
- SSE `GET /reviews/:id/events` using `review:{id}`.
- Review-scoped chat thread creation/read/send through the existing chat transport/run-engine surface.

All mutation routes enforce role/capability and optimistic concurrency where lost updates matter. Viewer export is allowed, but viewer mutation and run control are denied.

### Extraction scheduler

`POST /runs` performs a transaction that validates columns/rows/access, computes an estimate, admits quota, creates a run and per-target cell states, then enqueues per-row jobs on `ai-batch` through the existing queue producer. Job payloads contain IDs and a run generation only — never document text or questions.

Use explicit nonzero batch priority (for example `8`) so future higher-priority batch work can precede it; do not rely on unset/zero priority because BullMQ treats it as highest. Interactive Chat remains in `ai-interactive`; there is no cross-queue priority assumption.

The batch worker uses the existing Valkey permit pattern with a small org-scoped slot count and lease TTL. Failure to acquire a permit delays the same job rather than spinning or starting model work. Worker concurrency remains bounded independently. Because BullMQ is at-least-once, all writes are idempotent on `(run_id,row_id,column_id,generation)`.

Cancellation writes a cancelled run generation. Waiting jobs check generation before work; active jobs receive/cooperatively observe abort through the worker `AbortSignal` and run-generation checks. Unstarted cells settle to a terminal cancelled/not-run state without stuck `running` cells.

### Extraction worker

For each document-unit job:

1. Re-resolve org, review, run generation, matter/share authorization, ethical wall, document-version access, and indexed status.
2. Select pending/error/stale target cells for that row. Skip manually edited cells unless the run carries an explicit overwrite confirmation.
3. Group compatible columns. Default is one group per row. Split only when a column model differs, combined schema complexity exceeds the configured threshold, or full document context exceeds budget.
4. Build one prompt per group with stable ordering: instructions/policy prefix, nonce-fenced untrusted document content, then ordered column questions. For oversized documents use F8 retrieval chunks instead of full text, preserving exact anchors.
5. Call `generateText` with `instructions`, `messages`, `Output.object({schema})`, explicit retry/timeout/abort behavior, and telemetry disabled for content-bearing fields.
6. Validate output against the combined Zod schema. Isolate malformed/missing individual cells as cell errors where possible rather than failing the whole row.
7. Verify citations through the existing F8 server-side verifier. Failed verification becomes explicit unverified state, never silently verified.
8. In one transaction write cell results, run counters, usage settlement, outbox audit events, and stream events. Record cached input tokens when the provider reports them.

The estimator shown to users is calibrated separately from any conservative quota reservation. Before run start it reports call count, token range, and cost. STOP (c) must compare these estimates to real provider-reported settled usage, not only emulator output.

### Cell state and freshness

State machine: `pending → running → done | error`; `done/error` may become `stale` when inputs change. Manual edit is orthogonal metadata (`manually_edited` plus note/version), not a hidden status. Editing a column invalidates only that column's non-manual cells. Replacing a row's document version invalidates only that row. Re-run targets only pending/error/stale cells and preserves `done` and manually edited cells unless explicit confirmation is present.

Manual edits use last-write-wins plus optimistic version/etag rejection. UI confirmation is required before extraction can overwrite manual values; the backend must independently enforce the confirmation token.

### Streaming

`review:{id}` uses the established Valkey Stream + SSE hub: one dedicated stream connection per process, multi-key `XREAD BLOCK`, heartbeat frames, controlled shutdown/reconnect, `Last-Event-ID` replay through `XRANGE`, and PostgreSQL snapshot recovery. Admission uses the F12 bounded semaphore. Event payloads contain IDs, statuses, counters, versions, and redacted/error codes only. Clients apply events in place by row/column key and reconcile with the authoritative snapshot after replay gaps.

### Table-scoped chat

Register a `tabular_chat` run profile and tabular context provider. The core engine remains feature-agnostic. The provider receives only authorized review IDs and emits a bounded nonce-fenced table summary plus retrieval/citation tool access. It must enforce token/byte bounds and redaction. When `tabular.read` is inactive, no instructions, schema bytes, tools, or provider metadata are added; the existing inactive 16,384-token real-eval envelope remains byte-exact.

Chat threads are organization/review scoped and inherit the same review access service. Viewers can read existing history if the brief grants it, but only editor-capable users may send/mutate where mutation is restricted by existing chat semantics; final behavior must match the brief and be tested explicitly.

### XLSX export

Export is asynchronous:

1. API authorizes, bounds input, creates `tabular_exports`, audits request, enqueues `doc-export` with IDs only.
2. `document-worker` reloads authorized export data, constructs a streaming workbook with Overview and Matrix sheets, neutralizes strings beginning `=`, `+`, `-`, `@` by apostrophe prefix, enforces row/cell/byte limits, encrypts/stores the object through the existing org-DEK/SeaweedFS path, and marks completion with an expiring download identity.
3. API serves a short-lived authenticated download with hygiene headers and audit event.

Static tests prove ExcelJS is imported only from document-worker-owned export code. Runtime tests inspect generated XML for zero formula elements and correct neutralization. `document-worker` remains network-isolated from model/provider egress.

### Privacy, audit, metrics, lifecycle

Logs/audit/metrics/traces may include org/review/run/job IDs, counts, statuses, hashes, token/cost counters, and safe error codes only. Exceptions thrown across boundaries use sanitized safe codes. Document text, questions, values, reasoning, citations quotes, and export contents are K1 and never enter those channels.

F18 deletion mapping covers review deletion, document deletion/version replacement, matter deletion, account deletion, org deletion, retention sweep, and Legal Hold. Deletes must remove or tombstone relational rows, shares, cells, runs, chats, outbox/audit linkage as policy requires, Valkey stream keys, export object bytes, and export metadata without orphans. Legal Hold produces typed 409 for destructive operations while preserving required data.

### Frontend architecture (post-STOP (b) only)

LEX-DS-001 v3.7 is the proposed design-system amendment for this new matrix pattern and remains subject to the same STOP (b) adjudication. Use the adjudicated r31 prototype. Product implementation uses TanStack Table v9 feature registration plus independent row/column virtualizers. Keep document label sticky, state icons/text in addition to color, stable scroll position during SSE updates, keyboard navigation, focus-managed drawer, assistant-ui chat side panel, share dialog, and export state. No product frontend work is authorized by this spec before STOP (b).

## Testing and eval strategy

- Forced-RLS, composite-key, negative tenant/matter/share/ethical-wall tests.
- API contract and authorization matrix tests.
- Worker idempotency, permit saturation, cancellation, splitting, malformed structured output, retry, stale/manual preservation, cache-token accounting, and no-K1 logging tests.
- F8 citation verification positive/unverified/low-confidence tests.
- SSE replay, gap recovery, heartbeat, semaphore saturation, and uniform denial tests.
- Excel formula injection, row/cell/byte bound, encrypted object, expiry, and static boundary tests.
- F17 reservation/settlement/audit exactness and quota refusal tests.
- F18 zero-orphan integration proofs including Legal Hold.
- Deterministic extraction/citation/stale/manual/injection evals and byte-exact inactive envelope regression.
- STOP (d): real-browser flow, axe, and adjudicated Linux visual capture before baseline promotion.

## Risks and open decisions for STOP (a) adjudication

1. Live-provider cost calibration is intentionally not claimed; STOP (c) must prove it.
2. The exact per-org batch slot count is a configuration decision; S4 proves mechanism, not production capacity. Begin with the existing architecture's conservative org cap and measure.
3. Full-document vs retrieval threshold must be derived from the selected model context and measured prompt sizes, with a hard safety margin.
4. Viewer chat send permissions need careful alignment with existing chat authorization semantics; read access is certain, mutation is capability-gated.
5. If reviewers reject emulator-based cost evidence as insufficient for STOP (a), implementation must pause until a live-provider spike is run.
