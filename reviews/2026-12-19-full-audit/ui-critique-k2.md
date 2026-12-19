# K2 design critique + technical audit — Matters and documents

## Scope, evidence, and method

Reviewed read-only:

- Product/context: `frontend/PRODUCT.md`, `docs/specs/LEXON-03-DESIGN-SYSTEM.md` v3.7, especially §5.1, §5.5, §5.7, §5.8; F7/F7.1/F7.2 briefs.
- Source: matters, documents, folders, upload/move/copy/delete dialogs, Library, viewer, versions, and the shared data-views kit under `frontend/src`.
- Visual evidence: `matters.png`, `matters-dark.png`, `matters-mobile.png`, `matter-detail.png`, `library.png`.
- Prior audit: `reviews/2026-12-19-full-audit/r4-frontend.md`, verified against current code rather than repeated blindly.
- Ran the impeccable detector over the target component directories. It returned `[]`; that is **not** a clean bill of health. The substantive findings below are manual/static findings the detector does not model.

No repository files were modified.

Path references below are relative to `/private/tmp/lexon-imp/frontend/src` unless otherwise noted.

---

## Executive read

Lexon’s visual direction is strong: quiet editorial typography, restrained chrome, coherent light/dark token mapping, good table density, and generally plausible legal-workspace copy. The matters list itself is visually polished in both themes, and several difficult engineering details are already right: folder deletion re-verifies counts, upload checksums are sequential, the folder tree has a real keyboard model, processing states poll, and pdf.js is lazy-loaded.

The product problem is not visual polish. It is **task completion and honesty**:

1. **The Library is structurally incomplete.** Users cannot upload to it, open its documents, download them, or rename them, despite F7.2 explicitly requiring those capabilities.
2. **The matter documents table hides the primary action.** Document rows do not open; worse, viewers have no visible way to open or download documents at all.
3. **Documents are buried on the matter page** below the composer, chats, memory, instructions, and pinned skills.
4. **The viewer lies in failure states.** Network errors become “Document not found”; terminal processing failures become “still processing”; versions-load failures spin forever.
5. **The PDF viewer is not an accessible document reader.** It is canvas-only, and its global arrow-key handler interferes with the whole page.
6. **Mutation failures are still often silent**, especially rename, retry, delete, drag-and-drop moves, and OCR/preview retries.
7. **The data-views foundation has systemic accessibility and responsive defects**: wrong mobile breakpoint, interactive rows without interactive roles, loss of inline-edit state on remount, and a search box that can eat trailing keystrokes.

These are trust-critical defects for a legal product, not cosmetic inconsistencies.

---

## 1. Heuristic scores per surface

Scale: 0–4 per heuristic, 40 maximum. In Operate mode all ten heuristics count, including efficiency and help.

| Surface | Visibility of status | Match with real world | User control | Consistency | Error prevention | Recognition over recall | Efficiency | Aesthetic/minimal | Error recovery | Help/documentation | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Matters list | 3 | 3 | 3 | 2 | 2 | 3 | 2 | 3 | 1 | 1 | **23/40** |
| Matter detail + documents | 2 | 3 | 2 | 2 | 1 | 1 | 2 | 2 | 1 | 1 | **17/40** |
| Library | 2 | 2 | 2 | 2 | 1 | 1 | 2 | 3 | 2 | 1 | **18/40** |
| Upload/move/copy/delete dialogs | 2 | 3 | 2 | 2 | 2 | 2 | 2 | 3 | 2 | 1 | **21/40** |
| Document viewer | 2 | 3 | 2 | 2 | 2 | 2 | 2 | 3 | 1 | 1 | **20/40** |
| Versions | 1 | 3 | 1 | 2 | 2 | 1 | 2 | 3 | 2 | 1 | **18/40** |
| Shared data-views kit | 3 | 3 | 2 | 2 | 2 | 2 | 2 | 3 | 2 | 1 | **22/40** |

Main deductions:

- **Visibility:** silent mutation failures; terminal failures misreported; versions errors hidden.
- **Recognition:** Open, upload-new-version, copy, move, and download are hidden or absent.
- **Efficiency:** no direct row opening for documents, no user-controlled sorting, no direct version upload, no preview of older versions.
- **Error recovery:** generic or absent error copy; several flows provide no retry.
- **Help:** almost no explanation of versioning, library ingestion, memory capacity, folder semantics, or viewer keyboard operation.

