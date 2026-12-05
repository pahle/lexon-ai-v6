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

## Checkpoint 10 — task 0 PR up, task 1 starting (2026-12-03T22:35Z)

- Reviewer approved plan as written; two notes: (1) `document_processing_heartbeat` typo fixed in the plan (rode in task-0 commit); (2) parallel tasks only in separate worktrees, one agent per worktree — implementation is sequential in one checkout, which needs no worktrees.
- **Task 0 complete, PR #139** (f7-t0-carryovers → f7-documents), head `7fa9a777`. CI not yet verified at this checkpoint — MUST verify check-runs before the task-1-stop report. RED/GREEN evidence in the task-0 ledger section above. Note: intermediate commit `54970613` accidentally tracked the F6 jsonl artifact; `7fa9a777` untracked it (net-zero diff; local file untouched).
- **Task 1 starting** on branch `f7-t1-prototype` cut from `origin/f7-documents` (`7c2edc88` — does NOT include task 0; ledger conflicts at merge time resolve by merge-commit, both sides append-only).
- Prototype machinery facts: `scripts/visual-compare-prototype.mjs` renders states via `?shot=1[&m=1][&theme=dark]#<state>` in playwright-core Chromium at 1440×900/390×844, dsf 1, reducedMotion reduce, 400ms settle, masks `.lq,.lx,.ld,.spin,.caret,.mark.live`; `PROTOTYPE_REVISION = 18` constant must bump to 19. `screens/r14/` holds 484 current-revision PNGs named `<state>-<d|m>[-dark].png`. `source/prototype.html` (468KB) is the font/mark-embedded artifact, `prototype.src.html` (198KB) the readable source; generation relationship still to confirm. `scripts/test/prototype-state-ids.spec.mjs` enforces README/prototype/index consistency. States defined in GROUPS list + `MSTATES` set + render functions in prototype.src.html.
- Task-1 state ids (14): matter-documents-empty, matter-documents-ready, matter-documents-processing, document-upload-empty, document-upload-progress, document-upload-refusals, document-upload-duplicate, document-pdf-viewer, document-pdf-low-text, document-versions, document-docx-preview-unavailable, document-delete, matter-documents-viewer, document-not-found. 56 capture ids go to `docs/references/F4.1-visual/index.json` `planned`.

## Checkpoint 7 — task 1 prototype revision 19 complete (pre-commit)

- Revision 19 authored in `prototype.src.html` (14 document states, Matters group), `prototype.html` regenerated byte-exactly via extracted substitution values (roundtrip-verified against revision 18 before use).
- 56 PNGs rendered to `screens/r14/` with playwright-core; matter-documents-* captured with `.dv-page` scrolled to bottom so the documents table is fully visible.
- `index.json`: 56 new view entries + `planned` list populated (first use of the planned mechanism).
- `PROTOTYPE_REVISION` 18→19 in `scripts/visual-compare-prototype.mjs` + spec pin updated; README revision note + States table + file count (540) updated.
- Gates green: format:check/lint/typecheck exit 0; prototype-state-ids (3), visual-index (27), visual-compare-prototype (7), visual-planned+pending+freshness (20) pass.

## Checkpoint 8 — task 1 committed, PR #140 open, awaiting CI + reviewer

- Commit `715c2a2f` on `f7-t1-prototype` pushed; PR #140 into `f7-documents` (63 files: 7 text + 56 PNGs).
- PR #139 (task 0): all check-runs green (compose-e2e 1-3, unit-integration, merge-e2e, osv-scanner, sbom, changes success; visual-assemble skipped). Awaiting reviewer merge.
- PR #140 CI in flight at checkpoint time; report drafted at /tmp/lexon-impl/report-20261203T154639Z.md with CI_STATUS_PLACEHOLDER to fill before notify.
- After compaction: re-read this ledger, re-verify with gh check-runs for 715c2a2f and 7fa9a777, fill the placeholder, notify, STOP for the reviewer.

