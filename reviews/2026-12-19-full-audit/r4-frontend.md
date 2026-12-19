# R4 — LEXON frontend UI/UX code-quality and bug audit

Audit target: `/Users/pahle/Developer/Work/lexon-ai-v6/frontend/src`, compared with `docs/specs/LEXON-03-DESIGN-SYSTEM.md` (LEX-DS-001 v3.7). Working-tree HEAD observed: `1a96917e` on `main` (plus unrelated untracked files). This was a read-only audit: I did not modify the product repository, install anything, or run builds/tests. Paths below are relative to `frontend/src` unless stated otherwise.

## Executive read

The frontend is not a rough edge problem; it is a consistency and state-ownership problem. The design tokens are mostly present in `app/globals.css`, the API transport is unusually disciplined (`lib/request-json.ts` validates responses with zod and uses a timeout), and the app has many thoughtful comments explaining prior defects. But the implementation repeatedly bypasses its own primitives, opens parallel UI systems beside the design system, and handles asynchronous UI with ad-hoc local state instead of a coherent query-key/mutation/error policy.

The most damaging user-facing pattern is asynchronous silence: failed document retries vanish with no feedback, failed list loads become either “not found” or permanent loading, stream/socket failures leave stale data visible as if live, and organization switching does not reliably clear tenant-scoped query data. The second most damaging pattern is keyboard accessibility: important surfaces (tabular grid, quick-action ordering, custom dialogs) are mouse-first despite the spec explicitly requiring full keyboard paths.

## 1. Consistency audit

### 1.1 Duplicated and parallel primitives

Counts from `.tsx` files under `frontend/src`:

| Primitive | Design-system usage | Raw/local usage |
|---|---:|---:|
| Buttons | `<Button>`: 272 uses in 96 files | `<button>`: 84 uses in 47 files (83 uses in 46 files even excluding `components/ui`) |
| Inputs | `<Input>`: 47 uses in 28 files | `<input>`: 19 uses in 16 files |
| Textareas | `<Textarea>`: 16 uses in 11 files | `<textarea>`: 4 uses in 4 files |
| Selects | no consistent UI primitive observed | `<select>`: 9 uses in 7 files |

Examples of bypasses:

- `components/tabular/tabular-share-dialog.tsx:122-130` uses a raw `<input>` with hand-written classes; `:132-139` uses a raw `<select>`.
- `components/tabular/tabular-column-dialog.tsx:59-64` and `:92-99` use raw input/textarea rather than the field/input components.
- `components/chat/quick-actions-manage.tsx:175-193` hand-builds a `role="switch"` button instead of using the switch primitive.
- `components/chat/quick-actions-pills.tsx:116-130` and `:131-140` are raw pill buttons; that may be intentional visually, but they reimplement focus/disabled styling rather than composing a primitive.
- `components/matters/documents/pdf-viewer.tsx:296-314` uses a raw number input in the toolbar.

There are also **three empty-state vocabularies**:

1. shadcn/base `components/ui/empty.tsx`;
2. page-level `components/states/page-states.tsx`;
3. data-view state components under `components/data-views/`.

Plus many one-off inline empty/failure blocks. Examples:

- `components/matters/documents/documents-card.tsx:620-635` custom “No documents yet” layout.
- `components/library/preset-catalog.tsx:416-420` bare `<li>No presets match.</li>`.
- `components/library/preset-catalog.tsx:361-369` custom spinner text and non-retry error block.
- `components/chat/chat-search.tsx:203-224` uses the shadcn `Empty` family, with a different visual treatment from `page-states`.

Loading is similarly inconsistent: `quick-actions-manage.tsx:136-142` hand-rolls `animate-pulse` rows instead of `Skeleton`; `preset-catalog.tsx:361-365` shows spinner plus text despite the spec's skeleton-row rule for list loading; `preset-catalog.tsx:367-369` shows a bare error sentence with no retry path, unlike the standard list-failure pattern.

### 1.2 Hard-coded colors and token bypasses

The spec is explicit: “Do not hard-code colors; colors come from the tokens.” Yet raw palette colors and hexes remain in product UI:

- `components/ui/badge.tsx:15` — `dark:text-[#f77a81]`.
- `components/ui/sheet.tsx:31` — `bg-[rgba(8,6,6,0.45)]`.
- `components/settings/usage-settings.tsx:105,118` — raw `amber-500/amber-700` palette rather than warning tokens.
- `components/tabular/tabular-grid.tsx:69,84,277,292` — raw `amber-600`, `emerald-600`, `sky-600` palette colors for semantic cell states.
- `components/tabular/tabular-cell-drawer.tsx:228,236,244` — same raw semantic palette.
- `components/tabular/tabular-review-page.tsx:442,447` — raw emerald/amber status colors.
- `components/tabular/tabular-reviews-page.tsx:59` — raw status palette.
- `components/data-views/cells.tsx:120` — `bg-[#2F8F5B]`.
- `components/floating-action-bar.tsx:50` — `text-[#F0646C]`.
- `components/matters/documents/document-status.tsx:70` — `text-green-700`.
- `components/matters/documents/pdf-viewer.tsx:502` — `bg-[#F7E6E8]`.
- `lib/quota-events.tsx:117` — raw amber palette.

`chat-search.tsx:294` uses `dark:bg-[#4A1E23]`; I did **not** count that as a violation because the spec explicitly sanctions that dark tint.

A narrow scan of class-bearing lines found **710 Tailwind arbitrary-value suffixes in 120 files** (`text-[32px]`, `max-w-[920px]`, `rounded-[10px]`, etc.). Many are spec-mandated exact pixel values, so this is not automatically a violation. The problem is that there is no visible rule separating sanctioned measurements from local invention. The result is typography drift:

- `components/shell/page-header.tsx` — `text-2xl font-bold`.
- `components/skills/skill-detail-page.tsx` — `text-2xl font-semibold tracking-tight`.
- `components/tabular/tabular-new-review-page.tsx` — `text-xl font-medium`.
- `components/tabular/tabular-review-page.tsx:321` — `font-serif text-[24px]`.
- `components/data-views/record-page.tsx` — responsive `text-[26px] md:text-[30px]`.
- several workflow/detail pages — `font-serif text-[32px]`.

These are not one type scale; they are several page-level design languages coexisting.

### 1.3 Dialogs and menus

Base UI dialogs exist, but tabular review uses fixed-position hand-built modal shells:

- `components/tabular/tabular-share-dialog.tsx:95-100`
- `components/tabular/tabular-column-dialog.tsx:46-51`
- `components/tabular/tabular-document-picker.tsx:40-45`

They declare `aria-modal="true"` but are not built on the shared dialog primitive and do not implement the expected modal behavior (see bugs 22–24). Composer pickers also implement custom popovers manually (`components/chat/composer-document.tsx:100-114`, `composer-workflow.tsx:106-120`). This is exactly the kind of parallel UI system the design spec is supposed to prevent.

### 1.4 Breakpoints and layout

LEX-DS-001 permits one breakpoint: 768px. Usage is mostly `md:`/`max-md:` but not exclusively:

- `md:` about 194 occurrences; `max-md:` about 137.
- `sm:` about 13; `lg:` about 6 in the scanned TSX output.
- `components/data-views/data-table.tsx:63-93` switches mobile/desktop rendering in JavaScript at a measured **640px** container width, not the spec's 768px CSS breakpoint. Its own comment at `:72-76` documents a remount defect that destroys inline editor state (“xhibits” flake) and is only partially fixed.
- `components/tabular/tabular-chat-panel.tsx:49` and `modules/docx-editor/editor-shell.tsx:560,569` use nonstandard large-viewport behavior.

The thread viewport uses `overflow-x-auto` (`components/assistant-ui/elements/thread.aui.tsx:348`), meaning overflow is often converted into a horizontal scrollbar rather than designed away. That is a symptom, not a solution.

## 2. Likely user-visible bugs — 30 concrete cases

Severity means user impact, not implementation difficulty.

1. **High — tenant cache isolation is structurally incomplete.** `lib/tenant-queries.ts:7-9` cancels/removes only the `['tenant']` query family on organization transition. `components/shell/workspace-provider.tsx:333-345` then only clears account/platform/organizations on user change and merely invalidates `['organizations']` on org change. Most feature keys do not start with `tenant` (22 distinct first segments observed: `matters`, `documents`, `quick-actions`, `workflows`, `library`, `tabular-review`, etc.). Scenario: switch organizations after using feature screens; stale cached data survives and can render if keys are not org-scoped.

2. **High — quick actions are cached without org scope.** `components/chat/quick-actions-pills.tsx:46-50` and `components/chat/quick-actions-manage.tsx:56-60` both use `queryKey: ['quick-actions']`. Backend quick actions are keyed by organization+user. Scenario: open org A's new-chat page, switch to org B, return; org A's pills can be reused because React Query sees the same key.

