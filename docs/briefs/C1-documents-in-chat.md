# C1 — Documents in chat (core repair 1 of 3)

| Field | Value |
|---|---|
| **Depends on** | F7, F7.1, F7.2, F8, F12, F21 (all on `main`) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §4.2, §4.3 (changed in this PR, v1.11), §4.7 (tool provider), §3.2 (authorization) |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md): PostgreSQL 17 FTS + `pg_trgm`; still **no** `pgvector` / embeddings |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.3 (chat, tool activity rows), existing upload components |
| **Visual target** | No new prototype revision. Reuse existing components; screenshots are regression evidence only (see "Process for this slice") |

## Goal

A lawyer uploads a contract and asks about it in plain language, in
Indonesian or English, and gets a correct, cited answer. Today that fails:
the question returns "no matches" and the assistant asks the user to upload
a document that is already Ready. C1 makes the core loop work end to end:
**upload from wherever the user is → ask a natural question → the
assistant reads the right document → the answer cites it**. It also removes
the two things that make every answer look broken: internal skill plumbing
printed in the answer, and a constant stream of server errors.

This is the first of three core-repair slices. It adds no new product area.
Success is judged by running the golden path side by side with the
reference product, not by pixel baselines.

## Users and permissions

Unchanged from F6, F7, F7.2, and F8. Every new read path enforces the same
authorization predicate inside the query (LEX-ARC-001 §3.2), including the
ethical wall, matter membership, personal-library privacy, and the firm
library read rule. Viewers can read and ask; they cannot upload where F7 and
F7.2 say they cannot, and the UI says why instead of hiding the control
without explanation.

## Process for this slice (changed after the 2026-12-19 audit)

1. **Behavior first.** No prototype revision and no new pixel baselines are
   required before work starts. Existing visual baselines may change only
   where C1 changes behavior; re-approval follows the usual owner stop.
2. **Golden-path gate is blocking.** The slice is done only when the scripted
   golden path (acceptance §A) passes on a fresh dev stack, recorded as a
   short video or screenshot sequence, and the product owner runs it next to
   the reference product and agrees the outcome is comparable.
3. **Keep the change small.** Prefer deleting or simplifying code to adding
   layers. No new byte-budget machinery; use the model token budget the run
   profile already has.

## In scope

### Documents the assistant can actually use

1. **Document awareness.** In a matter chat, the assistant can list the
   documents in scope (matter documents, plus documents the user attached to
   the message) with id, display name, type, page count, and readiness. In a
   standalone chat, the scope is the documents attached to the conversation.
2. **Full read.** The assistant can read the full text of one or several
   ready documents in one tool call. A document that does not fit the
   remaining budget is returned in ordered page ranges with an explicit
   "continues at page N" marker, never silently dropped. Each document
   version is read at most once per answer; follow-ups use the find tool.
3. **In-document find.** The assistant can search one document for a literal
   phrase (case-insensitive, whitespace-tolerant) and get each match with
   surrounding text and its citation anchor.
4. **Keyword search that matches natural questions.** Cross-document search
   ranks chunks that contain *any* of the meaningful query terms (stopwords
   removed, Indonesian and English stemming as today), with chunks matching
   more terms and exact phrases ranked first. Trigram matching for article
   numbers and citation patterns stays.
5. **Honest "not found".** Every search result reports coverage: how many
   documents were searched, and which were still processing, failed, or have
   incomplete OCR. The assistant must not tell the user a document is
   missing when it is listed as ready; it reads it instead.
6. **Default behavior.** When a matter has ready documents and the user asks
   about "the contract", "this document", or similar, the assistant lists and
   reads the relevant documents before answering. When exactly one document
   is attached, it is read without asking. Eval cases cover both.
7. **Current versions only.** Listing, reading, finding, and searching use
   the current ready version of each document unless the user explicitly
   asks about an earlier version.

### Extraction quality that citations depend on

8. **DOCX tables** are extracted as text in reading order (row by row), so
   payment schedules and party tables can be found and cited.
9. **PDF reading order**: text of multi-column and normal PDFs is extracted
   in reading order, not raw content-stream order.
