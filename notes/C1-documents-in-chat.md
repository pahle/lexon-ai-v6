# C1 — Documents in chat (research notes, dirty side)

Date: 2026-12-19. Inputs: full audit (`reviews/2026-12-19-full-audit/`),
live side-by-side tests, reference at pinned commit (scratch clone only).
Behavior only — no reference code, identifiers, prompts, or UI text go to
`main`.

## What the reference does (behavior)

- **The model sees the document set, then reads.** In a project chat the
  model can list every document in the project (id, name, type), read one
  document's full text, or read several in one call. Reading is "once per
  document version per answer"; follow-up checks use an in-document find.
- **Two search tools, both honest.**
  - *In-document find*: literal, case-insensitive, whitespace-tolerant
    lookup returning matches with surrounding context (Ctrl+F for the model).
  - *Cross-document find*: literal phrase across project / library /
    templates, one excerpt per matching document, paginated, and it reports
    extraction coverage — when a document is still processing, failed, or OCR
    is incomplete, "no match" is explicitly *not* proof of absence. Searches
    current versions by default; history only on explicit request.
  - Guidance to the model: try other wording for conceptual questions, then
    read the full clause before concluding.
- **Request-scoped documents must be read before they can be searched**;
  a document attached to the message enters context only via a read.
- **Upload is everywhere a user expects it.** Composer, project documents,
  library, tabular-review creation modal. Upload rows appear immediately as
  "uploading" without pretending server success; unsupported files are
  partitioned and explained; users without permission see why.
- **No plumbing in answers.** Tool activity renders as compact, collapsible
  status rows (e.g. "Read <file>"), never as text inside the answer body.

## What Lexon does today (main `921dcd87`)

- Tools: `search_documents` (FTS `websearch_to_tsquery` → AND of all terms)
  and `read_chunk` (one chunk ± neighbors). No list, no full read, no
  in-document find.
- Full-context path exists only at run start, only when **exactly one**
  document is selected in the composer, capped at 64 KiB; if the document is
  larger it silently contributes nothing (`documents-context.ts`).
- Live DB test: `websearch_to_tsquery('app.lexon_indonesian','Penyewa')` → 1
  row; natural question "risiko utama bagi Penyewa dalam Perjanjian Sewa
  Kantor" → 0 rows. Result in the UI: "no matches … please upload".
- r5 defects on the same path: search hits superseded versions; `readChunk`
  ignores readiness; OCR renumbers chunks (citations break); DOCX tables not
  extracted; PDF text not in reading order; chunks oversized, no overlap.
- Upload: composer attach only picks already-indexed docs (empty state "No
  searchable documents are available yet"). Library: backend upload-session
  endpoints exist (F7.2 required upload) but **no UI calls them**. Matter
  upload works; "Uploaded by" shows "Former member" for the current user.
- Skill plumbing leaks into the answer ("Loaded skill: …", "Load skill").
- API: ~100 `ERR_HTTP_HEADERS_SENT` per minute during normal browsing.
  Stack: `SafeErrorFilter.catch` → `res.json` after a response was already
  sent; the browser receives no 5xx, so a handler sends then throws. Request
  log lines carry requestId and status but no method/route.

## Translation loss to fix in the brief

F8 described retrieval as "search then cite"; it never stated the user-level
outcome "a question about an uploaded document is answered from that
document". C1 must state outcomes as golden-path scripts and judge them
side-by-side with the reference, not by pixel baselines.
