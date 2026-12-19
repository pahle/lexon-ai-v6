# R5 — Lexon backend correctness, quality and over-engineering audit

Read-only audit of `backend/src` and `shared/src` at `main` (`1a96917e`), with Mike's backend used as the behavioral reference. I did not modify the repositories, install anything, or run builds/tests. This is a static audit: race findings are credible code-path defects, but their production frequency is unmeasured.

## Executive verdict

Lexon's backend is not weak because the team wrote too little infrastructure or too few tests. It is weak because they built a very elaborate distributed-systems chassis before getting the legal-product fundamentals right.

The chassis now contains four runtime entrypoints, a SQL outbox, BullMQ lanes, Redis stream leases and capacity accounting, per-organization step permits, security-definer SQL boundaries, encrypted object wrappers, cancellation signals, snapshot recovery, and 150 handwritten migrations. That machinery is difficult to reason about and still has poison-message and reconciliation defects. Meanwhile the pipeline that determines answer quality is crude:

- retrieval searches superseded document versions;
- direct chunk reads do not enforce readiness;
- OCR rewrites chunk indexes and destroys both document order and citation identity;
- DOCX table text is absent;
- PDF text is not reconstructed in reading order;
- chunks can be arbitrarily large and overlap is often absent;
- the model must emit an unusually brittle hand-written citation markup.

That combination explains the owner's observation much better than "not enough engineering" does: Lexon can be simultaneously over-engineered and product-inferior.

## 1. Size, shape and over-engineering

### Measured size

Method: `.spec.ts` counted as tests; files under `src/**/testing` counted as test support, not production.

| Area | Files / lines |
|---|---:|
| `backend/src` production TypeScript | **462 files / 89,486 lines** |
| colocated backend `.spec.ts` | 9 files / 1,767 lines |
| test-support inside `backend/src` | 34 files / 12,678 lines |
| `shared/src` contracts | 37 files / 6,425 lines |
| `backend/test` | **501 files / 181,557 lines** |
| `evals` | 51 files / 7,947 lines |
| `backend/drizzle` | **150 SQL migrations / 22,344 lines** |

`backend/test` alone is **2.03×** backend production TypeScript. Including in-source specs and test support, test-ish backend code is approximately **196,002 lines**, or **2.19×** production backend lines.

Production lines by backend module:

| module | files | lines |
|---|---:|---:|
| chat | 50 | 14,186 |
| documents | 44 | 11,628 |
| tabular-review | 18 | 5,026 |
| identity-access | 36 | 3,879 |
| editor | 15 | 3,252 |
| audit | 9 | 2,507 |
| lifecycle | 19 | 2,354 |
| skills | 11 | 1,974 |
| organizations | 12 | 1,582 |
| subagents | 8 | 1,580 |
| memory | 12 | 1,412 |
| workflows | 8 | 1,347 |
| webresearch | 12 | 1,153 |
| projects | 5 | 1,127 |
| usage | 12 | 1,108 |

Infrastructure adds roughly 28k production lines plus fixtures: db 15,371 production lines and 12,347 fixture/testing lines; queue 5,298; AI 1,947; telemetry 1,594; storage 1,230.

For calibration, Mike's backend tree is also large (about 265k TypeScript lines including colocated tests, 137k of those test lines), so raw size alone is not the indictment. The indictment is where Lexon's complexity sits and what it fails to buy.

### Concrete over-engineering

1. **A hand-written god-module instead of Nest composition.** `backend/src/entrypoints/api/root.module.ts:118-458` manually imports, provides and wires nearly every controller/service. Lines 187-385 repeatedly construct `EncryptedObjectStorage` and `createOrganizationKeyProvider` for audit export, personal export, library copy, editor drafts/versions/export/content/edits and documents. This is fragile central wiring, not cohesive module design. Estimated simplification: **300+ lines here**, plus much of the 531-line `backend/src/bootstrap/runtime-providers.ts`.

2. **Manual dependency reconstruction.** `runtime-providers.ts` ends with a large union and repeated `dependencies.find((x): x is X => x instanceof X)` lookups. A missing or reordered dependency is discovered late rather than by the type system/module graph. `identity-access.module.ts` likewise manually constructs services and registers `APP_GUARD` with `useValue: new TenantGuard(...)` rather than ordinary constructor injection.

