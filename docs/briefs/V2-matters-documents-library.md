# V2 — Matters, documents and Library parity

| Field | Value |
|---|---|
| **Depends on** | F6 (matters/access), F7/F7.1 (documents/pipeline/versions), F7.2 (Library/folders), F14 (DOCX editor), F18 hooks already on main, **C1** (composer attachment and Library upload), **C2/V1** (citation side panel) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1, §3.1–3.2, §4.2–4.3, §5.3, §6 |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md); revisions proposed below |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.5, §5.7–5.8, §6; `frontend/DESIGN.md` on `origin/impeccable-context` until merged |
| **Gate** | Behavior tests plus side-by-side golden-path verdict. No prototype revision; pixel baselines are regression-only. |

## Goal

A lawyer can treat a matter as the working file: organize its documents in folders, open several documents without losing the conversation, read PDFs/DOCX/spreadsheets/presentations in-app, inspect versions, upload replacement files safely, and reuse Library material in either direction. Reading and downloading are never hidden behind edit permission. Failures say what happened and how to recover. The same document substrate behaves consistently in Matters and Library, while C1/C2 own the assistant-facing composer and citation panel built on top of it.

## Users and permissions

| Who | Can | Cannot |
|---|---|---|
| **Matter owner** | Everything in the matter: read/open/download, upload, rename, move, delete any document/folder, manage versions, copy to Library, manage members | Bypass an organization restriction |
| **Matter editor** | Read/open/download everything; upload, rename, move, upload versions, retry processing, delete content they uploaded, delete folders whose contents they fully own | Delete another member's document; manage members or matter settings |
| **Matter viewer** | List, search, open, preview, download every visible document/version and watch matter chats read-only | Upload, mutate, copy into the matter, retry, or delete |
| **Organization owner/admin who is not a matter member** | Metadata-only administration already specified in F6 | Open/list/download matter documents |
| **Any member — personal Library** | Full control of their own Library, subject to workspace role rules | See another member's personal Library |
| **Any member — firm Library** | Open, download, copy, and reuse firm content | Manage firm content unless owner/admin |
| **Organization owner/admin — firm Library** | Full firm Library management | Read personal Libraries |

Two rules are absolute: read actions (open/download/preview) are independently available to viewers; every copy/move/mutation re-checks current source and target access at execution time.

## Process for this slice

1. The lead first freezes contract changes and the workspace route/state model, then writes the superpowers spec and plan. Contracts are implementation input, not optional UX detail.
2. Tracks implement in parallel after that freeze. The lead may rebalance ownership but must keep files disjoint.
3. C1/C2 integration is contractual: this slice supplies document open/preview/version/location facts and citation-anchor navigation; it does not reimplement the composer, retrieval, answer citations, or the citation side panel.
4. No prototype cycle. Use the existing design system, real browser checks, accessibility checks, and regression-only screenshots.
5. The clean-room rule applies throughout: behavior is specified in Lexon terms; no reference implementation material enters the repository.

## Decisions taken for this slice

1. **The matter is a workspace, not a scroll page.** Documents are primary. The matter route renders a persistent explorer, document work area, and matter chat rail; instructions, memory, members, and settings remain available without displacing the file record.
2. **Canonical document routes remain valid.** `/matters/[id]/documents/[documentId]` continues to work, but renders the workspace with that document selected, so existing citation links and bookmarks do not break.
3. **Copies are independent in both directions.** Library → matter remains a copy. Matter → personal/firm Library is also a copy, never a move. Every copy starts as version 1 of a new document and passes through the normal pipeline. This supersedes the F7.2 one-direction decision.
4. **Office formats are read-first.** XLS/XLSX/XLSM and PPT/PPTX become uploadable and readable. Canonical editing remains DOCX-only; spreadsheet and presentation editing are not implied.
5. **Bulk export is asynchronous.** A zip of many documents/folders is prepared in the background and the user is notified when it is ready, rather than blocking the browser request.
6. **Version inspection is non-mutating.** Opening or comparing an older version never changes the current version. Restore remains a separate explicit action.
7. **Private matter access remains explicit membership.** Organization-wide visibility and visibility overrides are governance work assigned to V6, not silently introduced here.

## In scope — behaviors

