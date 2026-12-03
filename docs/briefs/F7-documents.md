# F7 — Documents in Matters

| Field | Value |
|---|---|
| **Depends on** | F6 (merged: projects, members, ethical wall), F0 (storage port, Document Worker entrypoint), F4 (deletion fence), F4.4 (error contract) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §3.2 (authorization predicate builder, RLS), §4.2 (document flow), §4.3 item 1–2 (chunks, citation anchors, indexes), §5.5–5.6 (deletion ledger, object encryption, crypto-shredding), §6.1–6.2 (K1, audit), §10 spike S5 |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) §6 (Document Worker, SeaweedFS, AWS SDK v3, Node `crypto`, ClamAV, Mammoth, PDF.js) |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.7 (data views kit), §5.8 (Matters) |
| **Visual target** | `docs/design/f4.1-prototype/` revision 19 (task 1 of this slice, reviewed before planning continues; its new states enter `index.json` `planned` in the same PR) |

## Goal

Lawyers keep the files of a matter in the matter. An editor uploads PDF and Word files into a matter; Lexon scans them for malware, checks their structure, extracts their text with positions, splits it into chunks with citation anchors, and stores the original encrypted per organization. Members see each file's processing status, open PDFs in an in-app viewer, download any file, and upload a new version of a file. The ethical wall and project roles from F6 govern every document path. Using documents in chat answers (retrieval and citations) is F8.

## Split of the roadmap row (decision 1)

The roadmap row F7 "Documents & Library" is split into three slices so each stays reviewable:

| Slice | Scope |
|---|---|
| **F7** (this brief) | Documents inside Matters: upload sessions, quarantine, ClamAV, structure validation, PDF/DOCX text extraction, chunking and indexes, object encryption, versions, PDF viewer, downloads, delete, S5 storage contract tests |
| **F7.1** | OCR (OCRmyPDF + Tesseract) for PDF pages without a text layer and for images; legacy and other Office formats through the LibreOffice sandbox (DOC, XLS(X), PPT(X)); a PDF rendition so DOCX files open in the viewer |
| **F7.2** | Library: personal and organization files outside matters, folders (in the Library and in Matters), document templates and presets, moving documents between folders |

`docs/briefs/README.md` is updated in this PR with the three rows.

## Users and permissions

| Who | Can | Cannot |
|---|---|---|
| **Project owner** | Everything an editor can; delete any document in the matter | — |
| **Project editor** | Upload documents; upload a new version of any document; rename a document; delete documents they uploaded; retry a failed document | Delete another member's document |
| **Project viewer** | List documents, see status and versions, open the viewer, download any version | Upload, rename, new version, delete, retry |
| **Personal workspace owner** | Everything the project owner can, on their own matters | — |
| **Organization owner or admin** (not a member) | Nothing on documents; the metadata-only Matters list (F6) does not gain document names | Open, list, or download a document |
| **Denied member** | Nothing: documents do not appear and every document route answers 404 | — |
| **Platform administrator** | Nothing new | Read any document or object |

## Decisions taken for this slice

The product owner asked the brief generator on 2026-12-03 to proceed without stopping for approval and to record decisions for later review. Each decision below may be overridden by the owner.

