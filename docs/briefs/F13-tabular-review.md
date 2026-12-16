# F13 — Tabular Review

## Goal

Give Indonesian legal teams a high-throughput, citation-backed **Tabular Review** workspace where lawyers compare dozens of contracts or due-diligence documents side by side across structured extraction columns, monitor live cell progress in a virtualized grid, inspect verified source citations per cell, ask follow-up questions in a table-scoped chat, share reviews within their organization, and export results to XLSX — all without blocking interactive Chat or leaking client content (K1).

## Users and permissions

- **Matter-scoped reviews:** live inside a Matter (project) and inherit the Matter's roles and ethical wall (`F6`):
  - **Matter Owner / Editor:** create, rename, configure columns/rows, trigger/cancel extraction runs, retry/clear cells, manually edit cells, chat over the table, export XLSX, delete the review.
  - **Matter Viewer:** read-only grid, inspect cell details and citations, read review chat history (cannot start runs or mutate cells/columns/rows), export XLSX.
  - **Ethical-wall denied / non-member / cross-tenant user:** uniform 404/403 with zero metadata leakage.
- **Standalone (personal) reviews:** created outside a Matter inside the active organization:
  - **Owner:** full read/write/share/delete control.
  - **Within-organization shared users (`viewer` / `editor`):** follow the established `F6`/`F10`/`F21` within-org sharing model (no cross-organization sharing; revoking membership or share immediately revokes access).
- **Document authorization at execution time:** every row references a specific `document_version_id`. Both API admission and the AI Worker re-verify the caller's access to every referenced document version (including Matter ethical wall and organization membership) before sending any text to a model.

## Coordination boundaries (active parallel wave)

- **Owned migration block:** **`0180–0199`** (append-only; `main` currently ends at `0146`, active Track A F14 owns `0160–0179`). Before every migration task, verify `origin/main` has no collision.
- **Prototype revision:** **r31** (STOP (b) visual adjudication mandatory before product frontend UI).
- **Locked / aged dependencies:**
  - `@tanstack/react-table` pinned `9.3.1` (published `2026-10-12`, ≥7 days old).
  - `@tanstack/react-virtual` pinned `3.14.33` (published `2026-12-09`, ≥7 days old; do not use newer <7-day releases).
  - `exceljs` pinned `4.4.0` (LEX-TS-001 §7 & §10; **strictly confined to `document-worker`**).

## In scope

1. **Spike S4 (pre-implementation validation — LEX-TS-001 §9 P5):**
   - Validate a **50 documents × 20 columns (1,000 cells)** review workload before product implementation:
     - Virtualized grid rendering/scrolling responsiveness with TanStack Table + TanStack Virtual.
     - Per-document batch job scheduling on `ai-batch` with per-organization concurrency cap, proving interactive Chat priority is not starved.
     - Pre-run cost & call-count estimate accuracy against actual metered `usage_events` (within documented tolerance).
   - Commit reproducible S4 evidence under `docs/references/F13-s4-spike/` (content-free K1-safe metrics only).
2. **Reviews, columns, and document rows:**
   - Create, list (filtered by Matter or standalone/shared, paginated), rename, and delete reviews.
   - Optional **AI column-suggestion helper** from a natural-language review goal (proposes structured column definitions that the user reviews and confirms before saving).
   - Support F10 Tabular Review workflow templates where a workflow carries tabular column presets.
   - Add, edit, reorder, and delete columns. Each column has a label, extraction question/instructions, and typed output schema:
     - `text` (concise prose),
     - `yes_no` (boolean + brief rationale),
     - `date` (ISO date or `not_found`),
     - `number` / `currency` (numeric value + unit/currency),
     - `single_select` / `multi_select` (bounded option list).
   - Add and remove accessible `indexed` document versions as rows (from the owning Matter or Library). Reject unindexed/quarantined/inaccessible documents fail-closed.
