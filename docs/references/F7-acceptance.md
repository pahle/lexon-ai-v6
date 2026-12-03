# F7 acceptance evidence

Status: in progress. This ledger records evidence as work lands on the
`f7-documents` integration branch. It is not F7 completion.

## Checkpoint 0 — integration branch opened (2026-12-03T14:40Z)

- Started from `origin/main` at `1aa2e012` (F7 brief merge).
- Before starting, the stale local `docs/references/F6-acceptance.md` diff was
  archived to `/tmp/lexon-impl/cleanup-archive/` and compared with the F6
  record that landed through PR #134. The local diff was an earlier draft of
  Checkpoints 26–27 and is superseded by the final record in `main`; it was
  not reapplied.
- Open known issues carried into Task 0 are the five items in the final F6
  record. The chat-thread `:378` residual remains a tracked known issue, not
  a flake label.

## Checkpoint 1 — branch/PR opened; repository reconnaissance (2026-12-03T14:55Z)

- Integration branch `f7-documents` pushed at `c478be42`; draft integration
  PR: #136 (`f7-documents` → `main`).
- Initial push gates on the docs-only ledger commit: `pnpm format:check` exit
  0, `pnpm lint` exit 0, `pnpm typecheck` exit 0; no module tests were
  applicable to the docs-only change.
- Repository state read so far: `StoragePort`/S3 adapter and README,
  document-worker root, Compose topology, job envelope/queue infrastructure,
  F6 project access functions and predicates, chat deletion/project deletion
  flow, chat invalidation stream, matter UI, visual prototype/index layout,
  F0 storage evidence, F4 deletion proof, F6 open issues/process lesson.
- Task 0 facts confirmed in code: `checkValkeyPolicy` creates and disconnects
  a fresh ioredis client per probe inside one-probe-per-target memoization;
  mutation abort threading remains open in `chat-transport.ts` because
  send/edit/regenerate calls do not accept/forward the caller abort signal;
  the chat-thread `:378` residual remains tracked only.

## Checkpoint 2 — context checkpoint before library research (2026-12-03T15:05Z)

- Working branch for the spec PR: `f7-spec` (from `f7-documents`). No product
  code has been written; brainstorming/spec work is still pre-approval.
- Integration PR #136 is open as a draft. Branch base remains `origin/main`
  `1aa2e012` plus the ledger commit `c478be42` on `f7-documents`.
- Contract and composition reconnaissance complete enough for design:
  `shared/src/projects.ts`, `ProjectsController`, API root composition,
  audit-event schema/service, `chat-transport.ts` mutation window, and
  `checkValkeyPolicy` connection churn.
- npm registry metadata checked 2026-12-03 (publication dates, not yet design
  pins): `pdfjs-dist` latest 6.5.438 (2026-11-01), `mammoth` 1.13.0
  (2026-09-26), `fast-xml-parser` 5.12.1 (2026-11-13), `jszip` 3.10.2
  (2026-09-08, license string `(MIT OR GPL-3.0-or-later)` needing review),
  `fflate` 0.8.3 (2026-05-16), `clamscan` 2.4.0 (2024-10-21). AWS SDK
  remains pinned at 3.1161.0; latest is newer but no upgrade is implied.
- AWS docs HTML fetch returned HTTP 403 through the generic fetch path; use
  another official source path or cached/package docs and record the access
  limitation honestly in Research notes.

## Checkpoint 3 — context checkpoint during research (2026-12-03T15:15Z)

Verified research facts to carry into the spec (all read 2026-12-03):

- AWS presigner official README (`aws/aws-sdk-js-v3`, current main):
  `getSignedUrl(client,new PutObjectCommand(...),{expiresIn})`; signed
  `x-amz-checksum-sha256` requires `unhoistableHeaders`; ordinary headers such
  as `content-type` require `signableHeaders`; default expiry is 900s. AWS
  checksum docs search result says SDK v3.729+ auto-calculates CRC32 unless a
  checksum/algorithm is supplied (matches F0's BadDigest finding and the
  existing `WHEN_REQUIRED` presigning client).
- SeaweedFS official wiki Amazon S3 API, edited 2026-12-02: bucket CORS
  Get/Put/Delete supported; lifecycle Get/Put/Delete supported but transition
  rules not supported; GetObject supports range requests; multipart
  create/complete/abort/list operations supported; presigned URLs supported;
  multi-byte-range reads listed as not supported. Contract tests must use
  single ranges for the PDF viewer path.
- ClamAV official docs search text: clamd TCP sockets support INSTREAM but are
  unauthenticated/unencrypted and must not be exposed outside the isolated
  network; INSTREAM chunks are 4-byte network-byte-order length + bytes and
  need `n`/`z` framing; `VERSIONCOMMANDS` is the compatibility probe. freshclam
  is the signature-update tool and requires network access, so the clamd
  service needs a deliberate signature/update topology despite the document
  worker having no egress.
