# C1 any-term retrieval before/after report

Dataset: `f8-retrieval-bilingual-v1` (54 chunks, 58 queries, 57 labelled).

| arm | Recall@5 | Recall@10 | MRR@10 |
| --- | ---: | ---: | ---: |
| before conjunctive | 0.8070175438596491 | 0.8070175438596491 | 0.7842105263157895 |
| after any-term | 1 | 1 | 0.9707602339181287 |
| delta | 0.19298245614035092 | 0.19298245614035092 | 0.18654970760233924 |

The before arm uses identical rows, authorization, legal token expansion, trigram arm, RRF fusion, current-version rule, and parameterized leaf compilation; only implicit positive-term adjacency is restored to the pre-C1 conjunctive shape. Explicit user OR placement is not resurrected; the corpus contains no explicit OR operators.

Machine-readable per-query right-document evidence: `docs/references/C1-any-term-retrieval-2026-12-19.jsonl`.
