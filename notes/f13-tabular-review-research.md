# F13 — Tabular Review clean-room research notes

Date: 2026-12-16
Sources:
- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§3, §7, §9 P5 Spike S4, §10 ExcelJS risk mitigations)
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§3.1, §3.6, §4.1, §4.3, §4.5, §4.7, §5.3, §6, §7)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md`
- Reference behavioral inventory (`open-legal-products/mike`, studied in scratchpad and discarded; zero code/identifiers/SQL/prompts copied)
- npm registry metadata (checked 2026-12-16)

## Locked technology & aged dependency pins

1. **Grid UI (`frontend/`):**
   - `@tanstack/react-table`: `9.3.1` (published `2026-10-12`, ≥7 days old, `peerDependencies: { react: ">=18" }`).
   - `@tanstack/react-virtual`: `3.14.33` (published `2026-12-09`, ≥7 days old on `2026-12-16`; `3.14.34`/`3.15.0`/`3.15.1` are <7 days old and must NOT be selected; `peerDependencies` includes `react: "^19.0.0"`).
   - Styled using Lexon's shadcn/Base UI data-table primitives and LEX-DS-001 tokens.
2. **XLSX Export (`backend/`, `document-worker` ONLY):**
   - `exceljs`: `4.4.0` (published `2023-10-19`, explicitly locked in LEX-TS-001 §7 & §10 as the only XLSX library).
   - **Mandatory §10 security mitigations:**
     - Runs **only** in the `document-worker` entrypoint (no internet egress, no model client).
     - Enforced by ESLint/boundary rules (no `exceljs` imports in `api`, `ai-worker`, `dispatcher`, `frontend`, or `shared`).
     - Bounded workbook/row/cell size and compression/uncompressed-size guards; formula-injection neutralization (prefix leading `=`, `+`, `-`, `@`, tab/CR with `'` when writing untrusted cell text to XLSX).
3. **Migration block & prototype coordination:**
   - `main` currently ends at `0146` (F12); active Track A F14 owns `0160–0179` (`0160–0172` used) and prototype **r30**.
   - **F13 owns migration block `0180–0199`** and **prototype revision r31** — zero collision with `main` or F14.

## Behavioral capabilities synthesized (clean-room)

1. **Review lifecycle & scoping:**
   - Reviews exist in either a **Matter** (inheriting Matter role & ethical wall) or **Personal/Standalone** scope (owner + explicit within-org sharing using the F6/F10/F21 sharing pattern: viewer vs editor).
   - Review holds title, description, optional prompt/template origin (including F10 tabular-review workflow presets where applicable), ordered **columns**, and ordered **rows** (pinned to specific accessible `document_version_id`s).
   - Creating a review from a prompt (optional AI-assisted column suggestion) or manually adding/reordering/editing/deleting columns and adding/removing documents.
2. **Column definitions & output schemas:**
   - Each column defines a label, extraction question/instruction, and typed output format:
     - `text` (short/long prose summary)
     - `yes_no` (boolean + brief rationale)
     - `date` (ISO date or not found)
     - `number` / `currency` (numeric value + unit/currency)
     - `single_select` / `multi_select` (bounded option list)
   - Every cell returns structured output validated by Zod: typed value, concise summary/reasoning, status (`pending` | `running` | `done` | `error` | `stale`), verified per-cell citations (same F8 server-side verification pipeline), run/model/token metadata, and optional manual user edit flag.
3. **Batch execution, batching unit & Spike S4 (50 docs × 20 cols):**
   - **Default unit of work (LEX-ARC-001 §4.5):** one AI call per document row requesting all target columns in a combined Zod-validated structured-output schema (`50 docs × 20 cols ≈ 50 calls`, not `1,000`).
   - Automatic splitting when column count/schema size exceeds configured threshold, a column specifies a different model, or document exceeds full-context token budget (falls back to F8 retrieval path).
   - **Stable prompt prefix** (instructions → delimited untrusted document → column questions) for provider prompt caching, with cached tokens recorded in `usage_events`.
   - **Retry & staleness granularity:** editing a column question or updating a document version marks only affected cells `stale`; re-running processes only `pending`/`error`/`stale` cells without overwriting `done` cells or manually edited cells (unless explicitly confirmed by the user).
   - **Scheduling & cost estimate:** `ai-batch` BullMQ queue in `ai-worker`, lower priority than interactive Chat, per-organization concurrency cap, F17 quota admission + full usage metering, and pre-run cost/call estimate shown before starting.
   - **Cancel:** user can cancel an in-progress review run; active jobs abort via `AbortSignal`, unstarted cells return cleanly to `pending`/`cancelled`.
4. **Live grid streaming & citations:**
   - Cell state transitions stream live over SSE (`review:{id}` Valkey stream with `Last-Event-ID` replay + snapshot recovery, matching F4/F12 SSE admission discipline).
   - Clicking a cell opens a detail drawer showing full value, reasoning, verified source citations (clicking opens the F7/F8 source document viewer at the cited page/chunk), and manual edit/override controls.
5. **Chat over a Tabular Review:**
   - Embedded side-panel chat anchored to the review, powered by the single F3 AI Run Engine via a registered **`tabular_chat` run profile + context provider** (never engine branches!).
   - Injects bounded, untrusted-fenced table summary/cell values + supports F8 document retrieval/citations; respects inactive 16,384-token envelope on non-tabular chats (zero bytes added when `tabular.read` is inactive).
6. **Async XLSX export:**
   - User requests XLSX export → API enqueues job to `document-worker` → `exceljs 4.4.0` generates workbook (Summary sheet + Matrix sheet with values & citation references, formula-injection safe) → encrypted in SeaweedFS with org DEK → short-lived authenticated download (15-min expiry, download hygiene headers, F17 audit event).
7. **Security, privacy (K1), F17 audit & F18 lifecycle:**
   - Org-composite PK/FKs + `ENABLE` & `FORCE ROW LEVEL SECURITY` on all review/column/row/cell/export tables.
   - Viewer/shared-read-only users get read-only grid/export and 403 on mutations; cross-tenant/ethical-wall denied users get uniform 404/403.
   - Zero K1 content (document text, cell answers, questions) in logs, audit metadata, Sentry, OTel, metrics, or thrown errors.
   - Full F18 deletion-lane convergence (review/matter/document/account/org deletion + Legal Hold respect) with zero-orphan proofs for DB rows, Valkey stream keys, and encrypted export objects.
