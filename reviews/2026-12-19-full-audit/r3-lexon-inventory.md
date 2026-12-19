# r3 — Lexon product & UX inventory (main)

Read-only audit. Repository inspected at `/Users/pahle/Developer/Work/lexon-ai-v6`; no builds/tests were run. Evidence paths below omit that prefix. Sizes are counted with `wc -l` over source files and include test/adjacent source files where they live inside `src`.

## 1. Navigation map: every route/page

Next.js App Router routes found under `frontend/src/app`:

| Route | Purpose | How reached / notes |
|---|---|---|
| `/` | Root landing/redirect shell | Direct URL; app root layout. |
| `/sign-in` | Email/password sign in | Direct, expired-session link, auth guards. Implemented through `LoginForm` (`frontend/src/components/auth/login-form.tsx:38`), using `authClient.signIn.email` at line 86. |
| `/sign-up` | Create account | Direct/sign-in cross-link. `SignupForm` at `frontend/src/components/auth/signup-form.tsx:20`. |
| `/forgot-password` | Password reset request | Auth pages/direct. `PasswordRecoveryForm` (`frontend/src/components/auth/password-recovery-form.tsx:22`). |
| `/reset-password` | Set new password from reset link | Email link/direct; same recovery component. |
| `/verify-email` | Email verification state/resend | Signup/sign-in error flow. `VerificationState` (`frontend/src/components/auth/verification-state.tsx:19`). |
| `/two-factor` | TOTP/recovery-code challenge after password auth | Better Auth flow redirect. `TwoFactorChallenge` (`frontend/src/components/auth/two-factor-challenge.tsx:9`). |
| `/accept-invitation` | Accept/decline org invitation | Invitation email/direct. `AcceptInvitation` (`frontend/src/components/auth/accept-invitation.tsx:17`). |
| `/admin-setup` | Platform bootstrap/admin setup | Setup token URL. `AdminSetup` (`frontend/src/components/auth/admin-setup.tsx:21`). |
| `/workspace` | Main home/new-chat workspace | Sidebar “New chat” points here (`frontend/src/components/shell/app-sidebar.tsx:402-408`); direct route renders `Workspace` (`frontend/src/app/(workspace)/workspace/page.tsx:1-3`). |
| `/workspace/[...unmatched]` | 404/not-found fallback for bad workspace paths | Direct invalid URL. |
| `/chat/new` | New chat with query parameters for workflow/skill preselection | Sidebar/workflows/skills/actions link here. Examples: workflows use `/chat/new?workflowId=...` (`frontend/src/components/workflows/workflows-page.tsx:119-120`); skills use `/chat/new?skillKey=...` (`frontend/src/components/skills/skill-detail-page.tsx:251`). |
| `/chats` | Chat history/list | Sidebar “Chats”. `ChatHistory` in `frontend/src/components/chat/chat-history.tsx:61`. |
| `/chats/[chatId]` | Existing chat/thread | Sidebar recent chats, history rows, matter chats. |
| `/chats/[chatId]/[...unmatched]` | Invalid nested chat fallback | Direct invalid URL. |
| `/onboarding` | Required post-auth onboarding | Guard/direct. `/onboarding/[...unmatched]` is invalid nested fallback. |
| `/organizations` | Organization picker/switching | After login/organization switcher. |
| `/organizations/[orgId]` | Organization onboarding/setup detail | Organization selection/admin flows. |
| `/organizations/[orgId]/[...unmatched]` | Invalid nested organization fallback | Direct invalid URL. |
| `/matters` | Matters/projects list | Sidebar “Matters”. |
| `/matters/[id]` | Matter detail; documents plus matter metadata/cards | Matter rows and sidebar recent matters. |
| `/matters/[id]/documents/[documentId]` | Document viewer/editor within matter | Matter documents table, citation links, tabular citations. |
| `/matters/[id]/documents/[documentId]/versions` | Document version history | Document page header/link; router push at `frontend/src/components/matters/documents/document-page.tsx:162`. |
| `/library` | Library redirect/entry | Sidebar library. |
| `/library/[...unmatched]` | Invalid library fallback | Direct invalid URL. |
| `/library/[scope]/[kind]` | Library collection. `scope` personal/firm; `kind` files/templates | Sidebar direct links, scope tabs (`frontend/src/components/library/library-page.tsx:820-825`). |
| `/library/[scope]/[kind]/documents/[documentId]` | Library DOCX editor/document route | Library document rows and citations. `LibraryEditorClient` uses `DocxEditorShell` (`frontend/src/app/(workspace)/library/[scope]/[kind]/documents/[documentId]/library-editor-client.tsx:125-136`). |
| `/reviews` | Tabular reviews list | Sidebar review link / direct. |
| `/reviews/new` | Create standalone tabular review | “New review” button (`frontend/src/components/tabular/tabular-reviews-page.tsx:203-208`). |
| `/reviews/[id]` | Tabular review grid/detail | Review list rows (`tabular-reviews-page.tsx:281`). |
| `/workflows` | Workflow library/list | Sidebar workflows. |
| `/workflows/[id]` | Workflow detail/editor | Workflow rows, duplicate/create completion. |
| `/skills` | Skill library/list | Sidebar skills. |
| `/skills/[key]` | Skill detail/editor | Skill rows/detail links. |
| `/platform/accounts` | Platform-console account list | Platform admin navigation/direct. |
| `/platform/accounts/[userId]` | Platform account detail | Account rows/direct. |
| `/platform/organizations` | Platform organizations list | Platform admin navigation/direct. |
| `/platform/organizations/[organizationId]` | Platform organization detail | Organization rows/direct. |
| `/platform/provisioning` | Platform provisioning list/start | Platform admin navigation/direct. |
| `/platform/provisioning/[orgId]` | Provisioning detail | Platform admin flow. |
| `/platform/[...unmatched]` | Invalid platform-console fallback | Direct invalid URL. |

