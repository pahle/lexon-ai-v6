# V3 — Tabular review parity

| Field | Value |
|---|---|
| Status | Ready for implementation planning |
| Primary evidence | M3-001..062; K3-01..27; r4 frontend tabular defects; r5 backend tabular defects |
| Depends on | F13 tabular review on `main`; sweep S1 merged before implementation; C1 document extraction/citation substrate; V2 document/folder/multi-format infrastructure where already available |
| Visual authority | `frontend/DESIGN.md` on `origin/impeccable-context` until merged, then `main`; LEX-DS-001 §§5.7, 5.9 |

## Goal

A lawyer can create a matter-bound or standalone tabular review in one guided flow, choose an allowed model and an Indonesian contract-review template, add documents or folder groups, run citation-backed extraction with a truthful cost envelope, inspect every answer beside its source, correct and protect results, discuss the whole table or a selected range in persistent threads, share the review safely, and export an evidence-backed workbook. The result must feel like one Lexon workspace rather than a bolted-on spreadsheet, and must pass a side-by-side behavioral comparison with the reference product.

## Users and permissions

| Actor | Can | Must never |
|---|---|---|
| Review owner | Create, configure, run/cancel, edit structure and cells, manage direct shares on standalone reviews, delete, export, use all chat threads | Exceed matter/organization/document access or ignore ethical walls/legal holds |
| Review editor | Configure, run/cancel, edit structure and cells, add documents, export, chat | Manage shares unless also owner; access hidden matter documents |
| Review viewer | Read the grid, evidence, export result, and chat history | Send chat, mutate, run, export a new workbook, or infer hidden rows/documents |
| Matter editor/owner | Create and use reviews attached to that matter | Grant access beyond the matter through a tabular review |
| Member of another organization | Nothing | Read or infer tenant content, including through export/download URLs |

## Process for this slice

1. **Behavior first.** No prototype revision. Implement behind small vertical slices; pixel baselines are regression-only.
2. **S1 is the baseline.** Do not reimplement what sweep S1 already fixed: roving keyboard grid, shared dialogs/primitives, truthful list loading, semantic status colors, stream reconnect/error display, cell-completion refresh, export status handling, creation validation, and mobile cell drawer. Preserve and regression-test those behaviors.
3. **Impeccable passes required:** craft-floor, polish, harden, and clarify. Apply `frontend/DESIGN.md`: Inter for interface text, EB Garamond only for restrained display headings, semantic success/warning/error tokens, no seal-red decoration, no hard-coded emerald/amber palette values.
4. **Golden path is blocking.** The product owner runs the scripts below side by side in Lexon and the reference product and records yes/no parity verdicts.
5. **TDD and smallest useful tests.** Unit tests for contracts/planners/formatters, route tests for authorization and idempotency, component tests for state truthfulness, and browser tests only for cross-pane navigation and keyboard operation.

## Baseline to reuse

- Reviews list: data-views kit `DataListPage`, `DataToolbar`, `DataTable`, `DataTableCard`, `DataStates`, `FacetFilter`, `PagedFooter`, `RowMenu`, `StatusBadge`, `IdentityCell`, and URL-backed `useDataViewParams`.
- Forms/dialogs: shadcn/Base UI `Dialog`, `Sheet`, `Select`, `Combobox` where present, `Input`, `Textarea`, `Field`, `FieldDescription`, `FieldError`, `Button`, `DropdownMenu`; shared `ConfirmDialog`; failure surfaces `ListFailure` and page states.
- Documents: existing upload dialog/upload-session machinery, matter/library document pickers, `PdfViewer`, and the document viewers introduced or generalized by V2. Do not fork upload or viewer implementations.
- Chat: existing assistant-ui runtime/thread components, Lexon chat composer, citation/activity presentation, error classification, and the shared model-allowlist picker when V1 lands it; otherwise implement the same allowlist contract locally with `Select`.
- Backend: existing tabular access service, run fencing, estimate versioning, SSE invalidation, audit events, usage reservation/settlement, lifecycle/legal-hold integration, and ExcelJS-in-worker confinement.

## In scope — behaviors

### Creation, access, templates, and structure