1. **Split** as above.
2. **File types in F7:** PDF and DOCX only. Other types are refused at upload with a clear message naming the allowed types; F7.1 widens the list.
3. **Limits (configuration, with these defaults):** 50 MB per file, 20 files per upload session, 500 MB per session, PDF page limit 2,000, DOCX uncompressed size limit 200 MB and compression ratio limit 100:1. An upload session expires after 1 hour; quarantine objects expire after 24 hours (LEX-ARC-001 §4.2).
4. **Deleting:** the owner deletes any document; an editor deletes only documents they uploaded. Deleting is permanent after a confirmation that names the file; every version and derived artifact goes with it. Deleting a matter deletes its documents (extends F6 decision 8). Retention and legal hold remain F18.
5. **Versions:** "Upload new version" adds a version and makes it current. Older versions can be opened and downloaded. Deleting a single version and restoring an older version as current are out of scope (F14).
6. **Viewer:** PDFs open in an in-app PDF.js viewer that reads byte ranges through the API. DOCX files show a "Preview arrives with conversion" state with a download button; F7.1 adds a PDF rendition.
7. **PDFs without a text layer:** processing completes; pages with low text coverage are recorded and the document shows "No text on N pages" so the user knows the assistant will not read them. F7.1 runs OCR on them.
8. **Duplicate names:** allowed. When a file name matches an existing document in the matter, the upload dialog offers "Upload as new version" or "Keep both".
9. **Search in the documents list:** by file name only. Searching document text is F8.
10. **Quota:** none in F7 beyond the per-file and per-session limits; organization storage quotas are F17.
11. **Prototype:** revision 19 is drawn in task 1 by the implementer from LEX-DS-001 patterns and reviewed by the brief generator before planning continues (the owner reviews as work proceeds).

## In scope

### Task 0: F6 carry-over

1. From `docs/references/F6-acceptance.md` "open known issues", each with a RED test first where behavior changes:
   - Thread the abort signal into the chat mutation POSTs so an aborted submission's in-flight flag clears at abort, not when the POST settles.
   - Confirm whether `/api/health` opens a new Valkey connection per probe; if so, reuse a shared client (record before/after connection counts).
   - Merge the duplicate comment blocks in `chat-runtime.tsx` stop().
   - The chat-thread `:378` residual stays tracked: if it recurs in CI during F7, its dump decides the mechanism and it is fixed in F7.

### Task 1: prototype revision 19

2. Draw and render (light/dark, desktop/mobile) before planning:
   - Matter page with a **Documents** section: empty state with "Upload documents"; a populated table (name, type, size, uploaded by, uploaded at, version count, status); statuses uploading, processing (with stage text), ready, ready with "No text on N pages", failed (with reason and Retry for editors), blocked (malware found).
   - Upload dialog: drop zone and file picker, per-file progress, refusal rows (type, size, batch), the duplicate-name choice.
   - Document detail: PDF viewer with page navigation and zoom; version list; actions by role (viewer: download; editor: new version, rename, retry; owner: delete).
   - DOCX detail with the "Preview arrives with conversion" state.
   - Delete confirmation; viewer role (no upload controls); not-found state.
   - Capture ids enter `index.json` `planned` in the same PR.

### Upload

3. **Upload session.** An editor selects files. The API checks the matter access, role, file count, sizes, and declared types, then returns one short-lived presigned PUT URL per file into the quarantine prefix. Bytes go from the browser to object storage directly, not through the API.
4. **Complete.** After each PUT the client calls complete for that file. The API verifies the object (exact size, SHA-256 checksum the client declared, magic bytes match the declared type, not only the extension), records the document and its first version with status `uploaded`, and enqueues processing. A failed verification refuses the file with a specific reason and deletes the quarantine object.
5. **Cancel.** The user can cancel an in-progress session; unfinished files are discarded.
6. **Idempotent and race-safe.** Completing the same file twice creates one document. Two concurrent completes of the same file produce one winner; the loser gets the same result, not a duplicate.
7. **Rate limit.** Session creation per user is rate-limited (default 30 per hour) with the existing error contract.

### Processing pipeline (Document Worker)