3. **Fake configurability around stream capacity.** `backend/src/config/ai-config.ts:83-100` accepts environment values for stream memory/slots/event bytes and then rejects anything except the hard-coded constants. Those constants are duplicated and revalidated in `infrastructure/queue/stream-capacity.ts` and `ai-capacity.repository.ts`. This is configuration ceremony plus startup fragility, not operability.

4. **Byte-budget theatre.** The system fixes Redis stream slots at 6,291,456 bytes, event frames at 4,096 bytes and max length at 1,024 (`ai-config.ts`). `backend/src/infrastructure/queue/run-stream-parts.ts:126-434` then implements custom event splitting, byte accounting, a JSON serializer, cycle detection and escaping just to fit that envelope. A simpler semantic payload design would remove roughly **800-1,500 lines** of production plus a large multiple in tests.

5. **One-implementation ports treated as architecture.** `backend/src/modules/webresearch/search-provider.ts:1-5` explicitly says exactly one implementation ships. `StoragePort` (`infrastructure/storage/storage-port.ts:10-46`), `EmailPort` (`infrastructure/email/email-port.ts:21-24`), and `EigenpalEditorPort` (`modules/editor/editor-port.ts:26-98`) have one production implementation each. Ports are useful test seams, but here they are surrounded by factories, provider registration and lifecycle layers that cost more than they buy.

6. **A decorative Drizzle schema beside handwritten SQL.** `backend/drizzle.config.ts:3-7` does not even name a schema entry; migrations are handwritten. `backend/src/infrastructure/db/schema.ts` is only 1,356 lines and stops before major current domains such as tabular review, workflows and skills. It is also concretely stale: it declares `documents_project_name` on `(org_id, project_id)` (`schema.ts:1056-1059`), while migration `0053_documents.sql:25-26` creates expression/ordering indexes on `(org_id,project_id,lower(display_name),id)` and `(org_id,project_id,created_at,id)`. SQL is the real schema; the ORM schema is partial fiction.

7. **Migration churn instead of convergence.** 150 migrations / 22,344 SQL lines in about 45 days, including corrective batches such as `0045_fix_batch.sql` and `0051_fix_batch2.sql`, reserved feature-number gaps, and very large late migrations (`0182_tabular_lifecycle.sql` ~60 KB). This is not normal evolutionary schema design for a pre-production product; it is continuous redesign encoded as immutable operational machinery.

8. **Test infrastructure embedded in the product source tree.** `backend/src/infrastructure/db/testing/provision.ts` alone is **4,745 lines**. The db testing tree totals about **12,347 lines**, much of it migration rewind/replay machinery. `backend/src/evaluation/evaluation-harness.ts` is another 3,159 lines exported from the backend package. Tooling of this size belongs outside the runtime package or in a much smaller harness.

9. **Transaction machinery with excessive moving parts.** `TenantDatabase.withTenant` (`backend/src/infrastructure/db/tenant-database.ts:119-298`) monkey-patches `client.query` to count in-flight operations, installs error/end listeners, uses an `AbortController`, races promises against timeout/connection-end, forces rollback/end behavior, and destroys suspect connections. Some of this is defensible, but it is a custom transaction runtime sitting underneath nearly every operation. The number of edge states is itself a defect multiplier.

## 2. Correctness findings — 25 credible defects

Severity: C critical, H high, M medium, L low. "Direct" means the static code path is explicit; "conditional" means frequency depends on runtime timing/concurrency.

1. **H, direct — retrieval searches superseded versions.** The current 3-argument retrieval overload builds `scope_versions` from every `app.document_versions` row joined to its document; there is no `v.id = d.current_version_id` predicate (`backend/drizzle/0141_subagent_retrieval_scope.sql:34-45`). `ready_scope` merely filters `status='ready'` (`lines 60-64`). Yet documents explicitly track `current_version_id` (`backend/src/infrastructure/db/schema.ts:1050`) and completion promotes the highest ready version (`0053_documents.sql:382-389`). Scenario: a user replaces a contract with a corrected v2; both v1 and v2 remain `ready`, and search/citation can answer from stale v1. Mike does the opposite: its eligible rows require `v.id=d.current_version_id` unless a specific version was requested (`mike/backend/schema.sql:12051-12057`).