Settings is **not a route**: it is a query-param modal (`?settings=profile` etc.) overlaid on any page. `settingsHref` writes the query param (`frontend/src/components/settings/settings-url.ts:58-65`); sections are enumerated at lines 1-15 and rendered inside `SettingsDialog` (`frontend/src/components/settings/settings-dialog.tsx:253-332`). Shortcut Cmd/Ctrl+, opens profile (`settings-dialog.tsx:87-101`).

## 2. Product areas and primary UX flows

### Auth, onboarding, organization setup

Features present: email/password sign-in/sign-up, email verification, reset password, TOTP enrollment/challenge, recovery codes, sessions, account security, invitations, organization selection/switching, platform admin setup. Auth form UX has explicit inline field errors and unavailable/rate-limit handling (`frontend/src/components/auth/form-input.tsx:116-122`).

Primary flows:

1. Sign in: open `/sign-in`, enter email/password, submit; Better Auth error mapping distinguishes unverified email, generic failure, rate-limit/unavailable (`login-form.tsx:86-96`).
2. Two-factor: successful password auth with 2FA redirects/challenges; enter authenticator or recovery code (`authentication-code-form.tsx`, `two-factor-challenge.tsx`).
3. Signup: enter name/email/password, submit, then verification state (`signup-form.tsx:20`, `verification-state.tsx:19`).
4. Invitation: open token URL, choose join/decline. Accept switches tenant through `transitionTenant` (`accept-invitation.tsx:66-72`); invalid invite has a dedicated panel (`invitation-unavailable.tsx`).
5. Security settings: manage password/email/TOTP/sessions/account deletion inside Settings. `AccountSecurity` is large and feature-dense (`account-security.tsx`, about 800 lines), including sessions list and sole-team-owner deletion handling (`account-security.tsx:374-378`).

Assessment: this is one of the more complete areas, but it is heavily bespoke. Several separate auth state components duplicate card/frame/error presentation patterns.

### Home / workspace / new chat

`/workspace` is effectively home and “new chat”. The sidebar marks both `/workspace` and `/chats` as the chat area (`frontend/src/components/shell/app-sidebar.tsx:402-408`). The page itself is a thin route wrapper around `components/organizations/workspace` (`frontend/src/app/(workspace)/workspace/page.tsx:1-3`).

Primary flow: open workspace → composer centered/recent context available → type prompt or click quick action → optional attach workflow/document → submit creates/runs chat. Quick-action pills hydrate the selected workflow then attach it as a composer chip and insert its slash command/instructions; if a document is required they programmatically click the document attach control (`frontend/src/components/chat/quick-actions-pills.tsx:8-18`, `78-101`).

Notable UX smell: `/chat/new` also exists as a separate new-chat route, while sidebar “New chat” goes to `/workspace`; this split is confusing and likely causes divergent behavior/tests.

### Chat / assistant

Frontend chat is the largest frontend product area: 44 files, ~11,624 LOC under `frontend/src/components/chat` (plus assistant/runtime integration elsewhere).

Features present:

- Thread list/history with day grouping, shared scope, rename/delete actions (`chat-history.tsx:61`, `164-166`, `220`, `393-440`).
- Chat delete confirmation with permanent-copy and failure text (`chat-delete-dialog.tsx:83`, `133-139`).
- Chat sharing dialog with member search and explicit error (`chat-share-dialog.tsx:158-166`, `195`, `256`, `290`).
- Assistant streaming and markdown citation injection. `sourceWithCitationMarkers` sorts citation positions (`citation-markdown.tsx:42-56`).
- Skill activity rows that disclose metadata only (`skill-activity.tsx:34-51`).
- Quick actions as workflow entry points (`quick-actions-pills.tsx`).
- Composer document chip/picker (`composer-document.tsx:15-18`, `63-65`).
- Thread loading skeleton shaped as chat bubbles (`chat-skeleton.tsx:4-8`).

Primary flow:

1. Open `/workspace` or `/chat/new`.
2. Type in composer, optionally use quick action, workflow, skill, attached document, or web-research setting.
3. Submit; backend streams run events through SSE.
4. Assistant message renders markdown, citations, tool/activity cards, and possibly document-edit decision cards.
5. User can inspect citations, share/rename/delete chat, or continue.

Backend surface is also the largest module: `backend/src/modules/chat`, 50 files, ~14,186 LOC. It includes chat CRUD, run orchestration, shares, operations, run events, model/AI integration, memory/workflow/skill/tool context.

Quality concern: chat implementation is spread across many one-off files and a large backend orchestration layer. There is little evidence of a coherent user-facing information architecture: workflow, skill, memory, document attachment, citations, document edits, and subagents are all present but represented as separate bespoke cards/pills/chips rather than a unified assistant timeline model.

### Projects/matters

“Projects” in backend contracts are presented as “matters” in UI. Frontend matter components are ~6,107 LOC in `frontend/src/components/matters`.

Present:

- Matter list and creation.
- Recent matters in sidebar (group comment at `app-sidebar.tsx:222`).
- Matter detail with documents, pinned skills, members/activity/cards.
- Matter-scoped document upload/move/delete/copy.
- Pinned skills card, capped at 8 (`frontend/src/components/skills/matter-pinned-skills-card.tsx:149-195`).
- Skill pin candidates only include enabled, unpinned skills (`matter-pinned-skills-card.tsx:47-53`).

Primary flow:

1. Open `/matters`, create or select a matter.
2. On matter detail, upload documents or organize folders.
3. Pin relevant skills.
4. Start matter chats/use documents in chat or reviews.
5. Open document viewer/editor for detailed work.

State handling: matter/library tables use shared data states; specific failure/empty behavior exists but is inconsistent between list types.

### Documents, upload, folders, viewer

This is the most polished surface visually, but also over-specified and brittle.

Upload flow (`frontend/src/components/matters/documents/upload-dialog.tsx`):

1. Open dialog from matter/library toolbar.
2. Drag/drop or choose files (`upload-dialog.tsx:455-487`).
3. Client validates accepted media types, 50 MB/file, 20 files/session, 500 MB/session (`upload-dialog.tsx:159-163`).
4. Duplicate names are resolved per file with “Keep both” default or “New version” (`upload-dialog.tsx:550-584`).
5. Browser computes SHA-256, creates upload session/manifest, PUTs each file to presigned URLs with XHR for progress, then calls completion (`upload-dialog.tsx:290-348`).
6. UI shows queued/progress/refused/error/done states (`upload-dialog.tsx:489-549`); close mid-upload cancels session (`upload-dialog.tsx:207`).
7. On success parent invalidates/reloads table (`upload-dialog.tsx:395-423`).

Document detail flow (`frontend/src/components/matters/documents/document-page.tsx`):

- Polls every 4s while version/OCR/preview processing is live (`document-page.tsx:109-119`).
- Ready DOCX opens canonical `DocxEditorShell` (`document-page.tsx:224-230`).
- PDF/image uses `PdfViewerLoader`/`PdfViewer` (`document-page.tsx:323-347`).
- Non-ready versions show processing/blocked copy (`document-page.tsx:351-355`).
- Deleted/inaccessible document receives a not-found panel (`document-page.tsx:186-189`).

PDF viewer (`frontend/src/components/matters/documents/pdf-viewer.tsx`):

- Page navigation first/previous/input/next/last, zoom out/in/reset/fit width, keyboard navigation (`pdf-viewer.tsx:278-335`, `349-383`, key handling around `199-207`).
- Canvas rendering serializes render tasks to prevent pdf.js canvas corruption (`pdf-viewer.tsx:161-186`).
- OCR banners distinguish running OCR, low-confidence pages, failed/over-limit unreadable pages (`pdf-viewer.tsx:409-470`).
- Citation deep links can render a bounding-box highlight (`pdf-viewer.tsx:240-251`, `497-505`).

DOCX preview states are unusually explicit: preparing, unavailable/retry, legacy pending (`frontend/src/components/matters/documents/docx-pending.tsx:29-115`).

