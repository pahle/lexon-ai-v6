# F8 — Retrieval & Citations

| Field | Value |
|---|---|
| **Depends on** | F3 (AI run engine), F4 (chat & streaming), F5 (tools & approvals), F6 (matters & ethical wall), F7 (document pipeline, extraction, viewer), F7.1 (OCR, confidence scores, `.doc`/images), F7.2 (personal & firm library) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §3.2 (authorization predicate builder & RLS), §4.2 (`chunking` → `indexed` stage), §4.3 (Retrieval & Grounding), §4.7 (tool provider), §7.2 (evaluation), §10 (Spike S3) |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) — PostgreSQL 17 FTS (`english` + `indonesian`) + `pg_trgm`; **no vector search / no `pgvector`** |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.3 (chat messages, inline citation markers, `tint` pill), §5.5 (status badges, `red-text` for Unverified) |
| **Visual target** | `docs/design/f4.1-prototype/` revision 22 (task 1 of this slice, reviewed by the brief generator before UI work starts; its new states enter `index.json` `planned` in the same PR) |

## Goal

Lawyers need AI answers grounded in their actual matter and library documents — with every
factual claim traceable to a specific page or paragraph and verified by the server. F8 completes
the document pipeline (`chunking` → `indexed`), adds hybrid keyword retrieval (**FTS + trigram
with SQL Reciprocal Rank Fusion**) alongside a **full-context path** for single documents that
fit the token budget, exposes retrieval to the AI run engine as an authorized tool, verifies
structured citations server-side, and renders interactive citation markers in chat that open the
source document at the cited page/paragraph. F8 also satisfies **Spike S3** (OCR + retrieval +
citations quality measurement and `EXPLAIN ANALYZE` GIN index proof).

## Users and permissions

Everything from F6/F7/F7.2 applies unchanged. In addition:

| Who | Can | Cannot |
|---|---|---|
| **Matter member (any role, incl. Viewer)** | Ask questions in matter chat that retrieve/cite documents in that matter, their own personal Library, and the firm Library; click citations to open sources | Retrieve or cite documents from other tenants, other matters, colleagues' personal libraries, or matters where they are denied by an ethical wall |
| **Personal workspace user** | Retrieve/cite documents from their personal matters and personal Library | See any organization's documents or firm Library |
| **Denied member (ethical wall)** | Nothing on the walled matter | Retrieve, count, or cite chunks from a walled matter — authorization is enforced inside the same SQL query as the index search, never post-filtered |

## Decisions taken for this slice

All architectural decisions below are locked in LEX-ARC-001 §4.3 & §10 (S3) or taken by the
brief generator under the owner's standing delegation:

1. **No vector search in MVP (LEX-ARC-001 §4.3).** Retrieval uses PostgreSQL 17 FTS + `pg_trgm`
   with SQL RRF, plus the full-context path. No `pgvector`, no embeddings table, no embedding jobs.
2. **Bilingual FTS from day one.** Each chunk records `search_config` (`english` or `indonesian`,
   from F7/F7.1 language detection). Include an Indonesian legal abbreviation synonym dictionary
   (e.g. `UU`, `PP`, `Perpres`, `KUHPer`, `KUHP`, `PT`, `RUPS`, `OJK`) and stopword configuration.
   Queries run against the appropriate configuration(s) for bilingual documents.
3. **Structure-based chunking with citation anchors.** Split along document structure (headings,
   articles/clauses/Pasal, paragraphs, tables) with configurable target size and overlap. Each
   chunk stores: `document_version_id`, `org_id` (denormalized for RLS), `chunk_index`, `content`,
   `search_config`, `search_vector` (`tsvector`), `start_page`, `end_page`, `char_start`,
   `char_end`, PDF bounding boxes (when available), DOCX paragraph index/offset (when available),
   and `ocr_low_confidence` flag inherited from F7.1 per-page OCR outcomes.
4. **GIN indexes verified with RLS active (S3).** `document_chunks` has GIN on `search_vector`,
   GIN `gin_trgm_ops` on `content`, and B-tree on `(org_id, document_version_id)`. An automated
   integration test runs `EXPLAIN ANALYZE` with RLS active and asserts index scans (no sequential
   scan) for both FTS and trigram arms.
5. **Two context-assembly paths.** Per request, the engine chooses:
   - **Full-context path** when a single attached/selected document fits within the configured
     token budget (common for individual contracts).
   - **Retrieval path** for multi-document matters or long documents exceeding the token budget,
     exposed via an F5 read-only AI tool (`search_documents` / `read_chunk`).
6. **Coverage honesty.** Every retrieval tool response includes corpus coverage counts (`total`,
   `indexed`, `pending`, `failed`, `ocr_incomplete` versions in scope). Zero matches must never
   be framed as proof that a clause is absent when unindexed or OCR-incomplete versions exist.
7. **Progressive server-side citation verification.** The model outputs structured citations
   (`chunk_id` + short `quote`). The server verifies each quote against the referenced chunk
   using progressive tiers: (1) exact substring, (2) whitespace + case normalized, (3)
   punctuation-tolerant, (4) line-end hyphen joining (e.g. `indem-\nnification`), with bounded
   cross-page spans and fail-closed handling on unreadable sources. Verification status
   (`verified` | `unverified`) and `ocr_low_confidence` are persisted on message citations and
   logged for evaluation.