1. **Matters list truth.** The Matters list shows every matter the caller can open with name, matter number, practice area, owner/creator, caller role, chat count, activity time, and active/inactive member presence where available. Owner identity never disappears when the owner leaves the visible member set; departed users render through the established former-member fallback. (M2-001, M2-003)
2. **Matter list triage.** Search filters as the user types without losing characters; All/Owned/Shared filters work; Name and Last-activity sorting are real operable controls with stable direction and pagination state. Mobile cards preserve the same triage facts. (M2-002, M2-004)
3. **Matter actions and destructive consent.** Owners can open settings, manage members, and delete from consistent menus. Deleting a matter first states that the matter, chats, folders, documents, versions, and derived artifacts will be permanently deleted, with live counts where available. Pending, failure, and retry states are visible. Legal-holded items explain that deletion is unavailable while the hold exists. (M2-005, M2-006, M2-108, M2-110)
4. **Guided matter creation.** New matter creation is a three-step flow — details, access, documents — with name, matter number, and practice-area validation matching server limits before submit. The user can go Back without losing typed input. (M2-007, M2-016)
5. **Creation-time access.** In a team workspace the creator can add current organization members as viewers or editors before creation, change a pending role, remove a pending recipient, and see that the matter is private except to explicitly added members. Unavailable/restricted members are not silently selectable. Direct grants are applied after creation and can be inspected later in the members/access surface. (M2-008–M2-011, M2-014; grantor-history part of M2-125)
6. **Idempotent partial creation recovery.** If creation succeeds but access grants, Library copies, or uploads fail, the dialog stays open, names the failed step, preserves completed work, and retrying performs only missing work. Closing is explicit and warns that the matter already exists without the unfinished additions. (M2-017)
7. **Unified matter workspace.** A matter opens as a workspace with Documents, Chats, and Tabular Reviews navigation; the active section, selected folder, selected document, and active chat are deep-linkable and survive reload/back/forward. The Documents navigation item carries a live document count. Reviews navigation is present even though review creation/detail behavior remains V3. (M2-018–M2-021, M2-024–M2-028)
8. **Three-panel document work.** On wide screens the workspace provides a collapsible explorer at the left, the document work area in the center, and matter chat at the right. Below the desktop layout, the same three areas become explicit keyboard-reachable views rather than a long scrolling page. (M2-018, M2-026–M2-028)
9. **Unified document tabs.** Opening documents creates document tabs in the center work area. Each tab names the document and type/state, can be closed, preserves scroll/zoom/mode when inactive, and does not duplicate when the same document is reopened. Empty-tab and too-many-tab states remain legible. (M2-029)
10. **Matter chat in context.** The right rail lists matter chats or shows the selected chat, starts a new matter chat for owners/editors, and preserves document context while the user reads or asks about it. Composer attachment behavior comes from C1; answer citation panel behavior comes from C2/V1. (M2-024, M2-027–M2-028)
11. **Explorer hierarchy.** The explorer shows folders and documents as one navigable tree/list with breadcrumb or path context, direct document counts, folder create/rename actions by role, deep-linkable folders, and a root fallback plus notice when a linked folder no longer exists. Type filtering is available as a clear chip/facet. (M2-030–M2-033, M2-084)
12. **Document rows are useful.** Rows expose a type icon/label, display name, status, size, uploader, uploaded time, version count, and folder/path where relevant. Rows are not dominated by repeated empty metadata. (M2-034–M2-035)
13. **Rows open directly.** A ready document row is activatable by mouse and keyboard. Open and Download are visible to viewers as well as editors; mutation actions are additionally role-gated but never replace read actions. Navigation uses the client router rather than a full application reload. (M2-085)
14. **Matter document search/filter/sort.** The document surface has server-backed filename search, type filtering, Name/Uploaded sorting, and keyset pagination/load-more that works independently at every folder level and in search results. State is reflected in the URL where the data-views kit does so elsewhere. (M2-040–M2-041)
15. **Folders and moving.** Documents and folders can be moved through the keyboard-accessible Move-to dialog and through drag-and-drop. Mixed selections honestly include both object kinds or state exactly what is excluded before execution. Moving to the current location is disabled; root is a valid destination; cycles, depth violations, cross-container moves, and inaccessible targets are refused per item with visible reasons. (M2-042–M2-046)
16. **Document operations.** Open, download, rename, upload new version, retry processing, move, copy, and delete are consistently available by role from row menus, selection actions, and the document header. Every mutation has pending, success, failure, and retry behavior; failures never close silently or masquerade as success. (M2-038–M2-039, M2-085)
17. **Bulk selection and deletion.** Multi-select is keyboard-accessible, exposes an explicit count, supports bulk move/remove-from-folder/delete, and reports per-item success/refusal. Destructive bulk deletion names the exact number of documents and folders affected and never silently drops selected folders. (M2-036–M2-037)
18. **Upload entry points.** Upload is available from the explorer toolbar, document empty state, matter creation documents step, Library collection surface, and by dropping files onto the document surface. The active drop target is visually obvious. Hidden or disabled entries explain missing permission rather than simply vanishing where the user is expected to act. C1's composer/Library upload uses the same batch machinery rather than a parallel implementation. (M2-047–M2-048, M2-116)
19. **Upload batch system.** Each file is an independent row with type/size validation, progress, state, reason, remove-before-start, cancel-while-uploading, and retry-after-failure. One failure never marks unattempted files failed. Cancel aborts in-flight network work and reports session-cancel failure. Duplicate-name choices use one-of-two accessible semantics. Adding files during an active batch is either fully supported or disabled with an explanation. (M2-052–M2-060)
20. **Folder upload.** Picking or dropping a folder preserves its relative folder structure using the existing upload-session relative-path contract. Nested folders merge by name, top-level collisions offer an auto-suffixed folder or cancel, depth violations are per-file refusals, and concurrent creations cannot duplicate folders. (M2-049)
21. **Office upload breadth.** PDF, DOC/DOCX, PNG/JPEG/TIFF, XLS/XLSX/XLSM, and PPT/PPTX are accepted within the configured size/count/session limits. Unsupported or corrupt files are refused per file with a plain reason and the accepted-type list. (M2-051, M2-081–M2-083)
22. **Honest processing states.** Rows and detail views show scanning/validating/converting/extracting/chunking/processing, ready, partial-text warnings, failed with a stable reason, blocked, retry availability, and terminal vs in-progress state accurately. Large files do not appear stuck forever because a worker or scan is unavailable. (M2-061–M2-066)
23. **One document viewer substrate.** Matters and Library share the same document viewer shell, actions, failure states, version selector/history, download path, and citation-anchor navigation. Unsupported previews show an explicit state plus download rather than blank space. (M2-067)
24. **Continuous accessible PDF reading.** PDFs render as a continuous, virtualized scroll with zoom, fit-width, page navigation, thumbnail/page state as appropriate, an aligned selectable text layer, in-document search, scoped keyboard shortcuts, citation highlights spanning page boundaries, and an accessible reading representation. Keyboard shortcuts never fire while the user types or uses another control. (M2-068–M2-073, M2-076–M2-080)
25. **DOCX viewing and editing.** DOCX opens at high fidelity. Read/view mode is distinct from edit/suggest modes; role and lock state determine availability. Autosave state, lock holder, conflict resolution, comments, tracked-change context, and export actions are visible and recoverable. In-context comment affordances work without using the chat as a proxy. Export to DOCX and PDF is available where the existing editor export lane supports it. (M2-074–M2-075, M2-096–M2-100, M2-102–M2-103, M2-106)
26. **Spreadsheet viewing.** XLS/XLSX/XLSM files open as read-only workbooks with sheet switching, cell grid, cell reference, value/formula display where available, readable empty/error states, and enough extracted structure for stable sheet/cell citation anchors. Large sheets are virtualized or paginated rather than freezing the browser. (M2-081–M2-082)
27. **Presentation viewing.** PPT/PPTX files open in-app through a faithful rendered representation, with slide navigation and text extraction sufficient for citation anchors. If full-fidelity rendering is unavailable, the UI says so and offers download rather than presenting a partial rendition as the original. (M2-083)
28. **Complete version history.** Version history lists every version newest-first with number, uploader, exact timestamp, size, status/reason, current marker, retained deleted-version tombstones where the lifecycle permits, and role-correct restore/rename/delete/download actions. Deleting never removes the last version; deletion consent names the version and consequence. Empty history never occurs for an existing document. (M2-086–M2-089, M2-093–M2-095)
29. **Version preview and comparison.** Any ready non-deleted version can be opened read-only in the viewer. The user can inspect at least two versions side by side or switch between pinned version tabs without mutating either one, with clear version identity in each pane/tab. Upload new version is a direct action on the document and in its row/header menus. (M2-090–M2-092)
30. **Bulk zip export.** Users can select documents and folders and request one zip. The server creates a background export, preserves folder paths, reports per-item exclusions, notifies completion/failure in-product, and provides a time-limited authenticated download. Legal-hold and access checks apply to every included item. (M2-107, M2-110)
31. **Library structure and permissions.** Library navigation clearly exposes Personal/Firm scope and Files/Templates collection without competing rows of tabs. Personal content is private; firm content is visible read/copy to members and manageable only by owners/admins. Empty states teach the real next action. (M2-111–M2-112, M2-117, M2-119)
32. **Library document use.** Library rows open in the shared viewer, download, rename where permitted, move, copy, delete, upload new version, and expose the same version/history behavior as matter documents. These actions exist per row as well as in the bulk bar. (M2-113–M2-116)
33. **Library search.** Filename search works across a collection with type filtering, stable pagination, and a visible folder path on every result so same-named files are distinguishable. Result counts use user language (“Showing …”) rather than implementation language. (M2-118)
34. **Copy Library ↔ matter.** Copying Library documents into a matter copies ready current versions into a selected matter/folder and reports per-item success/refusal. Copying matter documents into a Library collection does the same in reverse, with personal Library available to editors/viewers who can read the source and firm Library restricted to owner/admin managers. Recent/target-aware matter picking, full destination path display, retry, and honest mixed folder/document semantics are required. (M2-113–M2-114, M2-120–M2-121)
35. **Preset templates.** The preset catalog supports browsing, publisher grouping, preview, download, import to personal templates, import to firm templates for owner/admin, per-file retry, and a standard retryable catalog load failure. Imported files are normal independent documents. (K2-053–K2-054)
36. **Consistent async and data-view behavior.** Every list/detail surface in this slice uses the shared loading/empty/error-row patterns, retryable failures, tenant-scoped query keys, semantic row activation, correct 768px responsive behavior, and state preservation across responsive remounts. No mutation path is fire-and-forget. (M2 cross-cutting; K2 cross-cutting)

