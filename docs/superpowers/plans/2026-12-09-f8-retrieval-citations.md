# F8 — Retrieval & Citations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make AI answers groundable — bilingual PostgreSQL FTS + trigram retrieval with SQL RRF over the already-chunked corpus, a full-context path for single small documents, read-only retrieval tools with untrusted-content fencing, four-tier server-side citation verification with persisted verified/unverified status, interactive citation pills opening the viewer at the cited page/paragraph, search activity rows, and the Spike S3 evidence: EN+ID Recall@K/MRR evals, citation accuracy and prompt-injection suites, EXPLAIN ANALYZE GIN proof with RLS active.

**Architecture:** the pre-existing chunk substrate (0053: `document_chunks` with GIN FTS + GIN trigram, structure-aware chunking with citation anchors) gains language-aware indexing through a custom `lexon_indonesian` configuration (stopwords + legal synonym dictionary carried by a purpose-built postgres image), per-chunk `search_config`, and an OCR low-confidence flag; retrieval runs as single-round-trip SQL with authorization inside the query through a new `document-retrieval` scope of the central authorization predicate builder, mirrored by repaired chunk RLS library arms; citations are self-contained inline markers parsed out of the stream, verified progressively, persisted per message, and rendered as typed data parts.

**Tech Stack:** existing only — NestJS 12/drizzle/PostgreSQL 17 FTS + pg_trgm, AI SDK 7 typed data parts, assistant-ui message part rendering. No new runtime dependencies; no pgvector, no embeddings.

**Spec:** `docs/superpowers/specs/2026-12-09-f8-retrieval-citations-design.md` — settlements S1–S10 are normative.

## Global Constraints

- TDD with RED evidence for every behavior change; never weaken assertions, never raise timeouts or add retries to go green; wait on observable state, not sleeps.
- Commit gate before every push: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, tests for touched modules; full `pnpm test` before every merge.
- No force-push; bring the base forward with merge commits.
- No new dependencies. If one appears necessary, stop and escalate — that is an architectural decision.
- Docker hygiene: only `lexon-e2e-*` named resources; never prune shared caches; never touch `lexon-dev_*`/`infra_*` — task 0's pruning is scoped to per-run e2e images only.
- No K1 (file names, document content, chunk text, quotes) in logs, traces, errors, audit metadata, metrics, or eval artifacts — eval datasets use synthetic authored content only.
- One worktree per parallel agent; integration branch `f8-retrieval-citations`; task PRs merge into it; self-merge only when every check on the head is complete and green.
- Existence hiding everywhere: invisible documents/chunks/citations are uniform 404/empty; never leak existence through counts, coverage, or errors.
- Authorization inside the same SQL query as the index search, never post-filtered; every retrieval path uses the central predicate builder; zero-context queries return zero rows.
- Visual governance: intentionally changed/new views enter `index.json` as `pending` (task states) or `planned` (r22) in the same PR; promotion only after adjudication via the official workflow.
- Migrations are hand-written SQL with prose headers citing the spec section; every migration carries its revert-chain function in provision.ts newest-first; schema.ts mirrors precisely but migrations are truth.
- Fail-closed everywhere: unreadable sources, missing chunks, malformed markers, empty queries → unverified/empty, never exceptions surfacing K1.

## Tasks

### Task 0 — carry-over housekeeping + baseline verification

- [ ] `scripts/e2e.mjs` per-run image pruning: label e2e-built images per run id at build; sweep images from prior runs at start-of-run and on exit; never touch shared base images or `lexon-dev_*`/`infra_*`; logged counts only. TDD: unit tests over a fake docker backend proving prior-run images are removed and shared images survive.
- [ ] Verify main green baseline post-F7.2; record in `docs/references/F8-acceptance.md`.

### Task 1 — prototype r22 (STOP-b predecessor)

