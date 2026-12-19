# R2 — Mike product & UX inventory

Audit of Mike at `scratchpad/ref/mike` (`main` @ `be72291`, 2026-12-17). Read-only. Behavior is described in my own words from source, with representative file/line evidence. The central finding: Mike feels strong because asynchronous work, permissions, citations, document rendering, failure handling, and workspace identity are designed as one system. Its polish is behavioral as much as visual.

## 1. Navigation map

### Shell and primary navigation

Authenticated pages sit under `(pages)/layout.tsx`: auth gate/loading screen, workspace and chat-history providers, floating desktop sidebar, mobile header with portal slots for page-specific back/title/actions, and a desktop-app titlebar when applicable. Fonts are self-hosted Inter plus EB Garamond; the serif is used deliberately for quiet metadata such as response details.

Sidebar destinations are exactly: **Assistant, IDE, Projects, Library, Tabular Review, Skills, Playbooks**. The sidebar itself is a product feature: floating liquid glass; 240px open vs about 38px collapsed; animated radius; workspace switcher in the header; per-user/per-workspace recent-project cache; infinite recent projects/chats/reviews; running/complete icons; account menu; org admin entry; mobile scrim. Switching workspace first navigates to `/assistant` so stale project pages do not reload against the new workspace. Failure to load recents is a retryable error toast, not a misleading empty state. Evidence: `frontend/src/app/components/shared/AppSidebar.tsx` (~1,084 lines).

Secondary navigation is contextual:

- Assistant header menu: new/load chat, side panel, second side chat, quick actions, share/rename/delete or leave (`frontend/src/app/components/assistant/ChatView.tsx:818-922`).
- Project shell: section tabs, search, create chat/review, upload, details/access/memory/delete (`frontend/src/app/components/projects/ProjectWorkspace.tsx:576-670`).
- Settings overview/sidebar and settings search; sections are grouped Personal vs Workspace (`frontend/src/app/(pages)/settings/layout.tsx:32-40`, groups at `:40-128`).
- Tables/directories use row menus, selection menus, context menus, modals, and keyboard-accessible actions.
- URLs carry real state: chat id in path, second chat as `?side=<chatId>`, transient playbook handoff as `?playbook=`, and design empty-state previews as `?emptyStates=1`.

### Routes found in source

Core work:

- `/` redirects into the product, effectively Assistant.
- `/assistant`, `/assistant/chat/[id]`.
- `/ide` — launcher, not a blank editor: choose/create a project, then open `/projects/[id]/assistant/chat` (`frontend/src/app/(pages)/ide/page.tsx:16-29`, empty state/actions `:39-73`).
- `/projects`, `/projects/[id]`, `/projects/[id]/assistant`, `/projects/[id]/assistant/chat`, `/projects/[id]/assistant/chat/[chatId]`, `/projects/[id]/folders/[folderId]`, `/projects/[id]/tabular-reviews`, `/projects/[id]/tabular-reviews/[reviewId]`.
- `/tabular-reviews`, `/tabular-reviews/[id]`.
- `/playbooks`, `/playbooks/[playbookId]`.
- `/skills`, `/skills/addons`, `/skills/addons/packs/[packKey]`, `/skills/assistant/[id]`, `/skills/tabular-review/[id]`.
- `/library`, `/library/files`, `/library/folders/[folderId]`, `/library/templates`, `/library/templates/folders/[folderId]`, `/library/templates/presets`, `/library/templates/folders/[folderId]/presets`.
- `/history`.

Settings/organizations:

- `/settings` plus `account`, `personalisation`, `appearance`, `security`, `my-activity`, `organizations`, `memory`, `connectors`, `features`, `models`, `byok`, `privacy-data`, `usage`.
- `/organizations`, `/organizations/[id]`, organization settings sections `general`, `privacy-data`, `providers`, `usage`, plus `audit`, `members`, `private-content`.

Auth/onboarding/support:

- `/login`, `/login/sso`, `/signup`, `/signup/check-email`, `/signup/password`, `/forgot-password`, `/reset-password`, `/verify-mfa`, `/auth/callback`.
- `/onboarding/invitations`, `/onboarding/models`, `/onboarding/practice`, `/onboarding/profile`.
- `/setup`, `/support`.

## 2. Product areas, flows, states, and polish

### 2.1 Auth, onboarding, and workspace identity