## Bug fixes required in this slice

1. **Informed matter deletion and deletion errors.** Fix the incomplete destructive-consent copy and the silent/failed delete path. (K2-01, K2-02)
2. **Document primacy and mobile order.** Fix documents being buried below secondary cards and the mobile ordering that pushes the file record after memory/instructions/skills. Add the missing back/breadcrumb route and remove duplicated settings/redundant row-menu affordances where touched. (K2-09–K2-14)
3. **Viewer-visible document use.** Fix matter rows so viewers can open/download and editors can open directly; replace full-page navigation; add direct upload-new-version. (K2-17–K2-20)
4. **Silent document mutations.** Fix silent rename, blank rename, retry, drag/drop move, and bulk-move folder dropping with inline or announced errors and per-item outcomes. (K2-21–K2-25; r4 findings 12–15)
5. **Upload state machine.** Implement directory upload, per-row remove/cancel, independent per-file failure/retry, in-flight aborts, honest cancel failure, drag-active feedback, duplicate-copy repair, and radio semantics. (K2-26–K2-32; r4 upload-state finding)
6. **Move/folder picker correctness.** Fix silent initial tree failure, hard-coded/misleading root labels, root-current handling, missing ancestor context in filtered results, misleading empty-folder language, and blank folder creation. (K2-33–K2-38)
7. **Copy dialog correctness.** Fix error-as-empty results, tenant-unscoped query keys, unnamed destinations, silent folder exclusion, and fake listbox semantics. (K2-39–K2-43)
8. **Library fundamentals.** Implement/reconcile the C1 upload entry point, then fix open, download, rename, per-row actions, empty-state action mismatch, and missing result paths. (K2-44–K2-50)
9. **Library information architecture.** While redesigning the surface, resolve desktop column crowding/truncation, competing navigation rows, implementation-style counts, and raw inline-edit inputs using the shared kit. (K2-51–K2-52, K2-55–K2-56)
10. **Preset catalog reliability.** Add preview/download and retryable load failure. (K2-53–K2-54)
11. **Honest document detail states.** Distinguish 404/access loss from recoverable network/server failure; model matter metadata loading/error before downgrading role/chrome; never call a terminal failure “still processing”; never blank unsupported media; retry lazy preview, OCR, and rendition failures visibly. (K2-57–K2-62; r4 findings 16–18)
12. **PDF trust and accessibility.** Scope keyboard shortcuts, provide actual readable text/accessible alternative, surface page-render failure/retry, fix lazy-load retry, use ResizeObserver, validate page input visibly, derive zoom from effective scale, tokenize citation colors, and format long low-confidence page lists legibly. (K2-63–K2-72; r4 finding 19)
13. **Version trust.** Add open/view for older versions, retryable versions-list failure, exact timestamps, non-empty rename validation, clearer display-name vs original-filename copy, and consistent current-badge casing. (K2-73–K2-78)
14. **Data-views foundation.** Align the mobile breakpoint to 768px, expose real interactive semantics for rows, preserve state across responsive rendering, stop debounced search from eating trailing characters, implement or remove sortable metadata, fix tab roving tabindex, tokenize hard-coded colors, and replace raw controls with shared primitives. (K2-79–K2-86)
15. **Tenant cache isolation.** All new and touched document/library/matter queries must include organization/user/container scope or use the shared tenant key factory; no copied matter or library data may survive a tenant switch. (K2-40; r4 finding 1)
16. **Async-state normalization.** Convert touched custom spinners, bare empty rows, fire-and-forget mutations, and permanent loading states in document/version/preset/move/copy surfaces to the shared state vocabulary. (r4 async-silence and empty-state findings)
17. **Pipeline reliability where directly exercised.** Upload processing must not depend on the mutating failed-job scan behavior or indefinite malformed-job retry loop; add regression coverage if document processing uses those paths. Retrieval ordering/current-version/citation-identity defects remain C1 scope and are not re-fixed here. (r5 findings 9–10 boundary)

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for V2. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb2-004 — coherent matters pagination.** Expected: loaded rows, page label, Next/previous controls, Load more, and page-size state always describe the same result set. Acceptance: with more than ten matters, use Load more, Next page, and Rows per page; rows and counts change consistently with no stale extra rows or dead controls.
2. **bb2-008 — visible matter-delete failure feedback.** Expected: any server-side delete failure is shown in the destructive dialog with retry/recovery guidance. Acceptance: force a delete failure; the dialog does not remain silently unchanged and the user understands whether the matter still exists.
3. **bb2-009 — validated matter-member addition.** Expected: the member picker provides search loading, no-results, and validation states before Add can submit. Acceptance: type arbitrary or unknown text; Add is disabled or a specific validation/no-match message appears and no meaningless mutation request is sent.
4. **bb2-010 — fresh inherited legal-hold state.** Expected: setting or clearing a matter legal hold updates open document rows without requiring a full reload. Acceptance: change the matter hold in one view and inspect visible rows; inherited hold badges/action availability update through invalidation or realtime state.
5. **bb2-011 — direct matter folder creation.** Expected: matter Documents exposes a direct New folder control at the current location. Acceptance: at the matter root and inside a folder, create a folder without first selecting a document or opening Move.
6. **bb2-012 — matter folder rename.** Expected: permitted users can rename matter folders from the folder row/menu with validation and feedback. Acceptance: rename a folder; the new name appears immediately, empty/invalid names are explained, and unauthorized users do not see the mutation.
7. **bb2-013 — accessible file-selection focus.** Expected: upload file input implementation does not create hidden, duplicate, or nearly invisible focus/screen-reader stops. Acceptance: Tab through Upload documents and inspect the accessibility tree; exactly one meaningful file-selection control is exposed.
8. **bb2-014 — unmistakable disabled upload action.** Expected: Upload with no valid files is visually and programmatically disabled. Acceptance: open the upload dialog empty; the footer action is not mistaken for enabled primary styling and exposes disabled semantics.
9. **bb2-015 — per-file upload removal.** Expected: every queued or rejected upload row can be removed independently before/during the batch where technically safe. Acceptance: select valid, invalid, and mistaken files; remove one row without cancelling the whole batch and verify the remaining queue continues correctly.
10. **bb2-017 — distinguishable duplicate copies.** Expected: Keep both produces a clearly differentiated display name while preserving original filename metadata. Acceptance: upload the same filename twice with Keep both; rows are distinguishable in list, search, and screen-reader output.
11. **bb2-018 — direct document opening.** Expected: activating a ready document row or document name opens the document. Acceptance: click and keyboard-activate a ready row/name; the shared viewer opens without requiring discovery of the overflow menu.
12. **bb2-020 — correct singular folder copy.** Expected: folder document counts use correct singular/plural grammar. Acceptance: at mobile width, a folder containing one direct document reads “1 direct document”.
13. **bb2-021 — Show more only when truncated.** Expected: instruction Show more/Show less appears only when content is actually truncated. Acceptance: open a matter with one short instruction at mobile width; no Show more control appears, while a genuinely long instruction still has it.
14. **bb2-024 — structured save-version progress.** Expected: saving a DOCX version keeps the editing context understandable with a designed progress state rather than replacing the editor with bare processing text. Acceptance: make a valid edit and Save version; progress, next steps, and editor/document state remain clear throughout processing.
15. **bb2-025 — editing continuity after processing.** Expected: completing a save-version processing cycle preserves the user's editing mode and workflow unless they explicitly leave it. Acceptance: after the new version becomes ready, the user remains in Editing with content, lock state, and available actions intact.
16. **bb2-027 — versions processing updates automatically.** Expected: the Versions page polls/subscribes through terminal Ready or failure states. Acceptance: restore or save a processing version and leave the page open; status reaches Ready/failure without manual reload and then stops unnecessary polling.
17. **bb2-028 — auditable version timestamps.** Expected: same-day versions show date and time sufficient to order and audit them. Acceptance: create multiple versions on one day; each row exposes a distinct exact timestamp in the user's locale/time-zone formatting.
18. **bb2-030 — correct initial Move dialog state.** Expected: Move opens with the current location represented and a usable destination tree/root. Acceptance: move a root-level document; the dialog does not open as a dead end, and root/destinations are available without an unexplained extra click.
19. **bb2-031 — keyboard-operable Move selection.** Expected: the Move dialog's advertised keyboard instructions actually move focus into the tree and select destinations. Acceptance: using only keyboard, filter, move through root/folders with arrows, select a destination, and complete or cancel the move.
20. **bb2-032 — truthful no-op moves.** Expected: the current location is disabled or clearly identified as a no-op rather than reported as a successful move. Acceptance: choose the document's existing location; Move here is unavailable or explains that nothing will change.
21. **bb2-033 — validated folder creation.** Expected: empty folder names disable Create or produce visible validation. Acceptance: open New folder in Move and submit an empty name; the user receives explicit feedback and no silent no-op occurs.
22. **bb2-034 — consistent Move root naming.** Expected: the matter root has one consistent user-facing label and accessible name. Acceptance: inspect the Move tree visually and with a screen reader; labels do not combine contradictory “Matter documents” and “Library root” meanings.
23. **bb2-035 — early legal-hold delete warning.** Expected: legal-hold consequences are surfaced before the normal destructive confirmation, or delete is disabled up front. Acceptance: open Delete for a held document; the first visible dialog already explains/blocks the hold rather than changing only after destructive confirmation.
24. **bb2-037 — unsaved folder drafts are not counted.** Expected: an inline unsaved Library folder draft is visually pending and excluded from persisted counts/empty-state calculations. Acceptance: click New folder but enter nothing; footer counts and empty state reflect only saved folders until Create succeeds.
25. **bb2-038 — automatic template processing state.** Expected: template scan/processing status updates automatically to Ready or failure. Acceptance: import a small preset template and leave the list open; status progresses without manual reload and polling stops at a terminal state.
26. **bb2-039 — inspectable template preview.** Expected: template preview lets the user inspect meaningful template content, not only metadata or hashes. Acceptance: preview a preset; representative content/structure is readable in-app within the product's security constraints.
27. **bb2-040 — confirmed copy-to-matter outcome.** Expected: successful copy-to-matter gives confirmation and identifies or links to the destination. Acceptance: copy a preset/template to a matter; the user sees where it went and can navigate to the copied document.
28. **bb2-041 — copy-picker click affordance.** Expected: clickable Copy-to-matter rows expose pointer/hover/focus affordance. Acceptance: hover and keyboard-focus destination rows; each state is visibly interactive.
29. **bb2-042 — distinguishable same-named matters.** Expected: matter pickers expose enough metadata to distinguish duplicate names. Acceptance: create two same-named matters and open Copy to matter; rows differ through matter number, owner, date, path, or another stable disambiguator.
30. **bb3-009 — workspace-aware Library navigation.** Expected: sidebar Library links preserve the active personal/team workspace context. Acceptance: switch to a team and open Files/Templates; navigation reaches the correct firm-library routes rather than hard-coded personal-library routes.