3. **One-call-per-document batch extraction & cell state machine (LEX-ARC-001 §4.5):**
   - Cell states: `pending` → `running` → `done` | `error` | `stale`.
   - **Default unit of work:** one structured-output AI call per document row covering all target columns via a combined Zod-validated schema (`50 docs × 20 cols ≈ 50 calls`, not `1,000`).
   - **Automatic splitting:** split a row's columns across multiple calls only when column count/schema complexity exceeds a configured threshold, a column uses a different allowed model, or the document exceeds the full-context token budget (in which case extraction uses the F8 retrieval path).
   - **Prompt prefix caching:** construct prompts with a stable prefix (system instructions → nonce-fenced untrusted document content → column questions) so provider prompt caching applies; record cached tokens in `usage_events`.
   - **Staleness & granular retry:** editing a column question/schema marks only that column's cells `stale`; updating a row's document version marks only that row's cells `stale`. Re-running processes only `pending`/`error`/`stale` cells without repeating `done` cells.
   - **Manual cell edits:** editors can manually edit/override a cell value and add a brief reviewer note; manually edited cells carry an explicit `manually_edited` marker and are **never overwritten by a re-run without explicit user confirmation**.
   - **Pre-run cost estimate & F17 quotas:** before starting a run, display estimated call count, estimated token range, and estimated cost; enforce F17 per-org quota admission and record 100% of extraction usage in `usage_events`.
   - **Scheduling & cancellation:** enqueue per-document jobs on the `ai-batch` BullMQ queue in `ai-worker` with per-org concurrency limits and lower priority than interactive Chat. Users can cancel an in-flight review run; running jobs abort via `AbortSignal` and unstarted cells cleanly settle without leaving stuck `running` rows.
4. **Verified per-cell citations:**
   - Every extracted cell returns structured citations verified through the same F8 server-side citation verification pipeline (document version, page/paragraph anchor, verified vs unverified status, low-confidence OCR flag where applicable).
   - Clicking a cell opens a detail drawer showing the full typed value, brief reasoning, manual-edit toggle, and clickable citations that open the source document viewer at the cited anchor.
5. **Live grid streaming (`review:{id}` SSE):**
   - Stream cell state transitions and run progress over SSE (`review:{id}` Valkey Stream with `Last-Event-ID` replay, authoritative PostgreSQL snapshot recovery, and the F12 bounded admission semaphore).
   - Grid updates cells smoothly in place without losing scroll position, filter state, or active drawer selection.
6. **Chat over a Tabular Review (single AI Run Engine — LEX-ARC-001 §4.7):**
   - Side-panel chat anchored to the review, allowing lawyers to ask cross-document synthesis questions (*"Which contracts lack a liability cap or have notice periods under 30 days?"*).
   - Implemented strictly through the existing F3 AI Run Engine by registering a **`tabular_chat` run profile** and a **tabular context provider** (never feature branches inside the core engine loop).
   - Context provider injects a bounded, nonce-fenced untrusted summary of the table's rows/columns/cells and enables F8 document retrieval/citations for deeper inspection.
   - **Envelope discipline:** when `tabular.read` is inactive (ordinary base/memory/chat runs), zero bytes are added to instructions or tool schemas; the 16,384-token inactive real-eval envelope remains byte-exact.
7. **Within-organization sharing:**
   - Share standalone reviews with organization members (`viewer` or `editor`), list/update/revoke shares, and enforce permissions server-side across grid, SSE, chat, and export.
8. **Async XLSX export (`document-worker` only — LEX-TS-001 §10):**
   - Request XLSX export → API enqueues a `doc-export` job to `document-worker` → `exceljs 4.4.0` builds a workbook (Overview/Summary sheet + Matrix sheet with values, status, and citation page references) with **formula-injection neutralization** and bounded size/row/cell limits.
   - Store the generated workbook encrypted with the org DEK in SeaweedFS; serve via short-lived authenticated download (15-minute expiry, download hygiene headers, F17 audit event).
   - Static boundary test proves `exceljs` is imported **only** inside `document-worker`-owned export code (never in `api`, `ai-worker`, `dispatcher`, `frontend`, or `shared`).