8. **Citation UI & source navigation.** Inline numbered citation pills (`tint` pill per
   LEX-DS-001 §5.3) appear in assistant messages. Hovering/focusing shows a compact preview
   (document title, page/paragraph, verified/unverified badge, OCR low-confidence warning if
   applicable). Clicking opens the existing F7/F7.1 document viewer at the exact page/paragraph
   with highlight/scroll-to-anchor. Unverified citations display a `red-text` "Unverified" badge
   and never pretend to be verified.
9. **Search activity indicator.** During streaming and in persisted history, assistant messages
   show a collapsed search activity row (query scope + match count or safe categorized error,
   never raw SQL or K1 content in logs).
10. **Carry-over housekeeping (Task 0).** Address any open F7.2 non-blocking follow-ups that
    directly affect F8 CI reliability (notably pruning per-run E2E Docker images in
    `scripts/e2e.mjs` so disk exhaustion cannot recur).

## In scope

- **Chunking & indexing pipeline:** `chunking` → `indexed` stage in `document-worker` (including
  backfill of existing `ready` documents from F7/F7.1/F7.2 and re-chunking after F7.1 OCR
  enrichment completes). Revision/claim-token fencing so stale jobs cannot overwrite newer text.
- **Database schema & RLS:** `document_chunks` table, GIN FTS + GIN `pg_trgm` + B-tree indexes,
  Indonesian legal synonym dictionary, fail-closed RLS + central authorization predicate builder
  covering matters (with ethical walls), personal Library, and firm Library.
- **Hybrid retrieval service:** FTS + trigram query with SQL Reciprocal Rank Fusion (RRF),
  explicit scope filtering (`matter`, `personal_library`, `firm_library`, `document`),
  pagination, coverage reporting, and statement timeout protection.
- **AI Engine integration:** Full-context vs retrieval path selection; F5 read-only retrieval
  tools; structured citation output schema; per-turn untrusted-content fencing for retrieved
  chunks (prompt-injection defense); search activity stream events persisted in message history.
- **Server-side citation verifier:** Progressive quote verification engine, persistence of
  verified/unverified citations on assistant messages, evaluation logging (no K1 content in logs).
- **Citation UI & viewer jump:** Prototype r22 (new states: inline citations verified/unverified,
  citation popover with OCR low-confidence notice, search activity row, viewer jump-to-page
  highlight); frontend implementation; keyboard accessibility + axe checks; Linux visual capture
  and governed golden promotion.
- **Spike S3 & Evals (`evals/`):**
  - Retrieval quality eval dataset (English + Indonesian legal queries/chunks) measuring
    Recall@K and MRR, comparing `english` vs `indonesian` + synonym config.
  - Citation accuracy eval cases (verified, unverified hallucinated quote, line-end hyphen,
    OCR low-confidence).
  - Prompt-injection eval cases embedded inside retrieved document chunks.
  - `EXPLAIN ANALYZE` GIN index proof with RLS active.

## Out of scope

- Vector search / `pgvector` / embeddings (LEX-ARC-001 §4.3 — only if S3 eval justifies a stack
  change later).
- Shared global legal corpus of statutes/court decisions (outside MVP).
- Web research & URL citations (F11).
- Tabular Review per-cell citations (F13 — reuses F8's verifier).
- DOCX Editor jump-to-paragraph editing (F14 — F8 jumps to the existing F7/F7.1 viewer/preview).
- Upload-into-folder collision UI (`library-upload-collision` — separate follow-up).

## Research first

Before brainstorming and before writing each task plan, read the current official documentation
for the pinned versions in LEX-TS-001:
- PostgreSQL 17 Full Text Search (`to_tsvector`, `websearch_to_tsquery`, `indonesian` Snowball
  configuration, custom synonym dictionaries) and `pg_trgm` (`gin_trgm_ops`, `%` / `word_similarity`).
- AI SDK 7 structured outputs / tool calling / streaming custom data parts for citations and
  search activity events.
- `assistant-ui` message part rendering for inline citation pills and collapsible tool/search
  activity rows.

## Acceptance criteria

1. **Pipeline:** Uploading a PDF, DOCX, `.doc`, or scanned image (via F7.1 OCR) transitions
   through `chunking` → `indexed` with structure-based chunks and citation anchors; deleting a
   document or version cascades cleanly to chunks.
2. **Security & RLS:** Negative integration tests prove zero cross-tenant, cross-matter,
   colleague-personal-library, or ethical-wall leakage in retrieval counts, excerpts, or citations,
   and zero rows without tenant context.
3. **Index proof (S3):** `EXPLAIN ANALYZE` with RLS active proves GIN index usage (no seq scan)
   for both FTS and trigram queries.
4. **Full-context vs retrieval:** Single small contract uses full-context path; multi-document
   matter or large document uses retrieval path with RRF and reports accurate coverage counts.
5. **Citation verification:** Server verifies quotes across all 4 tiers; hallucinated quotes are
   marked `unverified` (`red-text` badge in UI); OCR low-confidence pages surface their warning
   on the citation; clicking a citation opens the document viewer at the cited page/paragraph.
6. **Evals (S3):** `evals/` includes English + Indonesian retrieval Recall@K/MRR benchmark,
   citation accuracy suite, and prompt-injection-in-document-chunk tests.
7. **Visual & a11y:** Prototype r22 approved before UI work; all new F8 states pass axe and
   Linux visual capture adjudication; zero regressions on existing views.
8. **CI:** Full matrix green (`unit-integration`, `compose-e2e` 1/3–3/3, `merge-e2e`,
   `osv-scanner`, `sbom`, `search-benchmark`).