2. **H, direct — retrieval coverage is version-count coverage presented as document coverage.** The same CTE counts rows in `scope_versions` (`0141:46-55`). A document with three versions is counted three times; old pending/failed versions pollute pending/failed coverage. The chat prompt tells the model to report document coverage honestly (`backend/src/modules/chat/chat-instructions.ts:23`), but the input is not document coverage.

3. **H, direct — controlled single-chunk reads do not enforce readiness.** `DocumentRetrievalService.readChunk` claims null means missing, non-ready or unauthorized (`document-retrieval.service.ts:321-324`), but the SQL function checks only org/access/deletion and document-id narrowing (`0141:9-23`); unlike `document_context_read`, it has no `v.status='ready'` (`0141:172-174`). A version can expose chunks while still `chunking` or after failure if rows remain.

4. **C, direct — OCR integration renumbers chunks and destroys document order.** OCR integration deletes chunks for OCRed pages (`0080_language_aware_indexing.sql:213-216`), computes the next index as `MAX(chunk_index)+1` (`lines 217-219`), and appends replacements (`lines 220-235`). `document_context_read` then orders text by `chunk_index` (`0141:179-210`). Result: OCRed pages move to the end of the reconstructed document. This is a direct extraction-order corruption, not just a citation problem.

5. **C, direct — OCR renumbering invalidates existing citation targets.** Message citations store only `(document_version_id, chunk_index)` as the durable target (`0084_message_citations.sql:13-16`; wire construction in `citation-persistence.ts:208-212`). When OCR deletes/re-appends chunks, an existing citation can point to different text or no row. In a legal product this is severe: the displayed evidence no longer necessarily supports the claim.

6. **H, direct — "verified" citations are intentionally never rechecked.** The persistence comment says readback never re-verifies (`citation-persistence.ts:182-186`). Combined with findings 4-5, the UI can keep showing a verified receipt after the underlying index/text mapping changed.

7. **M, conditional — activity/citation sequence allocation is race-prone.** `nextMessageCitationSeq` uses `COALESCE(max(citation_seq),0)+1` (`citation-persistence.ts:169-179`). Search/web/skill activity inserts use the same max-plus-one pattern (`lines 267-282`, `304-319`, `337-344`). The tables' primary keys are `(org_id,message_id,seq)` (`0084_message_citations.sql:27`, `68`; `0091_message_web_activity.sql:16`). Concurrent parallel tool receipts can compute the same next value; one transaction then fails or must retry. There is no deterministic per-operation sequence or row lock visible.

8. **H, direct — malformed outbox rows retry forever.** `OutboxRepository.claimBatch` catches envelope-parse failure and returns `job:null` (`backend/src/infrastructure/db/outbox.repository.ts:67-81`). The dispatcher merely reschedules such rows as `invalid_job` (`backend/src/modules/platform/outbox-dispatcher.ts:78-85`). There is no dead-letter state or maximum attempts. One schema-skew or corrupted row becomes a permanent poison message.

9. **H, direct — failed-job scanning paginates a mutating list.** The scanner reads `getFailed(start,start+99)`, advances the cursor by 100 when full, and removes reconciled jobs inside the same scan (`backend/src/infrastructure/queue/queue-consumer.ts:526-531`). Removing jobs shifts later entries left, so subsequent windows skip jobs. Depending on counts this can strand failed durable steps indefinitely.

10. **H, direct — reconciliation turns even invalid durable jobs into indefinite retry.** `#reconcileFailed` catches every parse/lookup/finalization error and returns `'retry'` (`queue-consumer.ts:546-556`). A malformed durable-step job therefore is neither removed nor terminally failed. This compounds findings 8-9.

11. **M, direct — enqueue errors are indiscriminately swallowed and retried.** The dispatcher catch at `outbox-dispatcher.ts:99-108` discards the actual error, marks the dispatcher unhealthy, and reschedules. A permanent serialization/routing defect receives the same treatment as a Redis outage, delaying detection and obscuring causality.

12. **M, design-level — outbox at-least-once delivery is not paired with uniform consumer idempotency.** `JobExecutor.executeWithin` records processed-job receipts only for the short-transaction strategy (`backend/src/modules/platform/job-executor.ts:27-38`); durable-step and cleanup-work paths bypass it (`queue-consumer.ts:371-398`). If enqueue succeeds but `markSent` fails/expires (`outbox-dispatcher.ts:97-98`), the same row can enqueue again. Some handlers have their own fencing, but the platform guarantee is handler-dependent rather than uniform.