Mike is multi-workspace, not merely multi-user. Personal and each organization workspace have different documents, chats, skills, quick actions, model keys, connectors, usage, memory audience, and settings. Settings explicitly say Personal settings follow the user while Workspace settings belong to the active workspace (`settings/layout.tsx:32-40`). Onboarding covers invitations, model setup, practice context, and profile after account creation. The Word add-in exposes the same Personal/org choice, remembers it per account, lists only the active workspace’s chats, and moves a removed member back to Personal when org access is refused (`word-addin/README.md:11-21`).

### 2.2 Assistant/chat

Primary flow:

1. User opens `/assistant` or a project chat.
2. Composer accepts text plus dragged/dropped files, library/project documents, excerpts, skill pills, playbook pills, and quick actions.
3. Upload validation partitions supported/unsupported files and explains unsupported items. Overlapping upload batches are tracked by client id; upload pills show progress inline. Permission-denied users see why documents cannot be added.
4. Submit creates an optimistic user message, pins it near the top of the viewport, and starts an SSE turn.
5. The stream creates/adopts a chat id, streams answer deltas plus structured events, then persists citations/title/edit artifacts.
6. Header actions support chat lifecycle and sharing according to role (`ChatView.tsx:724-816`); the composer is layered over a fading gradient (`:1257-1326`).

What makes it unusually strong:

- **Navigation is not cancellation.** A streaming turn is detached into a registry and continues server-side; returning reattaches. Tests cover switching chats, starting a new chat, unmounting, and returning mid-stream (`frontend/src/app/hooks/useAssistantChat.lifecycle.test.tsx:119-204`, `:304-355`).
- The server exposes explicit attach/stop endpoints. Closing SSE is not cancellation (`backend/src/modules/chat/chat.routes.ts:217-248`); only creator/project editor can stop (`:248-270`).
- Thread keys and generations invalidate stale requests independent of React effect order. Tests cover late events after switching chats (`useAssistantChat.sse.test.ts:225-289`).
- Stream parsing is resilient: malformed lines are skipped, final unterminated events parsed, partial citations superseded (`useAssistantChat.sse.test.ts:562-588`), broken streams clear “Thinking” (`:618`).
- Error taxonomy distinguishes safe display messages, invalid provider keys, uncertain delivery, retryable failures, and support-level failures. Raw backend/provider details are not shown.

Assistant answers are structured transcripts. `AssistantMessage.tsx` (1,353 lines) groups pre-answer events in a collapsible wrapper, counts steps, renders parallel subagent delegations as nested tinted groups, and distinguishes document search/read/create/edit, web search/read, reasoning, MCP tools, mid-run questions, CourtListener operations, case citations, and response details. Edits are tracked-change-like objects with revision ids and pending/accepted/rejected state; multiple edits support bulk accept/reject, while single edits avoid unnecessary bulk chrome. Response details show model/effort/token metadata only when workspace preferences allow.

Selecting response text opens a floating menu: Copy, Ask, Annotate and ask, optionally Ask in side chat. It uses the CSS Custom Highlight API so the passage remains marked after focus moves; WebKit gets a fallback because it clears selection (`packages/ui/src/ResponseSelectionMenuUI.tsx:299-345`). Mouse and Shift+arrow keyboard selection are supported (`:357-389`), and scope refs keep excerpts attached to the correct chat when two are visible (`:305-324`).

Scroll/layout engineering is extensive: latest user message is measured in viewport coordinates (`ChatView.tsx:629-660`); revisited threads are hidden until positioned then revealed (`:681-722`); the scroll button position is computed from measured composer height (`:1263-1284`). `?side=` creates a second chat with a draggable/keyboard divider; mobile hides the side chat rather than crushing both.

### 2.3 Projects and IDE

Projects are matter/deal workspaces combining documents, project chats, tabular reviews, sharing, memory, and access control. `/ide` is a polished entry point that routes into a project assistant workspace rather than pretending to be a standalone editor.

The projects table supports debounced search, sorting, access/practice/creator filters, select-all-matching, range selection, row actions, bulk actions, pagination, and distinct loading/error/empty/filtered-empty states (`frontend/src/app/components/projects/ProjectsOverview.tsx`, 1,024 lines; state/filter setup around `:141-207`). Filter loading failure is explained rather than rendering an empty filter.

The project assistant list demonstrates Mike’s mutation discipline. Rename updates locally only after server success (`frontend/src/app/(pages)/projects/[id]/assistant/page.tsx:63-83`). Delete uses the server-derived role rather than creator identity (`:86-113`). Bulk delete confirms first, uses bounded concurrency, removes only successful rows, keeps failed rows selected, and reports blocked/failed counts (`:115-166`).