8. Each stage is idempotent per document version and records its status (LEX-ARC-001 §4.2): `scanning` → `validating` → `extracting` → `chunking` → `ready` (`indexed` in LEX-ARC-001), or `failed` with a reason code, or `blocked` (malware).
9. **Scanning:** ClamAV (`clamd`, separate Compose service with pinned image and signature updates). A positive result sets `blocked`; the object is never processed, viewed, or downloaded, and the uploader sees "Blocked: the file failed a malware scan". If `clamd` is unavailable the stage retries with backoff and then fails with a retryable `scan_unavailable`.
10. **Validating:** PDF page count limit; DOCX as OOXML: ZIP entry count, uncompressed size and compression ratio limits, XML parsed without external entities or DTDs; encrypted (password-protected) PDF or DOCX fails with `password_protected`.
11. **Activation and encryption:** after scanning and validation pass, the object is copied from quarantine to the active area encrypted with the organization's DEK (item 17), and the quarantine object is deleted.
12. **Extracting:** PDF through PDF.js (legacy build for Node) with text positions per page; DOCX through Mammoth or a DOCX parser with paragraph indexes and offsets. Pages with low text coverage are recorded (decision 7). The document language is detected per version and stored.
13. **Chunking:** structure-based (headings, articles/clauses, paragraphs, tables) with configured target size and overlap. Every chunk stores the citation anchor of LEX-ARC-001 §4.3 item 1 (version, pages, character offsets; PDF bounding boxes; DOCX paragraph index and offset), a `tsvector` from the chunk's search configuration (`english` in v1), text for trigram matching, and a denormalized `org_id`. Indexes: GIN on `tsvector`, GIN `pg_trgm` on chunk text, B-tree on `(org_id, document_version_id)`. No retrieval queries are built in F7 beyond a test proving the indexes are used.
14. **Retry:** an editor retries a failed document; processing resumes from the failed stage. Automatic retries are bounded (default 3) with backoff.
15. **Isolation:** the Document Worker has no internet access (LEX-TS-001 §6) and runs parsers with time and memory limits per document; a parser crash or timeout fails that document only.
16. **Consistency and cleanup:** a reconciliation job removes objects without a record and records without an object after a grace period; the quarantine prefix has a 24-hour expiry lifecycle rule. A document deleted while processing stops at the next stage boundary and leaves nothing behind.

### Encryption

17. **Per-organization DEK** (LEX-ARC-001 §5.6): created on the organization's first activated document, wrapped by the KEK (Docker secret, never in the database, repository, or backups) and stored in PostgreSQL with a `kid`. Objects in the active area are encrypted with segmented AES-256-GCM (64 KiB segments, nonce derived from the segment index, a tag per segment) inside the storage port. Range reads decrypt only the needed segments. KEK rotation rewraps DEKs without re-encrypting objects (a tested operation, no UI). Crypto-shredding is exercised by a test (destroying a DEK makes its objects unreadable); the operator flow is F18.

### Matter documents UI

18. **Documents section** on the matter page (revision 19): data views kit table, search by name, sort by name or uploaded date, paging; live status updates without reload (existing invalidation channel or polling; no per-row SSE).
19. **Viewer:** PDF.js in the frontend; the API serves byte ranges of the decrypted current or chosen version with `Accept-Ranges`; page navigation, zoom, keyboard operation; the low-text pages are marked.
20. **Download:** any member downloads the current or a chosen version through the API (streamed, decrypted, `Content-Disposition: attachment` with the original file name safely encoded). No presigned GET URLs for active objects.
21. **Rename** (editor, owner): the display name only; the extension stays.
22. **New version** (editor, owner): uses the same upload session path with the target document; the new version goes through the whole pipeline; the previous current version stays viewable until the new one is ready, then the new one becomes current.

### Audit

23. Audit events (K3 only, no file names or content): document uploaded, upload refused (reason code), blocked, processing failed (reason code), new version, renamed, downloaded, viewed (first view per session), deleted; DEK created and KEK rewrap.

### S5 storage contract (spike criteria in LEX-ARC-001 §10)

24. Contract tests on the pinned SeaweedFS: presigned PUT with size and checksum, multipart upload for files above the single-PUT threshold, lifecycle expiry on the quarantine prefix, CORS for the browser PUT, Range reads of encrypted objects as used by PDF.js. The restore drill stays in F20.

## Out of scope

| Item | Slice |
|---|---|
| OCR, images, legacy and other Office formats, DOCX PDF rendition | F7.1 |
| Library outside matters, folders, templates, presets, moving documents | F7.2 |
| Attaching documents to chats, retrieval, full-context path, citations | F8 |
| Using documents in Tabular Review | F13 |
| Editing DOCX, deleting or restoring single versions, tracked changes | F14 |
| Organization storage quotas, document audit views | F17 |
| Retention, legal hold, crypto-shredding operator flow, deletion ledger replay after restore | F18 |
| Restore drill, production Compose hardening for ClamAV and the worker sandbox | F20 |
| Google Drive or other connectors as sources | F16 |
| Downloading several documents as a ZIP | Later, on owner request |