### Regression checks from merged hotfixes

Do not reopen these hotfix defects as design work; keep automated and browser regression coverage green.

- **H1 PR #369 / OB-008, bb1-001, bb1-002, bb2-001, and bb2-002:** successful matter creation is shown as successful, closes/advances appropriately, and retry or double-submit cannot create duplicate matters.
- **H2 PR #370 / bb2-005:** successful matter rename updates the UI immediately without a false failure or stale title.
- **H2 PR #370 / bb2-006:** delete-matter consent names the documents, folders, versions, and chats that will be deleted.
- **H2 PR #370 / bb2-007:** deleting an empty matter succeeds rather than failing on a server-side `chatCount` validation error.
- **H2 PR #370 / bb2-016:** upload started inside a folder creates the file in that folder, not at matter root.
- **H2 PR #370 / bb2-019:** document rows identify the actual current uploader rather than “Former member”.
- **H2 PR #370 / bb2-022:** Save version with no edits is disabled/explained and never creates a false 409 conflict.
- **H2 PR #370 / bb2-023:** Reload latest clears the conflict banner after successfully loading current content.
- **H2 PR #370 / bb2-026:** DOCX/PDF export actions use the correct authenticated export route and download rather than navigating to a 404.
- **H2 PR #370 / bb2-029:** version rename succeeds for valid input or is unavailable with a clear reason; it does not fail spuriously with 409.