13. **H, direct — DOCX table content is omitted from extraction.** `extractDocxContent` iterates only direct `body['p']` children (`backend/src/modules/documents/pipeline/extract-stage.ts:132-164`). In OOXML, paragraphs inside tables are nested under `w:tbl`, not direct body paragraphs. Party grids, pricing tables, signature blocks and clause matrices disappear from indexing, retrieval, context and citations.

14. **H, direct — PDF extraction preserves pdfjs item order, not reading order.** The extractor loops `content.items` in provider order (`extract-stage.ts:66-89`) with no column segmentation, baseline grouping or geometric ordering. Mike explicitly reconstructs reading order, including multi-column handling (documented in the reference research and mirrored in its backend/frontend ordering design). Multi-column legal text can therefore be interleaved incorrectly before chunking.

15. **M, direct — other DOCX structures are silently absent.** The extraction loop does not traverse headers, footers, footnotes, endnotes, comments or text boxes (`extract-stage.ts:117-164`). Worse, coverage metadata does not tell the model those classes were omitted, so absence can be misread as evidence of absence.

16. **H, direct — chunks can be arbitrarily large.** `chunkUnits` never splits a positioned unit; a single unit larger than the 1,200-character target becomes its own chunk (`backend/src/modules/documents/pipeline/chunk.ts:73-80`). A long DOCX paragraph can therefore produce a huge retrieval result and prompt payload.

17. **M, direct — the advertised overlap often does not occur.** Overlap is copied only as whole trailing units fitting inside 200 characters (`chunk.ts:119-129`). A DOCX paragraph longer than 200 characters cannot overlap at all. The header claim of "200-character overlap" (`chunk.ts:1-7`) is not true for the format whose units are whole paragraphs.

18. **M, direct — search returns entire chunks rather than focused evidence windows.** `DocumentRetrievalMatch.text` is the chunk text (`document-retrieval.service.ts:148-156`) and SQL returns it verbatim (`0141:143-157`). Mike returns character offsets plus an excerpt around the hit (`mike/backend/schema.sql:12095-12101`). Lexon therefore sends more noise to the model and makes large-chunk failure worse.

19. **H, direct — the citation protocol is unnecessarily hard for models.** Chat instructions require exact bespoke `〔cite c="uuid:index" q="quote"〕` syntax, verbatim quotes, JSON escaping inside attributes, and `\u3011` escaping (`chat-instructions.ts:23-28`). This is a malformed-output generator. Mike instead gives the model a citation-recording tool to call before writing, returns failed quote matches, and lets it correct the answer (`mike/backend/src/modules/chat/engine/citeSources.ts:39`, `64-78`, `261-272`).

20. **M, direct — verification sees only chunk N and N+1.** `verifyCitationReference` reads the target and next chunk (`citation-persistence.ts:107-130`). Given inconsistent overlap and OCR reindexing, legitimate quotes crossing backward/page boundaries can be marked unverified even when present in the document.

21. **M, direct design tradeoff — SSE streams fail open during auth outages.** Only `NotFound` or 401/403 closes a stream (`backend/src/modules/chat/run-events.service.ts:123-130`); other revalidation failures are ignored and the stream continues (`lines 383-387`). If the auth store is unavailable, Lexon cannot know whether the session was revoked but continues streaming potentially confidential content. This may be a deliberate availability choice, but it is not the strict re-verification posture the design claims.

22. **M, direct — one hard 60-second model deadline.** `DEFAULT_MODEL_CALL_TIMEOUT_MS` is 60,000 (`backend/src/modules/chat/step-executor.ts:96-99`). Mike separates first-output and inter-output deadlines (two minutes and 60 seconds respectively in `docs/backend-architecture.md`). Lexon's single deadline makes long/deep legal reasoning and OpenRouter queuing fragile.

23. **M, direct — schema/migration drift is not hypothetical.** Besides missing whole feature domains, `schema.ts` misrepresents even document indexes as noted above. Any type generation, drift check, or reviewer relying on the Drizzle schema is reading a false model.

24. **M, direct — tabular retrieval query construction is recall-hostile.** `retrievalQuery` removes punctuation/stopwords and joins every remaining term with `OR` (`tabular-structured-row-extractor.ts:88-106`). A question such as "What is the termination notice period?" becomes a broad any-term query. It then deduplicates chunks in insertion order and fills the fixed token budget until full (`lines 489-524`), so early columns/search results can starve later columns; there is no cross-column rank-aware allocation.