- [ ] Author prototype revision 22 states per spec S8/S2: inline citation pills (verified, unverified `red-text`, OCR low-confidence warning) in streaming and persisted answers, citation popover (document title, page/paragraph, badge, OCR notice), search activity row following the LEX-DS-001 §5.3 tool-row pattern (collapsed: scope + match count; expanded: categorized arms/errors), composer document-selection affordance, viewer jump-to-page highlight state — desktop/mobile × light/dark.
- [ ] New visual states enter `index.json` as `planned` in the same PR.
- [ ] Brief-generator review gate: r22 must be adjudicated before any UI implementation begins. Do NOT self-merge into UI work.

### Task 2 — postgres image + migration 0080: language-aware indexing

- [ ] `infra/postgres/Dockerfile` FROM the pinned postgres image; bake `indonesian.stop` + `lexon_legal.syn` into `tsearch_data`; wire through `config/container-images.env` manifest; compose + testcontainers consume it (research note: verify testcontainers image resolution path).
- [ ] Checked-in abbreviation CSV as single source of truth; build-time generation of `.syn` + the application query-expansion table (spec S1); stopword list sourced verifiably with legal-register review documented in research notes.
- [ ] RED: integration tests — custom config exists; stopwords dropped; stemming correct; `UU`⇄`undang-undang` recall directions measured; zero rows without tenant context.
- [ ] Migration 0080: `lexon_indonesian` configuration + dictionaries with mappings across `asciiword`/`asciihword`/`hword_asciipart`; `document_chunks.ocr_low_confidence` flag backfilled from `document_version_ocr_pages`; `search_config` backfilled from version language; tsvector reindex as batched claim-fenced UPDATE (`to_tsvector(search_config::regconfig, text)`) — pure SQL, no re-extraction; SQL write functions (`document_chunks_replace`, OCR integration paths) become config-aware.
- [ ] **Security fix in the same migration**: `document_chunks_access_select` gains the F7.2 library arms (personal owner ∪ firm member) in disjunction with the project arm, mirroring the 0074 pattern; negative tests prove colleague-library and non-member invisibility.
- [ ] Revert-chain function in provision.ts; concatenated-replay test green.

### Task 3 — authorization predicate document-retrieval scope

- [ ] `buildAuthorizationPredicate` gains `document-retrieval` scope emitting matter ∪ personal-library ∪ firm-library fragments (spec S6); shared contracts for retrieval scope/filter enums.
- [ ] RED-first negative matrix: cross-tenant, cross-matter, colleague personal library, firm library as non-member, ethical-wall-denied matter, zero-context — all return zero rows/zero counts; existence-hiding uniformity.

### Task 4 — retrieval service + EXPLAIN ANALYZE proof