- PDF.js official docs/search text: current stable 6.5.438; Node examples use
  `pdfjs-dist/legacy/build/pdf.mjs`; `getDocument` accepts TypedArray data or
  URL, custom `range` transport, `rangeChunkSize` default 65536, credentials
  option. Browser viewer examples require `GlobalWorkerOptions.workerSrc`;
  scripting support is optional and only present when a PDFScriptingManager is
  constructed, so Lexon must omit it. PDF.js viewer guidance says re-skin/build
  upon it rather than embedding it unmodified.
- Mammoth official README: `extractRawText` ignores formatting and emits each
  paragraph followed by two newlines; it does not expose paragraph-level
  offsets/anchors. Therefore Mammoth alone cannot satisfy the DOCX citation
  anchor requirement; use it, if at all, only as a cross-check and implement a
  bounded OOXML parser for `word/document.xml` paragraphs/runs/offsets.
- fast-xml-parser official v4/v5 entities doc: `processEntities:false` is the
  recommended untrusted-XML setting; external entities are not supported by
  the parser. Validation should still reject DOCTYPE/DTD declarations before
  parsing, because the brief requires XML parsed without external entities or
  DTDs.
- npm metadata checked: jszip latest license is `(MIT OR GPL-3.0-or-later)`,
  which conflicts with the stack license posture unless the MIT arm is
  confirmed/recorded; prefer MIT-only `fflate` 0.8.3 for ZIP validation and
  extraction unless research proves a need for jszip.

## Checkpoint 4 — spec draft completed on f7-spec (2026-12-03T15:35Z)

- Design spec drafted at
  `docs/superpowers/specs/2026-12-03-f7-documents-design.md` with approaches,
  Research notes, data model, API/access rules, pipeline, encryption, frontend,
  audit/privacy, task expectations, and four genuine reviewer questions.
- Local gates immediately before the spec commit: `pnpm format:check` exit 0,
  `pnpm lint` exit 0 (105 boundary/design checks), `pnpm typecheck` exit 0.
  Touched-module tests were not applicable because this commit changes docs
  only.
- Important spec correction during self-review: `document_versions.object_key`
  is nullable until activation and constrained non-null for `ready`; DEK
  creation uses a tightly scoped tenant transaction/read-back rather than a
  broad SECURITY DEFINER path; prototype revision 19 is execution task 1 after
  plan approval, not pre-plan work.

## Checkpoint 5 — reviewer spec revisions applied (2026-12-03T15:55Z)

- Reviewer feedback `/tmp/lexon-impl/reviewer-20261203T145320Z.md` read and
  applied to the spec: DEK id vs KEK kid split; canonical header/AAD binding
  with final-segment flag and tamper tests; full SHA-256 moved from API
  complete to the worker scan stream; hardened content/download headers;
  deletion exclusion required at RLS/predicate level; reviewer answers folded
  into polling/language/ClamAV/queue decisions.
- `LEX-TS-001` revised to v1.15 in the spec PR: Mammoth removed as the DOCX
  extraction baseline because it cannot expose positional citation anchors;
  exact pins recorded before installation: `pdfjs-dist` 6.5.438 (Apache-2.0),
  `fflate` 0.8.3 (MIT), `fast-xml-parser` 5.12.1 (MIT). Wording records review
  acceptance rather than claiming a separate owner decision.
- Full-brief reread confirmed no additional hidden decisions beyond those
  already reflected; note that brief item 4 originally made complete the
  SHA-256 authority, but the reviewer explicitly superseded that point for CPU
  reasons (worker verifies while streaming to clamd; signed checksum is only
  an extra guard if S5 proves enforcement).

## Checkpoint 6 — revised spec green; planning begins (2026-12-03T16:00Z)

- Spec revision commit `2f0010ba` pushed to PR #137. All check-runs completed:
  changes/unit-integration/compose-e2e shards/osv-scanner/sbom success;
  merge-e2e and visual-assemble skipped. No failing or in-flight checks at
  report time.
- Reviewer notified with `/tmp/lexon-impl/report-20261203T145953Z.md` and
  instructed: continue to the implementation plan without waiting for #137 to
  merge; stop again at the plan PR.
- Plan source of truth: revised spec
  `docs/superpowers/specs/2026-12-03-f7-documents-design.md` at commit
  `2f0010ba`, plus the reviewer reply. LEX-TS-001 is now v1.15 in the spec PR.
- Planning constraints from the workflow: plan path must be
  `docs/superpowers/plans/2026-12-03-f7-documents.md`; TDD RED evidence for
  every behavior change; task 1 must be prototype revision 19 with Linux
  rendered PNGs and `index.json` planned ids, then stop for review. Full
  `pnpm test` before every merge request. Never weaken gates.