9. **Audit, privacy (K1), and F18 lifecycle convergence:**
   - Emit F17 audit events (IDs/counts/hashes/statuses only — zero K1 content) for review create/delete, share grant/revoke, batch run start/cancel/complete, manual cell edit, and XLSX export request/download.
   - Converge all F13 tables (`reviews`, `columns`, `rows`, `cells`, `exports`, review chats), Valkey `review:{id}` stream keys, and encrypted XLSX export objects into F18 deletion lanes (review/document/matter/account/org deletion + retention sweep) with zero-orphan integration proofs and Legal Hold respect.
10. **Deterministic & injection evals (`evals/`):**
    - Multi-document extraction accuracy across typed column formats (`text`, `yes_no`, `date`, `number`/`currency`, `single_select`/`multi_select`), citation verification fidelity, hostile-document prompt-injection resistance (a contract trying to hijack another column or exfiltrate data), stale-cell / manual-edit preservation, and byte-exact 16,384 inactive envelope regression.

## Out of scope

- Contract-review Playbooks / standard-position rule matching (**F15**, deferred).
- Importing external Excel workbooks as tabular-review inputs (only XLSX export of review results is in F13 v1).
- Subagent delegation from inside Tabular Review extraction or tabular chat (**F12** remains chat-only in v1).
- External MCP connectors (**F16**, deferred) and Word add-in (**F19**).
- Real-time multi-user CRDT cell editing (last-write-wins with optimistic version/etag check on manual cell edits is sufficient for v1).

## User flows

1. **Create & configure:** Lawyer opens **Tabular Reviews** (top-level or inside a Matter) → creates a review (manually or via AI column suggestion from a goal) → adds 1–50 indexed documents → defines/reorders typed columns → sees pre-run call & cost estimate → clicks **Run review**.
2. **Live extraction & inspection:** Cells transition `pending` → `running` → `done` (or `error`) live in the virtualized grid. Lawyer clicks any cell → detail drawer shows full value, rationale, and verified citations → clicking a citation opens the source document at the exact page/chunk.
3. **Iterate without waste:** Lawyer edits one column's question → only that column becomes `stale` → clicks **Re-run stale/failed** → only affected cells execute; `done` cells and manually edited cells stay untouched (unless user explicitly confirms overwriting manual edits).
4. **Chat over the table:** Lawyer opens the **Chat** side panel on the review → asks a cross-document comparison question → receives a grounded, citation-backed synthesis answer using the review's extracted cells + source documents.
5. **Share & export:** Owner shares a standalone review with an org colleague (`viewer` or `editor`). Any authorized user clicks **Export XLSX** → async job completes in `document-worker` → downloads encrypted-at-rest workbook with formula-safe cells.
6. **Edge & error states:** Empty review (no docs/columns), unindexed document rejected, F17 quota exceeded (typed refusal before enqueuing), per-cell extraction error (isolated to that cell with per-cell retry), cancel mid-run, Legal Hold blocking destructive delete (typed 409).

## Data and contracts

Define vendor-neutral Zod schemas and versioned event contracts in `shared/src/tabular-review.ts` (exported from `shared/src/index.ts`):

- Entities: `TabularReview`, `TabularColumn` (with typed `outputType` & bounded option/schema metadata), `TabularRow` (pinned `documentVersionId`), `TabularCell` (`status`, typed `value`, `reasoning`, verified `citations`, `manuallyEdited`, `runId`, `model`, token/cache counts), `TabularExportJob`.
- Stream events (`review:{id}`): `cell-updated`, `run-progress`, `run-completed`, `run-cancelled`, `run-failed`, plus authoritative snapshot DTO for initial load & `Last-Event-ID` recovery.
- All PostgreSQL tables live in `app` schema with org-composite PK/FKs, `ENABLE` + `FORCE ROW LEVEL SECURITY`, narrow `lexon_app` grants, and zero plaintext client content in `ops` tables.

## Non-functional requirements

