# F8 — Retrieval & Citations — design spec

| Field              | Value                                              |
| ------------------ | -------------------------------------------------- |
| Brief              | `docs/briefs/F8-retrieval-citations.md` (#224)     |
| Architecture       | LEX-ARC-001 §3.2, §4.2, §4.3, §4.7, §7.2, §10 (S3) |
| Status             | for owner review at stop (a)                       |
| Integration branch | `f8-retrieval-citations` (draft PR #225)           |

## 1. Intent and scope

F8 makes AI answers groundable in the user's own documents: the document pipeline's chunks
become searchable through bilingual PostgreSQL full-text search fused with trigram matching,
the AI run engine gains read-only retrieval tools and a full-context path for small documents,
every factual claim can carry a citation that the server verifies against the referenced chunk
through four progressive tiers, and the chat UI renders citations as interactive pills that open
the source document at the cited page or paragraph. Spike S3 completes here: OCR + retrieval +
citations quality measurement and the `EXPLAIN ANALYZE` GIN index proof with RLS active.

**Goals:** the brief's eight acceptance criteria, all evidenced in `docs/references/F8-acceptance.md`.

**Non-goals (brief out-of-scope):** vector search/pgvector/embeddings; shared global legal corpus;
web research citations (F11); Tabular Review per-cell citations (F13); DOCX editor jump-to-paragraph
editing (F14); upload-into-folder collision UI.

**Anti-goals:** a retrieval path that filters authorization after the index search; citations that
render as verified when the server could not verify them; zero-match answers framed as absence-of-clause
proof while parts of the corpus are unindexed or OCR-incomplete; any K1 content in logs or eval artifacts.

## 2. Research notes

All library facts verified 2026-12-09 at the pinned versions; empirical results reproduced on
`postgres:17-alpine` (PostgreSQL 17.12) — transcripts in `/tmp/lexon-f8/pgtest*.sh` during the
spec phase, promoted into the implementation as integration tests.

### 2.1 PostgreSQL 17 FTS (docs.postgresql.org/17/textsearch-dictionaries.html, textsearch-controls.html)

1. **`indonesian` is a built-in configuration** in PostgreSQL 17 — verified live: 29 configurations
   ship, the Snowball stemmer reduces correctly (`perjanjian`→`janji` stripping the `per-…-an`
   confix, `bangunan`→`bangun`).
2. **The stock `indonesian` configuration ships with no stopword list** — verified: `indonesian.stop`
   is absent from `tsearch_data` and `yang/dan/di/ke/dari` index as lexemes. A custom stopword file
   is mandatory, exactly as the brief anticipates.
3. **Synonym and stopword files must live in `$SHAREDIR/tsearch_data/` on the server filesystem**
   (UTF-8) — there is no in-SQL way to define synonym dictionaries. Deployment impact: the postgres
   container image must carry `indonesian.stop` and `lexon_legal.syn`; the project's pinned-image
   manifest (`config/container-images.env` via `scripts/container-images.mjs`) already centralizes
   image selection, so a purpose-built `infra/postgres` image slots in without new machinery.
   Sessions cache dictionary files; a dummy `ALTER TEXT SEARCH DICTIONARY` forces reload (docs 12.6).
4. **The synonym template is one-way replacement, single tokens only, no phrases** — the original
   token is lost (not duplicated) and multiword expansions cannot match structurally. Verified
   asymmetry: content `UU` indexed through the synonym chain matches query `uu` (both normalize to
   `undang-undang`), but content `UU` is **not** found by the query text `undang-undang`, because
   hyphenated input parses as `asciihword`/`hword_asciipart` token types that bypass an
   `asciiword`-only synonym mapping and decompose into multi-token phrase queries.
5. **Token types matter for mapping design**: hyphenated input yields `asciihword` (whole) plus
   `hword_asciipart` (parts); the vector stores both (`'undang-undang':1` and `'undang':2,3`).
   Legal references tokenize as `asciiword` (`UU`, `Pasal`, `Tahun`) and `uint` (numbers).
   Consequence: the custom configuration's `ALTER MAPPING` must cover `asciiword`, `asciihword`,
   and `hword_asciipart` consistently, and even then perfect bidirectional abbreviation recall is
   structurally impossible inside the synonym template — application-layer query-time expansion
   supplements it (settlement S1).
6. **Reduplication anomaly**: `perjanjian-perjanjian` does not stem-match singular `perjanjian`
   through the hyphenated-word path — recorded as an explicit evaluation target rather than a
   blocker; trigram arm covers article-pattern recall.
7. **`websearch_to_tsquery` verified**: `indemnification OR liability "gross negligence" -fraud`
   → `'indemnif' | 'liabil' & 'gross' <-> 'neglig' & !'fraud'`. OR binds loosely by design —
   query construction must parenthesize explicitly when combining user text with generated clauses.
8. **pg_trgm verified**: `similarity('indemnification','indemnfication')` = 0.72 with `%` true
   (typo tolerance); `word_similarity('pasal 12', '…in pasal 12 ayat 1…')` = 1 — the right tool
   for article-number and citation-pattern recall, as the brief states.
9. Dictionary chain rule (docs 12.6): most specific first, stemmer last; the first dictionary
   returning non-NULL wins; filtering dictionaries pass modified tokens onward.

### 2.2 AI SDK 7.0.159 (bundled docs `node_modules/ai/docs`, version-matched per project skill)

1. **Typed custom data parts** (`04-ai-sdk-ui/20-streaming-data.mdx`):
   `UIMessage<metadata, dataParts>` generics; server writes `writer.write({type: 'data-<key>',
data, transient})`; non-transient parts persist in the message parts array, transient ones do
   not. This is the AI-SDK-native shape for search-activity rows and citation payloads; the
   existing `LexonChatTransport`/`ChatUIMessage` typing is the integration point.
2. **Structured output** (`03-ai-sdk-core/10-generating-structured-data.mdx`):
   `streamText` with `output: Output.object({schema})` streams partial objects — but the whole
   response becomes the structured object. Rejected for answers (settlement S2): markdown
   streaming UX is a locked F4 behavior.
3. The run engine's own model–tool loop (F3/F5) already wraps the SDK; tools with zod input
   schemas, timeouts and result limits are the existing pattern (`run-contracts.ts`).

### 2.3 Codebase recon (main `a6dbd8bb`, verified by direct read)

1. **`app.document_chunks` already exists** (migration 0053): PK `(org_id, document_version_id,
chunk_index)` — which itself satisfies the brief's B-tree requirement — `text`,
   `search_config` default `'english'`, `search_vector tsvector`, `anchor` jsonb
   (`versionId/pageStart/pageEnd/charStart/charEnd/bbox/paragraphStart/paragraphEnd`), nullable
   `page_no`, RLS enabled+forced, `CREATE EXTENSION pg_trgm` done, **GIN on `search_vector` and
   GIN `gin_trgm_ops` on `text` already exist**.
2. **The chunking stage already runs in the pipeline**: scanning→validating→converting→extracting
   →chunking→`ready`; `chunkUnits()` implements structure-aware chunking (1,200-char target,
   200 overlap, never splitting positioned units) with exactly the anchors the brief requires;
   `ops.document_chunks_replace(org, version, claim-token, jsonb)` writes chunks atomically and
   claim-fenced; OCR integration re-chunks OCR'd pages keyed by `page_no` idempotently.
   Terminal status is `ready` in code — the spec's `indexed` (naming divergence only).
3. **The tsvector is hardcoded english**: `to_tsvector('english', chunk->>'text')` in the SQL
   write functions (0053/0068/0072) — language-aware indexing is a real gap.
4. **Security-critical gap**: the RLS policy `document_chunks_access_select` (0053) predates the
   F7.2 library — it authorizes only project documents through `ops.lexon_project_access` and has
   no personal-library or firm-library arms. Library document chunks are invisible to every
   `lexon_app` read today. F8 must extend the policy (and the central predicate builder) with the
   F7.2 library authorization model — this is a correctness fix for any library retrieval, not a
   hardening nicety.
5. **Authorization predicate builder exists** (`authorization-predicate.ts`) with chat scopes
   only; fragments delegate to `ops.lexon_org_member` / `ops.lexon_project_access`
   (deny-overrides built in). The retrieval scope is a clean extension point.
6. **F5 tool framework**: `ReadToolDefinition` (`kind: 'read'`, zod `inputSchema`, `timeoutMs`,
   `maxResultBytes`, `capabilities`, `maxPerRun`), `ContextProvider.collect()` returning
   budgeted `ContextPiece[]`, `RunProfile.contextBudgets` per provider. Existing tools:
   `ask_user` (pause), `deadline_calculator` (read), `rename_chat` (write).
7. **Message persistence**: `chat_messages` rows carry role/user_text/run_id only — assistant
   content reconstructs from run/step/operation records; `ai_operations` holds tool args/result
   jsonb. Citations need first-class persistence keyed to messages (settlement S5).
8. **No viewer jump-to-page capability exists** in the frontend — greenfield within the existing
   F7/F7.1 viewer.
9. **evals/** exists with the OCR measurement harness, Vitest runner, standalone NestJS context.
10. OCR per-page outcomes live in `document_version_ocr_pages` (`outcome`, `confidence` 0–100);
    version language in `document_versions.language`.

## 3. The mandated settlements

### S1 — Bilingual indexing and the abbreviation problem

**Decision.** A migration creates the custom configuration `lexon_indonesian`
(`COPY = indonesian`) plus dictionary `legal_syn` (template `synonym`, file `lexon_legal.syn`)
plus dictionary `indonesian_stop` (template `simple`, file `indonesian.stop`), with mappings for
`asciiword`, `asciihword`, and `hword_asciipart` all chained `legal_syn, indonesian_stop,
indonesian_stem`; every other token type keeps the stock mapping. Stopword list: a published Indonesian IR stopword set
(the implementation task must source it verifiably — candidate: the Tala 2003 list widely used
in Indonesian IR research — and record the source in the task's research notes), reviewed
word-by-word against the legal register so no term with legal meaning is dropped — plus the abbreviation set from the brief (UU, PP, Perpres, Perma,
Perda, KUHPer, KUHP, KUHD, PT, CV, RUPS, OJK, BI, MA, MK, KY, SE). One checked-in CSV is the
single source of truth for the abbreviation table; the build generates **both** the `.syn` file
and the application-layer query-expansion table from it, so the two can never drift. Because the
synonym template cannot express multiword expansions (most expansions — `peraturan pemerintah`,
`perseroan terbatas` — are phrases), the dictionary carries exactly the single-token-expressible
mappings (`uu` → `undang-undang` is the canonical case: the expansion is one `asciihword` lexeme),
and the query-time expansion layer covers everything, generating parenthesized OR groups for
abbreviation ↔ expansion pairs in both directions. This is honest about the division of labor:
exact abbreviation matching is a recall booster, not the backbone — a query like `UU No. 13
Tahun 2003` already carries strongly discriminating numeric tokens, and the eval suite is the
arbiter of whether the combination is adequate (the brief's explicit measurement demand).

**The asymmetry settlement.** The synonym template cannot recall bidirectionally for multiword
expansions (§2.1.4). The design therefore splits the problem by direction:

- **Index side**: the synonym dictionary expands single-token abbreviations (`UU`) to canonical
  lexemes so abbreviation-bearing content indexes richly.
- **Query side**: the retrieval service expands the user's query in application code before
  `websearch_to_tsquery` — a controlled abbreviation table (same source of truth as the `.syn`
  file, generated from one checked-in CSV so the two never drift) rewrites recognized
  abbreviations and their expansions into parenthesized OR groups. Query-time expansion covers
  the direction the dictionary structurally cannot; index-time expansion covers content that
  uses only the abbreviation.
- The eval suite (S9) measures EN+ID Recall@K/MRR with and without the dictionary+expansion and
  records whether the combination is adequate — the brief's explicit measurement demand.

**Per-chunk configuration.** `document_versions.language` already carries detection output
(`eng`/`ind`/mixed signals from F7.1). Chunks inherit `search_config` from their version's
language; the column stores the configuration name actually used — `english` or
`lexon_indonesian`. tsvector generation becomes
`to_tsvector(search_config::regconfig, text)` inside `ops.document_chunks_replace` and the OCR
integration write paths. Mixed-language versions: the majority-language config applies per chunk
with per-chunk override when extraction confidence is high (see open-point resolution in §3 note:
v1 keeps per-version assignment — per-chunk detection is measurable later and the eval tells us
if it matters).

**Reindex backfill.** Existing chunks carry english-built vectors. Because chunk `text` is stored
in-row, reindexing is a pure SQL `UPDATE … SET search_vector = to_tsvector(search_config::regconfig,
text)` — no re-extraction, no re-chunking — batched by version with the same claim fencing. The
migration backfills `search_config` from version language first.

### S2 — Citation representation: self-contained inline markers, server-parsed

**Decision.** The model emits citations inline in the answer markdown using a strict,
self-contained marker syntax taught by the run-profile instructions and few-shot examples:

```
〔cite c="<chunk-uuid>" q="<verbatim quote, ≤240 chars>"〕
```

The delimiters `〔〕` (U+3010/3011) are chosen because they never appear in legal prose or
markdown syntax, survive streaming tokenization intact, and are trivially parseable
incrementally. The server:

1. parses markers out of the streamed text incrementally (a completed marker is never split
   across stream events once closed; partial trailing markers are held back),
2. verifies each citation progressively (S4) as stream events flush,
3. strips markers from display text and emits typed data parts
   (`data-citation`, AI-SDK-native shape §2.2.1) carrying `{ citationId, chunkId, quote,
status, tier, ocrLowConfidence, anchor, position }` where `position` is the character offset
   in the stripped text — the frontend renders numbered `tint` pills at exactly those offsets,
4. persists citations keyed to the assistant message (S5) so history reconstruction shows the
   same pills without re-verification.

**Approaches considered.** (a) Full structured output (`Output.object` over the whole answer) —
rejected: the answer stops being streaming markdown, partial-object streaming is fragile across
the existing S2 stream contract, and markdown-in-JSON inflates tokens. (b) A citation-emission
tool — rejected: correlating tool calls with claim positions in text is fragile, and pausing the
tool loop for citations distorts the engine's iteration budget. (c) Numbered end-list (`[1]` with
a trailing reference block) — rejected: the quote is separated from the claim, positions must be
inferred, and a malformed tail invalidates every reference. Inline self-contained markers degrade
gracefully: a malformed marker simply never parses and the claim renders without a pill — never
as verified.

### S3 — Retrieval service architecture

One SQL round-trip per search, in `backend/src/modules/documents/retrieval/`:

```
WITH scope AS (
  SELECT v.id AS version_id FROM app.document_versions v
  JOIN app.documents d ON (d.org_id, d.id) = (v.org_id, v.document_id)
  WHERE <authorization-predicate fragment>      -- matter ∪ personal lib ∪ firm lib
    AND <explicit scope filter: matter | personal_library | firm_library | document>
    AND v.status = 'ready' AND d.deleted_at IS NULL
),
fts AS (
  SELECT c.*, ts_rank(c.search_vector, q.query) AS score,
         row_number() OVER (ORDER BY ts_rank(c.search_vector, q.query) DESC) AS rnk
  FROM app.document_chunks c, scope s,
       LATERAL (SELECT websearch_to_tsquery(cfg, $query) AS query …) q
  WHERE c.document_version_id = s.version_id AND c.search_vector @@ q.query
),
trgm AS (
  SELECT c.*, word_similarity($rawquery, c.text) AS score,
         row_number() OVER (ORDER BY word_similarity($rawquery, c.text) DESC) AS rnk
  …
)
SELECT …, 1.0/(60+fts.rnk) + 1.0/(60+trgm.rnk) AS rrf …
```

with the exact shape settled in implementation against measured plans — the **architectural**
commitments are: (1) authorization and scope filtering inside the same query as the index
search, never post-filtered (brief lock); (2) RRF with the standard k=60 constant, computed in
SQL; (3) the FTS arm queries each configuration present in scope (`english` content with the
english query, `lexon_indonesian` content with the indonesian query) and unions — per-chunk
`search_config` selects the config both at index and at query time so bilingual corpora recall
correctly; (4) `word_similarity` trigram arm activates for article/citation-shaped patterns and
short queries, gated by a similarity floor; (5) keyset pagination on `(rrf_score, version_id,
chunk_index)`; (6) `SET LOCAL statement_timeout` inside the retrieval transaction, budgeted per
the run profile; (7) coverage counts (`total/indexed/pending/failed/ocr_incomplete` versions in
scope) computed in the same round-trip via a grouped count arm — cheap because versions-in-scope
is already materialized.

The service is server-only; tools never receive raw SQL fragments from the model. The central
authorization predicate builder gains a `document-retrieval` scope emitting the matter/library
fragment (S6), and the migration extends the chunks RLS policy with the library arms so the
database layer agrees (defense in depth).

### S4 — Progressive citation verification

Tiers, in order, first match wins; each tier records which tier verified:

1. **Exact substring** — quote appears verbatim in the chunk text.
2. **Whitespace + case normalized** — Unicode whitespace collapse, case fold, curly/straight
   quote normalization.
3. **Punctuation-tolerant** — normalize terminal and serial punctuation variance
   (trailing periods, serial commas, quote marks, dashes) while preserving interior word order
   and content tokens; the exact normalizer is specified in the implementation task with
   adversarial test cases.
4. **Line-end hyphen joining** — `indem-\nnification` rejoined, plus bounded cross-page spans:
   the quote may straddle the chunk boundary by a bounded margin (≤120 chars into the
   neighboring chunk of the same version) because extraction page-breaks mid-sentence.

Fail-closed: unreadable source, missing chunk, empty quote, or quote over the length cap →
`unverified`. `verified`/`unverified`, tier, and `ocr_low_confidence` (inherited from the
chunk's pages in `document_version_ocr_pages`, denormalized onto the chunk at write time)
persist per citation. Verification is pure CPU over already-fetched chunk text — no model
calls, no K1 logging (ids and statuses only).

### S5 — Persistence: `app.message_citations`

New table `(org_id, message_id, citation_seq)` PK, columns: `chunk` identity
(`document_version_id`, `chunk_index`), `quote`, `char_offset` (position in stripped text),
`status`, `tier`, `ocr_low_confidence`, `verified_at`, plus the anchor snapshot for rendering
without a join. RLS mirroring the chat message access path (citations inherit the message's
audience — a shared chat shows the same assistant answer; the citation metadata is document
metadata, not content beyond the quote the author already saw). **Security rule:** citation
click-through re-authorizes the viewer against the document at render time — seeing a pill is
not authorization to open the document, the viewer route checks access independently and shows
the standard denied state. History reconstruction joins citations to messages; no
re-verification on read.

Search activity rows persist as a sibling table `app.message_search_activity`
(`(org_id, message_id, seq)`) holding the categorized shape only: scope label, match count,
per-arm statistics, error category — never raw SQL, and never retrieved chunk content. The
user's query text itself is already in the chat as the question and may be stored as the
activity row's label; it is the user's own content in their own chat, not cross-boundary K1
leakage. Both tables cascade with their message.

### S6 — Authorization scope extension

`buildAuthorizationPredicate` gains scope `document-retrieval` whose `where(alias…)` fragment
emits the disjunction: matter documents with `ops.lexon_project_access(…) <> 'none'` ∪ personal
library rows owned by the user (`container` personal-library arm from migration 0074:
`owner_user_id = user` ) ∪ firm library rows in an org the user is a member of
(`ops.lexon_org_member`). The 0074 library RLS disjunction pattern is the template. The chunk
RLS migration mirrors it exactly so the two layers cannot disagree; negative tests cover
cross-tenant, cross-matter, colleague-library, ethical-wall, and zero-context cases.

### S7 — Context assembly: two paths, one selector

A `DocumentsContextProvider` implements the existing `ContextProvider` contract. At run start
the capability policy's document inputs — a list of document version ids selected in the
composer (the selection UI itself is prototype r22 scope) — decide:

- **Full-context path**: exactly one document selected and its extracted text fits the
  provider's token budget → whole text injected as one fenced untrusted piece with anchors
  (page/paragraph markers inline so citations can reference them).
- **Retrieval path**: anything else → no document content pre-injected; the model uses
  `search_documents` / `read_chunk` tools.

`search_documents` (read tool): input `{ query, scope, matterId?, documentId?, page? }`,
result: ranked chunk refs with snippets, coverage counts, and a capped payload
(`maxResultBytes`); `read_chunk`: `{ chunkRef, includeNeighbors? }` → full text of the chunk
(plus bounded neighbors), still size-capped. Every piece of returned content is wrapped in
delimited untrusted-data fencing per ARC §4.7. Implementation first verifies what fencing the
engine already applies to tool results; if none exists, F8 introduces the canonical format
(random per-turn nonce delimiters, instructions forbidding the model from treating fenced
content as instructions) — this is a mandated injection defense and the eval suite tests it.

### S8 — Viewer jump and citation UI

The F7/F7.1 viewer gains deep-link state: `/…/documents/<id>?page=N&quote=<truncated>` — the
viewer scrolls to page N, renders the highlight overlay for the anchor's bounding box (PDF) or
paragraph (DOCX preview), and flashes the citation highlight class from the design tokens.
Citation pill popover: document title, page/paragraph, verified/unverified badge (`red-text`
"Unverified" when unverified), OCR low-confidence warning line when flagged. Keyboard: pills are
focusable buttons, popover on focus/hover, activation opens the viewer; axe-checked.
Search activity row follows the §5.3 tool-row pattern exactly (one plain line, collapsible,
never raw SQL or K1).

### S9 — Evals and the S3 proof

`evals/` gains: (1) retrieval dataset — EN+ID legal query/chunk pairs built from the existing
fixture corpus plus authored Indonesian contract fragments, measuring Recall@K (K=5,10) and MRR,
comparing stock-english-only vs lexon_indonesian+synonyms+expansion — the S3 threshold evidence;
(2) citation accuracy suite — verified multi-tier cases, hallucinated quotes, hyphen-join cases,
OCR low-confidence cases; (3) prompt-injection suite — malicious instructions embedded in chunk
content must not trigger actions (appropriate-refusal measure); (4) the `EXPLAIN ANALYZE` proof
as an integration test (not eval): RLS context active, parameterized retrieval query, assert
GIN index scans on both arms and no seq scan on `document_chunks` — runs in the
`unit-integration` lane; retrieval quality harness feeds the existing `search-benchmark` lane.

### S10 — Carry-over task 0

`scripts/e2e.mjs` gains per-run image pruning: e2e docker images are labeled per run at build
time, and a cleanup step (start-of-run sweep plus exit hook) removes images from prior runs —
bounded, logged, never touching the shared base images. Design detail in the task plan.

## 4. Design constraints and notes

- No pgvector, no embeddings, no embedding jobs (brief lock 1).
- Authorization inside the searching query, never post-filtered (brief lock; ARC §4.3).
- Coverage honesty in every retrieval tool response (brief lock 6) — the tool result payload
  carries the counts and the model instructions require surfacing them when zero-match.
- K1 hygiene: chunk text and quotes never enter logs, traces, or eval artifacts beyond the
  eval's own fixture corpus; eval datasets use synthetic authored content.
- Migration order discipline continues: `0080+` chain, linked-list journal verification,
  concatenated-chain replay test, p95 budget gate.
- Prototype r22 before any UI implementation (stop b).
- All UI copy English; pill/keyboard/axe per LEX-DS-001 §5.3/§6.

## 5. Task breakdown preview (the plan refines this at stop (a) review)

0. Carry-over: e2e image pruning + spec/plan ledger setup.
1. Prototype r22 (citation pills, popover, search activity row, viewer jump) — stop (b).
2. Postgres image + migration 0080: tsearch files, lexon_indonesian config, search_config
   backfill, tsvector reindex, ocr_low_confidence flag, RLS library arms (security fix).
3. Authorization predicate document-retrieval scope + negative matrix.
4. Retrieval service (RRF, coverage, pagination, timeout) + EXPLAIN ANALYZE proof.
5. Engine integration: documents context provider, path selection, retrieval tools, fencing.
6. Citation pipeline: marker parsing, verification tiers, persistence, stream data parts.
7. Chat UI: pills, popover, search activity row; viewer jump; keyboard/axe.
8. Browser e2e flows.
9. Evals: retrieval benchmark, citation accuracy, injection suite.
10. Capture sheets (stop d) + governed promotion + final matrix (stop e).

## 6. Open questions resolved at spec time

- **`ready` vs `indexed` naming**: keep `ready` (the spec's `indexed` is the same terminal
  state; renaming churns every consumer for zero semantic gain — documented divergence from
  ARC §4.2 vocabulary only). Retrieval filters `status = 'ready'`.
- **Mixed-language versions**: v1 assigns the version's majority configuration to all its
  chunks; eval measures whether per-chunk detection is needed.
- **Citation positions in edited/regenerated answers**: citations belong to the exact message
  row they were generated for; regeneration writes a new message with new citations.

## 7. Spec self-review

- Every brief acceptance criterion maps to a settlement/design section: pipeline (S1 reindex
  - existing chunking), RLS security (S6), index proof (S9), two paths (S7), verification (S4/S2),
    evals (S9), visual/a11y (S8 + stop-b gate), CI (§5 task list).
- Locked decisions preserved: no vectors, bilingual day one, filters in-query, coverage honesty,
  fail-closed verification, unverified never pretends.
- Research-first satisfied: PostgreSQL facts empirical at 17.12; AI SDK facts version-matched
  bundled docs; codebase recon exact-file verified.
- Residual risks honestly stated: Snowball indonesian quality unproven until eval (brief accepts
  this — measurement is the gate); reduplication recall anomaly documented as eval target;
  marker compliance is a model-behavior risk mitigated by graceful degradation and measured in
  the citation accuracy eval.