## Out of scope — explicit owners

- **C1:** composer attachment/upload into chat, retrieval truth, extraction ordering/chunk identity/citation persistence, OCR retrieval integration, answer generation, and the chat-side document picker internals. V2 only supplies stable viewer/preview/version/document-location facts.
- **C2/V1:** citation side panel, answer-citation interaction, AI-generated document edits, per-edit accept/reject, and edit-range activation semantics. Includes M2-101, M2-104, and the chat-triggered part of M2-105.
- **V3:** tabular review creation wizard, review grids, column mapping, review execution/results, and review detail behavior (M2-020–M2-023 beyond the workspace navigation entry).
- **V6:** organization-wide/private visibility choices and overrides, email-based grants before account creation, ethical-wall governance, member-departure handling, full grantor/history governance, and related administration (M2-012–M2-013, M2-015, M2-123–M2-127; grantor-history remainder of M2-125). This slice implements direct grants to existing members only.
- **V8:** external legal-source tabs, source upload/indexing, external citation overlays, source filters, and public/private source visibility (M2-129–M2-134).
- **F18/lifecycle slice:** retention policy design, trash/restore, legal-hold administration beyond the existing enforcement/copy already on main, storage quotas, and offboarding archive semantics.
- **Not planned in V2:** editing spreadsheets or presentations, semantic redline generation for arbitrary binary formats, external sharing links, per-item Library grants.