## User flows

1. **Upload:** Andi (editor) opens "PT Sinar Abadi", drops three files: a 4 MB contract PDF, a DOCX memo, and an XLSX schedule. The XLSX row is refused ("Lexon accepts PDF and Word (.docx) files"); the two others upload with progress, then show Processing → Ready within a minute.
2. **Viewer:** Citra (viewer) opens the contract PDF, jumps to page 14, zooms, downloads it. She has no upload or delete controls.
3. **Scanned PDF:** a 20-page scan finishes as Ready with "No text on 20 pages".
4. **Malware:** a test file with the EICAR signature ends as Blocked; nobody can open or download it; the owner can delete it.
5. **New version:** Budi (editor) uploads "Memo v2.docx" with the same name; the dialog offers "Upload as new version"; the document shows 2 versions and v1 remains downloadable.
6. **Ethical wall:** Dewi (admin) restricts Budi on the matter; his open viewer stops loading pages and his document links return not found.
7. **Delete:** Andi deletes his own memo after confirming; Budi cannot delete the contract Andi uploaded; Andi as owner deletes the matter and its documents.
8. **Edge cases:**
   - A file renamed from `.exe` to `.pdf` (magic bytes refuse it at complete).
   - A ZIP bomb renamed to `.docx` (validation fails it with `archive_limits`).
   - A password-protected PDF (`password_protected`).
   - Upload aborted mid-PUT; a session left open past expiry; the browser closes before complete (reconciliation cleans up).
   - Two editors upload new versions of the same document concurrently (both versions recorded in commit order; the later becomes current).
   - Deleting a document while it is processing.
   - A viewer calls upload, rename, or delete routes directly (403); a non-member or denied member (404).

## Data and contracts

- **Entities (meaning, not schema):**
  - Document: organization, project, uploaded by, display name, current version, timestamps.
  - Document version: document, number, original file name, type, size, SHA-256, object key, status, stage, reason code, page count, low-text pages, language, created by, timestamps.
  - Chunk: version, organization, order, text, anchor, search configuration, `tsvector`.
  - Upload session and session file: owner, project, target document (for a new version), declared size, type, checksum, state, expiry.
  - Organization key: organization, wrapped DEK, `kid`, created at.
- **Access:** one predicate from F6 (project access, deny wins) for every document, version, chunk, session, and object route; RLS on the new tables with FORCE and the `NULLIF` form; chunks carry `org_id` and are only reachable through an accessible version.
- **`shared/`:** Zod schemas for session create (manifest), complete, cancel, the documents list query and item, version item, rename, retry, and reason codes. Error codes reuse the F4.4 contract.
- **Routes (shape, not paths):** create session, get session, complete file, cancel session; list matter documents; get document; list versions; rename; retry; delete; range read for the viewer; download.
- **Events:** document status changes reach open matter pages through the existing invalidation channel.

## Non-functional requirements

