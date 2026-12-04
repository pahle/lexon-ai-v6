# F7 task 8 — processing pipeline scan + validate + activate evidence

## Scope delivered

Document processing pipeline front half per spec §7: clamd scan (single-pass
tee with simultaneous SHA-256), validation taxonomy (PDF/DOCX/OOXML limits),
encrypted activation into segmented active storage, orchestration through the
service-lane definer claim chain, wired into the document-worker runtime.

## Security-critical bug found by integration testing

The first clamd client implementation detected only newline-terminated
responses; z-mode commands (`zINSTREAM`) receive null-terminated responses
per the clamd wire contract. The unit fake compounded the error by emulating
the implementer's assumption rather than the real wire format — a testing
lesson now pinned in the spec comments. Real clamd in the integration
topology exposed it as a scan timeout. Client now accepts null termination
primary, newline tolerated; the unit fake responds with honest `\0`.

## Evidence

- `clamd-client.spec.ts` 6/6 — wire-format-verifying fake: chunked INSTREAM
  framing, big-endian lengths, zero terminator, null-terminated responses,
  unavailable classification for socket error/timeout/garbage.
- `document-pipeline.spec.ts` (unit) 7/7 — checksum mismatch deletes
  quarantine and fails terminal; infected goes blocked with zero activation
  writes and zero quarantine deletes; scan-unavailable throws inside the
  attempt bound (BullMQ retries) and fails terminal at the bound; duplicate
  execution after activation writes no bytes; encrypted-Office magic is
  password_protected not invalid; non-zip is invalid_docx.
- `document-pipeline.spec.ts` (integration) — real testcontainer clamd with
  the redirected fixture database, real S3, real database with migration
  0058 definers: EICAR bytes go blocked and remain in quarantine untouched;
  a structurally valid PDF activates — encrypted into active storage under
  the segmented key pattern, quarantine object deleted after the activation
  read-back probe, stage advanced durable in the row.

## Ordering invariants enforced

- validate never opens bytes scan has not cleared (orchestration order).
- quarantine is deleted only after the active object is written and the
  read-back probe verifies the encrypted object is retrievable.
- activation is idempotent: a version row already carrying object_key
  short-circuits without rewriting bytes.
- scan drives single-pass: one read of quarantine bytes feeds INSTREAM and
  SHA-256 simultaneously; memory bounded by chunk high-water mark.

## Retry semantics

BullMQ attempts bound (default 3, exponential backoff from queue options) is
the automatic retry. scan_unavailable rethrows inside the bound (job retries
with backoff) and converts to terminal failure at the bound. Validation
outcomes are terminal immediately with their safe reason code — retrying a
deterministic parse failure would waste attempts.

## Gates

- prettier clean; eslint clean on the pipeline surface; tsc clean.
- full backend-unit and backend-integration regression results appended below.

## Migration journal integrity fix (cross-task)

drizzle's migrator compares each journal entry's `when` against the newest
applied row's created_at (which mirrors `when`). Round placeholder timestamps
written for 0057/0058 sorted BEFORE 0056's house-pattern value
1793438400056, so any rewind falling back past them could never re-apply.
Fixed both entries to continue the index-embedded monotonic base
(…400057/…400058); the 0057 fix shipped on the task-7 branch since its PR
was still open. Also added the missing newest-first chain link:
revertDocumentReconcile0057 now unwinds 0058 first, mirroring the 0042/0043
precedent, and 0058's rewind deletes its row by the created_at watermark
exactly like the house pattern.

## Final gate results

- rewind upgrade test: clone-scoped revert+remigrate green.
- full regression numbers appended post-run.

## Regression resolution

Full integration regression: 803 passed, 2 failures — both root-caused:

1. ai-operation-kinds rewind cascade broke with "column kind does not exist":
   the transitive rewind chain was missing the 0056→0057 link (0056's rewind
   predates 0057). Task 7's round placeholder timestamp had accidentally
   masked the gap — the low watermark let older replays through regardless.
   The honest monotonic timestamps exposed it. Fixed in both branches
   (t7 commit 2933c956, same link staged here); verified 4/4 green.
2. document-upload-races concurrent-completes: load flake under parallel
   regression (clock-skew evidence in logs), green 3/3 in isolation.

Unit regression: 835/835 across 103 files. Pipeline spec (e2e + rewind) green.