## User flows

1. **Create and staff a matter.** Rina creates `Wanprestasi PT Sinar Abadi`, enters matter number `012/PH/2026`, selects practice area `Hukum Perdata`, adds Budi as editor and Citra as viewer, then attaches a Library template and two local files. One upload fails transiently; retry uploads only that file. Everyone lands in the workspace with the document explorer visible.
2. **Organize evidence.** Budi creates `Bukti/Korespondensi`, drops a folder of scans, moves three documents by keyboard, and drags one document onto another to create a new version after confirming the target. A folder cycle refusal is shown without affecting successful items.
3. **Review while conversing.** Citra opens `Perjanjian Kerja Sama.docx`, then a PDF exhibit in a second tab. She asks in the matter chat, “Ringkas kewajiban pembayaran di Pasal 7,” follows a citation, and the PDF scrolls to the highlighted passage without closing the DOCX tab.
4. **Inspect versions safely.** Rina opens version 1 and the current version of `Perjanjian Kerja Sama.docx` side by side, confirms a clause change, then explicitly restores or keeps current. No version changes merely because she previewed it.
5. **Reuse firm knowledge.** Budi opens firm Templates, previews `Template NDA`, copies it into `Dokumen Klien` in the matter, later copies the signed matter scan back to his personal Library, and sees both copies as independent documents.
6. **Recover honestly.** During a network outage the document detail query fails. The viewer says the document could not be loaded and offers retry; it does not claim the document was deleted. When connectivity returns, retry restores the same tab, folder, page, and chat context.
7. **Export a bundle.** Rina selects `Bukti` plus two loose contracts, requests a zip, continues working, receives a completion notice, downloads the zip, and sees folder paths preserved. A blocked/unauthorized item is excluded and named in the outcome.

## Data and contracts

- Extend `shared/src/documents.ts` accepted media types, labels, magic validation, and file-type filter vocabulary for spreadsheets and presentations. Preserve the existing direct-to-storage upload-session, checksum, malware-scan, and reason-code model.
- Reuse the existing `relative_path` upload-session field for directory upload; do not invent a parallel folder-upload protocol.
- Extend folder tree/search responses so each document can carry a display path or breadcrumb facts without exposing storage keys/content.
- Extend version list responses to expose retained deletion tombstones and enough metadata for version-aware preview. Existing arbitrary-version content/download routes should become the single byte path.
- Add explicit Library document detail/content/download/rename/version routes or a container-generalized equivalent. Do not reuse project-only routes with synthetic project ids.
- Extend copy contracts for both directions with source container, target container/folder, per-item success/refusal, and folder-inclusion semantics. Copies re-check current access at execution time.
- Add a background export contract: create export, poll/subscribe status, download prepared artifact, per-item exclusions, expiry. Audit/events carry ids/counts/reason codes only.
- Keep wire documents free of object keys, parser internals, plaintext content, stack traces, and implementation error text.

## Non-functional requirements

- **Security:** every list/open/download/copy/export/version path uses the same access predicates and RLS; deny/restriction wins. Firm Library management is server-enforced, not hidden-only UI.
- **Privacy:** logs, audit metadata, events, errors, and export status never include document names, matter names, instructions, or content beyond the approved wire fields.
- **Performance:** document lists and version lists use keyset pagination; PDF/workbook rendering is virtualized or bounded; a 500-document folder and a 1,000-page PDF must not lock the main thread.
- **Reliability:** byte-range loading, worker conversion, OCR/rendition retry, export preparation, and upload resume/cancel are idempotent. Browser refresh never creates duplicate documents.
- **Accessibility:** WCAG 2.2 AA; full keyboard operation for explorer, tabs, upload rows, move/copy pickers, viewer toolbar, and bulk actions; visible focus; reduced-motion alternatives; accessible document text or a clearly offered accessible equivalent.
- **Tenant safety:** all touched query keys are tenant/container scoped; mutations invalidate only the owning container unless a cross-container copy requires both.

