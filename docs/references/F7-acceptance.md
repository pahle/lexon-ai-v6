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

## Checkpoint 14 — #140 merge-resolve pushed; task 0b research complete

- #140: merge commit `cc111ac4` on `f7-t1-prototype` (merge origin/f7-documents, no force-push). Conflict was ONLY docs/references/F7-acceptance.md; resolved as chronological union incl. previously-uncommitted checkpoints 12/13. Gates green (format/lint/typecheck 0; chat-runtime+transport 69/69). CI IN FLIGHT — verify check-runs for cc111ac4 then notify reviewer (he merges #140).
- Reviewer correction note: main checkout is now the f7-t1-prototype worktree (he restored the branch there); /tmp/lexon-t0b = task 0b worktree on branch f7-t0b-regenerate-orphan from a143d985.

TASK 0B (regenerate orphan via requestId contract addition) — RESEARCH FACTS:

- Idempotency keys already uniform server-side: send uses userMessageId, edit uses newMessageId, regenerate uses input.requestId — all stored in app.chat_mutation_requests(request_id, mutation_kind, assistant_message_id). NO migration needed.
- Contract: shared/src/chat.ts assistantMessageSchema (strictObject, has id/role/parentId/runId/text/status/reasoningSummary/reasoningDurationMs/feedback/operations/createdAt) — add `requestId: uuid.nullable()` (nullable for LEFT JOIN safety).
- Backend tree: backend/src/infrastructure/db/chat-message.repository.ts — TreeRow interface + treeSql(scope) query + tree() mapping (~line 364). Add LEFT JOIN app.chat_mutation_requests ON assistant_message_id=message.id (match org_id/chat_id), select request_id, map into ChatMessageRecord.
- Mutation creation sites: chat.service.ts ~L240 (send, requestId=userMessageId), chat-branch.service.ts ~L101 (edit, requestId=newMessageId), ~L205 (regenerate, requestId=input.requestId).
- Frontend transport: /tmp/lexon-t0b/frontend/src/lib/chat-transport.ts regenerate branch creates requestId=crypto.randomUUID() — on caller-abort report THAT requestId as orphan key (uniform with user.id keys: send/edit keys already ARE the requestIds).
- Frontend runtime: chat-runtime.tsx orphan reconcile matches freshRun assistant parentId in orphans — extend: ALSO match active assistant message's requestId in orphans (uniform keyspace). Test shape: same abort-after-commit test but through regenerate.
- THEN: implement TDD (RED test first), gates, PR into f7-documents, report+notify. Then task 2.

## Checkpoint 15 — task 0b RED test written; install needed in worktree

- Regenerate RED test inserted into /tmp/lexon-t0b/frontend/test/chat-runtime.spec.tsx BEFORE the send-variant test: "cancels the server-committed regenerate when stop aborts the mutation fetch after commit". Initial tree user+completed assistant answerId; mock POST /messages/<answerId>/regenerate reads requestId from body, commits orphan assistant (status running, runId 4444…, requestId=request.requestId) but response hangs until abort; trigger via aui.thread.message({id:answerId}).reload(); click Stop; assert cancel POST + no /events.
- NOT yet proven RED: fresh worktree /tmp/lexon-t0b has no node_modules. Run `pnpm install` there first, then RED proof (vitest -t "cancels the server-committed regenerate" — expect FAIL no cancel), then implement:
  1. shared/src/chat.ts assistantMessageSchema += `requestId: uuid.nullable().optional()` (optional-key decision: 91 fixture sites otherwise; server always emits).
  2. backend chat-message.repository.ts: TreeRow += request_id; treeSql LEFT JOIN app.chat_mutation_requests mutation ON mutation.org_id=m.org_id AND mutation.chat_id=m.chat_id AND mutation.assistant_message_id=m.id, select mutation.request_id AS request_id; tree() mapping += requestId.
  3. backend chat.service.ts get() assistant payload += `requestId: message.requestId ?? null`.
  4. frontend chat-transport.ts regenerate branch: wrap mutation like send/edit — on caller-abort report the generated requestId (NOT user.id) via onSubmissionOrphaned.
  5. frontend chat-runtime.tsx refreshTree reconcile: match also when freshRun assistant message requestId ∈ orphanedSubmissionsRef (in addition to parentId match).
  6. backend unit test chat-service-get.spec.ts: assert requestId in assistant payload (add to mocked tree message).