`ProjectWorkspace.tsx` centralizes project identity, access/grants, folders/documents, chats, section state, modals, upload actions, and creation of chats/reviews in a provider (`:171-211`, `:530-596`). Grant-load failure is retained as its own state (`:189-190`).

Documents use a project adaptation of the shared `FileDirectory`: upload files/folders, create/rename/delete/move folders, move documents, select, open tabs, and independently paginate root/folder levels (page size 40) (`ProjectDocumentsView.tsx:37-44`, `:88-113`, action mapping around `:181-219`). Open document tabs expose add-to-chat/download/rename/delete only when permissions and document type allow; external legal sources receive distinct icons and no mutation actions (`ProjectDocumentTabs.tsx`, lines 46-90 in scan).

### 2.4 Library, upload, viewers, citations, drafting

`FileDirectory.tsx` (1,345 lines) is the shared browse/select/picker substrate across library, projects, and modal pickers. It supports files/templates/projects tabs, debounced server-backed search, independently paginated browse/search/folder levels, lazy folder expansion, uploading pseudo-rows, accessible selection, version labels, empty states, and load-more rows.

A particularly revealing detail: a folder cannot be bulk-selected until all descendants are loaded; its control explains that the user must expand/load all files first rather than silently making a partial selection (`FileDirectory.tsx` behavior around `:677-708`). Uploads appear immediately as rows labelled “Uploading” (`:959-975`).

`DocumentContent.tsx` chooses PDF, DOCX, spreadsheet, PPTX, or external case/source rendering. It has three highlight modes: none, citation quote, or edit (`DocumentContent.tsx:22-34`). Its props make permissions/lifecycle explicit: `canEdit` fails closed, close guards protect unsaved DOCX edits, scroll can be restored, byte caching/freshness is host-controlled, and version changes propagate (`:35-60`).

The spreadsheet viewer illustrates the depth of implementation. XLSX bytes are converted with Luckyexcel and rendered read-only in Fortune-sheet while preserving fills/fonts/borders/merges; code patches Excel-like overflow behavior and repaints canvas on theme changes. A citation activates the cited sheet, expands merged ranges, centers the A1 range only when off-screen, and paints the highlight in the canvas render hook (`frontend/src/app/components/shared/views/SpreadsheetView.tsx:274-284`, `:361-403`, `:424-626`).

Citations are precise objects: document id/version, page or sheet+cell/range, verified quote, character offsets, verification state. Clicking a citation opens the correct document in the side panel at the highlighted source; clicking again can toggle/close it. Chat handlers wire citations/cases into the document panel (`ChatView.tsx` around `:1197-1221`). DOCX editing supports tracked-change review, toolbar hiding, explicit edit mode, autosave state, close protection, and versioned download.

### 2.5 Tabular review

Tabular Review is a matrix over documents/folders: rows are source documents or groups, columns are extraction questions/rules, cells contain generated answers with citations, flags, and statuses.

Creation is a multi-step details/access/documents modal (`frontend/src/app/components/tabular/NewTRModal.tsx`, scan around `:88-154`). Users choose project/workspace, title, model, documents/folders, grouping by subfolder, and optionally a skill supplying columns. Files can be uploaded inside the modal. If creation partly succeeds then grants/document setup fails, state is retained for retry instead of duplicating the review (`:65-74`, `:147-154`). Failure to load skills is notified rather than shown as “no templates” (`:190-213`).

Cells render markdown, compact citation pills, and colored dot flags. Citations expose page or sheet/cell plus quote and open the source in the review’s side panel (`TabularCell.tsx` scan around `:43-58`, `:121-135`, `:176-180`). Generating and error states are distinct (`:214-225`). Expanded cells overlay inline without disturbing table geometry (`:261-286`). The side panel supports row/column navigation, multiple source documents, citation-targeted opening, and a resizable document pane (`TRSidePanel.tsx` scan around `:91-180`). Review chat is a miniature assistant with multi-chat state, streaming, resize handling, generation guards, and stale-stream protection (`TRChatPanel.tsx` scan around `:2088-2222`, `:2250-2360`).

The crucial UX property is inspectability: extraction is never just a table of answers; each answer can be traced to exact source evidence and discussed in context.

### 2.6 Playbooks/workflows

Playbooks convert negotiation guides into structured rules. A rule can include concept, required/optional status, standard/fallback/unacceptable positions, sample clauses, conditions, reviewer guidance, escalation, and provenance back to source paragraphs/table cells (`docs/playbooks.md:7-17`).