---

## 2. Technical audit scores

Scale: 0–4 per dimension, 20 maximum. These are directional static-audit scores, not measurements from a running trace.

| Surface | Accessibility | Performance | Theming/tokens | Responsive | Implementation integrity | Total |
|---|---:|---:|---:|---:|---:|---:|
| Matters list | 2 | 3 | 4 | 2 | 2 | **13/20** |
| Matter detail + documents | 2 | 3 | 3 | 2 | 1 | **11/20** |
| Library | 2 | 3 | 3 | 1 | 1 | **10/20** |
| Upload/move/copy dialogs | 2 | 2 | 3 | 2 | 1 | **10/20** |
| Document viewer | 1 | 2 | 2 | 2 | 1 | **8/20** |
| Versions | 2 | 3 | 3 | 2 | 2 | **12/20** |
| Shared data-views kit | 1 | 2 | 2 | 1 | 1 | **7/20** |

Important positives:

- pdf.js is dynamically imported rather than put in the initial bundle.
- Upload hashing is intentionally sequential, avoiding twenty concurrent 50 MB buffers.
- Folder deletion has a serious stale-count protection flow.
- Move/copy/delete partial-failure reporting is better than the prior audit suggested.
- Reduced motion has a global CSS guard and the citation flash additionally disables itself.

Major technical risks:

- Interactive table rows are focusable but remain semantic `tr`/`li` rows rather than exposed controls.
- The shared mobile transformation happens at a measured container width of **640px**, while LEX-DS-001 has one breakpoint at **768px**.
- Desktop/mobile table trees are mutually exclusive, so crossing the breakpoint remounts rows and destroys component state.
- Raw inputs/buttons bypass the primitive layer in exactly the places where consistency matters most: folder editing, move/copy pickers, PDF page input, preset search, member search.
- Copy-to-matter search uses a tenantless React Query key.

---

## 3. Prior-audit verification

### Confirmed still present

- `MOBILE_BELOW = 640` remains in `components/data-views/data-table.tsx:63`.
- Document rename and retry promises still have no rejection path: `documents-card.tsx:852-860`, `:294`.
- Any document-detail error renders “Document not found”: `document-page.tsx:179-201`.
- Versions-query failure is ignored and produces a permanent loading state: `document-versions-page.tsx:116-117`.
- The PDF viewer still installs a document-level arrow-key listener: `pdf-viewer.tsx:195-207`.
- The duplicate-upload warning still renders a bare stray “A”: `upload-dialog.tsx:553-554`.
- Raw primitive bypasses remain in copy/move/catalog/folder/PDF controls.
- Hard-coded colors remain in the viewer, floating action bar, toggle cell, and status cell.
- The search toolbar can overwrite trailing keystrokes when the debounced parent query catches up: `data-toolbar.tsx:42-58`.
- Matter bulk moves still omit selected folders during `moveItems` construction: `documents-card.tsx:220-229`.
- The Library still lacks upload/open/download/rename document flows.

### Improved or partly fixed since the prior audit

- The upload batch machine is substantially more deliberate: mid-upload additions no longer simply vanish, and completion detection is state-driven.
- Move and copy dialogs now report per-item refusals and offer “Retry refused”.
- Legal-hold deletion paths are unusually careful and explanatory.
- Folder deletion re-fetches impact counts and handles a 409 stale-count conflict.
- Folder-tree keyboard navigation exists, including arrows, selection, and single-character typeahead.
- Tenant isolation is better in several query keys, but **not fixed everywhere**; copy-to-matter still uses `['library-copy-matters', query]`.

### Correction to the prior audit

The drag-and-drop implementations do call the move APIs. The remaining problem is not that drops are literally no-ops; it is that **matter drag-and-drop move failures produce no visible result**, because `executeMove` is fired without surfacing the aggregate result.

---

## 4. Findings

Severity key:

- **P0** — blocks a core/legal-trust task or excludes a class of users.
- **P1** — substantial task failure, misleading state, accessibility/responsive defect, or data-organization risk.
- **P2** — consistency, clarity, efficiency, or polish defect.