## Checkpoint 7 — planning codebase reconnaissance (2026-12-03T16:20Z)

Verified implementation-plan facts after compaction:

- Branch `f7-plan` is cut from `origin/f7-documents` at squash merge
  `087309db` (spec PR #137 merged). The only intentional modified file is the
  ledger checkpoint; `.claude/skills/*`, `blob-report/`, and the F6 jsonl are
  pre-existing untracked local entries and must stay untouched.
- Migration/journal pattern: raw SQL files under `backend/drizzle/00NN_*.sql`
  plus `backend/drizzle/meta/_journal.json`; latest is `0051_fix_batch2`, so
  F7 migrations begin at `0052`. `0043_projects.sql` shows the required RLS,
  definer, policy, grant, `NULLIF`, and statement-breakpoint style.
- Repository/service pattern: `ProjectRepository` + `ProjectService` use raw
  SQL in tenant transactions, collapse invisible/denied/nonexistent to null →
  identical 404, resolve names through `OrganizationAuthPort` outside the
  tenant transaction, and write audit/outbox in the mutation transaction.
- Queue facts: `JobQueue` currently only `'ai-interactive'|'ai-batch'`;
  `JobEnvelopeSchema` has no document jobs; `QUEUE_NAMES` is fixed to the two
  AI queues in both producer and consumer; outbox routing validates that
  union. Document work therefore requires a coordinated `document` queue
  contract/producer/consumer/dispatcher change, not just a new handler.
- Runtime facts: document-worker root currently gets only `StoragePort` and
  no `QueueConsumer`; `RuntimeLifecycle` owns registry creation/startup and
  will need document registrations. `docker-compose.yml` already has
  document-worker on internal `core`+`sandbox` networks only, no egress.
  SeaweedFS is on `core` only. `scripts/container-images.mjs` validates
  exactly seven pinned images; adding `clamav` requires extending it and
  `compose-environment.mjs`/topology tests.
- Storage facts: `StoragePort` currently exposes `put/get/delete/presignPut/
check/close`; S3 adapter sanitizes SDK causes, validates ranges, and uses
  `requestChecksumCalculation:'WHEN_REQUIRED'` only on the signer. S5 tests
  live in `backend/test/integration/storage.spec.ts` using Testcontainers
  services.
- Conditional GET pattern: `backend/src/modules/chat/etag.ts` weak comparison
  plus explicit ETag on 200/304; frontend polling stores/resends ETag. Reuse
  this shape for document-list polling.
- Rate limiting pattern: `AuthLimiter` uses rate-limiter-flexible over Valkey
  but is auth-specific. Document session creation needs a small generic or
  document-specific limiter, not an auth action overload.
- Visual truth: the visual index is `docs/references/F4.1-visual/index.json`
  (not the design-prototype directory). It currently has `views` (492) and an
  empty `planned` array; prototype states live in
  `docs/design/f4.1-prototype/source/prototype.src.html` and rendered current
  PNGs under `docs/design/f4.1-prototype/screens/r14/`.

## Checkpoint 8 — pre-plan context checkpoint (2026-12-03T16:35Z)

Planning is still pre-write. Additional design issue settled for the plan:
the Document Worker must not depend on the uploader still having project
access when a delayed job runs. A denied/removed uploader must not orphan a
document other members can see. The migration therefore needs narrow
`SECURITY DEFINER` processing primitives/claims for worker stage transitions
(ids, object metadata, status/reason only), while user-facing reads stay on
the normal F6 access predicate/RLS path. Do not design the worker around
`lexon_migrator` or a bypass role; runtime DB access remains `lexon_app`.

## Checkpoint 9 — implementation plan drafted (2026-12-03T16:55Z)

`docs/superpowers/plans/2026-12-03-f7-documents.md` written (~535 lines): 16
tasks (0–15) covering F6 carry-overs, prototype revision 19 (14 states × 4
rendered variants = 56 planned capture ids, mandatory reviewer stop), shared
contracts + `document` queue envelope (`document.process.v1`,
`document.cleanup.v1`), migration `0052` (schema/FORCE RLS/processing
definers), segmented AES-256-GCM object encryption + org keys + range reads,
S5 storage contract + ClamAV 1.5.4 split topology, upload sessions API,
document queue/worker composition, scan/validate/activate pipeline, positioned
extraction/chunking, read/manage/delete APIs + migration `0053`, Matter UI,
viewer UI, audit/negative sweep, performance evidence, visual/a11y/e2e/
acceptance finalization. Self-review against the merged spec corrected:
version-scoped content/download routes, exact five-header set with attachment
disposition on both, `eng`/`unknown` language heuristic,
`to_tsvector('english', text)`, 2s→10s polling only while nonterminal,
`upload_as_new_version` naming, quarantine key format, exact archive/page
limits, highest-ready-version concurrency rule, cleanup outbox on delete.

## Task 0 — F6 carry-over evidence (branch f7-t0-carryovers)

**RED evidence:**

1. `pnpm vitest run --project frontend frontend/test/chat-transport.spec.tsx -t "clears the in-flight submission flag"` — FAILED pre-fix at the
   `hasInFlightSubmission` waitFor: flag stayed `true` after the caller
   aborted while the mutation POST never settled (the deadlock window).
2. `pnpm vitest run --project backend-unit backend/test/unit/valkey-policy.spec.ts` — 3 new tests FAILED pre-fix:
   memoized-reuse (factory re-constructed per probe), lifecycle close
   (`closeValkeyPolicyClients` missing), failed-entry replacement.
3. Before/after connection counts (factory constructions = TCP connections
   for the production default factory): BEFORE — 3 probes × 3 distinct
   targets = 9 connections; AFTER — 3 probes × 3 targets = 3 connections
   steady-state (1 per target, reused). The unit test asserts the exact
   counts (3 after first probe, unchanged after repeated probes).

**GREEN evidence:** same commands pass — transport spec 41/41,
valkey-policy spec 11/11. Runtime regression `does not clobber an un-armed
submission racing the canonical terminal import` strengthened (not weakened):
added assertions that the in-flight edit POST's threaded abort signal exists
and is never aborted through the terminal pass — proving `chat.stop()` did
not assassinate it.

**Design notes:** mutation POSTs now carry the caller's abort signal
(requestJson composes it with the 10s timeout via `AbortSignal.any`), so an
aborted submission's in-flight flag clears at abort rather than at POST
settlement. The runtime's existing in-flight stop guard is what keeps
`chat.stop()` from firing in that window; the regression test now locks it.
Valkey health clients are memoized per factory+target; probe-throwing
clients are evicted (never memoized failure); `closeValkeyPolicyClients()`
is wired into `RuntimeLifecycle.onModuleDestroy` before db close. The
pre-existing test asserting per-probe disconnects was updated to assert the
new lifecycle-close semantics (equal strictness, behavior-change intent).
Duplicate stop-assassination comment merged: the mechanism is explained once
at the stop guard; the import bail cross-references it. Reviewer note:
`document_processingheartbeat` plan typo corrected to
`document_processing_heartbeat`.

## Checkpoint 18 — task 2 contracts implemented; gates in flight (worktree /tmp/lexon-t2)

RESUME STATE (post-compaction protocol: re-verify everything with git/gh):

- #140 merge cc111ac4: compose-e2e (3/3) FAILED with documented F6 flake signature "clock.runFor: Target page, context or browser has been closed" (brand-visual-chats-settings "toast after a saved profile"); F6-acceptance ledger lines ~764-777 document same signature 3x = runner-contention target teardown, external to flow. PROOF merge is innocent: `git diff 6d9bfc90 cc111ac4 -- backend/src frontend/src shared/src infra docker-compose.yml` = EMPTY (runtime byte-identical to green #139 head). Triggered `gh run rerun 47156980362 --failed` — rerun IN FLIGHT. When green: reviewer merges #140.
- #141 task 0b (62269650): CI in flight, no failures seen.
- Task 2 (branch f7-t2-document-contracts, worktree /tmp/lexon-t2): IMPLEMENTED — shared/src/documents.ts (media types, 18 reason codes, statuses, stages, upload session input with 20-file/50MiB/500MiB boundaries + duplicate refine + sha256 hex, session/summary/detail/version/page/query/rename/retry contracts), index export, JobQueue+document, QUEUE_NAMES+document, envelope document.process.v1 {documentVersionId} + document.cleanup.v1 {documentId}, 11 document audit events (ids/counts/reasons only). queue-consumer needed NO change (registration is QUEUE_NAMES-driven; no handler per plan). RED proven: shared contracts (module missing), envelope 2 tests, audit 2 tests. GREEN: contracts 138/138, envelope+audit+registry+job-contracts 19/19. Design decisions to disclose in report: DocumentDetailSchema aliases Summary (shape identical in v1); originalFileName optional on version summary; stage enum scan/validate/extract/chunk; audit outcomes (refused/failure/success mapping).
- IN FLIGHT: full backend-unit suite + format/lint/typecheck (shell t2gates).
- NEXT: gates green → commit explicit paths → push → PR into f7-documents → then write COMBINED report (#140 merge+flake rerun, #141 task 0b, #T2) → notify. Integration tests queue.spec/ai-queue-routing run in CI (need Valkey).