Users can compile a Word/PDF guide or write rules manually. The table shows access, creator, document types, represented party, jurisdictions, rule count, and update time (`docs/playbooks.md:27-33`). The editor is two liquid-glass panels: compact draggable rule list left, selected rule form right. Rules can be added, duplicated, deleted, reordered, grouped/ungrouped into topics, and managed by row/context menus including keyboard context-menu access; panels resize by drag or arrows (`docs/playbooks.md:72-97`). Changes autosave; reviews snapshot rule content so later edits do not alter historical/in-progress reviews (`:19-25`). Users can run a review or save and attach the playbook to a new assistant chat (`:98-104`).

Implementation details match the docs: playbook table filters derive from available values and silently deactivate vanished filter values rather than hiding everything (`frontend/src/app/components/playbooks/PlaybookTable.tsx:97-110`, `:253-279`). Loading, error, filtered-empty, shared-empty, and compiling-import rows are separate (`:475-585`). Role-based access distinguishes Viewer/Editor/Owner and org public/private/deny behavior (`docs/playbooks.md:39-70`).

### 2.7 Skills, quick actions, and add-ons

Skills are reusable assistant instructions or tabular column configurations. They have system/custom ownership, private/shared/public organization visibility, detail/edit pages, document assets, add-ons, packs, and skill pickers. In chat they become pills; in review creation they can supply columns. Quick actions are configurable composer shortcuts editable from the assistant header (`ChatView.tsx:915-919`, modal `:1410-1416`). Word add-in users can select, create, and edit skills too.

### 2.8 History/audit and contextual search

`/history` is an audit interface with actor search/filtering, date filters, subject/application icons, row/selection actions, and detail modals. The actor filter supports search, infinite loading, keyboard-accessible load-more, stale-search cancellation (`frontend/src/app/components/history/HistoryActorFilter.tsx` and tests). Event modals lazily preview documents in the shared read-only viewer, expand technical details, retry preview failures, and link to chats/reviews/projects.

Privileged opening of private organization content is itself logged before content fetch or navigation; nothing loads if that opening is refused (`HistoryEventModal.tsx:127-145`, tests `HistoryEventModal.test.tsx:252-345`). This is a rare example of privacy UX and audit design reinforcing each other.

There is no single global search page. Search is contextual: settings search, table search, directory search, actor/person search, project/chat/review filtering. That keeps search close to the object being acted on.

### 2.9 Settings/admin

Settings are extensive and use shared cards/rows/inputs/headings. `/settings` is an overview of cards; organization-managed settings show “Managed by your organization” rather than disabled ambiguity. Account settings include photo, autosaving name, email change, plan, and delete account. The delete confirmation precisely explains personal/org data succession and retention (`frontend/src/app/(pages)/settings/account/page.tsx:228-374`). Appearance uses shared glass card/toggle primitives (`settings/appearance/page.tsx:40-64`). Connectors include custom MCP setup with form/working/auth/success steps and discovered-tool display (`NewCustomMcpModal.tsx` scan around `:14-140`). Org settings cover members, providers, usage, audit, privacy/data, and controlled private-content access.

### 2.10 Word add-in

The Word add-in is a real product surface using the same cookie session, API, providers, skills, library, quick actions, playbooks, model catalog, workspace semantics, and memory model; Word chats are separate from web assistant history (`word-addin/README.md:2-21`). Capabilities include streamed document-aware chat, library/skill attachment, tracked-change generation and accept/reject, quick actions such as Proofread/Compare, skill editing, and cloud-or-device-only history (`README.md:70-80`).

The pane has chat/skills/history/settings sections. Workspace switching drops workspace-keyed state rather than contaminating organizations (`word-addin/src/taskpane/App.tsx:114-152`); an unidentified Word document is an explicit blocking state (`:65-76`). It can attach to a running turn after reopening or a dropped stream (`word-addin/src/taskpane/api/stream.ts:202-228`). The backend can issue client-side Word tool calls, executed through Office.js and returned to `/word-chat/tool-result` (`api/stream.ts` around `:33-40`, `:77-90`). Edit application can be direct or approval-based (`:228-270`).

## 3. Design system

Mike uses Tailwind v4, shadcn new-york conventions, Radix where needed, Lucide icons, and custom skeuomorphic SVG feature icons. The visual language is “liquid glass”: floating translucent panels, blur, compact spacing, sparse borders, rounded cards, thin trackless scrollbars, and a comprehensively remapped dark palette.

Key consistency mechanisms:

- Tokens live once in `packages/ui/styles/DesignTokensUI.css` and are shared by web and Word add-in; redeclaration is test-enforced.
- Base radius `--radius: 0.625rem`; recurring compact spacing (`px-3`, `py-2`, `gap-1.5/2`, `h-7` chrome, `h-10` rows).
- Tables have transparent surfaces but opaque sticky layers; joined selected rows receive continuous rounding.
- `--app-viewport-height` accounts for the desktop titlebar.
- Content-fit rules prohibit hiding normal emails/statuses merely to fit compact cards; long unbroken values wrap, independent facts go on separate lines, `min-w-0`/wrapping are required, and loading states must match final layout.
- Loading skeletons use shared `SkeletonLine`/`SkeletonDot`; full-screen gating uses one shared loader.

Component hierarchy is enforced by docs and architecture:

1. `frontend/src/app/components/ui/` web primitives.
2. `packages/ui` (`@mike/ui`) framework-light cross-target `XxxUI.tsx` components.
3. `frontend/src/app/components/shared/` app-aware blocks (`PageHeader`, `TablePrimitive`, `TableToolbar`, `FileDirectory`, panels).
4. `components/modals` and `components/popups` established modal/warning/confirmation patterns.
5. Feature-local components for one-off behavior.

`@mike/ui` exports roughly 35-40 modules including `PillButtonUI`, `GlassCardUI`, `ModalUI`, `ToastUI`, `EditCardUI`, `EditCardsSectionUI`, `PreResponseWrapperUI`, `CitationPillUI`, `ExcerptPillUI`, `ExcerptModalUI`, `ResponseSelectionMenuUI`, `PlaybookPillUI`, `WorkspaceMenuUI`, and `ModelToggleUI`.

Approximate file counts (not exported-symbol counts; tests/stories excluded): web ui primitives **11**, cross-target `packages/ui` **40**, web shared blocks **60**, modal/popup files **20**, all web component TSX files **240**. Thus feature-local TSX is roughly **149** after subtracting ui/shared/modal/popup files. Word shared UI plus taskpane primitives add **11**. This is a genuinely shared system, but the deeper consistency comes from enforced architecture rather than raw component count.

## 4. Twenty-five UX quality details

1. Streaming survives navigation through a server-owned turn registry.
2. Stop is explicit and permission-aware, not socket closure.
3. Thread-key/generation invalidation prevents stale cross-chat updates.
4. Latest user message is measured and pinned near viewport top.
5. Threads are hidden until positioned, then revealed.
6. Scroll controls account for live composer height.
7. Structured progress events replace opaque spinners.
8. Parallel subagents render as legible nested groups.
9. `ask_inputs` supports mid-run user clarification and validated resume.
10. Citations carry exact page/sheet/cell/range plus quote and verification.
11. Spreadsheet citation navigation is cell-aware and minimally disruptive.
12. Selection menu supports copy/ask/annotate/side-chat.
13. Custom Highlight API preserves selected passages while focus moves.
14. Excerpts are structured composer objects carrying context.
15. URL-backed side-by-side chats with draggable/keyboard divider.
16. Edit review is tracked-change-like with per-edit and bulk resolution.
17. Upload rows appear immediately without pretending server success.
18. Destructive mutations await server truth and explain partial failures.
19. Failed bulk rows remain selected for one-click retry.
20. Permission denial names action and required role.
21. Loading/error/filtered/shared/empty states are distinct.
22. Folder bulk selection is blocked until all descendants are loaded.
23. Pagination is hierarchical and incremental rather than fake-complete.
24. Autosave exposes Saving/Saved/Couldn’t save plus close guards.
25. Accessibility is operationalized: labels, focus handoff, keyboard menus/selection, ARIA state, modified-click new-tab behavior.

## 5. Architecture and size

### Frontend

Next.js 16.4.6, React 19.3.1, TypeScript, Tailwind v4, Radix primitives, Lucide, pdf.js, tiptap, `@docx-editor.dev`, `@pptx-editor.dev`, Luckyexcel/Fortune-sheet, Ladle, Sentry, Cloudflare/opennextjs. State is mostly local React plus explicit contexts (`AuthContext`, `WorkspaceContext`, `ChatHistoryContext`, project workspace context) and specialized hooks; no dominant Redux/Zustand/React Query architecture. API calls centralize in `frontend/src/app/lib/mikeApi.ts`; SSE uses fetch streams, AbortControllers, generation/thread keys, and `useSyncExternalStore` where a registry owns live turns. There are about **47** hook files and **69** lib modules excluding tests.

