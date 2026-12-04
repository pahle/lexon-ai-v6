# F7 task 9 — extraction stage evidence

## Scope delivered

Extraction per spec section 7.4: positioned text for chunk citation anchors,
coverage advisory, conservative language metadata — wired into the document
pipeline at the extracting stage with durable mid-pipeline metadata.

## Design decisions

- **Single decryption boundary.** Extraction plaintext comes back out of the
  activated encrypted object via readActive inside the tenant transaction
  that resolves the organization DEK — activation remains the only
  plaintext-at-rest boundary, quarantine already deleted by then.
- **Metadata persistence.** Migration 0059 adds
  ops.document_processing_extracted — claim-token fenced, extracting-status
  gated — writing page_count, low_text_pages, language mid-pipeline.
  Retry-after-crash keeps extraction metadata durable; completion still
  COALESCEs the same columns per the original 0053 design.
- **Failure classification.** Extraction re-parses bytes validation already
  accepted, so a failure is deterministic corruption the bounded pre-parse
  missed — terminal failure with the parser reason (invalid_pdf/invalid_docx),
  never a retryable error.
- **DOCX offsets.** Paragraph offsets count text characters with one
  separator per boundary so anchors spanning paragraphs stay stable when
  chunk text joins with the same separator.
- **Language.** Conservative script heuristic per spec: ASCII Latin dominance
  ≥90% of letters plus at least two common English function words → eng,
  otherwise unknown. No dependency, never throws, never blocks processing.

## Evidence

- document-extraction.spec.ts (unit) 6/6: positioned PDF items with page
  numbers/transforms/bounding boxes from a programmatically generated
  content-stream fixture; coverage flagging; DOCX ordered paragraphs with
  indexes and cumulative offsets; structural hints; language taxonomy
  (eng confident, unknown otherwise).
- document-pipeline.spec.ts (integration) extended: end-to-end pipeline run
  now asserts extraction metadata durability — page_count=1,
  low_text_pages=[1] for the no-content fixture, language='unknown' —
  proving the definer write path inside the claim.
- Rewind chain extended: revertDocumentExtraction0059 newest-first, linked
  into the 0058 rewind per the transitive chain rule.

## Regression state

- unit extraction+pipeline+clamd 19/19 green at the merged state.
- integration results appended post-run.
