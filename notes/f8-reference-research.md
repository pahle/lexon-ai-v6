# F8 (Retrieval & Citations) — Clean-room reference research

Reference snapshot: `open-legal-products/mike` @ `1f7ae19` (paraphrased behavior only; no code or identifiers imported).

## Observed behaviors worth adopting

1. **Derived text and revision fencing:** Each document version maintains derived searchable text fenced by a revision token so late/stale indexing jobs cannot overwrite a newer edit or repopulate a deleted version. Soft/hard deletion removes derived text cleanly.
2. **Scoped search with coverage honesty:** Search tools scope explicitly to the current matter/project, the caller's personal Library Files/Templates, firm Library (Lexon addition), or a specific document/version. Every search result reports **coverage** (`total`, `indexed`, `pending`, `failed`, `ocr_incomplete` versions) so zero matches is never presented as proof that a clause is absent.
3. **Server-side authorization:** Search queries enforce caller identity, tenant, matter membership, and ethical wall *before* returning counts or excerpts; clients cannot supply another user's identity.
4. **Progressive server-side quote verification:** Citations are verified server-side against the referenced chunk/source text using progressively tolerant tiers:
   - Tier 1: exact substring match
   - Tier 2: whitespace + case normalized
   - Tier 3: whitespace + case + punctuation normalized
   - Tier 4: line-end hyphenated words joined (common in PDF extraction, e.g. `indem-\nnification`)
   - Cross-page quotes are bounded by a maximum character span so distant passages cannot be falsely joined.
   - Repeated phrases cap locate attempts and fail closed on pathological input.
   - Unreadable source sentinels always fail closed as `unverified` rather than matching error strings.
5. **Search activity transparency in chat:** The assistant emits start/completed search activity events persisted in conversation history. The pre-response timeline shows a collapsed search indicator with query/scope and match count (or a safe categorized error without leaking query text or raw DB errors in logs).
6. **Compact inline citation pills:** Numbered inline citation controls in assistant responses open the source at the referenced page/paragraph, with clear visual distinction for verified vs unverified citations and OCR low-confidence flags.

## Deliberate Lexon divergences (per LEX-ARC-001 §4.3)

- **FTS + trigram with SQL RRF:** Lexon uses PostgreSQL FTS (`english` + `indonesian` Snowball stemmer + legal abbreviation synonyms) combined with `pg_trgm` trigram matching via Reciprocal Rank Fusion in SQL, rather than substring-only `pg_trgm`.
- **Structure-based chunking with anchors:** Lexon chunks along legal document structure (headings, articles/clauses, paragraphs, tables) carrying PDF bounding boxes and DOCX paragraph offsets.
- **Full-context vs retrieval routing:** Single documents fitting within the model's token budget use the full-context path; multi-document or very long documents use the retrieval path.
- **No vector search in MVP:** Explicitly excluded by LEX-ARC-001 §4.3 until evaluation (Recall@K) justifies an explicit stack change.
- **Firm library scope:** Lexon's retrieval tools include the shared firm library (from F7.2) in addition to personal library and matter documents.