## Checkpoint 9 — reviewer round on #139/#140 IN PROGRESS (uncommitted local edits!)

Reviewer reply `/tmp/lexon-impl/reviewer-20261203T161424Z.md`: nine prototype fixes for #140 + an abort-after-server-commit correctness question blocking #139's merge. Do NOT start task 2.

STATE (re-verify with git/gh after compaction):

- Branch `f7-t1-prototype`: commit `715c2a2f` pushed = PR #140 (CI was all-green for that commit). WORKING TREE HAS UNCOMMITTED prototype fixes for the nine review points (all applied to `prototype.src.html` in one pass; script parses). `prototype.html` regenerated. A full 56-PNG re-render was just launched via `scripts/render-r19.tmp.mjs` (temp file, delete before commit; scroll patch for matter-documents included).
- NEXT for #140: inspect re-rendered PNGs (esp. blocked row now "Invoice scan.pdf", no type sub-line, DOCS_PROC sorted desc, mobile footer nowrap, segmented control in duplicate dialog, mobile upload footer stacking, copy fixes, fixed-aspect A4 pages w/ cqw scaling + clipping, scanned page scanlines, pgnotext marker), run gates, commit + push, wait check-runs green.
- NEXT for #139 (branch `f7-t0-carryovers`, use a separate worktree per reviewer parallel-work rule): investigate abort-after-server-commit in frontend chat runtime: does the tree-poll reconcile cancel a server-committed run whose client fetch was aborted? Write integration-level test "abort after server commit" (delay POST response after server commit) in `frontend/test/` (harness: chat-transport.spec.tsx / chat-runtime.spec.tsx patterns); make correct via existing cancel path if needed. Report the answer.
- Report covers both threads; notify; then STOP (reviewer merges).
- Temp files: /tmp/lexon-impl/proto-values.json (embed values), scripts/render-r19.tmp.mjs (delete pre-commit). jsonl + blob-report + .claude/skills stay untracked.

## Checkpoint 10 — #140 fixes pushed; #139 abort investigation starting

- `bc770445` pushed on `f7-t1-prototype` = PR #140 review-fix round (all 9 points applied, verified visually: blocked Invoice scan.pdf PDF, no type sub-line, sorted desc, segmented control, scan-lines page, pgnotext marker, fixed-aspect pages). CI for bc770445 IN FLIGHT — verify check-runs before report.
- Temp render script deleted; 43 files in the fix commit.
- NOW STARTING: #139 abort-after-server-commit investigation in worktree. Plan: `git worktree add /tmp/lexon-t0 f7-t0-carryovers` (or sibling path), read frontend/src/components/chat/chat-runtime.tsx stop/abort logic + use-tree-polling reconcile, determine whether an aborted-after-commit run is cancelled by existing reconcile; write integration test "abort after server commit" in frontend/test (patterns: chat-transport.spec.tsx, chat-runtime.spec.tsx); fix via existing cancel path if needed; push to f7-t0-carryovers PR #139.
- Report covers both threads when both CI-green; notify; STOP.

## Checkpoint 11 — compaction-imminent; exact resume instructions