## Research first

Before brainstorming and again before task writing, verify current official documentation for the exact pinned versions of:

- Next.js/App Router client navigation and parallel stateful routes;
- React Query tenant-scoped keys, cancellation, and mutation lifecycle;
- pdf.js continuous rendering, text-layer APIs, worker versioning, and range loading;
- LibreOffice headless conversion behavior for legacy Office formats and presentations;
- ExcelJS workbook parsing limits, formula/value representation, and XLSM/XLSX support;
- the pinned DOCX editor packages for read-only historical versions, comments, tracked changes, export, and any supported comparison primitive;
- Base UI/shadcn primitives used for tabs, tree-like navigation, radio groups, dialogs, menus, and listbox semantics;
- WCAG 2.2 keyboard, focus, target-size, drag-movement alternative, and screen-reader guidance.

Record sources, versions, dates, and decisions in the superpowers spec. Do not consult or copy reference implementation source.

## Skills and UI/UX requirements

Use the **impeccable** skill with these mandatory passes:

1. **craft-floor** — layout, hierarchy, spacing, control geometry, typography, responsive behavior.
2. **polish** — interaction feedback, tab/focus treatment, upload rows, viewer chrome, drag states.
3. **harden** — async failure/retry, tenant cache safety, keyboard/screen-reader operation, cancellation.
4. **clarify** — destructive consent, permissions, processing/failure reasons, copy/move outcomes.

Reuse and repair rather than fork: `components/data-views/*`, `components/states/*`, `components/ui/*` primitives (`Button`, `Input`, `Select`, `Textarea`, `Checkbox`, `RadioGroup`, `Dialog`, `AlertDialog`, `Empty`, `Skeleton`, menus/tabs), `DocumentsCard`, `UploadDialog`, `PdfViewer`, `DocumentStatus`, `VersionList`, `MoveToDialog`, delete dialogs, `CopyMatterDialog`, `LibraryPage`, `PresetCatalog`, `DocumentPage`, and `DocxEditorShell`. Adopt/reconcile `frontend/DESIGN.md` from `origin/impeccable-context`; component drift listed there that is touched by this slice is fixed rather than propagated. Use tokenized seal/error/success colors, the canonical empty/error rows, 12px cards/error rows/action bar where specified, and no raw controls when a primitive exists.

## Spec changes required

1. **LEX-DS-001 §5.8:** replace the single-scroll matter-page specification with the matter workspace: explorer/document area/chat rail, unified section and document tabs, responsive collapsing behavior, deep-linkable state, and document-first ordering.
2. **LEX-ARC-001 §4.2 and LEX-TS-001:** widen accepted document types to XLS/XLSX/XLSM and PPT/PPTX; specify conversion/validation/extraction, size and timeout bounds, failure reason codes, spreadsheet sheet/cell anchors, presentation slide anchors, and whether any additional viewer dependency is approved.
3. **LEX-ARC-001 §4.2:** specify retained deleted-version tombstones in version history, arbitrary-version preview/read-only access, and the boundary between preview/restore/delete.
4. **LEX-ARC-001 §1/§3.1:** state that document copies are independent in both Library → matter and matter → Library directions, with access re-checks and no shared mutable bytes or versions.
5. **LEX-ARC-001 §4.2/§5.3:** add the asynchronous document zip-export job, artifact expiry, per-item exclusion reporting, and audit/event vocabulary.
6. **LEX-DS-001 §5.7:** clarify the supported keyboard-accessible row-action pattern for data tables/tree rows so feature rows do not misuse non-interactive row semantics.

## Acceptance

Automated coverage must include authorization matrices, upload cancellation/retry, directory reconstruction, copy both directions, version preview/delete tombstones, spreadsheet/presentation ingestion, honest failure states, responsive keyboard operation, tenant cache isolation, and export contents. Browser tests run realistic Indonesian legal documents, including multi-page PDFs, DOCX contracts with tables, an XLSX evidence list, and a PPTX chronology.

### Golden-path scripts for side-by-side review

Use equivalent sample files in both products. Record Lexon/reference/pass-partial-fail observations for each step; the expected outcome below is the Lexon bar.

