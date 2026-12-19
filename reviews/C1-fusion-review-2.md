I could not run `git fetch`: the sandbox blocked writing `.git/FETCH_HEAD`. `git ls-remote` shows the local refs match the remote: `main` is `3ca9f931` (it includes #368 `7b4b356f`) and `c1-documents-in-chat` is `8041f12e`. I did not run CI or the test suites. Everything below comes from reading the diff and the code.

# C1 re-review #2: `origin/main...origin/c1-documents-in-chat` @ `8041f12e`

## Verdict: **block**

The core path is now implemented:
- **Scope:** matter documents, attachments and composer uploads from the current and earlier turns are in the read-tool scope, in both matter and standalone chats.
- **Read results:** `read_documents` returns anchored segments with a `chunkRef`.
- **Instructions:** the model is told to list, then read, then cite, and citations check the quote against the chunk text.

It still fails in real use, for these reasons:
- **N1 (P0):** reading any document with more than about 15 KB of text fails the whole step. The tool's 24,576-byte result is larger than the 16,384-byte storage limit for tool results.
- **N2 (P0):** in any matter with more than 32 documents, every unscoped `search_documents` call fails with `invalid_input`. Matter search worked before this branch.
- **N3 (P1):** the F20 fix broke uploader names everywhere, and an existing integration test will fail.
- **F11:** the new "eval" is a scripted, fixed-outcome check. It never calls the model or the tools, so it cannot catch a product regression.
- **Merge conflict:** `clamd-client.ts` and its spec conflict with main, both in the text and in behaviour.

## F1–F26 status

| ID | Status | Evidence |
|---|---|---|
| F1 | **Fixed** (scope), but blocked by N1 in practice | `chat-tools.ts:321-380`: `documentToolScope` merges `documentVersionIds` and `documentUploads` from this run and all earlier `chat_runs` of the chat. It resolves materialized ids through `upload_session_files.resulting_version_id` (`:265-305`). The SQL scope is in `0209:51-52,101-106,196-201`. The test is `document-read-tools.spec.ts:310` (standalone chat, prior turn plus current turn). Every integration test calls `tool.execute` directly, so none goes through `ToolExecutor` and `operations.complete`. |
| F2 | **Partial** (regressed by N1) | Segments with `chunkRef` and anchors: `chat-tools.ts:604-622`, `shared/document-read-tools.ts:155-174`. `.describe()` on the schemas: `:29-92`. Instructions: `chat-instructions.ts:23-27`. Verification uses tier-2 whitespace normalisation, so quotes taken from read and find results verify (`citation-verification.ts:25-30`). Reads over about 15 KB fail at storage (N1). Text is split mid-code-point (N7). |
| F3 | Fixed | `search-activity.tsx:17-42` reads the new shape and falls back to the old one; covered by `chat-search-activity.spec.tsx`. |
| F4 | Fixed (code), evidence partial | `documents.controller.ts:121`, `library-documents.controller.ts:46` now use `res.status(304); return;`. `error-filter.spec` covers all three routes. The 15-minute browse was not re-run. |
| F5 | Fixed (new risk: N11) | One short `withTenant` per poll, `checkContinue` calls `throwIfAborted` (`step-executor.ts:1278-1287`). There is a persisted and streamed `data-document-wait` row, plus tree and snapshot hydration. |
| F6 | Fixed on branch, conflicts with main (N5) | `docker-compose.yml` sets 50M/150M/50M. The client has an idle timeout plus a size-scaled timer, but `resetTotalTimer()` restarts on every slice (`clamd-client.ts:~95-121`), so it never limits total scan time. |
| F7 | **Fixed, but regressed** (N2, N4) | `chat-tools.ts:986-994` defaults search to `runSearchDocumentIds`. |
| F8 | Fixed | `0209:107-137` uses logical keyset ordering (page, paragraph, char, chunk_index). The continuation token carries the keys. |
| F9 | Fixed | Dedicated row labels (`chat-tool-row.tsx:99-122`). No generic Result section for document tools. Segment and excerpt text are removed from the client output (`document-tool-output.ts`, `chat.service.ts:757,886`, `step-executor.ts:3003`). |
| F10 | **Partial / regressed** (N1) | The global guard is back to 24,576. Output is sized from the remaining tokens (`chat-tools.ts:845-866`). Read-once is enforced (`:509-543,677-683`). The per-tool cap is larger than what storage accepts. |
| F11 | **Not fixed** | `backend/src/evaluation/c1-document-contract.ts:89-152` is a scripted "assistant": it picks a document by token overlap and cites a random uuid. `injectionIgnored` and `citationValid` hold by construction. No model, tool, SQL or verifier runs, so B1, D3 and E are still unmeasured. The any-term benchmark (R@5 0.807 → 1.000) was recorded. |
| F12 | Fixed | `0209:44-50` lists the current version, or the latest version when there is no current one. |
| F13 | Fixed | `0209:118`. |
| F14 | Fixed (performance: N9) | `0209:202-247` excerpts preserve case, and a chunk can return up to 25 matches. |
| F15 | Fixed | `0210:38-41` uses the current version for status and adds `newerProcessing`. |
| F16 | Fixed | `0210:157` `DROP FUNCTION IF EXISTS …`. |
| F17 | Fixed | Signing dropped; SQL rechecks access (`documents/document-read-tools.ts`). |
| F18 | Fixed | The label comes from the next chunk's keys (`chat-tools.ts:545-602`); tested at spec `:612`. |
| F19 | Fixed | `chat-view.tsx:188-207` sets a role- and loading-based `uploadDisabledReason`, passed through `thread.aui.tsx`. |
| F20 | **Regressed** (N3) | `documents.service.ts:165`. |
| F21 | Fixed | Backoff with a ~95 s stop and "Still processing" (`composer-upload.tsx:188-218`). Lookup by `documentId` (`:457-459`). |
| F22 | Fixed | `logging.ts:98-101` drops `routeTemplate` from the req serializer; `logging.spec` gained a test. |
| F23 | Fixed (nits: N13) | `chunk.ts:58-86` splits oversized units at sentence/whitespace and keeps offsets contiguous. |
| F24 | Resolved by acceptance | Recorded as an accepted limitation in design §12. |
| F25 | **Partial** | Still unused: `DOCUMENT_READ_TOOL_IDS`, `DocumentListToolResultSchema`, `DocumentSearchToolResultSchema` (it would also reject the real search output), and the List/Read/Find activity schemas (`shared/document-read-tools.ts:13,120,275,336-369`). |
| F26 | Fixed | The instruction is now in the trusted prompt (`chat-instructions.ts:25`). The context note states facts only, with matching `timed_out`/`failed` wording. |

## New findings

| ID | Sev | file:line | Problem | Fix |
|---|---|---|---|---|
| N1 | **P0** | `chat-tools.ts:631,849-852`; `shared/document-read-tools.ts:22`; `ai-operation.repository.ts:279`; `0019_ai_operations.sql:15`; `tool-executor.ts:212-219` | `read_documents` packs results up to 24,576 JSON bytes. `ToolExecutor` then calls `operations.complete`, which throws `AI operation result exceeds storage limit` above 16,384 (the DB CHECK has the same limit). The throw happens inside the step `transactionWork`, so the step fails. Any document with more than ~15 KB of text, which covers most contracts, breaks the turn. Tests miss it because they call `tool.execute` directly; the fixer also lowered the test budget to 2,500 tokens. | Measure with `jsonbTextBytes` and cap the read at ≤ ~15 KiB including the activity, or raise the storage limit with a new migration. Add a `ToolExecutor`/step-executor integration test that reads a 40 KB document and then cites it. |
| N2 | **P0** | `chat-tools.ts:363-378,988-993`; `document-retrieval.service.ts:60` | `runSearchDocumentIds` lists every document in the matter plus the attachments, but the retrieval input allows at most 32 `documentIds`. In matters with more than 32 documents, every search without an explicit scope throws a ZodError and returns `invalid_input`. This is a regression of F8 search. | Pass the matter id and the attached version ids as SQL predicates (as list/read do) instead of enumerating ids. Add a test with a 40-document matter. |
| N3 | **P1** | `documents.service.ts:165`; `0211:10-13`; `0116:36-37` | `withTenant({ orgId })` sets `app.user_id=''`, so `lexon_org_member(org, NULL)` returns false and `lexon_member_display_names` returns no rows. `uploadedByName` is always missing, and current colleagues show as "Former member". The existing assertion at `document-api.spec.ts:1399` ("Api owner") will fail; that spec was not in the fixer's integration run. | Pass `{ orgId, userId: identity.userId }`, drop the unused `identity` path, and run `document-api.spec`. |
| N4 | **P1** | `chat-tools.ts:988-993` | In a standalone chat with no attachments, `runSearchDocumentIds=[]` is passed as `documentIds: []`. Search silently returns zero results with zero coverage; before this branch it searched everything the user can access. The instructions never tell the model to pass `scope`. | Use `undefined` when there is no matter and no attachments, or tell the model to pass `scope` explicitly. Add a test. |
| N5 | **P1** | `clamd-client.ts`, `test/unit/clamd-client.spec.ts` vs main `ef949d6c..3ca9f931` | **Merge conflict (3 hunks).** Main changed the timeouts so none applies while the source is still streaming. C1 adds `socket.setTimeout(idle 5 s)` and a per-slice timer that restarts each time. These directly contradict main's test "does not apply the response timeout while the source stream is still byte-paced". | Rebase on main. Keep main's response-after-terminator timer. Limit the idle timeout to clamd's own responsiveness. Make the "total" timer a real total limit. Run both specs. |
| N6 | **P1** | `chat-tools.ts:397-430`; `0209:6-70` | `list_documents` has no LIMIT or pagination and a 16,384-byte cap. After about 45 documents, `boundToolResult` replaces the whole result with a truncated JSON preview string. | Add cursor pagination or a compact row format. Add a test with a 100-document matter. |
| N7 | P2 | `documents/document-read-tools.ts:44-46`; `chat-tools.ts:744-777` | `Buffer.subarray().toString()` can cut in the middle of a character. The cut character becomes U+FFFD at the end of the segment and again at the start of the continuation; quotes that include it fail verification. | Snap cut points back to a UTF-8 code-point boundary. |
| N8 | P2 | `0209`, `0210` (edited in place) | Migrations that were already pushed were rewritten, including the `document_tool_read` signature. Any database that applied the earlier revision (dev, preview, CI cache) will not re-run them, and the calls will fail. | Confirm the earlier revision was never applied anywhere; otherwise add a new migration. |
| N9 | P2 | `0209:213-221` | `CROSS JOIN generate_series(1,25)` runs `regexp_instr` on every chunk, rescanning from the start each time. That is 25×N full scans per call, and large documents will hit the 5 s timeout. | Pre-filter with `display_text ~* pattern`, then use `regexp_matches(...,'gi')` only on matching chunks. |
| N10 | P2 | `0209:32-37` | The `latest_versions` CTE does `DISTINCT ON` over every document version in the org on every list call. | Use a `LATERAL` lookup per authorized document. |
| N11 | P2 | `step-executor.ts:1241-1333,515`; `ai-operation.repository.ts:205-236` | The synthetic `wait_for_documents` operation is filtered out at 4 sites, but `forRun` and `pendingFromPreviousStep` still return it. If it is left `pending` (for example, `throwIfAborted` fires after the wait but before `complete`), a later step would mark the run `AI_INVALID_TOOL`. | Complete the operation in a `finally`, or exclude it in `pendingFromPreviousStep`. |
| N12 | P2 | `chat-tools.ts:334-341` | Scope takes attachments from every run in the chat, including abandoned or edited branches. A document dropped from the conversation stays readable. | Limit scope to the runs on the selected branch's ancestor path. |
| N13 | P2 | design §13; `chunk.ts:58-86` | §13 still says units are never split, which contradicts the new code. The split uses UTF-16 indexes, so it can break surrogate pairs. | Update §13 and split on code points. |
| N14 | P2 | `c1-document-contract.ts` (in `backend/src`) | Code that only serves evals ships in the production source tree and counts as acceptance evidence (see F11). | Move it under `evals/`, and replace it with a real model and tool run, or a recorded-model eval that calls the real tools and verifier. |

## Merge risk
- **`clamd-client.ts` and `clamd-client.spec.ts`:** these conflict, both textually and in behaviour (N5).
- **Everything else:** merges cleanly, including `_journal.json`. Main added no migrations, so 0211 is safe.
- **Main's e2e changes:** main changed `chat-thread.spec.ts` and the `chat-runtime-proof` fixture. These touch the same composer and retry surface as C1. Re-run the chat-browser e2e after the rebase.