Folders/library flow (`frontend/src/components/library/library-page.tsx`):

- Personal/firm and Files/Templates dimensions (`library-page.tsx:820-825`).
- Nested folders up to 10 levels; error mapping includes depth and duplicate names (`library-page.tsx:109-118`).
- URL query state drives folder/search/type (`library-page.tsx:340-380`).
- Infinite tree browsing or flat search across folders (`library-page.tsx:398-444`).
- Move/copy/delete dialogs; search selects max first 100 matches due server cap (`library-page.tsx:1050-1060`).
- Drag/drop move affordance exists (`library-page.tsx:1080`).
- Empty state has “New folder” action (`library-page.tsx:1168-1186`).

Half-wired/confusing aspects:

- “Library” is both document storage and template storage, but documents may open the canonical editor only if DOCX; non-DOCX gets a dead-end “editor unavailable” panel rather than a real viewer (`library-editor-client.tsx:105-122`).
- Upload cancel/error semantics are extremely intricate (the comments describe multiple prior lifetime/state bugs), suggesting test-driven patching rather than simple architecture.

### Tabular review

Frontend area ~2,628 LOC in `frontend/src/components/tabular`; backend module ~5,026 LOC.

Features present:

- Reviews list with tabs All/Matter reviews/Shared with me; search/facets; status badges (`tabular-reviews-page.tsx:81-132`, `203-214`).
- New standalone review creation (`tabular-new-review-page.tsx:8-75`).
- Detail grid with SSE updates (`tabular-review-page.tsx:67-117`).
- Virtualized row/column grid with pinned document column (`tabular-grid.tsx:179-195`, `320-442`).
- Keyboard navigation in grid (`tabular-grid.tsx:204-216`).
- Cell states: done/running/error/stale/pending/cancelled (`tabular-grid.tsx:46-51`).
- Citation counts in cells (`tabular-grid.tsx:260-301`).
- Cell drawer with verified/low-confidence citation states, manual edit, note, retry, open-at-citation (`tabular-cell-drawer.tsx:87-122`, `198-280`, `300-308`).
- Cost confirmation before run (`tabular-cost-dialog.tsx:44-100`).
- Re-run stale/failed dialog with manual-edit preservation choice (`tabular-rerun-dialog.tsx:45-77`).
- Share dialog with viewer/editor roles (`tabular-share-dialog.tsx:109-114`, `155-188`).
- XLSX export backend has strict bounds: 500 rows, 100 columns, 4096 chars/cell, 8 MB (`backend/src/modules/tabular-review/export/tabular-export-workbook.ts:17-20`).

Primary flow:

1. `/reviews` → New review.
2. Name it, create, land in detail.
3. Add indexed document rows and extraction columns.
4. Confirm estimated cost; run extraction.
5. Watch virtual grid update through SSE.
6. Open a cell drawer; inspect extracted value, citations, verification state; optionally edit manually or retry.
7. Re-run stale/failed cells; export XLSX; share.

This is conceptually one of the strongest Mike-like features. UX weaknesses: dense expert grid, no obvious onboarding/explanation beyond one sentence, tiny metadata text, and citations require opening a drawer rather than hover preview.

### Workflows

Frontend ~1,368 LOC; backend ~1,347 LOC.

Features:

- Workflow list, scope tabs, search, infinite loading, empty state (`workflows-page.tsx:58-104`, `213-244`, `329-360`).
- Create dialog.
- Detail edit form for title, description, practice area, jurisdictions, instructions (`workflow-detail-page.tsx:93-140`).
- Duplicate built-ins/organization workflows (`workflows-page.tsx:126-131`).
- Run in chat (`workflows-page.tsx:119-120`).
- Delete warning explains existing chats retain applied-workflow record (`workflows-page.tsx:379-385`).
- Sharing dialog.

Primary flow: browse/duplicate/create → edit instructions/metadata → save → run in chat or expose as quick action → share/delete.

Concern: “workflow” is essentially prompt/instruction preset plus metadata. There is no visible multi-step builder, execution canvas, scheduling, or run analytics in frontend inventory; if Mike/Legora expectations are “workflows” as agentic multi-step automations, Lexon’s UX is much thinner than the label implies.

### Skills

Frontend ~1,729 LOC; backend ~1,974 LOC.

Features:

- Personal/organization/built-in scopes and private/org visibility.
- New skill dialog with lowercase-hyphen validation (`new-skill-dialog.tsx:101`); optional import/parsing of raw SKILL.md (`new-skill-dialog.tsx:194-199`).
- Detail editor with form mode and raw SKILL.md mode (`skill-detail-page.tsx:130-180`, `441-503`).
- Name immutable after creation (`skill-detail-page.tsx:138-143`).
- References (additional files) can be created/edited/deleted (`skill-detail-page.tsx:205-220`, `589-655`).
- Share dialog supports private/organization visibility and viewer/editor member roles (`skill-share-dialog.tsx:159-176`, `188-228`).
- Detail explains built-ins are read-only and can be duplicated (`skill-detail-page.tsx:409-414`).
- Chat entry point (`skill-detail-page.tsx:251`).
- Matter pinning (`matter-pinned-skills-card.tsx`).

Primary flow: create/import or duplicate skill → edit body/references → save/share/enable → pin to matter or invoke in chat.

This is a power-user feature exposed as a first-class nav item. For ordinary lawyers it is likely too abstract: “skill”, “workflow”, and “quick action” overlap conceptually without clear differentiation.

### Drafting / DOCX editor

Canonical editor is a wrapper around commercial/vendor `@docx-editor.dev` (`frontend/src/modules/docx-editor/editor-shell.tsx:3-6`). Features:

- Viewing/Editing/Suggesting segmented mode (`editor-shell.tsx:84-127`).
- Autosave status text: idle/saving/retrying/terminal local preservation/saved time (`editor-shell.tsx:75-82`).
- Optimistic locking and lock controller; force release support in API (`create-editor-api.ts:134-152`).
- Draft save and immutable version save with SHA-256 and base-version conflict metadata (`create-editor-api.ts:105-133`).
- DOCX/PDF export URL (`create-editor-api.ts:153`).
- Review/comments pane with add, reply, resolve/reopen/delete (`comments-pane.tsx` evidence lines 168-248).
- Document edit decision cards from AI edits (`editor-shell.tsx:24`; API methods `create-editor-api.ts:154-161`).
- Vendor popups are broadly disabled (`editor-shell.tsx:38-63`), leaving a narrow controlled UX.

Primary flow: open DOCX from matter/library → choose mode → edit/suggest → autosave draft → save version → resolve conflict/branch if needed → export/download or review AI edit cards.

Concern: heavy complexity is spent on locking/drafts/conflicts/versions before core product coherence. It is a full editor embedded inside a legal workspace, but visual consistency depends on third-party editor chrome, and library non-DOCX documents hit a dead end.

### Citations

Citations are deeply implemented across chat, PDF, tabular, and editor:

- Chat markdown injects sorted citation markers (`frontend/src/components/chat/citation-markdown.tsx:42-56`).
- PDF citation deep-link supports page plus extraction-space bounding box (`pdf-viewer.tsx:69-75`) and paints highlight (`pdf-viewer.tsx:497-505`).
- OCR low-confidence banners explicitly tell users to verify citations against scan (`pdf-viewer.tsx:429-431`, `523-528`).
- Tabular cells track verified vs low-confidence citations and provide “Open at citation” (`tabular-cell-drawer.tsx:225-280`).

Absent/weak: no obvious hover citation preview in inventory; users must click through/open drawer/document. Citation UX is technically strong but interactionally heavy.

### Search

Search exists as local/server-backed filtering in multiple places: chat history, library documents/folders, workflow/skill pickers, member search, audit actor search. Library search is flat across folders and server-capped at 100 selections (`library-page.tsx:1050-1060`). There is no global command palette/global search route in the navigation map. Search is fragmented per object type.

### Settings/admin/memory/features/usage/retention/audit/export

Settings sections (`frontend/src/components/settings/settings-url.ts:1-15`): profile, appearance, security, memory, features, activity, export, usage, retention, audit, members, invitations, matters, general. Team visibility is role/kind-dependent (`settings-navigation.tsx:34-50`).

Memory (`memory-settings.tsx`):

- Personal memory strictly private; org owners/admins cannot see it (`memory-settings.tsx:166`, `196`).
- Toggle off means Lexon does not use/propose memories but retained items stay private (`memory-settings.tsx:220-227`).
- Count/limit display, add/edit/delete/clear-all, provenance and updated labels (`memory-settings.tsx:239-309`, `408-439`).

Features (`features-settings.tsx`):

- Web research is optional and off by default; toggle hidden/unavailable when deployment lacks provider key. Backend defaults absence of row to disabled (`backend/src/modules/webresearch/feature-settings.service.ts:37-42`) and refuses enablement without deployment configuration (`feature-settings.service.ts:53-56`).
- Capability availability requires both deployment provider key and per-user setting (`backend/src/modules/webresearch/feature-availability.ts:18-27`).

Usage (`usage-settings.tsx`):