### Backend

Express/TypeScript with zod and MCP SDK. `backend/src/app.ts` mounts routers for auth, chat, word-chat, models, project memory/chat/projects, orgs, standalone documents, library, tabular review, skills, quick actions, skill add-ons, user/user memory, downloads, source documents, audit, usage, playbooks, upload sessions (`backend/src/app.ts:384-405`). It also centralizes helmet, CORS, diagnostics, rate limits, body limits, uniform errors, and internal-error protection (`:228-308`, `:434-440`).

Routes are thin; services own domain logic; application services coordinate cross-domain purge/export/deletion. Architecture and dependency-cycle tests enforce this. Postgres is embedded through Supabase/PostgREST/GoTrue in the reference deployment. `schema.sql` is **12,889 lines**, with **77 tables**, **188 functions**, and **218 migration files**. Storage is abstracted across RustFS/S3, Supabase Storage, and desktop filesystem; signed upload capabilities bind type/size. Background work uses durable Postgres `db_jobs` outbox semantics, optionally accelerated by Redis/BullMQ, with polling fallback; separate queues cover app jobs, conversion, extraction, cleanup, audit, deletion, export.

Schema domains include chats/messages/subagents, projects/access/folders, documents/versions/text/edits, tabular rows/cells/chats, skills/shares/add-ons, playbooks/runs/imports/sources, orgs/members/keys/departures, memory, connectors/OAuth/tool audit, usage/audit/uploads, and Word chats/documents/edits.

### AI pipeline

Provider creation is centralized in `backend/src/lib/llm/providers.ts`; web uses the AI SDK layer while desktop can use Pi (`providers.ts` around `:29-39`). Providers include mainstream hosted providers and Ollama/local models. Chat preparation authorizes chat/project/documents, resolves org/user keys and model/reasoning choices, creates/loads chat, rejects concurrent turns, persists user input, prepares memory bookkeeping, builds skill/playbook/document context, then streams (`backend/src/modules/chat/chat.prepare.ts` around `:103-163`, `:281-397`, `:525-600`).

Largest engine files: `contextBuilders.ts` **1,853**, `streaming.ts` **1,375**, `citeSources.ts` **584**, `verifyCitations.ts` **456** lines. Retrieval and generation produce verifiable citations, document operations, web/legal research, MCP calls, subagent runs, memory updates, and Word/document edit artifacts. Memory is schema-governed through activity, leases, consolidation states/results, memory files, and audience rules—not a hidden prompt blob.

### Size

Tests are unusually extensive, so totals are shown both ways:

| Area | Total LOC | Production-ish LOC excluding tests/stories |
|---|---:|---:|
| `frontend/src` | 220,808 | 122,672 |
| `backend/src` | 265,009 | 127,384 |
| `word-addin/src` | 24,071 | 24,071 |
| `desktop/src` | 3,468 | 2,457 |
| `packages/ui/src` | 7,749 | 4,762 |
| `packages/client/src` | 6,978 | 4,283 |

Directional totals including tests: frontend components ~144,569 LOC, hooks ~11,275, lib ~29,367; backend lib ~113,163, chat ~34,527, tabular ~13,349, playbooks ~10,561, documents ~6,985, uploads ~6,226, skills ~4,119, projects ~3,967, memory ~3,349, orgs ~3,237, auth ~2,639, word-chat ~2,497. The test mass is itself a quality signal: streaming, lifecycle, permissions, error taxonomy, schema drift, architecture boundaries, directory behavior, and viewer edge cases are executable specifications.

## 6. Bottom line

Mike feels like one product because the same rules recur everywhere:

- async work is durable, resumable, inspectable, and permission-aware;
- generated answers remain attached to exact source evidence;
- document viewing/editing is integrated into the work surface rather than delegated to downloads;
- authorization is reflected in honest UI states and precise recovery copy;
- shared primitives encode recurring behavior once, while large feature components handle genuinely complex domain interactions;
- empty/loading/error/partial-success states are designed cases, not afterthoughts;
- workspace, memory, access, audit, settings, and model-provider behavior all agree with each other.

## Coverage limitations

I inspected every major surface but not every line of every editor, organization-admin page, onboarding step, connector implementation, or migration. Playbooks are partly corroborated by `docs/playbooks.md`; auth/onboarding are mapped mainly from routes and shell/settings integration rather than a full line-by-line audit. This report covers structure, interaction patterns, architecture, and the major quality mechanisms, but not every form field, validation rule, or endpoint.
