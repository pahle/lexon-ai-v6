# F8 — Retrieval & Citations: acceptance ledger

This ledger is the slice's acceptance evidence. Every task PR merged into
`f8-retrieval-citations` appends its verification evidence here; the integration branch
merges to main only when the brief's acceptance criteria are all evidenced and the owner
approves at stop (e).

Brief: `docs/briefs/F8-retrieval-citations.md` (#224).

## Acceptance criteria tracker

| #   | Criterion                                                                                                                                                     | Status | Evidence |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------- |
| 1   | Pipeline: PDF/DOCX/.doc/scanned image transitions `chunking` → `indexed` with structure-based chunks + citation anchors; deletes cascade to chunks            | open   | —        |
| 2   | Security & RLS: negative tests prove zero cross-tenant/cross-matter/colleague-library/ethical-wall leakage; zero rows without tenant context                  | open   | —        |
| 3   | Index proof (S3): `EXPLAIN ANALYZE` with RLS active proves GIN usage (no seq scan) for FTS and trigram                                                        | open   | —        |
| 4   | Full-context vs retrieval: small contract full-context; multi-doc/large uses retrieval with RRF + accurate coverage                                           | open   | —        |
| 5   | Citation verification: 4 progressive tiers; hallucinated quotes unverified (red-text badge); OCR low-confidence warning; click opens viewer at page/paragraph | open   | —        |
| 6   | Evals (S3): EN+ID Recall@K/MRR benchmark, citation accuracy suite, prompt-injection-in-chunk tests                                                            | open   | —        |
| 7   | Visual & a11y: prototype r22 approved before UI work; all F8 states pass axe + Linux capture adjudication; zero regressions                                   | open   | —        |
| 8   | CI: full matrix green incl. search-benchmark                                                                                                                  | open   | —        |

## Stop log

- (a) spec + plan — ready for review 2026-12-09: `docs/superpowers/specs/2026-12-09-f8-retrieval-citations-design.md` (settlements S1–S10), `docs/superpowers/plans/2026-12-09-f8-retrieval-citations.md` (tasks 0–10)
- (b) prototype r22 — pending
- (c) backend + evals + index proof — pending
- (d) capture sheets — pending
- (e) final integration — pending

## Task merge log

(pending)
