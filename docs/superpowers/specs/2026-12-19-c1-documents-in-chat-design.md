# C1 — Documents in chat design

Date: 2026-12-19  
Status: implementation design for the C1 core repair, headless product-owner pass

## 1. Goal and non-goals

Make document answers dependable in the two primary chat surfaces: matter chats and standalone chats. The model must be able to enumerate in-scope current documents, read bounded ordered portions, and locate exact phrases. Ordinary lexical retrieval becomes any-term ranked retrieval with explicit coverage. Superseded versions are never listed, read, searched, or cited. Composer uploads become first-class inputs even while extraction is still running.

Non-goals: vector search, a new retrieval subsystem, new assistant-ui/runtime abstractions, prototype revision, new pixel baselines, byte-budget machinery, or a compatibility path that bypasses the existing AI Run Engine.

## 2. Locked decisions

1. **Tool surface.** Register three read tools through the existing AI Run Engine tool provider: `list_documents`, `read_documents`, and `find_in_document`. `search_documents` remains, but its result contract gains coverage. Tool ids and wire shapes are in `shared/src/document-read-tools.ts`.
2. **Scope authority.** `list_documents` has an empty input. Scope is derived only from server-side run context: matter chat → the chat's matter; standalone chat → composer uploads and explicitly pinned document versions visible to the actor. The model cannot invent tenant, matter, library-owner, or version ids.
3. **Current versions.** List and read expose `documentId` plus `currentDocumentVersionId`. A read or find against a non-current version returns `not_current_version` (or uniform not-found when invisible). Retrieval SQL joins the document's current version only.
4. **Bounded reads.** A read call returns at most 32 KiB of text per version and an opaque continuation token. PDFs and page-bearing image scans continue by page; unpaginated DOCX continues by ordered chunk. Results carry `positionKind` and a human label (`page 21` or `chunk 34`) so activity rows and answer prose remain explicit without pretending DOCX has fixed pages.
5. **Find.** `find_in_document` performs exact/normalized phrase location inside one current version and returns at most 25 anchors with excerpts. It is not a substitute for retrieval ranking.
6. **Any-term retrieval.** Lexical matching uses PostgreSQL web-search syntax OR semantics for unquoted terms, while quoted sequences remain phrase tests. Ranking uses `ts_rank_cd`; ties are stable by document name/version/chunk index. Exact filter semantics and tenant/matter/wall filters remain in-query.
7. **Coverage.** Search output reports total in-scope documents, how many were searched, and which were omitted because extraction is processing, failed, or OCR is incomplete. Coverage is part of the model-visible result and the compact activity row; answers must mention material omissions.
8. **Readiness wait.** Composer-uploaded files referenced by a message are awaited server-side for at most 90 seconds before model execution. On timeout or failure the run continues without that document and instructions require the assistant to name the unavailable document. No synchronous HTTP request waits; the wait happens inside the run worker.
9. **Composer destination.** Matter-composer uploads use the existing matter upload-session endpoint. Standalone-composer uploads use `/library/personal/files/upload-sessions` with no folder id, which is the root of the caller's personal Library. The server derives the owner; clients never send an owner id.
10. **Library upload UI.** Personal library upload is available to every user. Firm library upload is visible/enabled only for owner/admin and uses existing uniform refusal behavior for members. Upload rows show per-file progress/errors and never fail the whole batch because one file is invalid.
11. **Extraction order.** OOXML extraction walks `w:body` block items in document order; `w:p` and `w:tbl` are peer units. Table rows/cells are flattened in row-major reading order with stable paragraph ordinals. PDF extraction sorts positioned text items into reading order with column detection; content-stream order is not reading order.
12. **Citation identity.** Pipeline chunks retain their original `(document_version_id, chunk_index)` identity. OCR enrichment must not renumber chunks that citations can reference. OCR replacement uses a stable page-scoped slot/ordinal scheme introduced by Track B; repeated OCR of the same page replaces the same slot. Retrieval ordering is explicitly by anchor/page/paragraph, not by raw insertion order. Accepted limitation: if a later OCR extraction of the same page produces fewer ordinals, the trailing orphaned slots are deleted; citations to those trailing slots can become unresolvable. This is accepted because ordinals are positional extraction artifacts rather than stable semantic objects, and preserving empty rows would make retrieval/read ordering claim content exists where the current extraction found none.
13. **Chunking.** Preserve structure-aware chunking but retune target/overlap through measured Recall@5. The initial target remains 1,200 characters/200 overlap unless Track B measurements show a small change is required; chunk boundaries never split a table row or PDF line unit.
14. **Plumbing hygiene.** Skill and document tool calls render only as compact collapsible activity rows. Skill body/reference text and raw JSON never become answer text. Generic tool rows remain the fallback; document-specific rows carry only safe metadata.
15. **Error hygiene.** `ERR_HTTP_HEADERS_SENT` is a defect, not a log-only issue. Track D must reproduce the production path, fix its root cause, and make the safe error filter terminate already-started responses instead of writing a second response.
16. **Logging.** 4xx/5xx request logs add method and route template to the existing strict allowlist. Query strings, filenames, prompts, document text, and object keys remain excluded.
17. **Malware scan availability.** Oversized/unavailable scans produce the explicit user-safe `malware-scan-unavailable` state/reason rather than a misleading generic extraction failure. Security posture remains fail-closed: such files cannot be opened or cited as clean.