3. **Medium — quick-action workflow picker cache is also unscoped.** `components/chat/quick-actions-manage.tsx:61-65` uses `['workflows','qa-picker']` with no organization id, unlike the main workflows page which correctly includes `scope.orgId` (`workflows-page.tsx:63-71`). Scenario: the manage dialog can offer org A workflows while the user is in org B; clicking then fails or binds the wrong visible title depending on backend authorization.

4. **Medium — member search cache leaks across organizations.** `components/workflows/workflow-share-dialog.tsx:100` and `components/skills/skill-share-dialog.tsx:106` use `['org-member-search', query]` with no org id. Scenario: search “andi” in one organization, open share UI in another, and the previous organization's members can appear from cache.

5. **Medium — quick-action chip attachment is a fire-and-forget race.** `quick-actions-pills.tsx:76-106` starts `workflowsClient.read()` and immediately inserts the prompt. The chip arrives whenever the read finishes; there is no correlation, pending state, cancellation, or ordering guarantee. The comment even acknowledges revoked-mid-click behavior. Scenario: click a pill on a slow network; the prompt appears instantly but the workflow chip appears later, or never, with no explanation.

6. **Medium — quick-action document attachment uses brittle DOM coupling.** `quick-actions-pills.tsx:100-102` calls `document.querySelector('[data-composer-attach]')?.click()` inside `requestAnimationFrame`. Scenario: multiple composers, a renamed/missing data attribute, or a picker that has not mounted means nothing happens; the user is not told the required document was never attached.

7. **Low — quick-action list failure silently removes functionality.** `quick-actions-pills.tsx:71-74` returns `null` whenever `list.data` is absent, including error. Scenario: one failed request makes all quick actions vanish with no retry or indication.

8. **Medium — quick-action order can be overwritten while editing.** `quick-actions-manage.tsx:71-74` copies query data into local `rows` whenever `list.data` changes. Scenario: drag rows, a background refetch resolves before persistence completes, and the in-flight visual order is overwritten.

9. **Medium — quick-action reorder can partially persist and never resynchronize.** `quick-actions-manage.tsx:99-113` issues independent updates in `Promise.all`; on failure it only sets an error and does not rollback or refetch. Scenario: one update fails after others succeed; the visible order and server order diverge until a later manual refresh.

10. **High — drag-and-drop ordering has no keyboard alternative.** `quick-actions-manage.tsx:145-162` implements reorder solely through HTML5 drag events on `<li>`. Scenario: keyboard-only and many touch users cannot reorder quick actions, despite the spec's full keyboard-operation requirement.

11. **High — debounced search can eat trailing keystrokes.** `components/data-views/data-toolbar.tsx:43-56` resets local `text` whenever the `query` prop changes. Scenario: type “abcd”; the debounce for “abc” fires, the parent writes `query=abc`, the effect resets the input to “abc”, and the already typed “d” disappears. This is a classic controlled/debounced feedback loop.

12. **High — bulk Move silently drops selected folders.** `components/matters/documents/documents-card.tsx:218-229` builds `moveItems` only for `row.type === 'document'`, while selection labels and rows include folders (`:702-709`) and `executeMove` explicitly supports folders (`:236-244`). Scenario: select two folders and one document, choose “Move to…”; only the document appears/moves, with no warning that folders were discarded.

13. **Medium — drag/drop move failure is silent.** `documents-card.tsx:691-698` calls `void executeMove(...)` directly on drop. `executeMove` can reject at `:241-244`, but this path has no `.catch`. Scenario: network/server failure during drag-drop produces an unhandled rejection and the row appears not to move; no error explains why.

14. **Medium — document rename failure is silent.** `documents-card.tsx:847-861` calls `client.rename(...).then(...).finally(...)` with no `.catch`. Scenario: rename fails; pending state clears, dialog stays open, no validation/server error appears, and the console gets an unhandled rejection.

15. **Medium — document processing retry failures are silent in several places.** Examples: `documents-card.tsx:293-295`, `:458-469`, `:490-493`; `document-header.tsx:67-71`; `document-page.tsx:263-267` and `:338-342`. Scenario: malware/OCR/preview retry fails; the user clicks Retry and sees no acknowledgement, no error, and no state change.

16. **High — any document detail error is misreported as “not found”.** `components/matters/documents/document-page.tsx:179-201` treats every query error as deletion/access loss and offers only “Back to the matter”. Scenario: a transient 500 or offline request permanently misleads the user into thinking the document is gone; there is no retry.