1. **Guided creation.** “New tabular review” opens a three-step modal — Details, Access, Documents — with visible step breadcrumbs, Back, Skip where meaningful, keyboard-safe validation, and no loss of entered state while moving between steps. Details requires a non-empty review name before continuing. (M3-001)
2. **Review location and truthful ownership.** Details offers Standalone or a searchable Matter picker. Matter selection is required before continuing and is immutable after creation. Standalone reviews are private to their creator in the active organization until shared; matter reviews inherit matter access. The reviews list uses unambiguous tabs/counts such as All, Mine, Shared with me, and Matter rather than hiding ownership semantics. (M3-002, M3-054, K3-11)
3. **Model choice at creation.** Details requires one model from the organization allowlist. The control explains cost/speed in neutral terms, never exposes provider keys, and uses the program-wide no-BYOK decision. The chosen model is stored on the review and shown in the header/details. (M3-003, M3-046)
4. **Model change after creation.** Owners/editors may change the review model when no run is active. The action is optimistic only after validation, rolls back with a retryable inline error on failure, explains that future cells use the new model while completed cells do not silently change, and marks newly incompatible queued/pending work stale rather than mixing generations. (M3-029, M3-046)
5. **Template choice at creation.** Details offers “Blank matrix” plus built-in and accessible organization tabular templates. Loading failure is a retryable error, never an empty library. Selecting a template previews its columns and formats before use. (M3-004, M3-005)
6. **Curated Indonesian contract presets.** Ship an editable built-in “Ringkasan kontrak Indonesia” template whose columns are written for Indonesian practice and bilingual documents. Include, at minimum: parties and entity form; effective date; term; governing law; language precedence; payment amount/currency; termination rights; indemnity; liability cap; confidentiality; assignment; force majeure; dispute forum; stamping/formality; and red flags for regulated entities. Templates may be duplicated/customized through the Skills surface, but V3 only consumes them. (M3-011)
7. **Apply a template after creation.** An owner/editor can apply a template to an existing review. The dialog states whether columns will be added, replaced, or merged; warns exactly which cells/manual edits would be cleared; requires explicit confirmation for destructive replacement; and reports full success, partial application with retry, or no-op refresh honestly. (M3-038)
8. **Access step in creation.** Access shows the creator/owner, inherited matter access when matter-bound, and direct viewer/editor grants for standalone reviews. Users can search active-organization members, add several grants, skip the step, and see role consequences in plain language. Matter reviews do not use direct grants to bypass matter membership. (M3-006, M3-054)
9. **Idempotent multi-stage creation.** The create action uses a server idempotency key/setup transaction. If review creation succeeds but template application, access grants, or row creation partially fails, the dialog stays open, states exactly what succeeded and failed, disables only the inconsistent inputs, and retry continues the same review rather than duplicating it. Closing the dialog leaves a visible draft review, not a hidden orphan. (M3-007)
10. **Document selection and upload in creation.** Documents step offers saved matter/library documents through a multi-select directory picker and an Upload action reusing the standard upload dialog. New uploads go to the selected matter folder or the user’s Library root according to existing document rules; only successfully indexed versions become rows. Upload/indexing failure is per-file and retryable without losing other selections. (M3-008)
11. **Folder-as-row grouping.** Details offers “one row per document” or “group documents in the same folder as one review row.” A folder row has the folder label, member count, and an ordered snapshot of source document versions; rows at folder roots remain individual. Lawyers can inspect members and add/remove members explicitly. Grouping is especially intended for a contract with amendments, annexes, schedules, and bilingual counterparts. (M3-009)
12. **Batch column drafting.** Add column supports drafting several columns in one dialog, collapsing/expanding each draft, validating all before submit, and adding them in one ordered batch. Individual rows show their own generation/save state rather than one global spinner. (M3-010)
13. **AI-assisted question drafting.** Each column label can generate a draft extraction question in the review language/context. Generation is per-column, cancellable/retryable, clearly marked as a draft, and never overwrites a manually edited question without confirmation. The feature uses the review’s allowed model and is auditable as an AI action. (M3-012)
14. **Column formats and validation.** Supported output types include free text, bulleted list, number, percentage, monetary amount with ISO currency, currency-only, yes/no, date, free-form tags, single select, and multi select. Select types expose a keyboard-friendly options editor. Invalid or missing questions/options produce field-level errors; output types render correctly in grid, drawer, chat context, and export. (M3-013, M3-015; preserve r4#29 fix)
15. **Structure editing inside the review.** Owners/editors can reorder rows and columns with drag handles and keyboard-accessible menu actions, delete rows/columns after a consequence-specific confirmation, and undo nothing silently. Deleting a row/column removes dependent cells only after explaining count and manual-edit impact. APIs remain version-fenced. (M3-040)
16. **Upload into an existing review.** Add documents supports both indexed documents and new uploads/folders. Partial upload/indexing results remain visible; retry affects only files that never landed. Adding an already-present document version is idempotent and explained rather than duplicated. (M3-039)

### Grid, cell lifecycle, and evidence

17. **Fast truthful grid.** Preserve S1’s virtualized ARIA grid and roving keyboard operation: arrows move focus, Enter/F2 opens detail, Shift+F2 edits the column, Page/Home/End work, and a keyboard hint is visible once. Add grid-level row search plus sorting/filtering by row label, cell status, verification state, risk flag, manual-edit state, and normalized cell values where the type permits. Filter/sort state is explicit, clearable, and reflected in visible counts. (M3-027, M3-028, M3-041, M3-042)
18. **Cell lifecycle completeness.** Every cell exposes pending/running/done/error/stale/cancelled, manual-edit provenance, typed answer, concise reasoning when present, citations, verification aggregate, and a none/grey/green/yellow/red risk or severity flag where the model is confident. Color is never the only signal; icon and text accompany it. (M3-018, M3-020)
19. **Cell interaction is permission-aware.** Viewers can inspect evidence but see disabled or absent mutation controls with a specific reason. Editors see document/structure/run permission distinctions. Denied server actions return stable permission codes that the UI translates into actionable copy. Hidden or inaccessible source documents are counted as “not visible to you” without leaking title/metadata. (M3-025, M3-026)
20. **Cell detail and citation locations.** The detail surface shows answer, reasoning, risk flag, reviewer correction/note, citations, verification state, extraction/model/run provenance, and source-member identity. Citation anchors support document identity, page, paragraph/chunk, exact quote/excerpt, spreadsheet worksheet, and spreadsheet A1 cell/range when available. (M3-020, M3-021)
21. **Evidence opens beside the grid.** Clicking a citation opens a resizable evidence pane inside the review, beside or below the cell detail depending on viewport, and navigates the source to the exact page/quote or sheet/cell. Clicking the same citation again toggles its highlight. Repeated citations can be stepped through without losing grid position; the pane remains open until explicitly closed. (M3-022, M3-024)
22. **Multi-format evidence viewer.** The pane uses the shared document-viewer family for PDF, DOCX, spreadsheets, and presentations. If V2 has not yet landed a format, the pane shows an honest “preview unavailable” state while still showing extracted location metadata; it must not silently fall back to page one. Spreadsheet citations select the correct worksheet and A1 cell/range. (M3-021, M3-023)
23. **Cancel and targeted regeneration.** Cancelling a run settles active cells as cancelled, emits one truthful terminal state, and leaves completed/manual cells untouched. A cell-level retry regenerates only that row/column, patches only that cell in the UI, and preserves manual corrections unless the user explicitly chose overwrite in the rerun flow. (M3-033, M3-034, M3-035, M3-036)
24. **Staleness and concurrency correctness.** Editing a column question/options marks only affected cells stale; copy explains the consequence before save. Run generation fencing, estimate-version binding, conditional updates, and expected-version writes prevent two tabs/collaborators from overwriting each other. When the UI detects a newer review/run generation it offers explicit reload rather than silently mixing states. (M3-030, M3-037)
25. **Live stream truthfulness.** Preserve S1’s reconnect banner and malformed-event resilience. A completed cell must display its extracted value and citations promptly—either the event carries enough data or the client performs a version-fenced cell fetch with fallback invalidation. A finished run can never show all-zero/empty answers when completed values exist. (M3-062; r4#25/#27/#28 regression)
26. **Failure specificity.** Extraction errors are classified into safe stable codes such as model unavailable, context too large, retrieval failed, output invalid, cancelled, or provider failure. The grid shows concise user-safe wording; detail shows retry guidance and correlation-safe technical classification without raw provider/secrets/content. Empty successful answers are visually distinct from failed extraction. (M3-062, K3-25)

### Extraction quality, cost, and defects

27. **Review-level model governance.** Extraction resolves the review model through the same organization allowlist/policy used by chat. Hidden per-column overrides are removed or exposed deliberately in column editing; no hard-coded provider or default model remains. Estimates, actual usage, audit metadata, and cost settlement all use the effective model for each batch. (M3-003, M3-046)
28. **Large-document retrieval planner.** For documents too large for full context, extraction builds a document-aware plan: document outline/metadata; always-on parties/definitions/references/execution/formality regions when detectable; per-column semantic and lexical retrieval; cross-reference expansion; dedupe by chunk identity; and a token budget allocated across all columns rather than insertion-order starvation. If evidence is insufficient, the answer may say so instead of guessing. (M3-047)
29. **Defect fix — recall-hostile retrieval.** Replace OR-any-term retrieval and insertion-order dedupe with bounded per-column multi-query retrieval, deterministic ranking, and cross-column budget allocation. Regression tests include definitions used later, party grids, execution blocks, annex cross-references, and bilingual synonyms. (r5#24, M3-047)
30. **Efficient batching and cost transparency.** Extraction keeps one-call-per-row batching where columns fit, reuses retrieval/context across columns in the same batch, parallelizes rows within configured worker limits, estimates calls/tokens/USD before run, binds start to estimate version, and shows actual usage after completion. Cost dialog copy states what is included and what is uncertain. (M3-044, M3-045)
31. **Defect fix — extraction fan-out and polling.** Remove per-column redundant searches where context is reusable, verify citations in batched/database-efficient operations outside long transactions, and replace the worker’s 100 ms cancellation polling loop with event/generation fencing plus coarse heartbeat checks. Add throughput and cancellation-latency tests. (r5#25)
32. **Citation verification and OCR confidence.** Preserve server-side citation verification against indexed anchors and expose verified, low-confidence OCR, unverified, and not-applicable states consistently in cell, aggregate, drawer, chat context, and export. Verification must inspect enough neighboring context to avoid false negatives on anchors crossing chunk boundaries. (M3-048, M3-049)
33. **Extraction output normalization.** Model output is validated against each column’s output type, normalized to canonical typed values, and rejected/repaired through a bounded retry when invalid. Indonesian currency formats such as “Rp 1,5 miliar”, percentages, dates, bullets, yes/no, tags, and select options have dedicated parser tests. Formatting for display uses locale-aware Indonesian conventions while preserving canonical values. (M3-013)
34. **Document pipeline dependency surfaced honestly.** Tabular extraction consumes the corrected C1 extraction/citation substrate. Until C1’s DOCX-table and citation-anchor fixes merge, V3 tests must expose the missing content rather than hiding it, and the feature cannot claim parity for DOCX table evidence. (M3-050 dependency)

### Export, sharing, and collaboration

35. **Evidence-backed XLSX export.** Export remains asynchronous and encrypted/expiring, but the workbook has at least Matrix, Evidence, and Overview sheets. Matrix preserves row labels, folder membership, column order, typed formatting, risk flags, manual-edit indicators, verification summaries, and concise error states. Evidence contains one row per citation with review row, column, excerpt, document/member, page/paragraph or sheet/cell, verification state, and source-version identity. Overview contains review metadata, model, template/version, run/export timestamps, row/column counts, cost/usage summary, and legal-hold/version disclaimer copy. (M3-051, M3-052)
36. **Export notes and safety.** Manual reviewer notes and error details are included in export. Existing formula-injection neutralization and row/column/text/byte limits remain mandatory; truncation is visibly marked in the workbook and completion card. Download remains audited and permission-checked. (M3-052, M3-053)
37. **Truthful export lifecycle.** Requesting export immediately creates a stable export card; queued/running/ready/failed/expired states survive stream timing and reload. Ready copy names the actual review/workbook, failure offers retry, and download links cannot be used after revocation or expiry. (r4#25/#26; K3-22/K3-23 regression)
38. **Creation-time and post-creation sharing.** Standalone review owners can grant/revoke viewer/editor roles at creation and later. Matter reviews derive access from the matter; changing matter membership takes effect without a separate share migration. Share-list loading failure is retryable, role copy uses one scope-badge system, and removed users receive uniform not-found behavior without content leakage. (M3-006, M3-054; r4#24 regression)
39. **Ethical walls, lifecycle, and legal hold.** Every row source, citation, export, chat context, and share check revalidates access server-side inside the tenant transaction. Legal-hold/lifecycle conflicts follow existing centralized behavior; deletion/export never bypasses ethical walls or holds. (M3-055)

### Chat over the table

40. **Multiple persistent review threads.** The chat panel has a thread list ordered by activity plus New thread. Threads persist per review, can be renamed and deleted by users with edit permission, and reopen server-side after reload. Empty thread state explains that questions can use the whole table or selected cells. (M3-056)
41. **Whole-table context with honest bounds.** The tabular-chat profile receives a deterministic, bounded matrix digest including row/column labels, typed values, statuses, manual-edit markers, verification/risk summaries, and omission/truncation counts. It must not silently drop trailing rows; when the table exceeds budget, the digest states the omission and the model is instructed not to infer missing cells. (M3-058 partial baseline)
42. **Selected cell-range context.** Users can select a rectangular or additive set of cells/rows/columns in the grid and attach it to the composer as a visible context chip. The server receives explicit row/column/cell IDs, revalidates access, and materializes only those values/citations in the run context. Removing selection before send removes the context. (M3-058)
43. **Grid-linked chat citations.** Assistant citations to table cells render as compact cell references. Clicking one scrolls/selects the cited grid cell and opens its detail; citations to source excerpts open the evidence pane at the exact source location. References to rows/columns/cells the user cannot access are omitted server-side, not merely hidden in the browser. (M3-059)
44. **Model and reasoning controls.** Each table-chat thread uses the review model by default but exposes the same allowed-model control and provider-supported reasoning-effort control as main chat. The effective selection is visible per thread/message where they differ, and invalid/unavailable choices fail closed with retryable copy. (M3-060)
45. **Chat resilience and permissions.** Streaming table chat preserves existing reload/resume/stop behavior, terminal-error normalization, and honest retry. Viewers can read persisted threads but cannot send; editors/owners can send. Context is refreshed at run start so stale selected-cell content is not silently used after a rerun. (M3-026, M3-061)

## Data and contracts

1. Extend `shared/src/tabular-review.ts` additively with: review `modelId`, `template` identity/version, `grouping`; row type/member document versions; typed output types and canonical values; risk flag; spreadsheet/member citation anchors; multi-thread bindings; selected-cell context; export evidence metadata. Stream/job/audit payloads remain ID/count/status/code-only for K1 privacy.
2. Creation accepts one idempotency key and returns a structured setup result: review ID plus per-step success/failure for template, grants, and rows. Repeating the key returns the same result. Ordinary create remains available for tests/simple clients.
3. Rows remain capped at the existing review limits unless the product owner raises them; folder members count toward a documented source cap. Large grids use virtualization regardless of cap.
4. Export download URLs are short-lived server-controlled routes, never public object URLs. Export artifacts expire and are access-revalidated on download.
5. New tables/columns require forced RLS/tenant predicates, lifecycle deletion coverage, audit events, and negative cross-tenant tests consistent with existing modules.

## Known bugs explicitly in scope

1. Retrieval recall and budget starvation — behavior 29. (r5#24)
2. Extraction fan-out, citation verification in long transactions, and 100 ms cancellation polling — behavior 31. (r5#25)
3. Citation verification missing neighboring chunks — covered by behavior 32. (r5#20)
4. Share-list load failure, export stream timing/file-name copy, empty completed cells, invisible stream failure, and missing question validation must remain fixed through regression tests rather than reimplemented. (r4#24–#29; S1)
5. Confidence/status presentation must be normalized centrally so the same extraction outcome cannot appear as success in the aggregate and empty/failure in the grid. (K3-25, M3-062)

DOCX table extraction, PDF order, OCR/chunk identity, and base citation anchors are extraction-pipeline fixes already assigned to C1; V3 integrates and tests their effect but does not re-own them.

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for V3. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb3-023 — useful empty reviews state.** Expected: the empty reviews title and description are distinct, accurate, and guide the next action. Acceptance: open `/reviews` with no reviews; the empty state does not repeat the same sentence and offers a clear creation path.
2. **bb3-024 — impossible runs are blocked.** Expected: Run review is disabled or blocked inline until at least one document and one column exist. Acceptance: create an empty review; the UI never offers a meaningful-looking `0 × 0` run and names both missing prerequisites.
3. **bb3-025 — prerequisite errors are explicit.** Expected: server-side validation rejects an impossible run with a structured reason, and the UI names the missing prerequisite. Acceptance: attempt the run by direct API or stale client; the response is a safe validation error and the dialog/page does not show only a vague failure.
4. **bb3-026 — human output-type labels.** Expected: Add column output types use polished user-facing labels such as Text, Yes/no, and Single select. Acceptance: inspect every option visually and in the accessibility tree; no raw lowercase enum-like key is exposed.
5. **bb3-027 — transient errors clear.** Expected: stale run errors clear after successful recovery, navigation, or unrelated successful actions according to the central error rule. Acceptance: trigger a run failure, then add a column or complete another successful action; the old error does not persist as current state.
6. **bb3-028 — no-indexed-documents path forward.** Expected: the document picker explains indexing and provides a direct upload/indexing path or navigation when no eligible indexed documents exist. Acceptance: open Add documents in that state; the user can proceed to upload/index without dead-ending.
7. **bb3-029 — honest empty export.** Expected: export is disabled for an empty review or requires explicit warning/confirmation that the workbook has no results. Acceptance: open a 0-row review and attempt Export XLSX; the product never silently claims a meaningful export is ready without the empty-result warning.
8. **bb3-030 — review-derived export filename.** Expected: export filenames and toast copy derive from the actual review name with safe sanitization. Acceptance: export `BB3 Contract Matrix`; the ready/download feedback names a file derived from that review, never a hard-coded example.
9. **bb3-031 — modal Add documents behavior.** Expected: the Add documents dialog traps scope appropriately, inerting background controls and closing through the documented Escape path. Acceptance: with the dialog open, background Export is not clickable/focusable and Escape closes only the dialog or follows its visible confirmation rule.
10. **bb3-039 — readable mobile review status.** Expected: mobile status text wraps or abbreviates without losing the pending-count meaning. Acceptance: at 390×844, the full ready/pending state is available visually and to screen readers without clipping.
11. **bb3-040 — usable mobile horizontal grid.** Expected: narrow review grids provide a clear horizontal-scroll affordance and sensible column sizing. Acceptance: at 390×844, a review with one or more columns can be scrolled horizontally by touch and keyboard, with the pinned document column not consuming the entire viewport.

### Regression checks from merged hotfixes

No H1/H2 hotfix item is assigned to V3. The slice gate re-checks the open behaviors above and the existing S1/r4 regression list rather than inventing additional hotfix ownership.

## User flows and edge cases

1. **Empty review:** after creation the grid shows an intentional empty state with primary actions Add documents and Add column, not a broken zero-progress bar.
2. **No indexed documents:** picker explains indexing requirement and offers Upload; upload completion refreshes options without losing selections.
3. **Template load/apply failure:** retry preserves all wizard state; partially applied columns are identified by name.
4. **Large document:** full-context or retrieval mode is reflected in estimate/provenance; missing evidence produces “not found in visible sources,” not a fabricated answer.
5. **Hidden documents:** row/member count distinguishes visible sources from inaccessible ones without titles or excerpts.
6. **Run in progress in another tab:** the second tab sees active state, cannot start a duplicate run, and can cancel only with permission.
7. **Viewer:** grid/evidence/chat history are readable; composer and mutation controls are disabled or absent with role-specific explanation.
8. **Mobile/narrow width:** grid remains horizontally scrollable; cell detail uses the S1 sheet pattern; evidence pane stacks below detail and remains operable by touch and keyboard.

## Non-functional requirements

1. Forced multi-tenancy: negative tests for cross-organization review, row, cell, citation, chat, share, export, and download access.
2. K1 privacy: no labels/questions/values/excerpts/notes in audit, telemetry, stream envelopes, logs, or error breadcrumbs beyond authorized API payloads.
3. Performance: opening a 50×20 review remains interactive; streaming one cell must not re-render the whole grid; extraction worker cancellation latency is bounded and tested; export generation never blocks the web request path.
4. Accessibility: WCAG-minded focus order, visible focus, roving grid keyboard operation, status text not color-only, accessible names on icon buttons, and regression checks from S1 remain enabled.
5. Reliability: reloads reconcile server truth; SSE is notification only; failed background work never depends on an open browser.

## Out of scope / owned elsewhere

1. **C1 — extraction substrate:** DOCX table walking, PDF reading order, OCR confidence/chunk identity, and citation-anchor substrate repair (including the pipeline cause of M3-050).
2. **V2 — document system:** folder tree semantics, matter/library upload policy, and base multi-format document viewers. V3 consumes/reuses them and owns only the tabular evidence-pane integration.
3. **V4 — skills/workflows beyond consumption:** custom skill/template management, broader workflow actions, playbook execution, and rows M3-084..126.
4. **V7/V8:** playbook matrix rows M3-063..083 and external legal-source rows.
5. No public/external sharing, no BYOK, no email delivery of exports, no real-time multiuser presence/editing in this slice.

## Deferred polish

- M3-014 column tag taxonomy/filtering beyond free-form tag output.
- M3-016/M3-017 density/render-isolation tuning beyond preserving current virtualization.
- M3-019 inline cell expansion in addition to the detail drawer.
- M3-031/M3-032 incremental resume/dropped-stream refinements beyond existing server-job architecture.
- M3-043 richer progress analytics.
- M3-057 collaborative presence/visibility.

## Golden-path scripts

Run each script in both products with the same documents. Record **yes/no** and notes for behavior, not cosmetics.

1. **Guided Indonesian contract matrix**
   1. Prepare indexed PDFs named `Perjanjian Distribusi - PT Sinar Nusantara.pdf` and `Distributor Agreement - PT Aurora Sentosa.pdf`.
   2. Open New tabular review. Step 1 enter `Review Kontrak Distribusi Q1`; choose any allowed model; choose the Indonesian contract-review template; choose Standalone; choose one row per document; continue.
   3. On Access add one organization member as Viewer; continue.
   4. On Documents select both PDFs; create.
   5. Expected: review opens with two rows, template columns already present, selected model/template visible, member grant visible, and no duplicate review after retrying a failed create.
2. **Matter, folder rows, and bilingual annexes**
   1. In matter `Transaksi PT Sinar`, create/upload folder `Akta dan Lampiran` containing `Akta Pendirian.pdf`, `Amd 1 - Perjanjian Distribusi.pdf`, and `Lampiran Harga.xlsx`; also select one standalone PDF outside the folder.
   2. Create review `Review Folder Transaksi` in that matter, choose “group documents in the same folder”, choose the Indonesian template, skip direct grants.
   3. Expected: folder becomes one row labelled `Akta dan Lampiran` with three members; the outside PDF is a separate row; matter access is shown as inherited; no direct-share control implies access beyond the matter.
3. **Costed extraction and live completion**
   1. In `Review Kontrak Distribusi Q1`, click Run review.
   2. Expected before start: row/column/call counts, token range, USD range, and overwrite/manual-edit choice. Start the run.
   3. Reload while running. Expected: run resumes visually from server state; no duplicate run can start; cells move pending/running/done and display extracted values immediately on completion; a terminal summary distinguishes done/error/cancelled.
4. **Evidence navigation across formats**
   1. Open the cell at row `Perjanjian Distribusi - PT Sinar Nusantara`, column `Hak Mengakhiri`.
   2. Click its first citation. Expected: evidence opens beside the grid at the exact page/quote; citation state is text plus icon.
   3. In the folder-row review open a citation derived from `Lampiran Harga.xlsx`. Expected: the spreadsheet viewer selects the correct worksheet and cell/range, never a generic first page.
   4. Resize the evidence pane, click another citation, then close it. Expected: grid scroll/selection and cell context are preserved.
5. **Correction, staleness, and export evidence**
   1. Manually correct the `Hukum yang Berlaku` cell to `Indonesia` with note `Dikoreksi berdasarkan klausul hukum yang berlaku`.
   2. Edit another column’s question. Expected: only that column’s cells become stale and the warning is explicit.
   3. Re-run stale/failed while choosing preserve manual edits. Expected: the corrected cell remains marked manual and unchanged.
   4. Export XLSX. Expected: status card survives reload, ready copy uses `Review Kontrak Distribusi Q1`, and workbook contains Matrix, Evidence, and Overview sheets with citations, verification state, manual note, model/template metadata, and no formula execution.
6. **Selected-range chat and linked citations**
   1. Select the rows for both distribution agreements and the columns `Hukum yang Berlaku`, `Hak Mengakhiri`, and `Ganti Rugi`.
   2. Open Chat → New thread named `Perbandingan risiko distribusi`; attach the selected range.
   3. Ask: `Bandingkan hak mengakhiri dan ganti rugi dalam bahasa Indonesia. Mana yang lebih berisiko bagi PT Sinar?`
   4. Expected: answer compares only attached cells or states missing evidence; table-cell citations scroll/select the referenced cells; source citations open the evidence pane.
   5. Create a second thread, rename it, reload, and reopen both. Expected: both persist in activity order; viewer users can read but not send.
7. **Sharing and revocation**
   1. As owner, share standalone `Review Kontrak Distribusi Q1` with a second member as Viewer.
   2. As that member open it. Expected: grid, evidence, export history/chat history are readable; Run, edit, share, and composer are unavailable with clear role copy.
   3. Revoke access as owner. Expected: direct URL becomes a uniform not-found state, lists omit the review, existing export/download URLs no longer authorize access, and no row/document titles leak.

## Implementation tracks

The lead may refine boundaries, but keep ownership disjoint. First split the current backend service into topic files so tracks do not share the same large file.

1. **Extraction, retrieval, cost, export backend** — `backend/src/modules/tabular-review/*extract*`, estimator/worker/run files, `backend/src/modules/export/`, extraction evals/tests, and core `shared/src/tabular-review.ts` contract evolution.
2. **Creation, templates, access backend + frontend** — creation wizard, document picker/upload integration, template consumption, share/scope UX, setup/idempotency endpoints, and creation/access tests.
3. **Grid, list, structure, evidence frontend** — reviews list, virtualized grid interactions, row/column structure controls, cell detail, evidence pane, viewer adapters, responsive/accessibility tests.
4. **Table chat full stack** — multi-thread persistence/APIs, selected-cell context provider, grid-linked citation rendering, model/reasoning controls, chat panel/thread-list UI, chat tests.
5. **Contracts/design integrator (lead-owned thin track)** — migration ordering, shared schema conflicts, DESIGN.md token application, impeccable passes, and final side-by-side defect triage. This track owns no feature surface except integration fixes.

## Research first

Before brainstorming/planning, read current official docs at the pinned versions for: AI SDK structured output/streaming/provider configuration, assistant-ui thread/multi-thread runtime and composer attachments, TanStack Query/Virtual patterns already in use, ExcelJS workbook features, React/Next.js version-specific APIs, Zod 4 discriminated unions, and the repository’s existing document-viewer/upload implementations. Record source, version, date, and decision in Research notes. Use the `ai-sdk`, `assistant-ui`/`runtime`, `shadcn`, `vitest`, and `test-driven-development` agent skills where applicable; specs override skill advice.

## Acceptance criteria

1. Every numbered behavior above is implemented or explicitly waived by the product owner in writing.
2. Backend unit/integration tests cover creation idempotency, folder rows, permissions, template application, model governance, retrieval budget allocation, manual-edit protection, export content/safety, chat range access, revocation, and cross-tenant negatives.
3. Frontend tests cover wizard state/partial failure, formats/options validation, grid keyboard and filtering, evidence navigation, permission-aware controls, export lifecycle, thread persistence, and citation-to-grid navigation.
4. Extraction evals include Indonesian bilingual contracts, DOCX tables once C1 lands, annex cross-references, party grids, execution/formality blocks, scanned low-confidence OCR, and currency/date normalization.
5. Accessibility checks from S1 plus new evidence-pane/chat/filter tests pass.
6. The product owner runs all seven golden-path scripts side by side and records a yes/no verdict for each step. Any “no” is either fixed before merge or explicitly accepted as a documented divergence.
7. No reference identifiers, file paths, schema, prompts, or UI strings appear in the implementation.

## Spec changes required

1. **LEX-ARC-001 §4.5:** rows are no longer only single document versions; add folder/group rows as ordered source-version sets. Define template/model fields on reviews, multi-thread table-chat bindings, risk flags, expanded typed outputs, and citation anchors for member document/spreadsheet sheet/cell.
2. **LEX-ARC-001 §4.5/§4.7:** specify the large-document extraction planner and retrieval budget as a run-profile/context-provider concern, not feature branches inside the engine.
3. **F21/Skills architecture:** define how a skill can carry a versioned, validated tabular-template payload, or explicitly establish tabular templates as a separate typed resource linked to skills. Do not overload free-text skill metadata with opaque JSON.
4. **LEX-DS-001 §5.9:** add the in-review evidence pane, grid filtering/selection, multi-thread chat panel, creation wizard, and export-evidence workbook presentation to the approved tabular pattern; keep the section behavioral rather than pixel-prescriptive.
5. Reaffirm in the same spec edit that model selection uses the organization allowlist only; no BYOK or provider-key exposure is introduced by tabular review.

## Decisions settled for this slice

1. Matter reviews inherit matter access; direct shares apply to standalone reviews. A review never becomes a backdoor around matter membership.
2. Folder rows snapshot their source membership for legal repeatability; membership changes are explicit user actions, not silent folder drift.
3. Manual edits are authoritative reviewer work product and are never overwritten by default.
4. Extraction remains server-side background work; SSE is notification, not correctness.
5. Export is evidence-backed by default; there is no separate “include citations” advanced option.

## Open questions

1. Should organization admins be able to mandate a smaller tabular-review model subset than the general chat allowlist?
2. What maximum number of source documents should one folder row support before requiring explicit confirmation?
3. Should exported evidence rows include deep links back into Lexon, given links may be inaccessible outside the workspace and artifacts expire?