- Exact monthly AI credit usage, 80% warning, optional org limit/quota blocking (`usage-settings.tsx:49`, `76-123`).
- Copy explicitly says prompts/documents/message content are not stored in usage ledger (`usage-settings.tsx:76-77`).

Retention (`retention-settings.tsx`):

- Unlimited by default; itemized warning 7 days before deletion; legal hold wins (`retention-settings.tsx:145`).
- Owners/admins can save policy and inspect upcoming deletion warning/items (`retention-settings.tsx:181-299`).

Audit/activity (`audit-settings.tsx`):

- Personal and organization audit lists, filters, actor search, pagination, CSV export states, 15-minute authenticated download window (`audit-settings.tsx:444-506`).
- Broad event-label mapping includes quota, document download, memory, export events (`audit-settings.tsx:127-142`).

Personal export (`personal-export-settings.tsx`):

- ZIP includes profile, conversations, uploaded documents, memory, personal workflows/quick actions, excludes non-owned org content (`personal-export-settings.tsx:83`).
- Ready/expired/failed states and audit-recorded download (`personal-export-settings.tsx:108-157`).

Assessment: compliance/control surface is broad and unusually verbose. It feels designed for enterprise checklist coverage rather than user comprehension; Settings is dense, modal-based, and 1000×680 fixed-ish (`settings-dialog.tsx:42-44`), not a full admin workspace.

### Subagents

Backend has `backend/src/modules/subagents` (8 files, ~1,580 LOC). I did not find a first-class frontend route or navigation entry for subagents. They appear as internal chat/run machinery rather than a user-manageable product area. Any UI exposure is indirect through chat activity/cards; no dedicated inventory/creation/monitoring page exists.

### Web research

No first-class route. It is a per-user optional feature/capability controlled in Settings → Features and consumed by chat runs. Thus it is feature-flagged by deployment configuration and user setting, not a standalone research workspace.

### Platform console

Routes exist for accounts, organizations, provisioning. Backend module `platform-console` is 10 files/~725 LOC. I did not deeply inventory these flows because they are deployment-admin rather than end-user legal workspace surfaces. They are present, not mere route stubs, but coverage here is incomplete.

## 3. Design system: library, tokens, reuse, inconsistency

### Component library

`frontend/src/components/ui` contains 29 shared TSX components, ~3,233 LOC:

`alert, alert-dialog, avatar, badge, breadcrumb, button, card, checkbox, collapsible, dialog, dropdown-menu, empty, field, input, input-group, input-otp, label, radio-group, select, separator, sheet, sidebar, skeleton, sonner, spinner, switch, table, textarea, tooltip`.

There is also a separate data-table/list system (`DataListPage`, `DataToolbar`, `DataTable`, `DataStates`) used in matters/library/reviews/workflows (e.g. `library-page.tsx:37-47`). This means the design system is not just shadcn primitives; it has a second product-table layer.

### Tokens

Design tokens live in `frontend/src/app/globals.css`:

- Font tokens: Inter sans, Garamond serif, Bonum document font (`globals.css:8-12`).
- Color tokens map CSS vars into Tailwind (`globals.css:13-52`).
- Light palette uses red primary `#b3202a`, near-black `#1a1718`, muted grays (`globals.css:84-128`).
- Dark palette (`globals.css:132-169`).
- Extra Lexon-specific colors (`--lexon-destructive-fill`, `--lexon-red-text`, `--lexon-tint`, etc.) at `globals.css:39-47` and values lines 109-117.
- Radius is tokenized (`globals.css:53-59`, `128`).
- Custom streaming caret and citation flash are global one-off CSS (`globals.css:277-327`).

The token duplication is literal: light/dark values are repeated for preview themes at `globals.css:171-249`, so a token change must be made in two places. That is a maintainability defect.

### Reuse vs one-off implementation

Measured signs:

- 29 shared UI component files, but **43 component files** under `frontend/src/components` contain dialog-related implementation/matching (`DialogContent` or `role="dialog"`).
- 99 files import shared Button, yet there are still **84 raw `<button>` occurrences**.
- 547 arbitrary pixel values (`[123px]` style) in TSX.
- 135 hard-coded hex color occurrences in TSX/CSS.
- 34 `rgba(...)` or arbitrary `shadow-[...]` occurrences in TSX.
- 269 `aria-label` occurrences; accessibility effort is real.
- Only 1 occurrence of “optimistic/Optimistic” in frontend source.
- 0 occurrences of resizable/panel-resize patterns.

Concrete examples of mixed patterns:

- Shared `Button` exists, but upload duplicate-choice buttons are hand-built raw buttons with inline aria-pressed styling (`upload-dialog.tsx:562-583`).
- DOCX editor segmented control is another hand-built raw-button group (`editor-shell.tsx:101-124`).
- Settings dialog has a long hard-coded sizing/shadow class (`settings-dialog.tsx:42-44`).
- Upload dialog uses exact arbitrary dimensions and radii (`upload-dialog.tsx:452`, `458`, `494`).
- Data/list empty states are shared in some areas but auth/chat/editor use bespoke panels/cards.

The design system is therefore **present but not enforced**. It has tokens and primitives, yet product surfaces repeatedly hand-roll buttons, dialogs, segmented controls, badges, layout panels, shadows, and dimensions. The result is exactly the kind of inconsistency the owner observes: each feature looks locally considered but globally divergent.

## 4. UX quality details present vs absent

### Present

- Loading states and skeletons: 72 `Skeleton` occurrences; chat has bubble-specific skeleton (`chat-skeleton.tsx:4-8`); audit uses skeleton rows (`audit-settings.tsx:257`).
- Empty states: shared `DataStates`/`empty` components in tables and memory; examples include library empty folder action (`library-page.tsx:1168-1186`) and memory empty state (`memory-settings.tsx:291-307`).
- Error states: extensive inline form errors and dedicated document/preview/audit/settings errors.
- Toasts/sonner infrastructure exists (`ui/sonner.tsx`) and 18 files match toast/sonner usage.
- Keyboard support: 122 keyboard-related occurrences. Concrete examples: settings Cmd/Ctrl+, (`settings-dialog.tsx:87-101`), PDF page keyboard navigation (`pdf-viewer.tsx:199-207`), tabular grid arrows (`tabular-grid.tsx:204-216`), sidebar new-chat shortcut hint (`app-sidebar.tsx:60-61`).
- ARIA labeling: 269 occurrences.
- Reduced-motion handling globally (`globals.css:262-271`) and citation flash reduced-motion fallback (`globals.css:323-327`).
- Upload progress bars and per-file validation (`upload-dialog.tsx:506-549`).
- OCR state transparency and scan-quality warnings (`pdf-viewer.tsx:409-470`).
- Version/conflict/autosave machinery in editor.
- Cost confirmation before expensive tabular runs.
- Audit/compliance transparency.

### Absent or weak

- **Optimistic updates are essentially absent**: only 1 source occurrence of “optimistic”. Most mutations wait then invalidate/refetch.
- **No resizable panels**: zero matches. Chat/document/review layouts appear fixed.
- **No global command palette** or unified search; keyboard support is local, not a coherent shortcut system.
- **No citation hover preview** evident; citations are click-through/drawer based.
- **No lightweight onboarding/tutorial/in-product guidance** for abstract concepts (skills/workflows/memory/reviews).
- **No consistent undo** for destructive or editing actions; confirmations exist, but recovery is limited.
- **Limited progressive disclosure**: dense enterprise controls and metadata are exposed upfront.
- **Inconsistent navigation semantics**: `/workspace` vs `/chat/new`; settings as modal query param; library kind/scope path matrix.
- **Mobile responsiveness exists but is not coherent desktop-class UX**: sidebar/mobile handling and settings full-screen behavior exist, but complex grids/editor/review flows are fundamentally desktop-first.

## 5. Architecture summary, size per area, backend modules, over-engineering

### Size summary

- Frontend `frontend/src`: **56,455 LOC** (TS/TSX).
- Backend `backend/src`: **103,931 LOC**.
- Shared `shared/src`: **6,425 LOC**.

Frontend major component areas:

| Area | Files | LOC |
|---|---:|---:|
| chat | 44 | 11,624 |
| matters | 18 | 6,107 |
| settings | 13 | 3,730 |
| ui primitives | 29 | 3,233 |
| auth | 19 | 2,980 |
| tabular | 11 | 2,628 |
| shell | 12 | 2,170 |
| library | 3 | 2,131 |
| organizations | 8 | 1,895 |
| skills | 6 | 1,729 |
| workflows | 5 | 1,368 |
| folders | 2 | 997 |
| memory | 6 | 587 |
| states | 4 | 305 |

Backend modules:

| Module | Files | LOC |
|---|---:|---:|
| chat | 50 | 14,186 |
| documents | 44 | 11,628 |
| tabular-review | 18 | 5,026 |
| identity-access | 36 | 3,879 |
| editor | 15 | 3,252 |
| audit | 9 | 2,507 |
| lifecycle | 19 | 2,354 |
| skills | 11 | 1,974 |
| organizations | 12 | 1,582 |
| subagents | 8 | 1,580 |
| memory | 12 | 1,412 |
| workflows | 8 | 1,347 |
| webresearch | 12 | 1,153 |
| projects | 5 | 1,127 |
| usage | 12 | 1,108 |
| platform-console | 10 | 725 |
| platform | 10 | 532 |