- [ ] `backend/src/modules/documents/retrieval/`: single-round-trip RRF query (spec S3) — FTS arm per-config fan-out, trigram arm with similarity floor for citation-shaped patterns, k=60 RRF, keyset pagination, coverage counts arm, `SET LOCAL statement_timeout`.
- [ ] Query-time abbreviation expansion layer (generated table from task 2's CSV) with parenthesized OR groups; `websearch_to_tsquery` operator-safety (no user operators escaping the expansion structure).
- [ ] EXPLAIN ANALYZE integration test: RLS context active, parameterized query, assert GIN index scans on both arms, no seq scan on `document_chunks` — the S3 proof, in `unit-integration`. **(owner addition A1)** The proof MUST run with `enable_seqscan = on` (the planner's real configuration — never force index scans with `enable_seqscan = off`) over a realistically sized seeded corpus (thousands of chunks across multiple versions/orgs, matching production shape) so PostgreSQL's planner chooses the GIN indexes naturally; a proof that only passes with planner coercion is no proof.
- [ ] RED evidence: service tests over seeded bilingual corpus — ranking sanity, coverage exactness (`total/indexed/pending/failed/ocr_incomplete`), pagination stability, timeout behavior.

### Task 5 — engine integration: context paths, retrieval tools, fencing

- [ ] `DocumentsContextProvider` implementing the existing contract: full-context injection when exactly one selected document fits the token budget (fenced, anchor markers inline); nothing pre-injected otherwise.
- [ ] `search_documents` + `read_chunk` read-only tools per spec S7 — zod inputs, caps, coverage payload passthrough, categorized errors.
- [ ] Untrusted-content fencing verification: inventory the engine's existing fencing; introduce canonical nonce-delimited format if absent (ARC §4.7) with injection-refusal tests.
- [ ] Capability policy wiring: tools advertised only when document inputs/scope authorize; recomputed per run start/resume.

### Task 6 — citation pipeline: parse, verify, persist, stream

- [ ] Migration 0081: `app.message_citations` + `app.message_search_activity` per spec S5 with message-audience RLS and cascades.
- [ ] Incremental marker parser over the stream (spec S2 syntax; hold back partial trailing markers; strip from display text with position tracking). **(owner addition A2)** RED tests mandatory for: (1) markers split across stream events down to 1-character SSE chunk splits — a marker arriving byte-by-byte must parse exactly once when complete and never corrupt positions; (2) ordinary legal bracketed text — `[1]`, `[Pasal 12]`, `[REDACTED]`, `[sic]` — must pass through untouched and never stall the parser's holdback window (the `〔〕` delimiters are the only trigger; square brackets carry no parser significance).
- [ ] Four-tier verification engine per spec S4 with bounded cross-page spans, fail-closed; tier + status + ocr flag persisted.
- [ ] Typed data parts (`data-citation`, `data-search-activity`) through the existing stream contract; history reconstruction without re-verification.
- [ ] RED evidence: adversarial quote corpus (exact, whitespace/case, punctuation, hyphen-join, cross-page, hallucinated, empty, oversized, missing chunk).

### Task 7 — citation UI + viewer jump

- [ ] Citation pills in streaming + persisted answers per r22: numbered `tint` pills at exact text offsets; popover with document title/page/paragraph, verified/unverified badge, OCR warning; keyboard focusable; axe clean.
- [ ] Search activity row per r22 in streaming and history.
- [ ] Viewer deep-link `?page=N&anchor=…` scroll + highlight + flash; click-through re-authorizes and degrades to the standard denied state.
- [ ] Composer document-selection affordance per r22.

### Task 8 — browser e2e

- [ ] Compose-backed flows: upload → indexed → ask → retrieval answer with citations → verify pill states → click-through lands on the cited page; Indonesian corpus query; unverified hallucination case (mock model); OCR low-confidence surfacing; denied cross-matter click-through.
- [ ] Intentional views moved to `pending` in the same PR.

### Task 9 — evals (S3 measurement)

- [ ] Retrieval dataset EN+ID (synthetic authored legal fragments + fixture corpus), Recall@5/@10 + MRR harness; comparison stock-english vs lexon_indonesian+synonyms+expansion — recorded in the acceptance ledger as the S3 threshold evidence; wired into the `search-benchmark` lane.
- [ ] Citation accuracy suite: tier coverage, hallucination, hyphen-join, OCR cases through the evals runner.
- [ ] Prompt-injection-in-chunk suite: malicious instructions in retrieved content never trigger actions; appropriate-refusal measurement.

### Task 10 — capture sheets + acceptance finalization

- [ ] r22 planned→pending transition, Linux capture dispatch, contact sheets, stop (d); adjudicated governed promotion; final integration matrix, stop (e).

## Ordering and parallelism

- Task 2 blocks 3 and 4 (schema + config). Task 4 blocks 5 (tools need the service). Task 5 blocks 6 (citations reference retrieval results). Task 6 blocks 7 (UI renders persisted/streamed citations). Task 1 gates 7 (r22 adjudication). Task 9 parallel-safe after 4 in a separate worktree. Task 0 independent — land first for CI reliability. Tasks 2–6 are strictly sequential on the migration chain and the retrieval core.
- Backend wave (2→6) sequential with self-merge cadence; UI wave (7→8) after r22 adjudication.

## Review focus

- The `lexon_indonesian` configuration design and the abbreviation asymmetry settlement (dictionary vs query-time expansion division of labor).
- The chunk RLS library-arms repair — a security-relevant correctness fix riding the indexing migration.
- The inline-marker citation representation vs structured output — streaming-UX preservation and graceful degradation.
- Citation persistence audience semantics: shared-chat visibility vs document re-authorization on click-through.
- The RRF single-round-trip shape and the EXPLAIN ANALYZE proof's fidelity to production parameters.