1. **Create a matter with access and documents.** Click New matter. Enter name `Perkara Wanprestasi PT Sinar Abadi`, matter number `012/PH/2026`, practice area `Hukum Perdata`. Continue to access; add Budi as editor and Citra as viewer. Continue to documents; attach `Perjanjian Jual Beli.pdf` and one Library template. Create. **Expected:** the workspace opens directly, access choices are visible/applied, both files appear in the explorer with independent processing states, and retry after an induced failure uploads only missing work.
2. **Upload and organize a folder tree.** In Documents choose upload/drop a folder named `Bukti` containing `Kwitansi.pdf` and nested `Korespondensi/Email 01.pdf`. While uploading, cancel one file, retry it, then move `Kwitansi.pdf` into `Bukti/Pembayaran` using the keyboard Move-to action. **Expected:** tree structure is preserved, one row cancels without affecting the other, retry succeeds, and the move outcome is announced.
3. **Read a PDF in context.** Open `Putusan Pengadilan Negeri.pdf`, scroll continuously at least three pages, select text, search for `ganti rugi`, zoom, and use arrow navigation after focusing the viewer. Then focus the chat composer and press the same keys. **Expected:** reading position/text selection/search are accurate; document shortcuts never hijack typing in chat.
4. **Work across document tabs and chat.** Open `Perjanjian Kerja Sama.docx` in one tab and the PDF in another. In the right chat rail ask `Ringkas kewajiban pembayaran pada Pasal 7.` Follow a citation if the product provides one. **Expected:** both document tabs remain open with state preserved, chat stays beside them, and citation navigation scrolls/highlights the source without replacing the wrong tab.
5. **Inspect versions.** Upload `Kontrak Sewa v1.docx`; then use the explicit upload-new-version action with `Kontrak Sewa v2.docx`. Open v1 read-only, then compare or switch against current v2 while checking the clause numbered 7. **Expected:** each version is clearly labeled, older content is inspectable in-app, no mutation occurs during inspection, and upload-as-new-version does not require exact filename guessing.
6. **Open Office evidence.** Upload `Daftar Bukti.xlsx` and `Kronologi Perkara.pptx`; open each. In the workbook switch sheets and inspect a referenced cell such as `B4`; in the presentation move across slides. **Expected:** both are accepted, processing state is honest, workbook/cell and slide content are readable in-app, and download remains available.
7. **Use the Library.** Open Library → Files, upload or select `Template Perjanjian NDA.docx`, open it, download it, rename it where permitted, then copy it into the matter folder `Dokumen Klien`. **Expected:** rows are directly useful, open/download/rename/copy actions match role, destination path is explicit, and the matter copy appears as an independent version-1 document.
8. **Export selected evidence.** Select folder `Bukti` and two loose documents, choose zip export/download, continue working while it prepares, then download when ready. **Expected:** completion is announced, the zip preserves folder paths, exclusions are reported, and the browser never appears frozen or silently unsuccessful.

### Side-by-side verdict

A behavior passes parity when the same script is at least as understandable, direct, honest, and recoverable in Lexon as in the reference product. Lexon may differ where this brief deliberately improves permission clarity, copying independence, accessibility, or destructive consent; the reviewer records that as an intentional improvement, not a mismatch.

## Suggested implementation tracks

The lead finalizes ownership; proposed disjoint split:

1. **Track A — Matters and workspace shell.** Owns `frontend/src/components/matters/{matters-page,matter-page,new-matter-dialog,members-dialog,matter-settings-dialog}.tsx`, matter routes/layout integration, `shared/src/projects.ts`, and `backend/src/modules/projects/*`. Delivers list triage, creation/access flow, workspace tabs/panels, deletion consent.
2. **Track B — Explorer, folders, upload, and document operations.** Owns `frontend/src/components/matters/documents/{documents-card,upload-dialog,upload-copy.ts,document-action-dialogs.tsx}`, `frontend/src/components/folders/*`, `shared/src/documents.ts`, and backend document upload/folder/move/delete core files. Delivers tree/list interactions, batch upload, directory upload, move/bulk operations.
3. **Track C — Viewers, versions, Office rendering, export.** Owns `frontend/src/components/matters/documents/{document-page,pdf-viewer,docx-pending,document-versions-page,version-list,version-action-dialogs,document-header,document-status}.tsx`, new spreadsheet/presentation viewer components, `frontend/src/modules/docx-editor/*`, `backend/src/modules/editor/*`, conversion/preview/export worker paths, and zip export contracts/routes.
4. **Track D — Library, copies, presets.** Owns `frontend/src/components/library/*`, Library routes/clients, `shared/src/library.ts`, `backend/src/modules/documents/{library-*.ts}` copy/preset/library document surfaces, and both-direction copy orchestration.
5. **Track E — Data-views/accessibility foundation.** Owns `frontend/src/components/data-views/*`, `frontend/src/components/states/*`, and shared primitive-only fixes in `frontend/src/components/ui/*` plus their tests. Delivers breakpoint, row semantics, search synchronization, state preservation, tenant-key helper/patterns, and token/primitive hardening consumed by the other tracks.

Contract files are edited only by their owning track after the lead's initial freeze; cross-track needs go through the lead rather than parallel edits.

## References

- `docs/briefs/C1-documents-in-chat.md` — process and acceptance style; composer/upload integration boundary.
- `docs/briefs/F6-projects-ethical-wall.md`, `F7-documents.md`, `F7.1-document-enrichment.md`, `F7.2-library.md`, `F14-docx-editor.md` — existing product decisions and permissions.
- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`, `LEXON-02-SYSTEM-ARCHITECTURE.md`, `LEXON-03-DESIGN-SYSTEM.md` — authoritative constraints.
- Matrix/critique traceability: M2-001–M2-134; K2-01–K2-86; r4 frontend findings on tenant cache, async silence, primitive bypass, document/upload interaction defects; r5 backend findings 9–10 only where directly exercised.

## Open questions

1. For DOCX version comparison, is side-by-side immutable reading sufficient for V2, with semantic redline comparison left to a later editor slice? Recommended: yes.
2. May matter editors copy matter documents into the **firm** Library, or is firm publication owner/admin-only even when they can read the source? Recommended: owner/admin-only.
3. Should zip exports include failed/blocked versions as explicit exclusion entries only, or include original bytes for ready non-current versions when selected? Recommended: current ready versions by default; arbitrary versions only when explicitly selected.
4. Confirm that organization-wide matter visibility remains outside V2 and is designed in V6 rather than retrofitting a partial visibility toggle here.