Backend infrastructure:

| Infrastructure | Files | LOC |
|---|---:|---:|
| db | 105 | 27,917 |
| queue | 20 | 5,413 |
| ai | 22 | 3,223 |
| telemetry | 13 | 1,594 |
| storage | 8 | 1,230 |
| http | 6 | 1,057 |
| email | 5 | 215 |

### Architecture shape

- NestJS backend, Next.js frontend, shared contracts.
- Backend is modular in name but centrally hand-wired in `backend/src/entrypoints/api/root.module.ts`. That file imports dozens of controllers/services directly and manually constructs them in factories. Examples: audit/export/personal export/editor services manually instantiate `EncryptedObjectStorage` and key providers repeatedly (`root.module.ts:181-213`, `291-360`); documents service manually instantiates repository, key provider, encrypted storage (`root.module.ts:364-385`); controllers are conditionally listed wholesale (`root.module.ts:408-455`).
- There are many repository classes and provider arrays. Chat alone has numerous repositories (`chat.repository.ts`, `chat-search.repository.ts`, `chat-mutation.repository.ts`, `chat-message.repository.ts`, `chat-deletion.repository.ts`) and runtime providers.
- The DB infrastructure is gigantic: 105 files/~27,917 LOC, plus **31 test-support files/~12,347 LOC inside `backend/src/infrastructure/db/testing` shipped under production `src`**. That alone is a strong over-engineering/process smell.

### Over-engineering evidence

1. **Ports/adapters with one real implementation.** Examples:
   - `EmailPort` has symbol token and one `SmtpMailer` implementation (`backend/src/infrastructure/email/email-port.ts:21-25`, `email.module.ts:15-17`).
   - `EDITOR_PORT` is a symbol for `EigenpalEditorPort` (`backend/src/modules/chat/chat-runtime.providers.ts:28`, `174-180`) even though the implementation is already product-specific.
   - `StoragePort` is injected broadly, then repeatedly wrapped in `EncryptedObjectStorage` at construction sites instead of a single configured secure storage provider.
   - `ModelGateway` has real and scripted implementations, but test scripting is part of runtime infrastructure (`backend/src/infrastructure/ai/model-contracts.ts:103`, `ai.module.ts:16-23`).

2. **Manual dependency-injection theater.** Nest already provides DI, yet `root.module.ts` manually constructs services with `new` inside `useFactory` and repeats the same encryption/key-provider wiring. This creates boilerplate without improving modularity.

3. **Feature implementation optimized for spec/test exactness rather than UX simplicity.** Upload dialog comments describe precise state-machine edge cases and prior bugs (`upload-dialog.tsx:273-275`, `355-358`, `395-401`). Correctness is pursued through increasingly intricate state reconciliation in UI rather than simpler server/session semantics.

4. **Enterprise/compliance surface before core product polish.** Retention, legal hold, audit export, personal export, exact provider-cost ledger, organization deletion, quota admission, malware scanning, OCR states, editor locking, and versioning all exist. Meanwhile basic interaction polish — optimistic updates, resizable panels, global search/palette, coherent information architecture — is absent.

5. **Massive abstraction/test apparatus.** 103k backend LOC for a product whose user-facing UX still lacks basic coherence is disproportionate. 27.9k LOC in db infrastructure and 12.3k LOC of test support inside production source indicate the process built a platform/framework rather than iterating on a product.

6. **Concept duplication without a unifying UX model.** Workflows, skills, quick actions, memory, and subagents are separate first-class systems. Each has CRUD/share/scope mechanics, but from the user perspective they overlap as “ways to make the assistant behave differently.” This multiplies implementation and cognitive complexity.

## Bottom line

Lexon is not under-built; it is **mis-built**. The inventory shows a very large, compliance-heavy, test/spec-driven platform with many advanced mechanisms. The visible product is fragmented because each feature was implemented as a separately specified slice with bespoke interaction details, rather than as a small number of coherent user journeys. The design system exists but is not enforced; the backend is heavily abstracted and manually wired; key user-facing polish is absent. The strongest implemented areas are document processing/viewing, citations, tabular extraction, and compliance settings. The weakest product areas are coherent assistant workflow, global navigation/search, conceptual simplicity, visual consistency, and interaction polish.

## Not fully covered

- Platform-console detailed flows.
- Every individual settings subsection field-by-field.
- Backend endpoint-by-endpoint API inventory.
- Exact runtime behavior; this was static/read-only, with no build, tests, or browser execution.
- Word add-in/evals/infra, because the requested scope was `frontend/src`, `backend/src`, and `shared/src`.