| ID | Surface | Finding — what the user sees | Evidence | Severity | impeccable command | Fix sketch |
|---|---|---|---|---|---|---|
| K2-01 | Matters list/detail | Deleting a matter says only its chats are deleted. It does not disclose that documents, folders, versions, and derived artifacts are also permanently destroyed. The user cannot give informed destructive consent. | `components/matters/matters-page.tsx:318`, `matter-page.tsx:507`; F7 brief deletion decision | **P0** | clarify | Load/name exact document and folder impact before confirmation. |
| K2-02 | Matters list/detail | If matter deletion fails, nothing is shown: the promise has no error path and the dialog simply remains in limbo. | `matters-page.tsx:324-333`, `matter-page.tsx:512` | **P1** | harden | Add pending plus inline retryable failure state. |
| K2-03 | Matters mobile | Mobile cards omit chat count and last activity—the two fields used to triage work on desktop. | `matters-mobile.png`; `matters-page.tsx:242-249` | **P1** | adapt | Add compact activity/count line to mobile meta. |
| K2-04 | Matters list | “Last activity” shows an arrow and `aria-sort`, but the sort is fixed and headers are not operable. It looks like a control that does nothing. | `matters.png`; `matters-page.tsx:235`; `data-table.tsx:258-272` | **P2** | clarify | Either implement sorting or visually separate sorted state from controls. |
| K2-05 | Matters list | Times such as “01:28” and “00:49” are ambiguous without date context. | `matters.png`, `matters-dark.png` | **P2** | clarify | Use “Today, 01:28” or full date/time consistently. |
| K2-06 | Matters list | With six rows and one page, the footer still spends space on rows-per-page and four disabled navigation buttons. | `matters.png`; `paged-footer.tsx` | **P2** | distill | Collapse pagination controls when only one page exists. |
| K2-07 | New matter | Inputs permit more characters than validation allows: name `maxLength=240` but validation fails after 120; number 80 vs 64. Users are allowed to type guaranteed-invalid values. | `new-matter-dialog.tsx:138-149`, `:161-169` | **P2** | harden | Align maxLength with server limits and show remaining characters. |
| K2-08 | New matter | Creation failure is reduced to “could not be created”, with no distinction among network, permission, validation, or duplicate/conflict failures. | `new-matter-dialog.tsx:194-196` | **P2** | clarify | Map stable server error codes to specific recovery copy. |
| K2-09 | Matter detail | The Documents section is below the composer, chats, memory, instructions, and pinned skills; at 1440×900 it is not visible in the first viewport. For a matter workspace, the files are effectively buried. | `matter-detail.png`; `matter-page.tsx:316-384` | **P0** | layout | Move Documents beside/above secondary cards or provide persistent section navigation. |
| K2-10 | Matter mobile | On mobile, memory/instructions/skills are explicitly ordered before chats; documents come even later. The primary work record is pushed far down the page. | `matter-page.tsx:330-382` | **P1** | adapt | Put composer → chats → documents before secondary rail on small screens. |
| K2-11 | Matter detail | There is no visible “Back to matters” route. The user must infer sidebar navigation or use the browser back button. | `matter-detail.png`; `matter-page.tsx:274-315` | **P2** | layout | Add the spec-style breadcrumb/back control. |
| K2-12 | Matter detail | Matter settings appears twice side by side: a gear button and “Matter settings” inside the adjacent overflow menu. | `matter-detail.png`; `matter-page.tsx:235-238`, `:301-311` | **P2** | distill | Keep one canonical settings entry. |
| K2-13 | Matter detail | Empty chats is a plain low-contrast sentence rather than the shared empty-state language, despite being a key first-run state. | `matter-detail.png`; `matter-page.tsx:358-361` | **P2** | onboard | Use the standard Empty pattern with explanatory action/context. |
| K2-14 | Matter chats | The row overflow menu contains only “Open chat”, duplicating the row’s primary click/keyboard action. | `matter-page.tsx:546-556` | **P2** | distill | Remove single-action redundant menus. |
| K2-15 | Matter memory | “Memory 0/100” exposes a quota without explaining what counts, whether it is per matter, or what happens at 100. | `matter-detail.png` | **P2** | clarify | Add concise explanatory copy or info tooltip. |
| K2-16 | Matter instructions/skills | Empty instructions and pinned-skills cards state absence but do not teach what useful input looks like or why pinning matters. | `matter-detail.png` | **P2** | onboard | Add examples and outcome-oriented empty copy. |
| K2-17 | Matter documents | A viewer cannot open or download documents from the table at all: rows are not openable and the row menu is rendered only when `canMutate`. | `documents-card.tsx:642-650`, `:702-710`, `:792-801` | **P0** | harden | Provide viewer-visible Open/Download actions independent of mutation rights. |
| K2-18 | Matter documents | Even editors cannot click a document row to open it; only folder rows are openable. Open is hidden inside the overflow menu. | `documents-card.tsx:642-650`, `:267-273` | **P1** | polish | Make ready document rows directly openable. |
| K2-19 | Matter documents | “Open” uses `window.location.href`, causing a full application reload instead of client-side navigation. | `documents-card.tsx:270-272` | **P2** | harden | Use the Next.js router/link navigation path. |
| K2-20 | Matter documents | There is no direct “Upload new version” action. The user must know to re-upload a file with exactly the same name and then notice the duplicate-choice control. | `documents-card.tsx:263-349`; `upload-dialog.tsx:316-320` | **P1** | onboard | Add a role-gated Upload-new-version entry on the document/row. |
| K2-21 | Matter documents | Rename failure is silent: no `.catch`, no dialog error, no toast. | `documents-card.tsx:852-860` | **P1** | harden | Keep dialog open with an inline retryable error. |
| K2-22 | Matter documents | Submitting a blank rename silently does nothing. | `documents-card.tsx:848-851` | **P2** | harden | Disable submit or show required-field validation. |
| K2-23 | Matter documents | Processing retry failure is silent; the menu closes or nothing visible happens. | `documents-card.tsx:289-295` | **P1** | harden | Surface retry failure at row level or in a toast/live region. |
| K2-24 | Matter bulk move | Selected folders are silently omitted from bulk moves: `moveItems` emits only documents, so the dialog reports moving fewer items than selected and folders stay behind without explanation. | `documents-card.tsx:220-229`, `:821-825` | **P1** | harden | Include folders in the move manifest or exclude them explicitly with copy. |
| K2-25 | Matter drag/drop | Drag-and-drop move failures are invisible. The API aggregate is computed but never displayed outside the dialog flow. | `documents-card.tsx:691-698` | **P1** | harden | Use the same refusal/status panel or toast/live region as dialog moves. |
| K2-26 | Upload | Directory upload is absent despite the F7.2 requirement to recreate dropped folder structure. The input is file-only and dropped files are flattened. | `upload-dialog.tsx:475-487`; F7.2 lines 103-111 | **P1** | harden | Implement directory traversal/tree reconstruction or explicitly scope it out. |
| K2-27 | Upload | Once files are queued, the user cannot remove a mistaken file or cancel one file individually; the only control cancels the whole session. | `upload-dialog.tsx:489-620` | **P1** | harden | Add per-row remove/cancel before and during upload. |
| K2-28 | Upload | One upload failure marks every queued/choice/uploading entry as “Upload failed”, including files never attempted. There is no reason and no retry. | `upload-dialog.tsx:360-372`, `:539-544` | **P1** | harden | Track failures per file and preserve unaffected queued files. |
| K2-29 | Upload | Cancel does not abort in-flight XHR work; session-cancel failure is swallowed. Network work can continue after the dialog disappears. | `upload-dialog.tsx:204-211`, `:98-122` | **P1** | harden | Hold XHR references, abort them, and report cancellation failure honestly. |
| K2-30 | Upload | The drop zone has no active drag-over visual state, so users do not get confirmation before releasing files. | `upload-dialog.tsx:456-460` | **P2** | polish | Add a tokenized drag-active treatment. |
| K2-31 | Upload | The duplicate warning literally renders a detached “A” after the alert icon because whitespace/JSX composition is wrong. | `upload-dialog.tsx:552-555` | **P2** | typeset | Repair the sentence composition. |
| K2-32 | Upload | The mutually exclusive duplicate choice is two `aria-pressed` buttons, not radio semantics; assistive technology does not get a proper one-of-two choice. | `upload-dialog.tsx:557-584` | **P2** | harden | Use a radio group or segmented control with correct semantics. |
| K2-33 | Move dialog | Initial folder-tree load failure is silent: `load` has no `catch`, so the user sees an empty or incomplete tree with no error/retry. | `folders/move-to-dialog.tsx:92-112` | **P1** | harden | Track load errors per level and offer retry. |
| K2-34 | Move/copy tree | Root metadata is hard-coded as “Library root” even when the picker is moving matter documents or copying into a matter. | `folders/move-to-dialog.tsx:286-294` | **P2** | clarify | Use the caller-provided root label everywhere. |
| K2-35 | Move dialog | The current root destination is never disabled because only non-null folder rows can be marked current; items already at root can be “moved” to root again. | `folders/move-to-dialog.tsx:116-119` | **P2** | harden | Treat root as current when `currentFolderId` is null. |
| K2-36 | Move dialog | Folder filtering shows matching nested folders without their ancestor context; duplicate folder names become indistinguishable. Filtering also removes the root row. | `folders/move-to-dialog.tsx:141-148` | **P2** | clarify | Render path breadcrumbs in filtered rows and keep root selectable. |
| K2-37 | Folder picker | “Empty folder” only means zero direct documents; the folder may contain nested subfolders and many descendants. | `folders/move-to-dialog.tsx:288-293` | **P2** | clarify | Say “No direct documents” or compute descendant counts. |
| K2-38 | Move dialog | Creating a folder with a blank name silently returns with no validation. | `folders/move-to-dialog.tsx:439-447` | **P2** | harden | Disable creation or show a required-name error. |
| K2-39 | Copy to matter | If the matter search request fails, the UI says “No matters match.” A system failure is misrepresented as an empty result set. | `library/copy-matter-dialog.tsx:197-205` | **P1** | harden | Add an explicit load-failure state with retry. |
| K2-40 | Copy to matter | The matter-search React Query key omits organization/user scope. Switching tenants can reuse cached matters under the same query key. | `library/copy-matter-dialog.tsx:81-94` | **P1** | harden | Include org/user/scope in the key. |
| K2-41 | Copy to matter | After choosing a nested folder, the confirmation strip says only “Selected folder”, not its name or path. The final destructive/organizational decision is under-specified. | `library/copy-matter-dialog.tsx:235-241` | **P1** | clarify | Display the full selected matter/folder path. |
| K2-42 | Copy to matter | With a mixed document+folder selection, copy silently copies only documents; folders are ignored without warning. | `library/library-page.tsx:1270-1276`; `copy-matter-dialog.tsx:101-106` | **P1** | harden | Either disable mixed copy or state exactly what will be excluded. |
| K2-43 | Copy/move pickers | `role=listbox/option` is layered over buttons, but there is no listbox keyboard model or active-descendant behavior; disabled options remain focusable/clickable and merely no-op. | `copy-matter-dialog.tsx:147-195` | **P1** | harden | Implement a real listbox or remove listbox roles and use a plain button list. |
| K2-44 | Library | There is no upload entry point at all: no upload button, no external-file drop zone, no directory upload, and no Library upload session API use. Only “New folder” is offered. | `library.png`; `library-page.tsx:972-1004`; `rg` found no Library upload integration; F7.2 lines 28/91/109 | **P0** | onboard | Implement button + drag/drop + directory upload for Library collections. |
| K2-45 | Library | Library documents cannot be opened. Rows are not openable, document menus contain only Delete, and the existing DOCX editor route is effectively orphaned. | `library-page.tsx:759-777`, `:1088-1094`; F7.2 line 131 | **P0** | harden | Route documents into the shared viewer/editor experience. |
| K2-46 | Library | There is no download action for library documents. Firm-library read users therefore cannot actually use the content except by copying it into a matter. | `library-page.tsx:759-777` | **P1** | harden | Add role-appropriate download/open actions. |
| K2-47 | Library | There is no document rename action even though the permissions matrix grants rename control. | `library-page.tsx:759-777`; F7.2 lines 28-30 | **P1** | harden | Add rename with proper inline/server error handling. |
| K2-48 | Library | Per-row document actions are reduced to Delete; move/copy are only discoverable after selecting rows and waiting for a floating bar. | `library-page.tsx:739-777`, `:1226-1279` | **P1** | polish | Put Open/Download/Copy/Move/Rename in the row menu by role. |
| K2-49 | Library empty | Empty copy says “Add documents or create folders”, but the only action is “New folder”. There is no way to add documents. | `library.png`; `library-page.tsx:1175-1188` | **P1** | onboard | Make Upload the primary empty-state action once implemented. |
| K2-50 | Library search | Search results are flat filename matches with no folder path, so same-named precedents/templates cannot be distinguished. | `library-page.tsx:459-481`, `:1084-1158` | **P1** | clarify | Include collection path/breadcrumb in each result. |
| K2-51 | Library table | Seven fixed metadata columns consume roughly 700px before the file name, causing heavy truncation and repetitive em-dash folder rows at desktop width. | `library.png`; `library-page.tsx:664-738` | **P2** | layout | Move secondary metadata into a subline/detail panel or responsive column set. |
| K2-52 | Library navigation | Files/Templates tabs, Personal/Firm tabs, and breadcrumbs stack into three competing navigation rows before the toolbar. | `library.png`; `library-page.tsx:820-970` | **P2** | distill | Integrate scope and collection selection into one clearer navigation model. |
| K2-53 | Preset catalog | Preset preview/download is explicitly absent even though the brief requires preview and download. | `preset-catalog.tsx:53-55`; F7.2 lines 72-76/126 | **P1** | harden | Implement byte preview/download or revise the approved requirement. |
| K2-54 | Preset catalog | Catalog load failure has no retry button. | `preset-catalog.tsx:366-370` | **P1** | harden | Add standard ListFailure/retry state. |
| K2-55 | Library summary | “20 results loaded” is implementation language, not a user-meaningful count; it does not distinguish total matches from currently loaded rows. | `library-page.tsx:781-787` | **P2** | clarify | Say “Showing 20 results” plus total when known. |
| K2-56 | Library editor | The inline folder editor uses a raw 34px input rather than the 36px input primitive, producing visual and behavioral drift in the most stateful row. | `library-page.tsx:153-213` | **P2** | extract | Reuse the Input primitive or codify a kit row-editor primitive. |
| K2-57 | Document viewer | Every detail-query failure becomes “Document not found”, including network failure, server failure, and timeout. This directly violates the product’s honest-states principle. | `document-page.tsx:179-201` | **P0** | harden | Branch 404/access vs recoverable load failure with retry. |
| K2-58 | Document viewer | If the auxiliary matter query is pending or fails, the document still renders without shell header, title, download, correct role, or actions; access silently degrades to viewer. | `app/(workspace)/matters/[id]/documents/[documentId]/page.tsx:57-73`; `document-page.tsx:140`, `:146-165` | **P1** | harden | Model matter metadata loading/error explicitly before downgrading chrome/access. |
| K2-59 | Document viewer | A terminally failed version is described as “still processing”; only blocked has distinct copy. The interface falsely implies waiting will help. | `document-page.tsx:351-356` | **P0** | clarify | Render failure reason and role-appropriate retry/download path. |
| K2-60 | Document viewer | A ready but unsupported/unexpected media type returns `null`, producing a blank content area with no state at all. | `document-page.tsx:283` | **P1** | harden | Add unsupported-preview state with download. |
| K2-61 | Document viewer | If the lazy pdf.js document load fails, the UI offers download but no retry. A transient network/range failure is terminal in-product. | `document-page.tsx:416-421` | **P1** | harden | Add retry that recreates the loader. |
| K2-62 | Document viewer | OCR and preview retry calls have no rejection handling; failure is silent. | `document-page.tsx:263-267`, `:338-342` | **P1** | harden | Show retry failure inline or via announced toast. |
| K2-63 | PDF viewer | Arrow keys are captured on `window.document` regardless of focus. They fire while typing in inputs, using menus, or interacting elsewhere on the page. | `pdf-viewer.tsx:195-207` | **P1** | harden | Scope shortcuts to the viewer region and ignore editable/interactive targets. |
| K2-64 | PDF viewer | The document is a canvas bitmap with only “Page N” as a label. Screen-reader users cannot read the actual document content in the in-app viewer. | `pdf-viewer.tsx:492-495` | **P0** | harden | Provide an accessible text layer/semantic reading mode or explicit accessible alternative. |
| K2-65 | PDF viewer | Arrow-key navigation is undocumented; users must discover it accidentally. | `pdf-viewer.tsx:263-385` | **P2** | onboard | Add shortcut help/tooltips. |
| K2-66 | PDF viewer | Toolbar icon-only controls have accessible names but no tooltips, contrary to the data-view icon-button guidance; at 28px they are also visually dense. | `pdf-viewer.tsx:273-385` | **P2** | polish | Add tooltips and align control sizing. |
| K2-67 | PDF viewer | Fit-width measurement listens only to window resize. Sidebar/container layout changes can leave the scale stale because the container itself is not observed. | `pdf-viewer.tsx:127-138` | **P2** | adapt | Use ResizeObserver on the viewer root. |
| K2-68 | PDF viewer | Page-render failures are swallowed by the serialized render chain; the user can be left with a blank canvas and no error state. | `pdf-viewer.tsx:177-186` | **P1** | harden | Capture render errors and show retry/page failure. |
| K2-69 | PDF viewer | Invalid or out-of-range page input silently reverts/clamps with no explanation. | `pdf-viewer.tsx:303-313` | **P2** | clarify | Validate inline and name the valid range. |
| K2-70 | PDF viewer | Citation highlighting hard-codes red tint/ring values instead of tokens, duplicating brand values outside the theme system. | `pdf-viewer.tsx:502` | **P2** | extract | Move citation colors into documented tokens. |
| K2-71 | PDF viewer | Multi-page low-confidence copy joins pages with repeated “and” (“1 and 3 and 8”), which becomes unreadable on long lists. | `pdf-viewer.tsx:429-432` | **P2** | typeset | Use compact ranges/counts plus details. |
| K2-72 | PDF viewer | Zooming from fit-width pretends the current zoom is 150%, an arbitrary jump unrelated to the actual computed fit scale. | `pdf-viewer.tsx:215-230` | **P2** | harden | Derive the nearest step from the real effective scale. |
| K2-73 | Versions | Older versions cannot be opened in the viewer—only downloaded, renamed, restored, or deleted. A lawyer cannot inspect v1 before deciding whether to restore it, despite F7 requiring older versions to be openable. | `version-list.tsx:41-70`; F7 line 47 | **P0** | harden | Add an Open/view action and version-aware viewer route. |
| K2-74 | Versions | If the versions query fails, the page remains “Preparing the versions…” forever; `versions.isError` is never rendered. | `document-versions-page.tsx:36-41`, `:116-117` | **P1** | harden | Add retryable versions load failure. |
| K2-75 | Versions | Dates omit time, so multiple versions uploaded on the same day are hard to distinguish except by number. | `version-list.tsx:100-105` | **P2** | clarify | Include time or relative timestamp. |
| K2-76 | Versions | Blank version rename silently no-ops. | `version-action-dialogs.tsx:124-126` | **P2** | harden | Validate/disable the submit action. |
| K2-77 | Versions | “Original file name” is implementation-oriented and ambiguous next to document display name; users may not know which object they are renaming. | `version-action-dialogs.tsx:119-148` | **P2** | clarify | Explain display-name vs immutable original filename semantics. |
| K2-78 | Versions | The current tag is lowercase “current” while surrounding UI uses normal sentence capitalization. | `version-list.tsx:79-83` | **P2** | typeset | Capitalize consistently or use a documented badge style. |
| K2-79 | Data views | The mobile transformation happens at 640px while LEX-DS-001 specifies below 768px. Tablets and narrow desktop panes get compressed desktop tables exactly where the spec says they should stack. | `data-table.tsx:63`, `:134`; LEX-DS-001 frontmatter `breakpoints: [768px]` | **P1** | adapt | Align breakpoint and test 640–767px layouts. |
| K2-80 | Data views | Keyboard-focusable rows are still semantic `tr`/`li` elements. `aria-label` can override the row’s real content without exposing an interactive role, so assistive technology does not reliably know the row is activatable. | `data-table.tsx:140-152`, `:171-184`, `:286-299` | **P1** | harden | Use a real row-action control or a supported grid/row-action pattern. |
| K2-81 | Data views | Desktop and mobile row trees are mutually exclusive; crossing the container breakpoint remounts rows and destroys inline editor drafts/focus/state. | `data-table.tsx:63-75`, `:158-223` | **P1** | adapt | Preserve row component state or avoid remounting through responsive rendering. |
| K2-82 | Data toolbar | Fast typing can lose trailing characters when the debounced server query is written back into the input. | `data-toolbar.tsx:42-58` | **P1** | harden | Only synchronize when the input is not dirty/focused or track the latest local edit. |
| K2-83 | Data views | Column definitions expose `sortable`, and versions mark Uploaded sortable, but DataTable never turns headers into operable sort controls. | `version-list.tsx:95-99`; `data-table.tsx:236-276` | **P2** | harden | Implement sort buttons or remove the misleading API/property. |
| K2-84 | Data tabs | Arrow navigation depends on fragile `parentElement.children` indexing rather than refs/ids and lacks the full expected tab keyboard behavior. | `data-list-page.tsx:24-35` | **P2** | harden | Implement roving tabindex with explicit refs plus Home/End. |
| K2-85 | Shared theming | Hard-coded hex/status colors bypass tokens in floating actions, toggles, document status, and citation highlights, weakening dark-theme and brand governance. | `floating-action-bar.tsx:50`; `cells.tsx:120`; `document-status.tsx:70`; `pdf-viewer.tsx:502` | **P2** | extract | Replace with semantic tokens and document any missing ones. |
| K2-86 | Shared primitives | Raw buttons/inputs remain in target surfaces—10 in matters, 5 in Library, 5 in data-views by static count—bypassing shared height/focus/error behavior. | static `rg` count; examples `copy-matter-dialog.tsx:139`, `move-to-dialog.tsx:218`, `pdf-viewer.tsx:296` | **P2** | extract | Extract the repeated search/page/folder-control patterns into primitives. |