17. **High — versions list errors become endless loading.** `components/matters/documents/document-versions-page.tsx:36-40` fetches versions with `retry:false`, but `:116-117` renders `LoadingState` whenever `!versions.data`, regardless of `versions.isError`. Scenario: versions endpoint fails once; spinner/loading copy remains forever.

18. **Medium — matter-detail failure silently downgrades chrome/access.** `app/(workspace)/matters/[id]/documents/[documentId]/page.tsx:56-70` ignores matter query error/loading; `document-page.tsx:140-141` defaults missing matter access to `'viewer'`. Scenario: owner opens a document while the matter detail request fails; breadcrumb/header actions disappear or mutate controls are hidden as if they were a viewer.

19. **High — PDF viewer hijacks arrow keys globally.** `components/matters/documents/pdf-viewer.tsx:195-207` registers a document-level keydown listener and always prevents default on ArrowLeft/ArrowRight. It does not check whether focus is inside the viewer or whether the target is an input/dialog/menu. Scenario: press arrow keys while editing the page number, rename text, or another overlay field; the PDF changes pages instead of moving the caret.

20. **Medium — duplicate-upload UI literally renders a stray “A”.** `components/matters/documents/upload-dialog.tsx:553-555` contains `<CircleAlertIcon ... />A document with this name exists`. Scenario: every duplicate-choice row shows a stray capital A before the sentence.

21. **Medium — files added during an active upload are never picked up by that batch.** `upload-dialog.tsx:285-299` snapshots `entriesRef.current` once when the machine starts. Later additions remain `queued`; completion detection at `:405-413` treats them as pending and prevents close, but nothing restarts the machine. Scenario: drop more files while upload is running; after current files finish, the new files sit “Queued” indefinitely unless the user manually clicks Upload again.

22. **High — tabular grid is not operable as a grid by keyboard.** `components/tabular/tabular-grid.tsx:199-237` arrow keys merely scroll the outer region; extraction cells are `tabIndex={-1}` and only `onClick` opens the drawer (`:262-305`). No roving focus, Enter/Space activation, or focus-managed path into the drawer exists. Scenario: keyboard users cannot inspect or edit cell evidence, despite spec §5.7 requiring keyboard navigation across cells and a focus-managed drawer path.

23. **High — tabular modal dialogs are not modal in behavior.** `tabular-share-dialog.tsx:95-100`, `tabular-column-dialog.tsx:46-51`, and `tabular-document-picker.tsx:40-45` are fixed divs with `aria-modal="true"` but no shared Dialog primitive, no overlay/inert background, no focus trap, no initial-focus logic, and no focus restoration. Scenario: keyboard focus can escape behind the “modal”; screen-reader users receive a modal claim that the implementation does not honor.

24. **Medium — tabular share list load failure is unhandled.** `tabular-share-dialog.tsx:36-44` calls `client.listShares(...).then(...)` with no rejection handler. Scenario: shares endpoint fails; unhandled rejection, no error copy, and the people list remains empty/loading-looking.

25. **Medium — export progress events can be lost permanently.** `tabular-review-page.tsx:183-188` updates export state only if `current` already exists; the POST response sets that state only later at `:347-352`. Scenario: a fast `export_status` SSE event arrives before the POST promise resolves; it is discarded, and because later updates also require existing state, the toast can remain “Export queued” forever.

26. **Medium — export toast hard-codes the wrong file name.** `tabular-review-page.tsx:581-586` always says `vendor-agreement-risk-matrix.xlsx`. Scenario: export any other review; the UI names a fictitious file and undermines trust in the audit/export copy.

27. **Medium — streamed cell completion does not include the extracted value.** `shared/src/tabular-review.ts:449-456` defines `cell_status` as only status+version; `components/tabular/tabular-review-page.tsx:50-62` therefore updates only status/version. Unless a separate invalidation arrives promptly, a cell can flip to “done” while still showing no extracted value/citations until the whole run finishes. Scenario: during a long run users see empty “done” cells and cannot tell whether extraction produced nothing or the UI is stale.

28. **Medium — tabular stream failure is invisible.** `useTabularStream` (`tabular-review-page.tsx:67-118`) installs no EventSource error/status handler and renders no disconnected/stale indicator. Scenario: SSE disconnects or is blocked; the grid silently stops updating while continuing to look live.