## 3. Assumptions made headlessly

- **A1 — DOCX continuation.** Because DOCX has no immutable pagination in extraction, continuation is by ordered chunk rather than synthetic page. The contract exposes this honestly through `positionKind`; PDF/image scans use pages. This preserves the brief's ordered-continuation requirement without inventing false page anchors.
- **A2 — List scope in standalone chat.** Only message-uploaded documents and versions explicitly pinned in the composer are in scope. The whole personal Library is not implicitly searchable from standalone chat; doing so would be a large confidentiality and relevance change not authorized by the brief.
- **A3 — No new table for readiness.** Existing upload-session file rows, document/version status, OCR columns, and run input are sufficient. Readiness is resolved transactionally at run start/worker execution and stored in run resolved config/operation metadata as ids and states only. Therefore no readiness table is added.
- **A4 — Upload references are session-file references.** Wire input carries `uploadSessionId` and `fileId`, plus document/version ids once materialized. It never carries object keys or bytes. The server validates ownership/access and container compatibility.
- **A5 — Search OR semantics.** PostgreSQL `websearch_to_tsquery` uses AND for adjacent unquoted terms. C1 therefore builds any-term tsquery by combining normalized term lexemes with `|`, while delegating quoted sequences/phrase handling to the documented parser behavior or an equivalent validated parser. Stopword-only queries produce a safe empty result rather than a SQL error.
- **A6 — No Indonesian analyzer.** The existing `english` configuration remains the baseline. C1 measures Recall@5 and may add a small Indonesian stopword-aware configuration only if evaluation proves it; legal abbreviation expansion remains explicit query expansion.
- **A7 — Activity contracts are additive in Track 0.** Track 0 defines the schemas and input acceptance but does not wire stream unions or runtime behavior; Tracks A/C/D own integration. This keeps parallel compilation possible without four tracks editing the same union-heavy files.
- **A8 — Migration allocation.** Current main ends at `0206`. Reserve `0207` Track D, `0208` Track B, `0209–0210` Track A, `0211` Track C. If a foreign migration lands first, the affected track renumbers upward and reports it. Track 0 creates no empty migration files.

## 4. Data and contract design

`shared/src/document-read-tools.ts` is the single contract source:

- inputs: empty list input, bounded read input (max 8 versions), bounded find input (max 25 matches);
- outputs: list item, read result plus continuation, find matches, retrieval coverage, search result envelope;
- composer upload reference (`uploadSessionId`, `fileId`, optional materialized ids, display metadata/state), accepted by create/send message contracts;
- compact activity data for wait/list/read/find rows;
- type-only `DocumentReadToolBoundary` used by independent tracks;
- migration reservation constants.

The boundary deliberately excludes actor/tenant arguments. Those belong to backend execution context and must never become model-controllable input.

## 5. Backend design

Track A registers the three tools in the existing tool provider and capability policy. Read operations execute inside tenant-scoped transactions using existing security-definer primitives or narrowly added ones. Every query filters org/user/matter/wall visibility before document content is read. Continuation tokens are signed or otherwise tamper-evident server-generated opaque values; malformed tokens fail closed. Full-document output is never injected in one shot.

Retrieval changes stay in `document-retrieval.service.ts`/SQL functions: current-version join, any-term tsquery, coverage query over the same visibility scope, stable ranking, and negative tests. Injection eval cases cover tsquery metacharacters, stopwords, phrase syntax, long input, and Unicode.

Track B changes extraction and OCR integration only. It adds fixture-driven reading-order tests before implementation and preserves anchor compatibility. No change may invalidate existing citations in committed test fixtures.

Track C reuses upload sessions. It adds only API glue needed to resolve session-file references into run input and readiness state; it must not bypass quarantine/malware/extraction ordering. Standalone chats persist upload references in the same matter-independent chat/run flow; personal-library materialization is the destination, not a parallel upload path.

Track D fixes hygiene without broad refactoring. The error-filter behavior is: if response headers/body are already sent, log the original failure once with safe metadata, end/destroy as appropriate, and never call `json` again. SSE handlers continue their existing guarded writes.

## 6. Frontend design

Composer attachment UI uses assistant-ui's attachment adapter concepts but adapts them to Lexon's existing upload-session flow and same-origin API clients. Files appear immediately as pending chips with progress. Sending does not require local extraction completion; the server wait is bounded at 90 seconds. The user can remove a pending attachment before send; cancellation uses the existing session semantics.