---

## 5. Top 10 fixes, ranked

1. **Complete the Library core loop.** Implement upload (button, drag/drop, directory), open/viewer, download, rename, and role-appropriate row actions. Without this, the Library is an organizational dead end rather than a reusable document system.
2. **Make matter documents openable for every role.** Viewer-visible Open/Download actions first; then direct row activation for ready documents. This is the single largest matter-productivity defect.
3. **Repair document honesty.** Distinguish 404/access from network/server failure, render terminal processing failure as failure, and add retryable versions/pdf load failures.
4. **Make the PDF viewer accessible and keyboard-safe.** Scope shortcuts correctly and provide a semantic text/reading alternative rather than a canvas-only document.
5. **Let users inspect older versions before acting.** Add version-aware Open/Preview; fix versions-query failure. Restore without inspection is not a defensible legal workflow.
6. **Restructure the matter page around matter work.** Bring Documents into the first viewport and put chats/documents before memory/instructions/skills on mobile.
7. **Fix bulk organizational correctness.** Include or explicitly exclude folders in moves, surface drag-and-drop outcomes, stop silently ignoring folder selections in copy, and name exact destinations.
8. **Fix destructive consent and mutation feedback.** Matter deletion must enumerate document impact; rename/retry/delete/OCR/preview failures need visible, retryable states.
9. **Harden upload as a batch system.** Per-file remove/cancel/retry/error reasons, no mass-marking unattempted files as failed, real cancellation, and directory upload.
10. **Repair the data-views foundation once.** Correct 768px behavior, interactive-row semantics, toolbar dirty-state handling, sorting semantics, and breakpoint remounting. Every current and future list benefits.

