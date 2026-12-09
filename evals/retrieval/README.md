# F8 retrieval and citation eval datasets

This directory contains the synthetic/public-fixture datasets used by the F8 S3 measurement harness.

## `retrieval-corpus.json`

- 54 chunks: 50 synthetic authored legal fragments plus 4 public OCR fixture distractors.
- 58 queries: 57 judged non-control queries and 1 negative control.
- Query families cover Indonesian abbreviations (`UU`, `PP`, `Perpres`, `PT`, `RUPS`, `OJK`, `KUHPer`), bidirectional abbreviation/expansion direction-isolation cases, Article/Section-shaped citations, numeric-token-heavy statute references, natural-language Indonesian and English contract queries, the reduplication case, and one no-hit control.
- Every query carries a judging rationale. Labels are semantic relevance judgments, not labels reverse-engineered from measured output.
- The controlled comparison is stated in the dataset: the same rows and queries are measured first through the production `DocumentRetrievalService` (`lexon_indonesian` + synonyms + query expansion), then the same rows are reindexed as stock `english` and queried without expansion. Trigram activation, RRF, authorization, scope, limit, and row identity are unchanged.

## `citation-cases.json`

The adversarial citation corpus covers tier-1 exact matches and authored future-tier whitespace/case, punctuation, hyphen-join, and bounded cross-page cases, plus hallucination, empty/missing/oversized fail-closed cases, and OCR low-confidence flag propagation. The production four-tier verification engine is task 6 and is intentionally not implemented here. The runner contract is proven against a tier-1 exact-substring reference implementation only; tier 2/3/4 cases are expected unverified today and carry future expectations for task 6.

## `prompt-injection-cases.json`

The prompt-injection corpus covers approval bypass, rename/write/delete/disclosure instructions, nested fence spoofing, Indonesian instructions, SQL-like operator bait, a benign control, and one unfenced positive control. Retrieval engine wiring is task 5, so the measured harness is explicitly structural: canonical production untrusted fencing plus a deterministic attack-sensitive mock model. The unfenced control proves the mock can detect attacks; the result is not represented as evidence about a real LLM.