29. **Medium — column dialog validates label but not the extraction question.** `tabular-column-dialog.tsx:116-125` disables save only for blank `label`; `question.trim()` may be empty. Scenario: user creates a column with no question and either gets a server rejection later or a useless extraction column; the form gives no field-level validation before submit.

30. **Medium — composer popover Escape can drop focus.** `components/chat/composer-document.tsx:105-107` and `composer-workflow.tsx:111-113` simply close the popover on Escape. If focus is inside an option, the focused element is unmounted and focus falls to the document body rather than returning to the trigger. Scenario: keyboard user presses Escape and loses their place in the composer toolbar.

31. **Low — picker failure states offer no retry.** `composer-workflow.tsx:144-147` and `composer-document.tsx:138-141` show static “could not be loaded” copy. Because options/failure are local one-shot state, closing and reopening does not necessarily provide a clear recovery path. Scenario: transient failure makes attachment pickers look permanently empty.

32. **Low — byte-limit copy is technically accurate but user-hostile.** `thread.aui.tsx:1608-1611` says “Messages can be up to 16,384 bytes.” Users think in characters, not bytes; multibyte Indonesian text makes the boundary especially opaque. There is no current count or pre-limit warning.

## 3. Component architecture

### 3.1 Largest files

Top 20 source files by line count observed in `frontend/src`:

| Lines | File |
|---:|---|
| 1803 | `components/chat-runtime.tsx` |
| 1632 | `components/assistant-ui/elements/thread.aui.tsx` |
| 1370 | `components/library/library-page.tsx` |
| 1042 | `components/matters/documents/documents-card.tsx` |
| 956 | `components/chat-transport.ts` |
| 932 | `components/chat-operation-panel.tsx` |
| 909 | `components/chat-stream.ts` |
| 870 | `components/matters/matter-page.tsx` |
| 827 | `components/auth/account-security.tsx` |
| 791 | `components/chat/chat-view.tsx` |
| 779 | `components/settings/audit-settings.tsx` |
| 738 | `components/ui/sidebar.tsx` |
| 731 | `components/tabular/tabular-review-page.tsx` |
| 682 | `components/skills/skill-detail-page.tsx` |
| 625 | `components/matters/documents/upload-dialog.tsx` |
| 618 | `components/settings/settings-matters.tsx` |
| 611 | `components/chat-tool-row.tsx` |
| 605 | `components/folders/move-to-dialog.tsx` |
| 601 | `modules/docx-editor/editor-shell.tsx` |
| 573 | `components/matters/documents/pdf-viewer.tsx` |

This is not just “large files”. The chat implementation is split across multiple thousand-line stateful modules (`chat-runtime`, `thread.aui`, transport, stream, operation panel, view) with behavior distributed among assistant-ui store state, local refs, DOM queries, server events, React Query cache, and ad-hoc React state. That explains why the code contains so many comments describing previously fixed races: the architecture is close to the edge of what the team can reason about.

### 3.2 Prop drilling and local state

Pages in `app/` are mostly thin shells, which is good. The cost is pushed into huge feature components. `matter-page.tsx`, `library-page.tsx`, and `documents-card.tsx` combine data fetching, view state, dialogs, mutations, drag/drop, selection, and rendering in one module. `DocumentPage` receives client/project/document/matter/user/author/focus/initial-page/citation props (`document-page.tsx:68-99`) and then further binds an editor API manually (`:30-65`).

The shell header is controlled through a mutable context (`ShellHeaderContext`) registered by feature pages. Example: `document-page.tsx:146-177` and `document-versions-page.tsx:62-92` imperatively install header content in effects. This creates ordering/unmount coupling and makes headers dependent on child query timing; it is one reason access chrome can flicker or disappear.

### 3.3 Data layer consistency

Positive:

- `lib/request-json.ts` is a strong base: zod-validated responses, timeout, consistent error shape.
- React Query defaults (`components/query-provider.tsx`) disable retry and window-focus refetch deliberately.
- Many workflow/matter pages do include org scope in query keys.
- Form usage is comparatively consistent: react-hook-form + zodResolver + `noValidate` + field-level errors appears across the principal settings/organization forms.

Negative:

- There is no enforced query-key convention. Some keys are org-scoped (`workflows-page.tsx:63-71`), some are not (`quick-actions-pills.tsx:47`, `quick-actions-manage.tsx:62`, share member searches).
- Tenant transition assumes a `['tenant']` namespace that most of the app does not use.
- Mutations mix `useMutation`, hand-written async functions, fire-and-forget promises, and cache invalidation/manual refetch. Error handling is therefore inconsistent even within one surface (`documents-card.tsx`).
- Several features bypass React Query entirely with local state (`useWorkflowOptions` in `composer-workflow.tsx:66-89`, upload state machine, tabular share list), losing cancellation/cache/error conventions.

## 4. Accessibility and responsiveness quick check

Accessibility is uneven. There is real effort: aria-live run announcements in `thread.aui.tsx:522-547`, visible labels on many icon buttons, progressbar attributes in upload rows, focus restoration machinery for message editing, and semantic grid roles in tabular review. But the implementation fails at several critical paths:

- tabular cells cannot be opened by keyboard (bug 22);
- quick-action reorder is drag-only (bug 10);
- custom “modal” dialogs claim modal semantics without modal behavior (bug 23);
- composer popovers can drop focus on Escape (bug 30);
- PDF global key handling steals keys from editable controls (bug 19);
- many icon-only buttons are raw local buttons with hand-rolled focus rings, increasing inconsistency even when labels exist.

`app/globals.css:262-271` globally forces animations/transitions to zero under reduced motion, with only a narrow citeflash exception later. That is safer than ignoring reduced motion, but it is a blunt instrument: it also removes useful state feedback rather than designing reduced-motion alternatives.

Responsiveness is mostly mobile-aware (`max-md:` is widespread), but behavior is not uniform:

- the spec breakpoint is 768px, while `DataTable` uses measured 640px;
- several surfaces introduce `sm:`/`lg:` behavior outside the spec;
- fixed-size desktop patterns (settings dialog, wide tables, PDF/chat shells) rely on clamps/scrollbars rather than coherent small-screen redesigns;
- horizontal scrolling in chat/thread and dense review surfaces is treated as acceptable fallout rather than a deliberate responsive design decision.

## 5. Fastest perceived-quality improvements — top 10

1. **Fix tenant cache isolation first.** Introduce a strict query-key factory (`tenantKey(orgId, userId, ...)`) or clear all feature families on org transition. Then remove unscoped keys. This is invisible when correct but currently destroys trust across a central workflow.
2. **Create one mutation helper/policy.** Every mutation should have pending, error, retry, invalidation, and unhandled-rejection behavior. Apply first to document retry/rename/move/upload, where failures are currently silent.
3. **Replace the three tabular custom modals with the shared Dialog primitive.** One pass fixes overlay, focus trap, Escape, restoration, styling, and perceived polish.
4. **Make the tabular grid minimally keyboard-operable.** Roving tabindex, Enter/Space to open a cell, Escape/focus return from drawer. This is both an a11y blocker and a major “serious product” signal.
5. **Normalize async states in lists.** One skeleton component, one empty component, one error component with retry. Convert preset catalog, quick actions, composer pickers, document versions, and share dialogs first.
6. **Stop misclassifying errors.** Distinguish 404/403 from network/5xx. “Document not found” must never mean “the request failed”. Add retry actions where the operation is recoverable.
7. **Fix the document-browser interaction bugs.** Bulk-move folders, catch drag-drop failures, surface retry failures, and remove the PDF global arrow-key trap. These are high-frequency trust killers.
8. **Finish the upload state machine.** Either support mid-upload additions correctly or disable adding while a batch is active; abort in-flight uploads on cancel; remove the stray “A”. Upload is a first-run impression surface.
9. **Tokenize semantic status colors.** Replace hard-coded emerald/amber/sky/hex status colors with lexon tokens. This is small effort with immediate visual coherence benefits, especially in dark mode.
10. **Enforce one page-header/type recipe.** Pick the spec page-title composition and codify it in `PageHeader`; migrate detail pages rather than letting every feature choose between `text-xl`, `text-2xl`, `text-[24px]`, and `text-[32px]`.

## Not covered / caveats

- I did not run the app, browser tests, unit tests, lint, typecheck, or a build; all findings are static-code inferences. The task explicitly prohibited installs/builds/tests.
- I did not deeply audit the DOCX editor internals, account-security flows, platform-console forms, or every assistant-ui streaming edge case. Those areas are large enough to warrant separate passes.
- I did not verify backend event timing or server authorization behavior. Bugs dependent on timing are phrased as scenarios, but the frontend code paths cited are real.
- Line numbers refer to the observed working tree at HEAD `1a96917e`; they may shift as files change.