---

## 6. What I could not verify

1. **No valid screenshot of a Library collection/folder view.** `library.png` and `library-collection.png` are byte-identical; navigation capture failed.
2. **No visual evidence** for the document viewer, versions page, upload dialog, move dialog, copy dialog, Library dark mode, or Library mobile.
3. **No live keyboard/screen-reader pass.** Focus order, announcement behavior, menu/typeahead behavior, and dialog containment are inferred statically.
4. **No axe scan or WCAG contrast measurement was executed** against a running instance. Token contrast values come from the design spec; implementation-level contrast was not measured.
5. **No slow-network or failure-injection run.** Claims about silent failures are code-verified, but exact visual timing/loading behavior was not observed.
6. **No large-file performance trace.** Upload memory/CPU behavior, pdf.js render time, range-request behavior, and large-folder polling cost were not measured.
7. **No real-device mobile/touch audit.** Mobile observations are based on one 390×844 screenshot and source inspection.
8. **The sample data is repetitive and unrealistic** (“Sample Matter” repeated everywhere), which limits evaluation of truncation, disambiguation, sorting, and real-world scanability.
9. **The DOCX editor itself was outside the requested core** except where it intersects the document route; its editing canvas, tracked changes, locks, and save pipeline were not audited here.
10. **Backend correctness/security**—RLS, ethical-wall enforcement, malware scanning, encryption, object storage, and audit events—was not independently verified. This review covers frontend behavior and contract-visible states only.