VERIFY FIRST: `gh api repos/pahle/lexon-ai-v6/commits/bc770445/check-runs` (PR #140 review-fix round). If green, that thread only needs the report.

#139 ABORT INVESTIGATION (worktree `/tmp/lexon-t0`, branch `f7-t0-carryovers`, HEAD 7fa9a777):
Reviewer question (reviewer-20261203T161424Z.md): caller abort signal into send/edit/regenerate aborts the fetch, but server may have committed the run; client forgets a run that keeps running server-side although user pressed Stop. Must: show what happens; make correct (tree poll finds active run matching aborted submission requestId/user message and cancels via existing cancel path) OR prove by test existing reconcile already cancels it. ADD integration test "abort after server commit" (delay POST response after server committed). No merge until answered.

KEY FACTS already gathered from `frontend/src/components/chat/chat-runtime.tsx`:

- Line ~760: `const stop = useCallback(async () => { await transport.stopRun(serverActiveRunId ?? runId);` — a serverActiveRunId concept exists (reconcile-aware).
- Tree poll pass structure (~lines 461-700): post-fetch abort checks, stopStuckStream with stop budget, "assassination" mechanism comments at ~line 576-593: `chat.stop()` aborts the SDK pending message and would kill a NEWLY armed run — hence skipped in some shapes; the reconcile import path handles terminal state instead.
- The question is what happens when the ORIGINAL send fetch aborts BEFORE response (client never learns runId) but server committed the run: does the tree poll's reconcile see an active server run without matching client run, and does anything cancel it? Trace: use-tree-polling, transport.stopRun, serverActiveRunId derivation. Test harness patterns in frontend/test/chat-runtime.spec.tsx (41 tests) and chat-transport.spec.tsx.
- TDD: write the integration test first (delay POST response after server commit), RED or pass-proves-reconcile, then fix if needed.

REMAINING after both threads green: write report /tmp/lexon-impl/report-<new timestamp>.md covering #140 fix confirmation (all 9 points + check-runs) and #139 answer+test, notify via ~/.config/devin/hooks/notify-brief.sh "IMPLEMENTER REPORT: <path>", STOP. Do not start task 2.

## Checkpoint 12 — #139 abort-after-commit fix proven; gates in flight

- PR #140 follow-up `f582f6af` (zoom-label/fit-width + muted info marker): ALL check-runs green, nothing in flight. Awaits reviewer merge.
- #139 abort-after-server-commit investigation COMPLETE in worktree /tmp/lexon-t0 (branch f7-t0-carryovers):
  - Confirmed bug: poll/refreshTree adoption re-arms orphaned server-committed runs; nothing cancels them. RED proven with correctly wired integration test (onTreeRefresh prop required — canonical handling is inside refreshTree, not the tree prop).
  - Fix: transport reports `onSubmissionOrphaned(userMessageId)` when caller-abort rejects a send/edit mutation; runtime keeps orphan keys (ref+version), keeps the tree poll alive while orphans are unresolved, reconcile inside refreshTree cancels via `transport.stopRun` (existing /runs/:id/cancel path) with 2s retry-dedupe, never adopts/resumes orphans, retires keys on terminal or 120s no-commit grace. regenerate NOT covered — shared-parent false-positive analysis for the report.
  - Tests: new integration test "cancels the server-committed run when stop aborts the submission fetch after commit" — RED on original sources (timeout, no cancel), GREEN on fixed; strengthened with no-/events adoption assertion. Full suites green: chat-runtime 28, chat-transport 41, use-tree-polling 17.
  - Gates being re-run after type-predicate + eslint-disable fixes (typecheck had union-narrowing error, lint had useMemo dep error — both fixed).
- NEXT: confirm gates exit 0 in worktree, commit + push to f7-t0-carryovers (PR #139), write report covering both threads + regenerate analysis, notify, STOP.

## Checkpoint 13 — both threads reported; mandatory stop

- #139 fix `6d9bfc90` pushed; ALL CI green (compose 1-3, unit-integration, merge-e2e, changes, osv, sbom; visual skipped).
- #140 `f582f6af` all green. Both PRs await reviewer merge.
- Report written: /tmp/lexon-impl/report-20261203T163731Z.md — covers the abort-after-commit answer/fix (RED/GREEN evidence), regenerate scope disclosure for reviewer decision, and the #140 follow-up fixes.
- STOPPED for reviewer. Do not start task 2 before the reply. Worktree /tmp/lexon-t0 intact if further rounds are needed.

## Checkpoint 18 — task 2 contracts implemented; gates in flight (worktree /tmp/lexon-t2)

RESUME STATE (post-compaction protocol: re-verify everything with git/gh):

- #140 merge cc111ac4: compose-e2e (3/3) FAILED with documented F6 flake signature "clock.runFor: Target page, context or browser has been closed" (brand-visual-chats-settings "toast after a saved profile"); F6-acceptance ledger lines ~764-777 document same signature 3x = runner-contention target teardown, external to flow. PROOF merge is innocent: `git diff 6d9bfc90 cc111ac4 -- backend/src frontend/src shared/src infra docker-compose.yml` = EMPTY (runtime byte-identical to green #139 head). Triggered `gh run rerun 47156980362 --failed` — rerun IN FLIGHT. When green: reviewer merges #140.
- #141 task 0b (62269650): CI in flight, no failures seen.
- Task 2 (branch f7-t2-document-contracts, worktree /tmp/lexon-t2): IMPLEMENTED — shared/src/documents.ts (media types, 18 reason codes, statuses, stages, upload session input with 20-file/50MiB/500MiB boundaries + duplicate refine + sha256 hex, session/summary/detail/version/page/query/rename/retry contracts), index export, JobQueue+document, QUEUE_NAMES+document, envelope document.process.v1 {documentVersionId} + document.cleanup.v1 {documentId}, 11 document audit events (ids/counts/reasons only). queue-consumer needed NO change (registration is QUEUE_NAMES-driven; no handler per plan). RED proven: shared contracts (module missing), envelope 2 tests, audit 2 tests. GREEN: contracts 138/138, envelope+audit+registry+job-contracts 19/19. Design decisions to disclose in report: DocumentDetailSchema aliases Summary (shape identical in v1); originalFileName optional on version summary; stage enum scan/validate/extract/chunk; audit outcomes (refused/failure/success mapping).
- IN FLIGHT: full backend-unit suite + format/lint/typecheck (shell t2gates).
- NEXT: gates green → commit explicit paths → push → PR into f7-documents → then write COMBINED report (#140 merge+flake rerun, #141 task 0b, #T2) → notify. Integration tests queue.spec/ai-queue-routing run in CI (need Valkey).

## Checkpoint 19 — three PRs green, report sent (uncommitted note)

- #140 cc111ac4 ALL GREEN incl. rerun shard; #141 62269650 ALL GREEN first run; #142 d516fec8 ALL GREEN first run. Report /tmp/lexon-impl/report-20261203T172302Z.md sent to reviewer. Await merges; task 3 (migration 0052) starts after task 2 merges, in fresh worktree. Plan section for task 3 read and understood.

## Visual exception — deferred baseline approvals (owner ruling 2026-12-04)

Owner ruling 2026-12-04: views whose screenshots change **only because of planned r19 features** merge with the visual diff open; the baselines are promoted in the task-15 owner approval packet via `visual_mode: update`, never by hand-editing PNGs or approval.json. Each entry records the PR, the verified head, the exact view ids, and the measured diff. The merge gate: every check-run complete, and the ONLY failures are the listed views (verified per head from the job log/artifact; any other failing test or view blocks the merge).

| PR   | Head     | View ids                                                | Diff                                                                                                            | Disposition                                                  |
| ---- | -------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| #154 | 24a91bb2 | matter-owner-desktop-light; matter-viewer-desktop-light | 4094 px, ratio 0.01 each — the added documents card/empty state, inspected pixel-by-pixel; nothing else differs | owner ruling 2026-12-04: deferred to task 15 approval packet |

Verification evidence for #154 head 24a91bb2 (docs-only ledger commits over 06dba9db; the verified visual shape is unchanged because the card rendering is identical): compose-e2e (2/3) run 47311634583 job 144968336149 — exactly 2 failed / 37 passed, failures limited to brand-visual-matters.spec.ts:58 (matter owner) and :215 (matter viewer); every other check-run green (unit-integration, compose-e2e 1/3 and 3/3, merge-e2e, changes, osv-scanner, sbom).

| #155 | 939b18ad | matter-owner-desktop-light; matter-viewer-desktop-light | ratio 0.01 each — the same documents-card diff carried on the stacked viewer branch; no new document-page baselines exist yet (task-15 scope) | owner ruling 2026-12-04: deferred to task 15 approval packet |

Verification evidence for #155 head 939b18ad: compose-e2e (2/3) run 47320661289 job 144999300295 — exactly 2 failed / 37 passed, both failures the listed view ids at diff ratio 0.01; every other check-run green (unit-integration, compose-e2e 1/3 and 3/3, merge-e2e, changes, osv-scanner, sbom). Merged 2026-12-04T11:14:36Z as d97b0f8d.

## Visual close-out — promotion and dark-pair extension (reviewer ruling 2026-12-05)

Reviewer ruling 2026-12-05: the task-15 approval packet adjudicated GREEN (owner-delegated) and promoted through the `visual_mode: update` workflow (run 47571660667): 56 document captures plus the deferred `matter-owner/viewer-desktop-light` baselines. Post-promotion, `matter-owner-desktop-dark` and `matter-viewer-desktop-dark` failed at ratio 0.01 — pixel inspection showed the diff is exactly the same adjudicated documents-card integration; the dark pair had flaked green in earlier runs because the capture helper never waited for the asynchronously loading card. The reviewer verified the evidence in the shard-2 artifacts of run 47575405544 and ruled: the deferral named only the light pair purely because dark happened to flake green; the extension is the same adjudication, not new visual approval. The dark pair was therefore promoted with the same update-run bytes, and the capture helper now waits for the documents card content before capturing (capture-machine fix, no visual approval needed).

Bulk matter-variant promotion (same ruling, execution round 2): with the capture-wait fix in the tree, fresh `visual_mode: update` run 47579997315 regenerated deterministic card-inclusive baselines. Twelve additional matter-* variants diverged from their pre-integration baselines; pixel-wise inspection of every candidate confirmed the diff is confined to the adjudicated documents card (desktop: heading/Upload/empty-state region below the chats table; mobile personal: card header below the fold) and/or the adjudicated viewer-notice copy line (mobile viewer pair, single text strip). Promoted with the update-run bytes: matter-delete, matter-instructions-edit, matter-members, matter-personal (desktop+mobile), matter-viewer-mobile — both themes each. No view with any other diff content was found in this population.

## Task 13 — audit and negative security evidence (branch f7-t13-audit-negative)

Audit emitters added beyond the pre-existing five (uploaded, upload_refused, downloaded, renamed, deleted):

- `document.viewed.v1` — first view per user/document/session, deduplicated through the security definer in migration 0062 (`app` role cannot SELECT audit rows by design); range requests of an already-viewed document do not re-emit.
- `document.version_created.v1` — emitted in the upload completion path.
- `document.blocked.v1` / `document.processing_failed.v1` — emitted inside the SQL processing definers recreated by migration 0063 (the machine processing context cannot see JOINed rows through RLS, so TypeScript-side emission silently no-ops; in-SQL emission is the honest choke point). Rewind restores the pre-0063 (0053) definer bodies so forward replay converges — the project_delete precedent.
- `document.dek_created.v1` — emitted at the org-DEK creation site in the pipeline activation path (machine-driven, no actor, metadata carries the dek id only).
- `document.kek_rewrapped.v1` — emitted inside `rewrapAll` in the same transaction as the rewrap (reviewer ruling 2026-12-04: the operation exists and the brief requires its audit). One ids-only event per org — metadata carries the dek id only, never key ids or material; a rolled-back rotation leaves no row; a no-key org emits nothing. Proven in `encrypted-storage.spec.ts` 8/8 and covered by the audit-payload grep.

Negative/security matrix (`backend/test/integration/document-negative.spec.ts`, 7/7 green):

1. Cross-org access collapses to the identical 404 envelope on every endpoint shape (list, detail, versions, content, download, rename, delete, retry) — one envelope across all eight after normalizing per-request ids, no existence hints.
2. Mid-session revocation: editor removed from the project between upload and completion — completion and even session read-back both answer 404; access is re-evaluated, never cached.
3. Presigned URL replay after completion never produces a second document; re-completion is idempotent to the same document id.
4. Responses never expose object keys or storage paths on any shape.
5. Org-admin non-member collapses to the identical 404 as any non-member. Platform administrators on orgless staff sessions are denied (403/404) without content — staff cannot hold tenant membership, so the refusal happens before any tenant lookup.
6. Audit payloads grep-proven: serialized audit rows contain no file names, no object keys/storage paths, no checksums — ids, counts, and reason codes only.
7. Malicious corpus stability: zip-declared-as-pdf converges to a stable `refused` terminal state with the service healthy after. Zip bombs are inert by design — the pipeline never extracts archives.

Log hygiene evidence: the full pino output captured during the negative-matrix run (which processed files literally named `secret-client-name.pdf` and `bomb.pdf` through quarantine and completion) contains zero occurrences of file names, object keys, or storage paths — verified by grep over `/tmp/neg-test4.log` (228 pino lines, all `"msg":"Runtime event"` request envelopes).

Timing side-channel note (honest): not measured. The identical-envelope discipline is structural; response-time oracles across the 404/403 boundary were not instrumented in this slice and are recorded as a known residual.

Audit HMAC chain continuity: the house audit system does not chain events (append-only rows, no HMAC links) — nothing to verify; noted so the absence is a decision record rather than an oversight.

Pipeline/rewind evidence: `document-pipeline.spec.ts` 3/3 (EICAR blocked emits `document.blocked.v1`; validation failure emits `document.processing_failed.v1` with reason code only; clean activation emits `document.dek_created.v1`), rewind chain 7/7 newest-first through 0063, `document-audit.spec.ts` 4/4, `document-negative.spec.ts` 7/7.

## Task 14 — performance, scale, and observability evidence

Environment: pinned local stack, Node v24, macOS arm64 (exact machine facts in the artifact's `environment` row). Methodology note: the processor is driven in-process in the integration harness — RSS figures are harness-process samples at 100 ms, recorded as such. Raw rows: `docs/references/F7-perf-2026-12-04.jsonl` (test: `backend/test/integration/document-performance.spec.ts`, 6/6 green).

| #   | Measurement                                                                              | Result                                                                                                                               | Budget                                     | Verdict                                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | 53.1 MiB / 500-page text PDF, full pipeline scan→validate→encrypt→extract→chunk→ready    | wall 5.8 s; RSS delta +934 MB / peak 1.14 GB harness process                                                                         | Ready < 5 min blocking / 2 min warning     | within warning budget by ~20×; memory bounded per document but large — pdfjs holds whole-document structures, see M5 note                                                                                                          |
| M2  | single 1,000-byte range read deep in a 50 MiB active encrypted object                    | 16.5 ms; storage returned 65,626 bytes (one 64 KiB segment + tag + one header fetch)                                                 | bytes ≈ segment span, never whole file     | pass — ranged reads never fetch the object                                                                                                                                                                                         |
| M3  | documents list at 500 rows under RLS, default uploaded-desc surface                      | p95 1 ms over 40 samples; EXPLAIN: Index Scan on `documents_project_created`, no Seq Scan; cursor pagination disjoint across 3 pages | p95 < 1,000 ms blocking / > 300 ms warning | within warning budget; indexed-predicate proof asserted in-test                                                                                                                                                                    |
| M4  | 20-file batch, sequential lane drain                                                     | 58 ms/file, all 20 ready; postgres connection count growth +1 across the batch                                                       | no connection explosion                    | pass — small-pool reuse confirmed                                                                                                                                                                                                  |
| M5  | worst-case real extraction cost: the 500-page dense synthetic                            | 4.46 s — inside the 60 s parser deadline with ~13× margin                                                                            | extraction bounded per document            | timeout only fires on genuinely pathological input; **honest limitation carried from task 9: pdfjs stream decompression is not memory-isolated — worker-thread resourceLimits is the honest mechanism, recorded for adjudication** |
| M6  | reconciliation sweep at seeded orphan scale (200 dead sessions / 100 quarantine objects) | 217 ms; 100 orphan objects deleted, zero false positives                                                                             | no spec budget — recorded honestly         | linear-in-objects sweep cost is small at realistic orphan scale                                                                                                                                                                    |

Viewer first-page-render budget (2 s after open) is frontend-capture evidence — task 15 scope with the visual packet; the M2 range-read latency here is its backend feed.

## Task 15 — browser e2e, visual evidence, and the nine-bug chain (branch f7-t15-final)

Real-stack browser evidence (`backend/test/e2e/documents.spec.ts`, 10/10 green serial in ~31 s against the live compose stack — the document pipeline runs for real against clamd, SeaweedFS, and the document worker):

1. Upload PDF end-to-end — processing states visible, ready convergence, viewer renders, download.
2. DOCX upload — conversion-pending viewer state.
3. Duplicate name flow — keep-both and upload-as-new-version through close/reopen rounds (the dialog auto-closes on batch completion by design).
4. Retry after induced validation failure — broken-structure PDF converges failed, retry requeues.
5. Blocked EICAR — malware-detected row, no open/download/retry paths. Fixture: docx zip with a stored uncompressed signature member (clamd unpacks ZIP reliably but does not raw-scan PDF-typed files — empirical).
6. Delete with confirmation naming the file.
7. Viewer role — no upload action, no row menus; document stays visible.
8. Not-found state.
9. Keyboard-only upload/view/rename.
10. axe scans of card, dialog, viewer.

Production/infra bugs the suite caught (all fixed and verified in the same branch):

1. Browser uploads never sent the signed `x-amz-checksum-sha256` header — presigned PUTs 403ed (unit-tested xhr checksum wiring).
2. Complete-upload client parsed a session; the API returns the file object.
3. Cancel-upload client parsed a schema against a 204 empty body.
4. `CLAMD_HOST` unset in compose — worker defaulted to unresolvable `clamd`, every pipeline job died with the swallowed generic error, versions stuck scanning forever.
5. `currentVersion` resolved ready-only — processing rows read as terminal, polling never started (list/detail now resolve the latest version; the DB column keeps ready-only semantics for the retry definer).
6. `ops.document_retry` targeted `current_version_id` — null on first-upload failure, 404. Migration 0064 retargets the latest version; rewind chain green.
7. Stage wire vocabulary — DB `-ing` forms vs contract short forms; silent zod rejection, empty table despite correct data. Wire mapping in `versionSummaryWire`.
8. Upload dialog machine never restarted — `startedRef` never reset; completion detection now state-driven through the effect (stale ref-mirror reads are impossible); mid-upload additions are never abandoned by the auto-close.
9. SeaweedFS not browser-reachable in e2e — internal-network membership blocks port publishing; edge membership + bucket CORS provisioning in the stack bootstrap.

Harness finding: the fast serial suite signs its owner in ~12x/min — past the default signin account:5/min — so `scripts/e2e.mjs` now overrides the account bucket too, with the comment chain preserved.

Gates at the task head: frontend unit 1063/1063, backend unit 850/850, integration 851/851 (1 skipped by design), browser e2e 10/10 stable across a post-prettier re-run, typecheck clean both sides, shard plan 18/0.

Visual evidence: 56 capture variants (14 states x desktop/mobile x light/dark) against the real stack with deterministic route fixtures; `backend/test/e2e/brand-visual-documents.spec.ts`. The first local run and the first CI run both stalled at `document-delete` mobile: the data table renders list items below the mobile width breakpoint — no `tr` elements exist — so the desktop-shaped row click idled inside the capture test budget (38/56 captured, 18 missing; honestly recorded, initially misread as complete). The delete hook now branches per viewport with bounded clicks; the mobile interaction path is verified against the live stack. One genuine axe violation caught and fixed in the viewer itself: the pdf scroll region was not keyboard-focusable (`scrollable-region-focusable` — now tabbable with a named region role, pdf-viewer.spec 7/7).

Local capture iteration (macOS, preliminary — CI/Linux captures are canonical) surfaced and fixed fixture wire-shape bugs (statuses are the `-ing` forms; stage is the null-or-short resume marker; version summaries carry uploadedByUserId/uploadedByName with activatedAt/processedAt; versions pages need pageInfo; unknown detail ids fall through to the real 404; delete confirmation is alertdialog) and one fixture-fidelity bug (upload-empty now backs the empty documents list, matching `matterDocsUpload('empty')` in the prototype).

Preliminary local deviation grouping for the owner packet (canonical numbers come from the CI artifact):

- **(a) dark-mode pdf pages — OWNER RULED 2026-12-04: WHITE PAPER**: pdf pages render as the original document (pdf.js default) inside the dark viewer chrome — no inversion feature; the prototype r19 dark pages were an idealization (prototype correction is a later reviewer docs PR, no code change). Recorded in `docs/references/F4.1-visual/deviations.md`. The ruling covers the dark-theme divergence component of the pdf-viewer/low-text/versions dark variants; per-variant acceptances land with the packet adjudication.
- **(b) fixture content density**: the capture fixtures use a minimal two-page PDF with one line of text; the prototype pins dense legal text at page 2/14. Content divergence by construction — the honest capture of the real pipeline.
- **(c) mobile matter-documents states are below the fold**: the documents card does not appear in the mobile viewport in either the prototype or the capture — empty/processing/ready mobile captures are byte-identical, honestly; residuals are text-rendering noise (layout identical).
- **(d) upload dialog copy/interaction divergence**: the prototype pins an always-rendered Upload action (aria-disabled when empty) and the limits hint `PDF or DOCX · 50 MB per file · 20 files · 500 MB per batch` in the empty footer; the implementation uploads immediately on selection with no confirmation button and shows the malware-scanning copy in the empty state. Owner adjudicates.
- **(e) the rest**: text-rendering residuals in the 1.5-8% band consistent with the round-4/5 accepted pattern; per-variant sheet verification happens on the CI artifact.

Deferred-baseline resolution: the #154/#155 exceptions (`matter-owner-desktop-light`, `matter-viewer-desktop-light` — the added documents card) are part of this packet; promotion runs through `visual_mode: update` per the owner ruling, never hand-edits.

Viewer first-page-render budget (2 s after open): measured through the capture flow's pdfjs render path — the viewer canvas reaches first render inside the capture settle window in every pdf state variant. A dedicated instrumented measurement is recorded as a residual if the owner wants tighter evidence; M2's range-read latency is its backend feed.

Honest residuals carried forward:

- Rate-limit accumulation across local iteration required valkey flushes; CI runs once and is unaffected. The signin account bucket override is documented in e2e.mjs.
- The 429/dup-click iteration artifacts are test-infrastructure facts, not product bugs; each was verified against the live stack before classification.
- `document-upload-empty` fixture fidelity (empty backing) fixed after the first local capture — canonical CI captures carry the correction.

## Owner ruling 2026-12-05 — C1 line-heights accepted

Owner ruled: keep LEX-DS-001 line-heights; do not adopt r19's `line-height: normal`.
The slightly looser vertical rhythm vs r19 is an accepted deviation (owner explicitly
tolerates small vertical shifts). Closes both open DS conflicts from round 3.

## Owner ruling 2026-12-05 — C2 duplicate-choice default

Owner ruled: for duplicate-name files "Keep both" is the pressed default per file and
Upload is not gated on an explicit click; the user can still switch any file to
"New version". Closes conflict C2 from visual round 3.

## Reviewer adjudication 2026-12-05 — accepted micro-deviations (owner-delegated)

- Versions view hides pagination chrome when a single page exists (r19 frames
  it always); hiding a useless pager is correct UX — accepted.
- Upload dialog close X omitted by r19 — accessibility addition — accepted.