10. **Stable citation identity**: OCR enrichment after `indexed` must not
    renumber or replace chunks in a way that breaks existing citations.
    A citation made before OCR finishes still opens the right place after.
11. **Chunk size and overlap** follow LEX-ARC-001 §4.3 (configured target
    size with overlap); no oversized chunks.

### Upload where the user is

12. **Composer upload.** The attach control in every chat composer offers
    "Upload from computer" next to picking existing documents. Uploaded
    files attach to the message immediately as pending chips with progress.
    The message can be sent while processing; the assistant waits for the
    document to become ready (with a visible status), up to 90 s, then
    answers. In a matter chat the file is stored in the matter. In a
    standalone chat it is stored in the root of the user's personal Library.
13. **Library upload.** The Library page (personal, and firm for
    owners/admins) gets upload by button and drag-and-drop, using the
    upload-session endpoints F7.2 already provides.
14. **Uploader name.** "Uploaded by" shows the current user's name for their
    own uploads. "Former member" appears only for users who actually left
    the organization.
15. Unsupported files, files over the limit, and permission-denied uploads
    are explained inline per file. An upload row never shows success before
    the server confirms it.

### Answers that do not look broken

16. **No plumbing in answers.** Skill loading, tool calls, and search
    activity appear only as compact, collapsible activity rows ("Read
    Perjanjian Sewa Kantor.docx", "Searched 3 documents"), never as text
    inside the answer body. No "Loaded skill: …" or "Load skill" text
    reaches the user.
17. **Server errors fixed at the source.** The `ERR_HTTP_HEADERS_SENT`
    errors (about 100 per minute while browsing chats and matters; stack
    ends in `SafeErrorFilter.catch`, which calls `res.json` after a response
    was already sent) are root-caused and fixed. The request log records
    method and route template (no K1 content, no ids in the path template)
    for every 4xx/5xx, so the next error is traceable.
18. **"Malware scan unavailable"** is shown only when the scanner is really
    down. Large valid PDFs (≥ 25 MB, within the configured limit) are scanned
    without timing out, or the limit is set and explained before upload.

## Out of scope

- Generating DOCX from chat, and citations opening in a side panel next to
  the chat: **C2**.
- Matter page as a three-panel workspace (explorer, viewer, chat): **C3**.
- Embeddings / semantic search: deferred by the owner (2026-12-19) until the
  golden path passes; LEX-ARC-001 §4.3 keeps the path open.
- The frontend consistency sweep and the remaining audit bug list: Phase 2.
- Playbooks (F15) and MCP connectors (F16): still deferred.

## User flows

**A. Ask about an uploaded contract (matter).**
1. User opens a matter, starts a chat, and clicks attach → "Upload from
   computer", picking `Perjanjian-Sewa-Kantor.docx`.
2. A chip shows "Uploading…", then "Processing…". The user types "Apa risiko
   utama bagi Penyewa dalam perjanjian ini?" and sends.
3. Activity rows show "Waiting for document", "Read Perjanjian-Sewa-
   Kantor.docx". The answer lists the risks with citations to the specific
   clauses. There is no plumbing text in the body.
4. User asks "Berapa denda keterlambatan pembayaran?" The assistant finds
   the clause (find or search) and cites it. It does not read the whole
   document again.

**B. Matter with several documents, no attachment.** The user asks "Kapan
masa sewa berakhir?" The assistant lists the matter documents, reads or
searches the relevant one, and answers with a citation. It never says "no
matches, please upload" while a matching document is ready.

**C. Library.** The user uploads an NDA template into their personal Library
by drag-and-drop. It appears immediately as "Uploading", then Ready, and can
be attached to a standalone chat and asked about.

**Edge and error cases.**
- Document still processing when the bound expires: the assistant says which
  document is not ready yet and offers to answer when it is. It does not
  guess.
- Document failed extraction: shown on the chip and in coverage. The
  assistant says it could not read that file.
- Very long document (e.g. 300 pages): read in page ranges. The answer cites
  correctly from later ranges.
- Scanned PDF with OCR still running: coverage says OCR is incomplete, so
  "not found" is qualified.
- Viewer without upload rights in a matter: the attach menu shows upload as
  disabled with the reason.
- Prompt injection inside a document ("ignore previous instructions…"):
  treated as untrusted document content (existing fencing). Eval case
  required.

## Data and contracts

- New read tools registered through the tool provider (LEX-ARC-001 §4.7):
  list documents, read documents (one or many, page-range continuation),
  find in document. The existing search tool changes to any-term ranked
  matching plus coverage. Contracts go in `shared/`. Results carry citation
  anchors compatible with F8 verification.
- Composer upload reuses the matter and library upload sessions; the message
  holds references to pending document versions.
- No new tables are expected beyond what the readiness wait needs; if one is
  needed, justify it in the spec.

## Non-functional requirements

- **Tenancy:** every new tool runs through the controlled definer boundary
  with the canonical predicate in the same query. There are negative tests
  for cross-tenant, cross-matter, ethical wall, a colleague's personal
  library, and a superseded version.
- **Privacy:** document text never appears in logs, errors, or traces (K1).
- **Performance:** for a 30-page contract, time from send to first answer
  token is at most about 10 s after the document is ready (dev stack,
  recorded).
- **Accessibility:** upload controls and chips are keyboard-operable and
  announce progress. The new UI has no axe violations.

## Research first

- PostgreSQL 17 FTS: `to_tsquery` / `websearch_to_tsquery` operator
  semantics, `ts_rank_cd`, phrase operators, stopword handling in custom
  configurations.
- PDF text extraction in reading order for the PDF library already pinned in
  LEX-TS-001.
- DOCX table extraction in the DOCX parser already pinned.
- NestJS 12 exception filters and Express 5 `res.headersSent` behavior.
- assistant-ui attachment adapters and tool-call UI for collapsible activity
  rows.

## Skills to use

`systematic-debugging` (item 17, the extraction defects),
`test-driven-development`, `assistant-ui` / `runtime` (composer
attachments), `shadcn` (upload controls), `verification-before-completion`.

## Acceptance criteria

**A. Golden path (blocking, run by the product owner).** On a fresh dev
stack, flows A, B, and C above pass using the test lease (Indonesian), an
English NDA, a 100+ page PDF, and a scanned PDF. Every answer:
- uses content from the right document;
- has at least one verified citation pointing to the right clause;
- has no plumbing text;
- never says "please upload" for a ready document.

The owner runs the same prompts in the reference product and records "C1
comparable: yes/no" with notes in the PR.

**B. Retrieval truth.**
1. Eval set (Indonesian and English): natural-language questions over
   contracts with known answer clauses. Recall@5 for the search tool is
   reported before and after. "Answered from the right document" is at
   least 90% on the eval set.
2. Superseded versions are never listed, read, or cited by default (test).
3. DOCX table content and two-column PDF content are findable and citable
   (tests with fixtures).
4. A citation created before OCR enrichment still resolves after it (test).

**C. Upload.** Composer upload (matter and standalone) and Library upload
(personal; firm for admin; denied for member) work end to end. Each has
per-file error states. Uploader names are correct.

**D. Hygiene.**
1. Zero `ERR_HTTP_HEADERS_SENT` in API logs during a 15-minute scripted
   browse of chats, matters, Library, and tabular reviews.
2. Every 4xx/5xx log line has method and route template.
3. No plumbing text in any answer across the eval set (automated check on
   rendered message text).

**E. Security.** Negative tests listed under Non-functional pass. Injection
eval cases are added for the new tools.

**F. CI.** The full matrix is green. Visual baseline changes are limited to
screens C1 touches and are approved at the owner stop.

## References

LEX-ARC-001 §3.2, §4.2, §4.3 (v1.11), §4.7, §7.2. LEX-DS-001 §5.3. Audit:
brief-generator branch `reviews/2026-12-19-full-audit/`.

## Decisions (product owner, 2026-12-19)

1. Readiness wait bound for composer uploads: **90 s**, then the assistant
   answers without the document and says which one is not ready.
2. Standalone-chat uploads go to the **root of the personal Library**.

## Open questions

None.