- Then: GREEN proof, suites (chat-runtime 29, transport 41), gates, commit+push branch f7-t0b-regenerate-orphan, PR into f7-documents, report+notify.
- PARALLEL: #140 merge commit cc111ac4 CI was in flight — check gh api repos/pahle/lexon-ai-v6/commits/cc111ac46d971a270ff784b02f8122018c4fbeb5/check-runs; if green NOTIFY reviewer #140 ready to merge (he asked). Can notify in same report.

## Checkpoint 16 — task 0b implemented, GREEN proven, gates in flight

- RED proven both layers (pre-implementation): frontend regenerate-cancel test failed (no cancel); backend requestId exposure test failed. NOTE for report honesty: backend RED fixture had wrong status enum (succeeded vs completed) so it failed at schema parse — corrected fixture post-implementation; the mapping absence made GREEN impossible pre-fix regardless. Frontend RED/GREEN clean (the reviewer's core proof).
- IMPLEMENTED (all in /tmp/lexon-t0b): contract requestId optional-nullable on assistant messages; treeSql LEFT JOIN chat_mutation_requests + mapping; service payload; transport regenerate abort reports regenerateRequestId; runtime orphan match parentId OR requestId at both adoption+reconcile sites; retirement loop matches requestId keys too.
- GREEN proven: frontend both cancel tests 2 passed; backend exposure test 1 passed.
- IN FLIGHT: full suites (chat-runtime+transport, chat-service-get+tree-validator, shared) + format/lint/typecheck — shell id t0bgates.
- NEXT: verify gates exit 0 → commit (explicit paths: shared/src/chat.ts, backend/src/infrastructure/db/chat-message.repository.ts, backend/src/modules/chat/chat.service.ts, backend/test/unit/chat-service-get.spec.ts, frontend/src/lib/chat-transport.ts, frontend/src/components/chat/chat-runtime.tsx, frontend/test/chat-runtime.spec.tsx, docs/references/F7-acceptance.md) → push f7-t0b-regenerate-orphan → gh pr create into f7-documents → wait check-runs → ALSO check #140 merge cc111ac4 check-runs (was in flight, no failures) → write report covering BOTH (reviewer merges #140 once green; task 0b is a new PR) → notify → then task 2 (contracts/queue per plan docs/superpowers/plans/2026-12-03-f7-documents.md) in fresh worktree.

## Checkpoint 17 — task 0b PR #141 open at 62269650

- PR #141 (f7-t0b-regenerate-orphan → f7-documents): https://github.com/pahle/lexon-ai-v6/pull/141 head 62269650, pushed after all gates green locally. CI IN FLIGHT — verify check-runs.
- #140 merge cc111ac4: 2 check-runs still in flight, zero failures. When both green: write /tmp/lexon-impl/report-<ts>.md covering (1) #140 merge-resolve ready for reviewer merge, (2) task 0b PR #141 with RED/GREEN evidence, notify reviewer, then START TASK 2 in fresh worktree (plan: docs/superpowers/plans/2026-12-03-f7-documents.md — contracts/queue task).
- The checkpoint-17 edit itself is uncommitted in /tmp/lexon-t0b working tree — harmless; do not amend the pushed commit for it.

## Checkpoint 20 — reviewer round 174333Z: four threads in flight

- #142: merge commit `9920d202` pushed (ledger union resolution, theirs-then-head + cp19). Gates green pre-push. CI IN FLIGHT — verify before report. Reviewer merges once green.
- #141 CHANGE REQUEST (worktree /tmp/lexon-t0b): migration proving no duplicate (org_id,chat_id,assistant_message_id) rows in chat_mutation_requests (RAISE EXCEPTION if any) then UNIQUE INDEX; tests: (a) duplicate insert refused, (b) EXPLAIN plan-shape tree query uses index (F6 style in project-list-performance.spec.ts/chat-etag-cost.spec.ts), (c) project MEMBER reading tree gets requestId null (owner-only RLS — correct, only owner cancels). Migration number: 0052 for this (since #141 merges before task 3); task 3 documents migration renumbers to 0053 — DISCLOSE in report. Facts: chat_mutation_requests PK (org_id,owner_user_id,mutation_kind,request_id); owner-only RLS policies; tree join in treeSql (chat-message.repository.ts). Harnesses: backend/test/integration/chat-mutation-migration.spec.ts (cloneDatabase+provision helpers), chat-cross-actor.spec.ts for member reads.
- Task 0c NEW: brand-visual teardown-unsafe stepping loop — brand-visual-chats-settings "toast after a saved profile" + helper brand-visual-support.ts; make teardown-safe like #130's others; test closes page mid-stepping, asserts stepper stops without throwing. Small PR. Not started.
- Task 3 (documents migration) starts after #141 merges; plan section read. NOTE renumber: documents becomes 0053, deletion 0054.
- checkpoint-17 ledger note still uncommitted in this worktree — fold into the #141 fix commit.

## Checkpoint 21 — four threads mid-flight; exact resume state

POST-COMPACTION: re-verify everything with git/gh before acting.

- #142 (task 2): merge commit `9920d202` pushed; CI was IN FLIGHT (4 checks pending, no failures). Check: gh api repos/pahle/lexon-ai-v6/commits/9920d20279b47ac61a5b616fef2e2685ff019ec0/check-runs. Reviewer merges once green.
- #141 (worktree /tmp/lexon-t0b, branch f7-t0b-regenerate-orphan): reviewer change request IMPLEMENTED — backend/drizzle/0052_chat_mutation_assistant_unique.sql (DO-block duplicate-proof RAISE EXCEPTION + CREATE UNIQUE INDEX chat_mutation_requests_assistant_unique on (org_id,chat_id,assistant_message_id)) + journal idx 52 + backend/test/integration/chat-tree-request-id.spec.ts (3 tests: owner-sees/member-null characterization PASSED pre-migration, duplicate-refusal + EXPLAIN-index RED pre-migration, ALL 3 GREEN post-migration locally). migrations.spec 1/1. Gates: lint/typecheck 0, format fix in flight (shell 126ef8 — verify). NOT YET COMMITTED. Files: backend/drizzle/0052_*.sql, backend/drizzle/meta/_journal.json, backend/test/integration/chat-tree-request-id.spec.ts, docs/references/F7-acceptance.md (incl. uncommitted cp17/20/21). Commit+push to f7-t0b-regenerate-orphan updates PR #141.
- Task 0c (worktree /tmp/lexon-t0c, branch f7-t0c-brand-teardown from origin/f7-documents 4a7cd5b3): mechanism found — expect.poll loop in brand-visual-chats-settings.spec.ts "toast after a saved profile" stepped runFor(50) directly; page death mid-poll (or test-end teardown racing retries) makes the clock fault mask the measurement's own error. FIX: new helper runHeldClockFor(page,ms) in brand-visual-support.ts (skip fault when page closed, rethrow live) + applied in the poll loop. Unit test backend/test/unit/brand-visual-support.spec.ts 4/4 GREEN (RED first: not-a-function). Gates in flight (shell gates0c). NOT YET COMMITTED. Then PR into f7-documents.
- Task 3 (documents migration) NOT STARTED. RENUMBERING: #141 took 0052; documents becomes 0053, deletion 0054 — disclose in report. Plan section read (lines 131-154 of the plan).
- Report pending for ALL threads; notify only when each PR's CI green.