- **Security and tenancy (negative tests at the API and the RLS level):** cross-organization, cross-project, role (viewer cannot write; editor cannot delete others' documents), deny on every document path including range reads and downloads, organization admin without membership, platform administrator; identical 404 for "does not exist", "not a member", and "denied"; presigned URLs are single-object, PUT-only, short-lived, and never logged; object keys contain no names.
- **Malicious files:** EICAR, magic-byte mismatch, ZIP bomb, XML external entity, oversized pages, password-protected files, a PDF with JavaScript (never executed; the viewer renders without scripting).
- **Privacy:** no K1 (file names, text, chunk content) in logs, traces, errors, Sentry, or audit metadata; sizes and ids only.
- **Performance:** a 50 MB, 500-page text PDF reaches Ready within 5 minutes on the CI runner (non-blocking warning above 2 minutes); the viewer's first page renders within 2 seconds after the document opens on CI; the documents list for a matter with 500 documents uses indexed predicates under RLS (p95 < 1,000 ms blocking, > 300 ms warning, as in F6).
- **Resources:** the Document Worker and `clamd` have Compose memory and CPU limits; parser memory is bounded per document; one document's failure never stops the queue.
- **Accessibility:** upload dialog, table, viewer controls, and confirmations are keyboard operable with visible focus; axe passes in both themes.
- **Visual:** revision 19 approved by review before planning continues; Linux CI captures; at most 2 Linux UI rounds; 1.5% gate; goldens written only after review.
- **Process (standing rules):** TDD with RED evidence; draft PR from the first task; every report states the CI result of its head by check-run; full `pnpm test` and whole-repo `pnpm format:check` before every push; never weaken assertions or raise timeouts to pass; Docker only `lexon-e2e-*` by explicit name, never prune, never touch `lexon-dev_*` volumes; one worktree per parallel agent.

## Research first

- LEX-ARC-001 §3.2, §4.2, §4.3, §5.5–5.6, §6, §10 (S5); LEX-TS-001 §6.
- Current code: `backend/src/infrastructure/storage/` (StoragePort, S3 adapter, presign rules in its README), `backend/src/entrypoints/document-worker/`, F6 project access predicate and RLS policies, the chat invalidation channel, the F4 deletion fence.
- AWS SDK for JavaScript v3 at the pinned version: presigned PUT with checksum and content length, multipart upload, lifecycle configuration, CORS.
- SeaweedFS at the pinned tag: S3 gateway support for lifecycle expiry, CORS, multipart, Range.
- ClamAV `clamd` protocol (INSTREAM), signature update options for an isolated network, EICAR test file.
- PDF.js (legacy build for Node) text content with positions; PDF.js viewer in the browser with range requests and scripting disabled.
- Mammoth (or the chosen DOCX parser) for paragraphs and offsets; an XML parser configuration without external entities.
- Node.js `crypto` AES-256-GCM with segmented encryption; key wrapping.
- PostgreSQL 17 FTS (`to_tsvector`, GIN) and `pg_trgm` index use under FORCE RLS.

## Skills to use

`.agents/skills/`: `docker-compose-patterns`, `docker-build-strategies`, `shadcn`, `vitest`, `playwright-cli`, `test-driven-development`, `systematic-debugging`, `karpathy-guidelines`.

## Acceptance criteria

- [ ] Task 0: F6 carry-over items done with tests.
- [ ] Task 1: revision 19 drawn, reviewed, and its ids planned.
- [ ] Upload sessions with presigned PUT, complete with size/checksum/magic-byte verification, cancel, idempotency, rate limit.
- [ ] Pipeline: scanning, validating, activation with encryption, extracting with positions, chunking with anchors and indexes, ready/failed/blocked, retry, isolation, reconciliation and quarantine expiry.
- [ ] Encryption: per-organization DEK, segmented AES-256-GCM in the storage port, Range decryption, KEK rewrap test, crypto-shredding test.
- [ ] Matter documents UI: list, live status, viewer with range reads, download, rename, new version, retry, delete by role.
- [ ] Every negative test in Non-functional → Security and → Malicious files, at the API and RLS level where applicable.
- [ ] Audit events for item 23 with no K1.
- [ ] S5 contract tests pass on the pinned SeaweedFS.
- [ ] Performance checks recorded.
- [ ] Visual captures reviewed; goldens pass the 1.5% gate.
- [ ] All F0–F6 tests pass; CI green on the final head by check-run.

## References

- LEX-ARC-001 §3.2, §4.2, §4.3, §5.5–5.6, §6, §10; LEX-TS-001 §6; LEX-DS-001 §5.7, §5.8.
- F0 (storage port), F4 (deletion fence), F4.4 (error contract), F6 (project access, ethical wall, delete cascade).

## Open questions

None blocking. Decisions 1–11 were taken by the brief generator on the owner's instruction and are open to the owner's override.