25. **M, direct — tabular extraction has a severe query/model fan-out and polling cost.** For every row, every retrieval-mode column performs its own search (`lines 489-510`), and grouped model calls then verify citations one by one inside a transaction (`lines 560-610`). Separately, each row worker polls run cancellation every **100 ms** through a fresh tenant transaction (`tabular-extraction-worker.ts:24`, `157-171`). A modest review of 100 rows × 10 columns means a thousand searches plus constant database polling; this is an architectural performance defect and a source of timeouts/retries.

### Authorization/tenant-isolation assessment

I did not find a simple missing `org_id` predicate in the core paths inspected. Tenant claims are transaction-local (`tenant-database.ts:223-229`), project access is claims-bound and deny-aware (`0051_fix_batch2.sql:36-69`), and controlled retrieval functions re-check project/library access. The more realistic authorization risk is complexity: dozens of handwritten SECURITY DEFINER functions and duplicated RLS predicates, service-claim escape hatches, availability-first SSE behavior, and stale-version visibility. That design is difficult to audit and easy to regress even if the current core predicates are mostly careful.

## 3. AI pipeline quality versus Mike

### What Lexon does

- one capability-conditional legal assistant prompt (`chat-instructions.ts:1-45`);
- PostgreSQL FTS plus trigram RRF over chunk rows (`0141:64-144`), no vector/embedding retrieval;
- TypeScript legal-abbreviation expansion compiled into parameterized tsquery trees (`query-expansion.ts:304-310`);
- durable single-model-step execution (`model-gateway.ts:151-156` uses `stopWhen: stepCountIs(1)`), with `StepExecutor` orchestrating continuation;
- structured-output tabular extraction with per-row/per-column-group calls (`tabular-extraction-plan.ts:119-181`; `tabular-structured-row-extractor.ts:293-399`).

### Why this produces worse answers than Mike

1. **Input text quality is worse before the model starts.** Mike invests in extraction fidelity, reading order and revision fencing. Lexon drops DOCX tables, uses raw pdfjs order, and can reorder OCRed pages. No prompt can recover missing or scrambled evidence.

2. **Mike searches current text and returns precise excerpts.** Mike's SQL chooses the current version by default (`mike/backend/schema.sql:12051-12057`) and returns character offsets plus a focused excerpt (`lines 12095-12101`). Lexon searches all ready versions and returns whole mutable chunks.

3. **Mike verifies citations during generation; Lexon verifies after generation.** Mike's `cite_sources` tool records intended citations before the answer, checks quotes, reports failures, and lets the model correct or drop claims (`citeSources.ts:39`, `261-272`). Lexon requires fragile final markup and then merely persists a verification receipt.

4. **Lexon optimizes transport exactness rather than legal-evidence completeness.** Large effort went into exact Redis byte envelopes and snapshot recovery. Much less went into semantic retrieval quality: stable source identity, correct version selection, document order, table extraction, focused context windows, and citation repair.

5. **Model/provider control is narrower.** Lexon centralizes on OpenRouter plus a fixed reviewed allowlist (`backend/src/infrastructure/ai/openrouter-provider.ts:1-6`). Mike carries direct provider SDKs for Anthropic, OpenAI, Google, Bedrock, Mistral, xAI and OpenRouter in `backend/package.json`. That does not guarantee quality, but it gives Mike more control over provider-native behavior, fallback and model choice.

6. **Tabular extraction is structurally expensive and brittle.** Lexon combines broad OR retrieval, budget starvation, per-column searches, structured output for grouped cells, and one-by-one server citation verification. Mike has explicit source-text parity/reuse tests (`mike/backend/src/modules/tabular/__tests__/tabular.sourceTextParity.test.ts`, `tabular.sourceTextReuse.test.ts`); Lexon's implementation visibly re-searches per column and does not center source-text reuse.

## 4. Test-suite value

The suite is enormous but badly weighted.

### Meaningful coverage

There is real value in tenant-isolation tests, project/ethical-wall tests, document pipeline tests, SSE race tests, migration execution tests, OCR tests, deletion/concurrency tests, and browser tests over the real compose stack. `backend/test/e2e/documents.spec.ts` explicitly runs upload → processing → viewer against real clamd/SeaweedFS/worker infrastructure (`lines 1-7`), and its flows cover upload, conversion, OCR failure/retry, editor locks and versions. `chat-runtime-proof.spec.ts` exercises real SSE/runtime behavior through Caddy against a scripted real worker.

