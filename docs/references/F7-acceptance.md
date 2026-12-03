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