- **Security & tenancy:** Forced RLS + service-layer Matter/share/ethical-wall checks on every HTTP, SSE, chat, and worker path; uniform 404/403 across tenants; `exceljs` strictly isolated in `document-worker` (no internet egress); XLSX formula-injection neutralization.
- **Privacy (K1):** Zero document text, column questions, cell values, or reasoning in logs, audit metadata, metrics, OTel spans, Sentry events, thrown errors, or committed spike/eval artifacts.
- **Performance:** 50 docs × 20 cols virtualized grid scrolls smoothly without frame drops; `ai-batch` queue concurrency is bounded per org so interactive Chat p95 latency is unaffected; `review:{id}` SSE respects F12's bounded admission semaphore.
- **Accessibility:** WCAG 2.2 AA across light & dark themes, desktop & mobile; keyboard grid navigation, accessible cell-drawer focus management, non-color status cues (`pending`/`running`/`done`/`error`/`stale`), axe checks green.

## Research first

Before brainstorming and before each plan task, verify official docs for exact pinned versions:

- TanStack Table (`9.3.1`): https://tanstack.com/table/latest/docs/introduction
- TanStack Virtual (`3.14.33`): https://tanstack.com/virtual/latest/docs/introduction
- ExcelJS (`4.4.0`): https://github.com/exceljs/exceljs#readme
- AI SDK 7 structured output (`generateText` / `Output.object` with Zod 4): https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data
- BullMQ 6 job priorities, rate/concurrency limits, and cancellation: https://docs.bullmq.io/
- Existing Lexon seams: `backend/src/modules/chat/` (run profiles, context providers, SSE `RunEventsService` semaphore), `backend/src/modules/knowledge/` (F8 retrieval & citation verification), `backend/src/modules/lifecycle/` (F18 deletion convergence).

## Skills to use

- Process: `brainstorming`, `writing-plans`, `test-driven-development`, `subagent-driven-development`, `systematic-debugging`, `verification-before-completion`.
- Vendor/stack: `ai-sdk`, `assistant-ui`, `shadcn`, `valkey`, `vitest`, `playwright-cli`, `pnpm`.

## Acceptance criteria

- [ ] **STOP (a):** Spike S4 (50 docs × 20 cols grid virtualization, `ai-batch` scheduling without starving Chat, cost-estimate accuracy) evidence committed under `docs/references/F13-s4-spike/`, plus design spec and implementation plan adjudicated.
- [ ] **STOP (b):** Prototype **r31** covering desktop/mobile × light/dark states (review list, populated 50×20 grid with mixed cell states, cell detail & citation drawer, manual-edit/stale confirmation, tabular chat side panel, share dialog, XLSX export state) visually adjudicated before product frontend UI.
- [ ] **STOP (c):** Backend contracts, migrations strictly in `0180–0199` with forced RLS, one-call-per-document batching + splitting, F8 citation verification, `review:{id}` SSE streaming, `tabular_chat` run profile + context provider (byte-exact 16,384 inactive envelope), `document-worker`-only ExcelJS export with static boundary guard & formula-injection tests, F17 usage/quota/audit proofs, F18 zero-orphan deletion proofs (review/document/matter/account/org + Legal Hold), negative cross-tenant/cross-project/viewer/ethical-wall tests, and deterministic + prompt-injection evals green on exact-head CI.
- [ ] **STOP (d):** Real-browser E2E (create → run → live stream → citation jump → edit column stale → re-run preserving manual edit → tabular chat → share → XLSX export download), WCAG 2.2 AA axe proof, and Linux visual capture packet adjudicated at the pixel level (zero baseline promotion before adjudication).
- [ ] **STOP (e):** Baselines promoted via `scripts/visual-promote-pending.mjs`, final exact-head CI matrix green, zero behind `main`, merge authorization granted.

## References

- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§3, §7, §9 P5 Spike S4, §10 ExcelJS)
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§3.1, §3.2, §3.6, §4.1, §4.3, §4.5, §4.7, §5.3, §6, §7)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md`

## Open questions

None blocking — scope, migration block (`0180–0199`), prototype revision (`r31`), aged dependency pins, and architecture seams are settled above. Any library surprise discovered during Spike S4 must be escalated at STOP (a) rather than worked around silently.
