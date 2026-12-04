# F7 task 7 — document queue, worker composition, reconciliation evidence

Date: 2026-12-03. Branch: f7-t7-document-queue (stacked on f7-t6-upload-sessions).

## Scope delivered

Queue family matrix, worker isolation composition, document-worker runtime
wiring, and the reconciliation skeleton (spec §7.7).

## Queue family matrix (producer side)

`QueueProducer.enqueue` refuses misrouted jobs: `document.*` types are
accepted only on the `document` queue and no other type is accepted there.
The matrix is enforced at enqueue time so a misrouted row can never be
written — the alternative (consumer-side dropping) would lose work silently.

## Worker isolation (consumer side)

`QueueConsumer` gains a worker-set fifth constructor parameter
(`{ queues }`). Only the processors for the instance's set are registered
at module assembly — the `@Processor` decorators are static, so isolation
is enforced by composition, not by filtering at runtime. Default remains
the AI pair, so every existing construction is behavior-preserving.
`documentConcurrency` (default 2) added to consumer timing.

Proofs (backend/test/integration/document-queue.spec.ts, 4/4 green):

- document.process.v1 accepted on document, refused on both AI queues;
- AI types (platform.noop.v1 and the run family) refused on document;
- regression pin: the AI worker consumer never consumes the document queue;
- the document-worker consumer (worker-set `['document']`) does.

## DocumentJobRegistry

Exactly one registration point — `registerDocumentProcessor` — so the
document worker can never accumulate AI-family handlers; resolution of any
other type fails exactly as the platform registry behaves. Unit proof:
backend/test/unit/document-worker-registry.spec.ts (3/3).

## Runtime wiring

The `document-worker` runtime now composes its own QueueConsumer
(worker-set `['document']`) plus the reconciliation service. The lifecycle
starts the consumer with a DocumentJobRegistry whose single handler throws
`Document pipeline unavailable` — deliberate skeleton semantics: the
pipeline lands in tasks 8-10, and until then dispatches retry, exhaust
visibly into the failed set, and nothing is silently marked or lost;
reconciliation requeues once the pipeline exists. Reconciliation is
scheduled locally inside the worker on a 60-second interval — deliberately
not a cross-tenant outbox type, per the job-envelope contract.

## Reconciliation skeleton (spec §7.7)

Migration 0057 adds seven SECURITY DEFINER `ops.document_reconcile_*`
functions: the sweep is cross-tenant by nature and tombstoned rows are
invisible even to their own org through RLS, so discovery and convergence
live in the service lane — the same pattern as the 0053 processing helpers.
Storage bytes are never touched from SQL; the worker deletes objects
itself. Rewind support added to provision.ts.

Categories (backend/test/integration/document-reconcile.spec.ts green):

- orphanObjects: an object is deleted when it is older than the grace
  window — the application-layer guarantee of the 24h quarantine expiry,
  independent of the bucket lifecycle rule (reviewer condition from task 5) — or when no live session-file row references it, whatever its age:
  rows exist before their bytes land, so such an object is orphaned by
  definition, and incomplete multipart uploads never appear in listings.
  The criteria converge in practice (an unexpired open session is at most
  an hour old), but both are enforced so neither a broken lifecycle nor a
  lost record can retain bytes. Proven by a dedicated test: an object
  swept as-of 25h in the future is deleted (lifecycle independence), and
  an orphan without any record is deleted regardless of age.
- missingObjects: nonterminal session-file rows past grace whose object is
  absent are converged to `cancelled` — terminal and free of misleading
  refusal vocabulary.
- requeued: versions in scanning/validating/extracting/chunking claimed
  past lease are requeued through the outbox with their deterministic job
  id, which dedupes against any in-flight row (ON CONFLICT DO NOTHING).
- tombstones: documents deleted past grace are physically cleaned —
  remaining active objects first, rows second, because row removal is the
  irreversible step; a partial pass retries next sweep.

Counts are safe numbers only — object keys, file names, and org ids never
reach logs.

## Disclosed decisions for review

1. Matrix is family-based (`document.*`), not literally process-only —
   `document.cleanup.v1` is part of the envelope and has nowhere else to
   go; AI types can never land on the document queue either way.
2. Missing-object convergence uses `cancelled`, not a refusal reason —
   refusal vocabulary is upload-time semantics and none of the reason codes
   honestly describe "the bytes never landed".
3. The placeholder processor throws rather than marking versions —
   nothing is lost before the pipeline exists.
4. ~~Reconcile interval hardcoded~~ — superseded by review: the sweep
   cadence is configuration (`DOCUMENT_RECONCILE_INTERVAL_MS`, integer,
   bounded 1000-3600000, default 60000) wired through the runtime-config
   schema into the document-worker lifecycle.
5. Reconcile service uses a dedicated pg client on the app URL for the
   service-lane functions — the DispatcherSession precedent — because
   SECURITY DEFINER functions bypass RLS regardless of caller binding.
