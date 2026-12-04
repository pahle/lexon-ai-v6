# F7 task 9 — positioned extraction, chunking, index persistence evidence

## Scope delivered

Spec section 7.4 end to end: positioned extraction (PDF spans with page/
transform/bbox, DOCX ordered paragraphs with index/offsets/hints), coverage
advisory, conservative language metadata, structure-aware chunking with
citation anchors, atomic per-version chunk persistence, and the completion
pass that flips versions ready and promotes current transactionally.

## Design decisions

- **Single decryption boundary.** Extraction plaintext comes back out of the
  activated encrypted object via readActive inside the tenant transaction
  that resolves the organization DEK; activation remains the only
  plaintext-at-rest boundary.
- **Metadata persistence.** Migration 0059 adds ops.document_processing_extracted
  — claim-token fenced, extracting-status gated — writing page_count,
  low_text_pages, language mid-pipeline so crash-retrying versions keep them.
- **Failure classification.** Extraction re-parses validation-accepted bytes,
  so parse failures are deterministic — terminal invalid_pdf/invalid_docx;
  deadline expiry is terminal parser_timeout.
- **Parser isolation posture (disclosed for reviewer adjudication).**
  Timeout: hard 60s deadline around PDF extraction — a pathological document
  fails terminal, never stalls the worker. Memory: input size is validation-
  bounded (manifest caps) and DOCX archive members are count/size-capped at
  validation, bounding worst-case work proportionally. The residual exposure
  is pdfjs stream decompression of hostile PDFs: true memory isolation needs
  worker-thread resourceLimits, which carries a dev/prod module-loading
  complexity cost (Node workers do not run TypeScript directly); this PR
  documents the exposure rather than hiding it. If the reviewer requires the
  worker-thread isolation in v1, it lands as a follow-up commit on this task.
- **Chunk sizing measurement (ledger).** Generated legal-prose fixtures run
  300–900 characters per paragraph; at 1,200 target a chunk holds 1–3
  paragraphs, and 200 overlap re-includes trailing units within budget at
  unit granularity. Units larger than the overlap budget correctly produce
  zero overlap — overlap is structure-aware, not character-forced.
- **Anchor honesty.** bbox is the union of item boxes for single-page chunks
  and null for multi-page spans rather than a meaningless merged rectangle;
  DOCX anchors carry paragraph index ranges with null pages per the spec's
  page-less representation.

## Test-driven corrections (in commit messages)

- document_chunks RLS requires user context for project access; org-only
  lanes legitimately see zero rows — integration proof queries run with the
  owner's user context.
- Trigram document search uses the word-similarity operator `<%` — the
  whole-string `%` operator dilutes short terms against long chunk text.

## Evidence

- extraction unit 6/6; chunking unit 7/7 (target/overlap/boundary/anchors/
  empty/JSONB round-trip); pipeline unit 7/7 with the full pass.
- integration 3/3: EICAR blocked + clean activation e2e; chunks persist with
  anchors, phrase search hits through tsvector under tenant context with
  EXPLAIN captured, word-similarity typo fallback hits, re-execution
  idempotent (chunk count unchanged); 0058 rewind/replay green on clone.
- Full backend-unit regression: 848/848 green.

## Known deviations

- File layout consolidates extraction in extract-stage.ts rather than
  separate pdf-extract.ts/docx-extract.ts; chunking is its own chunk.ts per
  plan. If the reviewer prefers the three-way split, it is a mechanical move.
