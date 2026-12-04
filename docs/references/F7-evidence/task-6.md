# F7 task 6 — direct upload sessions evidence

Date: 2026-12-03. Branch: f7-t6-upload-sessions (stacked on f7-t5-storage-contract).

## Scope delivered

Routes nested under `/projects/:projectId/upload-sessions` per the plan's
nesting latitude: create session (owner/editor, rate-limited), get session,
complete file (idempotent), cancel session. Viewer 403; non-member, denied
member, nonexistent project, invisible project collapse to one 404 shape.

## Schema gaps found and fixed (migration-gap class, same as task 4)

Two pre-existing schema gaps blocked completion; both predated task 6 and were
invisible until the first transaction exercised them end to end:

1. **ops.outbox queue CHECK** (migration 0015) admitted only
   `ai-interactive`/`ai-batch`. The TypeScript `JobQueue` union has carried
   `'document'` since task 2, but no migration widened the database check.
   Fixed by `0055_outbox_document_queue.sql` (drop + recreate with the
   widened list; rewind is the exact inverse).
2. **auth.lexon_validate_audit whitelist** (latest body in 0049) had 32 event
   types but none of the document family the task-2 zod union carries, so
   every document audit insert raised 23514 "Invalid audit event" inside the
   definer function. Fixed by `0056_document_audit_events.sql` — CREATE OR
   REPLACE with eleven document WHEN cases mirroring the zod shapes exactly
   (uuid-shaped metadata ids, per-type fixed outcomes, the safe reason
   vocabulary, no names/keys/content anywhere). Rewind drops the function and
   replays the 0049 body, the house pattern for validator rewrites.

Both rewind links were added to the newest-to-oldest chain in
`testing/provision.ts` and verified through the populated-upgrade replay.

## Diagnosis method (for the record)

The API error filter deliberately hides postgres constraint detail, so the
23514 was bisected with a probe replicating the transaction statement by
statement through the real repositories as the lexon_app role: document
insert, version insert, outbox append, file completion update all passed; the
audit insert raised the violation. Probe file deleted after diagnosis.

## Test evidence

RED proven before implementation: missing routes returned 404.

`backend/test/integration/document-uploads.spec.ts` — 11/11 passing:

- authorization matrix: owner/editor create 201, viewer 403, non-member and
  cross-org collapse to the same 404 body shape;
- manifest validation: count/size/type/duplicate-choice refusals with safe
  codes, per-org scoping;
- quarantine keys: random shape `quarantine/<org>/<session>/<file>/<random>`,
  no file names in any key, 20 distinct keys in a 20-file batch, keys absent
  from GET session responses;
- complete flow: presigned PUT then complete produces document + version +
  outbox row (`document.process.v1`, deterministic job id); repeat complete
  returns the same result with no duplicate version;
- wrong-size and wrong-magic uploads refused with `size_mismatch` /
  `magic_mismatch`, refusal audited, quarantine object deleted best-effort;
- cancel: unfinished files become cancelled, session state cancelled;
- rate limit: 31st session in the hour → 429 `REQUEST_REJECTED`;
- expiry: completing after expiry → 409.

`backend/test/integration/document-upload-races.spec.ts` — concurrent
completes converge (one document, one version, one outbox row), concurrent
version ordering monotonic, `recomputeCurrentVersion` activation correct.
All 3 passing: 5 concurrent completes converge to one document, one
version, one outbox row; concurrent version ordering is monotonic [1,2,3];
recomputeCurrentVersion activates v3 when v2 is not yet ready.

## Decisions within plan latitude (disclosed)

- **Completion status 200**: the spec fixes idempotent replay semantics but
  not the status code. POST endpoints default to 201 in NestJS; the complete
  endpoint is pinned `@HttpCode(200)` because it is an idempotent action,
  not a resource creation, and repeat completes must return the same shape.
- **AuditService instantiated inside the service** following the project-
  service house pattern rather than constructor injection.
- **Exact-size verification at completion** uses HeadObject (no streaming);
  magic-byte verification reads a bounded range only (`%PDF-` header for
  PDF, ZIP local-header structure for DOCX). Full SHA-256 verification is
  the worker scan stage per the spec.

## Regression found and fixed during the round

The full-suite run exposed one regression of mine: the boot-failure contract
test (`http.spec.ts — startup failure closes resources`) timed out because the
DocumentLimiter's ioredis connection was never closed — the class had close()
but nothing invoked it, so a boot failure after module construction left the
event loop alive. Nest only calls lifecycle hooks, so the fix follows the
house pattern (run-events.service.ts): `onModuleDestroy` delegates to close().
Verified: base passes, task-6 broke, fixed state passes 3/3.

## CI rerun root-cause analysis — ai-hop-latency 30s timeout (run 47228902367 attempt 1)

The first unit-integration attempt on `faa2ee49` failed exactly once:
`measureHop records commit-ready to durable run claim across actual
dispatcher and worker` died at 30006ms — the vitest 30s ceiling — with no
assertion error. The rerun passed. Written analysis per the rerun rule:

### Phase isolation (deductive)

Every wait in the sample loop carries its own bounded timeout except one:
the cancelled-state poll (10s), the permit-release poll (10s), postgres
statements (5s), Redis commands (1-2s), and the dispatcher enqueue (2s)
all fail with a distinct error well before 30s. The test produced no such
error — it simply never finished. The only unbounded waits are the
per-sample claim waiter (a promise that resolves when the job's durable
claim is observed, with no timeout of its own) and the pre-loop consumer
start. The hang was therefore in claim-waiting: at least one sample's job
never reached durable claim, so every subsequent observation channel went
silent — consistent with the complete absence of failure detail in the
CI log (the composed harness components emit no stdout logging).

### Mechanism hypothesis

Two permit slots per organization gate step execution; cancellation
completes asynchronously through the worker, and the permit is released in
the consumer's finally after the handler returns. Under CI scheduling
contention a lagging cancellation holds its slot long enough that the next
sample's job busy-defers (the fairness-backpressure path retries without
ever reaching the claim hook), or the dispatch/claim pipeline itself
starves. Either way the waiter never resolves — no error, no partial
progress, exact-timeout death. Baseline from the passing attempt on the
same runner class: median hop 14ms, p95 16ms — the mechanism is bimodal,
not a uniform slowdown.

### Unrelatedness to task 6 (the decisive point)

The identical signature fired on run 47206515528 — branch f7-documents at
6afa990a, the task-4 squash merge — a tree containing **no task-6 code at
all**. The test's own comments document two prior flake classes on
unrelated branches (46900262253 timeout class, 47047400598 busyOutcomes
class). And the task-6 diff surface — upload-session routes, the document
limiter, outbox/audit migrations 0055-0056, storage head — touches no
component in the test's path (run harness, cancel signals, permit slots,
dispatcher, consumer). The failure is a pre-existing CI-contention flake
of the hop harness, not a task-6 regression; the rerun is green on the
identical tree.

### Hardening follow-up (noted for the queue owner)

The claim waiter should carry a bounded timeout and the loop should emit
per-sample progress evidence, so the next occurrence identifies its phase
directly instead of deductively. Not in scope for task 6.