### Ceremony and misallocation

1. **Ratio and file size are themselves warning signs.** 181,557 backend test lines for 89,486 production lines. `ai-execution.spec.ts` is 8,541 lines; `tabular-review-api.spec.ts` 5,068; `step-executor-tools.spec.ts` 4,445. Files of this size often encode implementation ceremony and are hard to audit.

2. **Visual/pixel assurance is overrepresented.** Twenty brand-visual files total 9,172 lines. They use fixed clocks, SVG baselines, pixel/layout assertions, clipboard mocks and fixture-driven thread states. `visual-comparison-regression.spec.ts` tests the snapshot infrastructure itself, including an artificial eight-pixel displacement. That is meta-test ceremony.

3. **Migration rewind infrastructure is larger than product modules.** The 4,745-line `provision.ts` exists substantially to rewind/replay handwritten migrations. This freezes pre-production mistakes into permanent operational complexity.

4. **Byte-exact tests freeze accidental design.** The stream-capacity/envelope design is over-tested at exact bytes/slots, making the over-engineering harder to remove. These tests prove compliance with an arbitrary internal contract, not user value.

5. **Real E2E coverage exists but misses the crucial product-truth loop.** There is no evidence the central suite repeatedly uploads realistic messy Indonesian legal documents containing tables/multi-column layouts, asks legal questions, and evaluates whether answers cite the current correct text. If it did, findings 1, 4, 13 and 14 should have been obvious.

6. **Known flakiness is normalized.** `STATE.md` explicitly carries a `retrieval-citations` shard flake and SSE recovery stall hardening as follow-ups. A 2:1 test ratio that still produces flaky shards is not giving fast trustworthy feedback.

## 5. Top 10 recommended changes

1. **Fix retrieval truth first.** Filter normal search to the current active version, count coverage per document, and enforce `ready` in `document_chunk_read`. Add direct two-version regression tests.

2. **Make citation identity stable.** Stop using mutable chunk indexes as durable evidence identity. Store document/version/revision plus character/page spans and either preserve anchors across OCR or explicitly invalidate/reverify affected citations.

3. **Fix OCR integration ordering.** Replace chunks in their original positional order or store a separate stable ordinal. Never append re-OCRed pages at the end of a document.

4. **Repair extraction before adding more AI features.** Implement table-aware DOCX extraction and geometric reading-order reconstruction for PDFs. Emit explicit coverage notices for omitted structures.

5. **Simplify chunking and retrieval output.** Split oversized units safely, implement real character/token overlap, return focused excerpts around hits, and preserve stable character offsets.

6. **Replace the citation markup protocol.** Adopt Mike's behavioral pattern: a citation-recording tool before final answer generation, immediate quote verification feedback, then final answer composition.

7. **Dead-letter poison messages.** Add terminal dead-letter states to outbox and BullMQ reconciliation; never retry malformed jobs forever. Re-scan failed jobs by stable ids rather than mutable offsets.

8. **Collapse stream byte-budget machinery.** Replace configurable-but-frozen capacity algebra with constants and simple semantic payload limits. Delete the custom JSON serializer unless a measured requirement remains.

9. **Choose one schema authority.** Either use Drizzle schema/migration generation properly or drop the partial Drizzle schema and adopt an explicit SQL-first schema-drift oracle. Do not keep a false hybrid.

10. **Rebalance tests around product truth.** Demote pixel/meta/migration-rewind ceremony from the critical path. Build a smaller authoritative suite around realistic legal documents, correct extraction, current-version retrieval, stable citations, and end-to-end answer quality; keep concurrency/security tests targeted and deterministic.

## Not covered / not verified

- No runtime execution, database inspection, migration replay, load test, or live model call was performed.
- I did not fully audit editor OOXML mutation correctness, deletion/legal-hold completeness, platform-console authorization, upload-session byte security, or every lifecycle worker.
- I did not compare every model parameter/prompt with Mike; the comparison is behavior-level and focused on extraction, retrieval, citations, streaming and orchestration.
- Some race/operational findings are static defects that still need targeted reproduction tests to measure frequency.
