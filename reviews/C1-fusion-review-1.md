Local refs match remote (fetch into `.git` was blocked by sandbox but `ls-remote` confirms they're current). Reading the brief and specs.

# C1 review: documents in chat (`origin/main...origin/c1-documents-in-chat` @ `943953c2`)

The sandbox blocked writing to `.git/FETCH_HEAD`, so I could not fetch. `git ls-remote` shows both local refs match the remote (`c1` = `943953c2`, `main` = `ef949d6c`), so the diff reviewed is current. I did not run CI.

## Verdict: **block**

The main C1 goal is: the assistant reads the right document, then cites it. The branch does not make that work end to end:

- **Standalone chats:** composer uploads, and attachments from earlier turns, are outside the scope of the new read tools.
- **No way to cite a read:** `read_documents` returns plain text with no chunk references, so nothing it returns can be cited.
- **No model guidance:** the new tools have no descriptions and no instructions telling the model to use them.

There are also several regressions and brief items that are not met: the search coverage UI, the same 304 headers-sent bug on two other routes, the 25 MB malware-scan limit, and a readiness wait that holds a database connection.

## Findings

| ID | Sev | file:line | Problem | Concrete fix |
|---|---|---|---|---|
| F1 | **P0** | `backend/src/modules/chat/chat-tools.ts:232-256`; `step-executor.ts:1224-1250` | Tool scope is built only from `resolvedConfig.documentVersionIds`. Composer-upload version ids found by the readiness wait go only to context providers (`effectiveDocumentVersionIds`), never to the tool scope. In a standalone chat a composer upload sits in the personal Library root, so `list_documents` returns nothing and read/find return `not_found`. The only path that works is `DocumentsContextProvider`, which injects text for exactly one id that fits the budget. The e2e test passes only through that path, with a scripted model. Scope is also per run: follow-up turns in a standalone chat lose earlier attachments, so "documents attached to the conversation" is not met. | In `documentToolScope`, add `documentUploads[].documentVersionId` to the scope, or write the ready ids into the run after the wait. For standalone chats, build the scope from every attachment and upload on the chat's earlier runs, with one query on the chat's runs. Add integration tests: standalone upload → list → read, and a second turn that still lists the document. |
| F2 | **P0** | `shared/src/document-read-tools.ts:127-136`; `chat-tools.ts:540-549`; `chat-instructions.ts:21-27` | `read_documents` returns `text: parts.join('')` with no `chunkRef`/anchors, so anything read in full cannot be cited. The brief requires results to carry anchors compatible with F8. The instructions still say to cite only from `search_documents`/`read_chunk`. The three new tools have no `.describe()` and no instruction lines, so behavior 6 ("lists and reads before answering; one attachment is read without asking") has nothing driving it. | Return ordered segments: `{chunkRef:{documentVersionId,chunkIndex}, pageStart, paragraphStart, text}[]`. Add `.describe()` to the schemas. Add instruction lines: call list then read in matter/attachment scope, use find for follow-ups, cite from read/find chunkRefs, never re-read a version without a continuation token. Add the evals for behavior 6. |
| F3 | P1 | `frontend/src/components/chat/search-activity.tsx:12-27,128-130,227-229` vs `0210_c1_any_term_retrieval.sql:33-40` | **Regression.** Coverage changed to `{totalDocuments, searchedDocuments, processing[], failed[], ocrIncomplete[]}`. The row still reads `total/indexed/pending/failed` as numbers, so every new row shows "0 of 0 documents" and the processing/failed/OCR warnings never appear. That defeats behavior 5 in the UI. | Read the new shape (counts from array lengths) and fall back to the old persisted shape. Add a unit test for both shapes. |
| F4 | P1 | `backend/src/modules/documents/documents.controller.ts:121`; `library-documents.controller.ts:43` | The root cause fixed in `chat.controller.ts:220` (`res.status(304).end()` with `passthrough`) is still present on the matter document list and the Library list, which are polled while browsing matters and the Library. The new `headersSent` guard only removes the second write; the framework write after `end()` still raises `ERR_HTTP_HEADERS_SENT`. The D1 evidence (`docs/references/C1-track-d-browse-2026-12-19.md`) is not a 15-minute browse: it is 5 Playwright tests with 2 failures and 3 total 304s. | Apply the same `res.status(304); return;` change. Parameterize `error-filter.spec.ts` over all three ETag routes. Re-run a real 15-minute browse. |
| F5 | P1 | `step-executor.ts:1230-1239`; `composer-upload-readiness.ts:78-131` | The 90 s poll runs inside a single `withTenant` transaction, so one pool connection sits idle in a transaction for up to 90 s per run. Abort is checked only after the wait, so cancelling waits up to 90 s. No "Waiting for document" activity is sent (`DocumentWaitActivityDataSchema` is unused). | Open a short `withTenant` for each poll and sleep outside it. Call `heartbeat.throwIfAborted()` on every iteration. Emit and persist a started/done wait activity using the existing schema. |
| F6 | P1 | `docker-compose.yml:236-250`; `pipeline/clamd-client.ts:42`; `bootstrap/runtime-providers.ts:175`; `shared/src/documents.ts:221` | Behavior 18 is not addressed. clamd keeps its default `StreamMaxLength` (25 MB), and the client allows 5 s for the whole stream at 0.5 CPU, while the upload limit is 50 MB. Files of 25 MB or more still end as "malware scan unavailable". The scan-stage change only fixes a stall after a failure. | Set `CLAMD_CONF_StreamMaxLength=50M` plus `MaxScanSize`/`MaxFileSize`. Change the timeout to per-frame idle plus a size-scaled total. Add an integration test with a ~30 MB PDF. |
| F7 | P1 | `chat-tools.ts:688-699` | `search_documents` scope is chosen by the model and defaults to `all_accessible`, while list/read/find use the run's scope. In a matter chat, search can return chunks from other matters the user can access, and coverage counts the whole accessible corpus. This contradicts design A2 and "answered from the right document". | When called from a chat run, default to the run scope (matter documents plus attached ones) via server-computed `documentIds`. Only widen scope on an explicit `scope`. |
| F8 | P1 | `0209_c1_document_read_tools.sql:102-111` | `document_tool_read` orders and pages by `chunk_index`, but 0208 states `chunk_index` is identity, not reading order, once OCR slots exist. Reads of OCR'd scans come back out of order, and continuation follows identity order. | Use the same logical keys as `document_context_read` (page, paragraph, char, chunk_index) and keyset the continuation token on those keys. |
| F9 | P1 | `chat-tool-row.tsx:541-553,570`; `step-executor.ts:773-800` | List/read/find show as generic wrench rows labelled "Read documents" (not "Read Perjanjian…docx"). The expanded "Result" section is built with `genericFields(output)`, which puts `documents[].text` (up to 8 × 32 KiB) into the DOM. Their `activity` payloads are never persisted; only `search_documents` is handled. | Persist and stream document activity the way search activity is handled. Add dedicated rows. Remove `documents[].text` from the operation output that reaches the client. |
| F10 | P1 | `run-contracts.ts:20-24`; `chat-tools.ts:378,471` | The read budget is new fixed byte machinery (32 KiB × 8), which the brief's Process §3 rules out, and it is not tied to the profile's remaining token budget. The global `maxResultBytes` contract guard is raised 11× for every tool. "Each document version is read at most once per answer" is not enforced. | Give `read_documents` its own per-tool limit and restore the global guard to 24,576. Size each read from the remaining token budget. Track read versions per run and return `already_read` when a version is re-read without a continuation token. |
| F11 | P1 | `evals/test/c1-anyterm-retrieval.spec.ts` (only new eval) | Acceptance B1 (answered from the right document ≥90%), D3 (no plumbing text across the eval set), E (prompt injection inside a document, for the new tools) and the behavior 6 evals are missing. Recall@5 is measured on the existing dataset with no assertion. | Add the C1 Indonesian/English contract eval set with the answered-from-right-document rate, a plumbing check on rendered message text, an injection case per read tool, and a gate that after ≥ before. |
| F12 | P2 | `0209…sql:30-38` | `list` prefers an attached version over the current one and labels it `currentDocumentVersionId`, but read/find refuse non-current versions. A version pinned before a newer upload is listed and then can't be read. | Always list the current version. If reading earlier versions is needed, add a separate `attachedVersionId` field. |
| F13 | P2 | `0209…sql:72-112` | The read SQL returns chunk text for non-current and non-ready versions; only TypeScript rejects them. `find` enforces this in SQL. | Add `v.id=d.current_version_id AND v.status='ready'` inside the read query's `target` CTE. |
| F14 | P2 | `0209…sql:147,159,175` | `find` excerpts are lowercased and whitespace-collapsed, so quotes cited in answers come out lowercased. It also returns only the first match per chunk. | Excerpt from `regexp_replace(c.text,'\s+',' ','g')` (same length as its lowercase form, so positions line up). Find all matches with `regexp_matches`. |
| F15 | P2 | `0210…sql:12-23,37-38` | `processing`/`failed` are based on the latest version, while "searched" is based on the current one. A document with ready v1 and processing v2 is both searched and processing; a failed v2 is listed as failed even though v1 was searched. | Use the current version for everything, and report a newer processing version separately. |
| F16 | P2 | `0081_document_controlled_retrieval.sql:33,171-172` (still live) | The old 12-argument `document_retrieval_search` overload still has EXECUTE granted to `lexon_app` and has no current-version rule. | Add `DROP FUNCTION` in 0210. |
| F17 | P2 | `backend/src/modules/documents/document-read-tools.ts:4,14-16` | The continuation HMAC reuses `DOCUMENT_OBJECT_KEK` (one key for two purposes, read straight from env instead of config). If the env var is unset it falls back to a per-process random key, so tokens fail across workers. Signing isn't needed anyway: the token carries no authority, because SQL rechecks access. | Drop signing (strict schema plus SQL recheck), or derive the key with HKDF using the label `lexon:doc-read-continuation:v1` from `config.documentObjectKeys`. |
| F18 | P2 | `chat-tools.ts:498-513` | The "continues at page N" label is computed as current `pageStart + 1`, which is wrong when the next chunk is on the same page. | Take the page from `chunks[chunkPosition+1]`, or return `null`. |
| F19 | P2 | `chat-view.tsx:175-186`; `thread.aui.tsx:1515-1520` | In the chat thread composer, a viewer sees "Upload from computer" enabled and only gets a 403 after uploading. `uploadDisabledReason` is never passed (only `MatterComposer` uses `canWrite`). While the chat is still loading, uploads default to the personal Library, and the server then rejects the reference. | Pass the role-based reason. Turn uploads off until the chat's `projectId` is known. |
| F20 | P2 | `frontend/src/components/library/library-page.tsx:729-731` | The uploader-name fix is a frontend fallback for the signed-in user only. Why `uploadedByName` is null for current members is not fixed, and the matter documents table is unchanged. | Fix the server-side member-name join and apply it to the matter table too. Test with a colleague who is still a member. |
| F21 | P2 | `frontend/src/components/chat/composer-upload.tsx:181-209,432-455` | Readiness polls every 1 s with no limit. Personal-library readiness finds the document by searching its filename (`limit:100`), so it can stay on "Processing…" forever. | Add backoff and stop at about 95 s with "still processing". Use a lookup by document id. |
| F22 | P2 | `backend/src/infrastructure/telemetry/logging.ts:101` | The `req` serializer computes `routeTemplate` at request start: 194 lines in the evidence log show `/api{/*splat}`. Errors thrown by guards skip the interceptor. | Remove `routeTemplate` from the `req` serializer and keep `customProps`. Add a 401/403 guard test. |
| F23 | P2 | `backend/test/unit/document-chunking.spec.ts` (new test) | Oversized chunks are now locked in by a test (indivisible row/line longer than target), so behavior 11 ("no oversized chunks") is not met. | Split oversized units at whitespace/sentence boundaries, keeping the paragraph index and char offsets. |
| F24 | P2 | `0208_c1_stable_ocr_chunk_slots.sql:88-126` | If an OCR re-run produces fewer chunks for a page, the trailing slots are deleted and citations to them break. | Keep orphaned slots (for example an empty `text`, marked for verification), or document this as an accepted limitation in the spec. |
| F25 | P2 | `shared/src/document-read-tools.ts:15-20,272-341`; `chat-tools.ts:368-370,626,660-668`; `composer-uploads.ts:10-25` vs `composer-upload-readiness.ts:43-55` | Dead or duplicated code: `C1_MIGRATION_RESERVATIONS`, the four activity schemas, the read/find result schemas, `DocumentReadToolBoundary`, `'composer_upload'` (never produced), a stale "fail closed until SQL lands" comment, placeholder error values (`phrase:'x'`, `documentId:versionId`), and `uploadState` written twice. | Delete them, or wire the activity schemas up (F5, F9). Share one `uploadState`. |
| F26 | P2 | `composer-upload-readiness.ts:136-152`; `chat-instructions.ts:24` | The server-written readiness instruction is placed inside a context piece, which is likely rendered in the untrusted-data fence (so it reads as data, not an instruction). The system prompt says "timed_out/failed" but the note says "still processing… unavailable". | Put the instruction in trusted instructions, keep only the facts in context, and use the same wording in both. |

## Q3: Is the "Loaded skill" stripping a real fix or a filter?

It is mixed, and the regex part is a filter on displayed text, not a fix at the source.

- **The structural part is fine:** hiding the generic `load_skill`/`read_skill_reference` operation rows (`chat-runtime.tsx:1346`, `chat-tool-row.tsx:465`) removes the duplicate "Load skill" row.
- **The regex is cosmetic:** `stripSkillPlumbingLines` (`markdown-text.tsx:163-168,228`) has no identified producer. I found no backend path that writes that string into the model's answer. The only place that emits "Loaded skill: …" is the activity row label itself (`skill-activity.tsx:51`), which the brief says must not reach the user. The commit does not identify a root cause either.
- **What the regex misses:** it runs only in `LiveMarkdownText`. The stored message text is unchanged, so copy, export, Word add-in insertion, titles and C2 DOCX generation would still carry the text. D3 would pass only because of the display filter.
- **Can it hide real answer text?** Rarely. It removes any whole line starting with `Load skill`/`Loaded skill`, including inside code blocks or quotes, and partial lines can flash briefly while streaming.

**Fix:** reproduce the leak and fix wherever the text enters the model's output; if needed, clean it server-side before the message is stored. Rename the row label (for example "Used <skill>"). Remove the regex, or keep it only behind a test that proves a real producer exists.

## Q4: Migration ordering (0208, 0209, 0210 with 0207 unused)

- **Fresh and existing databases:** safe. drizzle-orm 0.45 applies any migration whose `when` is later than the last applied `created_at`. Here 206 < 208 < 209 < 210, and gaps are already normal in this repo (133–139, 147–159, 184–199).
- **Real hazard:** `C1_MIGRATION_RESERVATIONS` still reserves 207 (and 211). If anyone later adds a `0207` with `when …207`, drizzle will silently skip it on every database that already applied 0210. Delete the constant and record that the next migration must be 0211 or higher.
- **CREATE OR REPLACE:** this is fine in 0208/0210 because the signatures are unchanged (see F16 for the overload that is left behind).

## Tenancy, tsquery and logging checks

- **Tenancy predicate:** list/read/find/search all put the canonical access predicate and the scope in the same SQL statement, and there are negative tests for cross-tenant, cross-matter, ethical wall, a colleague's personal library and superseded versions. This is **OK**.
- **tsquery injection:** every term is passed as a bound parameter to `websearch_to_tsquery`, and only fixed `||`/`&&`/`!!` operators are built into the SQL text (`query-expansion.ts:402-421`). This is **OK**.
- **Upload references:** checked for owner, session state and the chat's container inside the send transaction, and display fields come from the database. This is **OK**.
- **Logging privacy:** only method and route template are added, both checked against allowlist patterns, with no document (K1) content. This is **OK**, apart from the incorrect template noted in F22.

## Things that will make C2 harder

- **F2:** read results have no anchors, so C2's side-panel citations can't be built from full reads.
- **DOCX paragraph numbering:** `paragraphStart` now counts each table row as a paragraph (`extract-stage.ts` `pushUnit` per row). Any DOCX viewer navigation in C2 must use exactly this walker. Write the numbering rule into `shared/` with a fixture test.
- **Library citations:** `citationHref` requires `projectId` (`citation-markdown.tsx:141-152`), so Library and standalone-upload citations can't be opened at all.
- **Two copies of the access predicate:** read and search are scoped differently (F7), and the predicate is copied by hand into four new SQL functions. Factor it into one `ops.document_visible(...)` before C2 adds more.

## Behaviors and acceptance items not met

| Item | Status | Reason |
|---|---|---|
| 1 Document awareness | Partial | Standalone chats (F1) |
| 2 Full read | Partial | No chunk refs (F2), out of order after OCR (F8), budget not tied to tokens and read-once not enforced (F10) |
| 3 Find | Partial | Lowercased excerpts, one match per chunk (F14) |
| 4 Any-term search | Partial | Implemented and safe, but no exact-phrase boost for unquoted questions |
| 5 Coverage | Partial | UI regression (F3), double counting (F15) |
| 6 Default behavior | **Missing** | F2, F11 |
| 7 Current versions only | Partial | F12, F13, F16 |
| 10 Stable citation identity | Partial | F24 |
| 11 Chunk size | Partial | F23 |
| 12 Composer upload | Partial | F1, F5 (no wait activity row), F21 |
| 14 Uploader name | Partial | F20 |
| 15 Per-file errors and viewer reason | Partial | F19 |
| 16 No plumbing | Partial | F9, Q3 |
| 17 Errors fixed at source | Partial | F4, F22 |
| 18 Malware scan for large files | **Missing** | F6 |
| A Golden path | Not evidenced | No recording or owner verdict on the branch |
| B1 Retrieval truth | Missing | F11 |
| C Upload end to end | Partial | Standalone uploads are not readable by the read tools (F1) |
| D1 Zero headers-sent errors | Not met | F4 |
| D2 Method and route template | Partial | F22 |
| D3 No plumbing across evals | Missing | F11 |
| E Security evals | Partial | Prompt injection inside a document is missing |
| F CI | Not verified | I did not run CI |

Behaviors 8 (DOCX tables), 9 (PDF reading order), 13 (Library upload) and the security negative tests look implemented, with tests.