Library upload UI reuses the matter upload interaction where possible but keeps collection scope explicit. Personal and firm upload affordances follow the role rule. Per-file copy states exactly why a file was refused/failed.

Activity rows follow LEX-DS-001 §5.3: one muted line, Lucide icon, key result, chevron, expanded fields, never raw JSON. No answer text may say “Loaded skill” or expose tool plumbing.

## 7. Security and tenancy

- All document access decisions occur inside tenant transactions and existing access functions; no frontend/library-owner input can widen scope.
- Personal-library scope is the caller `(org,user)` pair only. Admin/owner roles do not grant access to another member's personal library.
- Matter, participant, ethical-wall, and chat-share checks are rechecked at execution time.
- Logs, audit metadata, activity rows, and eval artifacts contain ids/counts/states only — never document text, prompts, filenames in logs, object keys, or raw parser output.
- Malware-scan-unavailable remains fail-closed.

## 8. Evaluation and acceptance

Blocking acceptance is the owner-run golden path from the brief. Automated acceptance additionally requires:

- Recall@5 before/after report on the existing retrieval eval set;
- at least 90% “answered from the right document” on the C1 eval set;
- superseded versions absent from list/read/search/citations;
- DOCX table and two-column PDF fixtures retrievable and citable;
- citation replay/open tests before and after OCR enrichment;
- negative tenancy tests: cross-tenant, cross-matter, ethical wall, colleague personal library, superseded version;
- injection eval cases for the new tools;
- 15-minute scripted browse with zero `ERR_HTTP_HEADERS_SENT`;
- sampled 4xx/5xx logs include method and route template;
- transcript snapshots prove no plumbing text in answers.

## 9. Research notes

| Source                                                                                                                             | Version/date read                                                                                    | Decision supported                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 17 full-text search docs, `https://www.postgresql.org/docs/17/textsearch-controls.html` and `functions-textsearch.html` | PostgreSQL 17, 2026-12-19                                                                            | `websearch_to_tsquery` turns adjacent terms into AND, quoted sequences into phrases, `or` into OR; adjacent-term OR must therefore be constructed deliberately. Phrase and stopword behavior inform the parser/fallback design.                                         |
| pdfjs-dist API docs (`PDFPageProxy.getTextContent`, Context7 `/mozilla/pdfjs-dist`)                                                | installed pdfjs-dist 6.5.438; current API docs read 2026-12-19 (Context7 had no exact-version index) | Text items carry string, transform, width/height and `hasEOL`; API returns extraction items but does not promise logical reading order. Positional ordering/column detection must be implemented in Lexon. `disableCombineTextItems` can preserve finer position units. |
| NestJS routing/exception-filter and streaming docs, `https://docs.nestjs.com` via Context7                                         | installed NestJS 12.3.2; current docs read 2026-12-19                                                | `@Res({ passthrough: true })` is intended for setting headers while Nest writes the body; once a handler manually ends a response, double writes are application defects. Official examples check `headersSent` before writing error responses.                         |
| assistant-ui attachment docs, `https://www.assistant-ui.com/docs/integrations/attachments/custom-adapter` and guides               | installed `@assistant-ui/react` 0.15.33; current docs read 2026-12-19                                | Attachment adapters expose `add/send/remove` lifecycle and composer attachment UI primitives; Lexon should adapt lifecycle to its upload sessions rather than send bytes/content to the model.                                                                          |
| fast-xml-parser README/API documentation, `https://github.com/naturalintelligence/fast-xml-parser/blob/v5.12.1/README.md`          | 5.12.1, 2026-12-19                                                                                   | `preserveOrder` can retain tag order; entity/DOCTYPE behavior must be constrained in Lexon extraction fixtures, reinforcing the recursive ordered OOXML walker and no-external-content test.                                                                            |
| AI SDK tool-calling docs, `https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling` and runtime/tool-context docs               | AI SDK 7 docs, 2026-12-19                                                                            | Tool inputs are model-visible schemas validated before execution; authority-bearing context belongs in server-side execution context, not in model input. Lexon keeps its existing provider boundary rather than exposing actor ids in tool args.                       |
| Installed package manifests                                                                                                        | fast-xml-parser 5.12.1, zod 4.6.7, TypeScript 6.0.3, 2026-12-19                                      | Track B may use the pinned parser API already in use; contracts stay zod strict objects and one workspace TypeScript version.                                                                                                                                           |

## 10. Explicitly rejected alternatives

- Implicitly searching the entire personal Library in standalone chat — rejected as overbroad.
- Uploading bytes/content through assistant-ui attachment content parts — rejected; Lexon uses quarantine/upload sessions.
- A single full-document context path — rejected by LEX-ARC-001 v1.11.
- Empty placeholder migrations merely to reserve numbers — rejected; reservations are explicit in contracts/spec/plan.
