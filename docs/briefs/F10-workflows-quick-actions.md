# F10 — Workflows & Quick Actions

| Field             | Value                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Depends on**    | F3 (AI run engine), F4 (chat & streaming), F5 (tools & approvals), F6 (matters & ethical wall), F8 (retrieval & citations), F9 (memory)                                                                                                                             |
| **Architecture**  | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1 (Workflows & Quick Actions), §3.1 (Workflows module), §3.2 (authorization predicate builder, RLS), §4.7 (context provider, tool provider, capability policy), §5.1 (prompt injection), §6 (audit, K1/K3) |
| **Stack**         | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) — no new technology or dependencies                                                                                                                                                                             |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.1 (sidebar navigation), §5.3 (chat composer, starter pills / quick actions, tool activity rows), §5.7 (data views, tables, dialogs)                                                                             |
| **Visual target** | `docs/design/f4.1-prototype/` revision 24 (task 1 of this slice, reviewed by the brief generator before UI work starts; its new states enter `index.json` `planned` in the same PR)                                                                                 |

## Goal

Legal teams repeat structured legal work — reviewing a commercial agreement for Indonesian law
risks, drafting a legal opinion (LO), analyzing a _somasi_ or litigation exposure, summarizing
regulatory changes, or checking employment clauses against the Job Creation Law. F10 adds
**Workflows** (titled, reusable Markdown AI procedures across three scopes: **Built-in**,
**Organization**, and **Personal**, with within-organization sharing) and **Quick Actions**
(customizable one-click shortcuts on the new-chat screen backed by accessible workflows). Users can
browse, create, duplicate, share, and invoke workflows from the Workflows catalog, via a **`/`
slash command menu** or picker in the Chat composer, via **Quick Actions**, or through read-only AI
discovery tools — all running through the existing F3/F5 AI run engine with strict tenant isolation
and nonce-fenced procedural instructions.

## Users and permissions

Everything from F1/F5/F6 applies unchanged. In addition:

| Who                                                                                            | Can                                                                                                                                                                                                                                                | Cannot                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Any authenticated user (Built-in workflows)**                                                | Browse, view, run in Chat, and duplicate any Built-in workflow into their Personal or Organization scope                                                                                                                                           | Edit, delete, or alter Built-in workflows                                                                                                                           |
| **Any authenticated user (Personal workflows)**                                                | Create, view, edit, delete, duplicate, run in Chat, and share their own Personal workflows with members of their **active organization**; manage their own Quick Actions in the active organization                                                | Read, run, edit, or delete another member's private Personal workflow unless explicitly shared; leak workflows or Quick Actions across organizations                |
| **Organization owner or admin**                                                                | Create, view, edit, delete, and manage sharing/visibility for **Organization-scoped** workflows in their active team organization; manage their own Personal workflows and Quick Actions                                                           | Read, edit, or delete another member's private Personal workflow that has not been shared with them (same privacy boundary as Personal Library and Personal Memory) |
| **Organization member (non-admin)**                                                            | Create Personal workflows (and Organization workflows if allowed by org membership — creator is Owner); view and run Organization-wide workflows; view/edit/manage workflows according to their effective role (**Viewer**, **Editor**, **Owner**) | Edit or delete Organization workflows where they are only Viewer; manage shares on workflows where they are not Owner                                               |
| **Workflow Viewer (explicit share or org-wide read)**                                          | View workflow instructions, run the workflow in Chat, duplicate it as their own copy, and bind a personal Quick Action to it                                                                                                                       | Edit instructions/metadata, manage shares, or delete the workflow                                                                                                   |
| **Workflow Editor (explicit share)**                                                           | Everything a Viewer can do, plus edit title, description, metadata, and Markdown instructions                                                                                                                                                      | Delete the workflow or change visibility/sharing                                                                                                                    |
| **Workflow Owner (creator, explicit Owner grant, or org owner/admin on org-scoped workflows)** | Full control: edit, manage visibility (`private` vs `organization`) and per-member shares, delete                                                                                                                                                  | Share a workflow outside the active organization                                                                                                                    |
| **Departed / removed org member**                                                              | Nothing in the former organization                                                                                                                                                                                                                 | Read, run, or list workflows or Quick Actions in an organization they no longer belong to                                                                           |
| **Platform administrator**                                                                     | Nothing new (LEX-ARC-001 §6.2)                                                                                                                                                                                                                     | Read any tenant's Personal or Organization workflows or Quick Actions                                                                                               |

## Decisions settled for this slice

1. **Three workflow scopes — Built-in, Organization, Personal.**
   - **Built-in workflows** are curated, versioned, read-only Indonesian legal workflows shipped in
     code/catalog (at least 6 realistic legal workflows, e.g., Contract Risk Review, Legal Opinion
     Drafting, _Somasi_ & Dispute Posture Analysis, Employment Clause Check, Regulatory Summary,
     Board / Shareholder Resolution Drafting). Users can run them directly or click **Duplicate** to
     create an editable Personal or Organization copy.
   - **Organization workflows** belong to a team organization (`org_id`, visibility `'organization'`
     for org-wide access or `'private'` with explicit org-member grants). Only team organizations
     support Organization-scoped workflows; personal workspaces only hold Personal workflows plus
     Built-in workflows.
   - **Personal workflows** belong to `(org_id, user_id)` with visibility `'private'` by default,
     and may be shared with specific members of the same team organization (`viewer`, `editor`, or
     `owner` role).
2. **Within-organization sharing only (no cross-tenant email sharing).**
   - Workflow shares reference members of the **same active organization** only. Sharing to an email
     outside the organization is rejected cleanly.
   - Access revocation (removing a share, changing visibility to `private`, or removing a user from
     the organization) immediately revokes read, run, `/` slash menu, AI tool, and Quick Action
     access to that workflow (uniform 404 on direct lookup; silently omitted from lists).
3. **Engine integration through existing F3/F5 seams (no engine branches).**
   - Explicit workflow selection on a user turn (from catalog "Run in chat", `/` slash menu,
     workflow picker, or Quick Action) passes `workflowId` in the run/message input and is injected
     by a dedicated **`WorkflowContextProvider`** registered on `chat` and `project-chat` profiles
     (bounded token budget, e.g. 16 KiB / ~4,000 tokens).
   - Model-initiated discovery uses two read-only tools registered through the existing tool
     provider and capability policy (`workflows.read`): **`list_workflows`** (returns accessible
     workflow IDs, titles, descriptions, and scopes for the active org) and **`read_workflow`**
     (re-checks access in the active org and returns the fenced workflow instructions).
   - Both explicit attachment and `read_workflow` emit a visible structured activity/data part and
     persist the applied workflow reference(s) (`workflowId`, `title`) on the assistant turn so
     history and reloads show a compact **"Workflow applied: <Title>"** indicator.
4. **Trust tier & prompt-injection fencing (LEX-ARC-001 §5.1).**
   - Workflow instructions are user/org-installed procedures meant to be followed — they are **not**
     raw untrusted document data, nor are they equal to Lexon system policy.
   - Precedence communicated in system instructions: **Lexon system rules > current user message >
     active workflow instructions > matter instructions > Matter memory > Personal memory**.
   - Workflow bodies are delimited with a per-turn nonce fence
     (`BEGIN WORKFLOW INSTRUCTIONS <nonce>` / `END WORKFLOW INSTRUCTIONS <nonce>`) instructing the
     model to follow the procedural steps while **never** overriding system rules, revealing
     secrets, escalating tool capabilities, bypassing approval panels, or fabricating citations.
5. **Size and count budgets.**
   - Workflow title: trimmed, non-empty, max **120 characters**.
   - Workflow description: optional, max **500 characters**.
   - Workflow Markdown instructions (`instructions`): trimmed, non-empty, max **16,000 characters**
     (normalized to LF, rejecting unsafe control characters).
   - Metadata: optional `practiceArea` (controlled or short string, max 80 chars), `jurisdictions`
     (array of up to 10 short codes/labels, default `['Indonesia']`), `language` (default `'English'`
     or `'Indonesian'`, max 40 chars).
   - Cap: max **200 custom workflows** per organization (sum of org + personal in that org, or per
     scope as settled in spec), max **12 Quick Actions** per `(org_id, user_id)`.
6. **Quick Actions on the new-chat screen.**
   - Each user has per-org **Quick Actions** (`name`, `workflowId`, optional `prompt`,
     `requiresDocument` boolean, `enabled` boolean, `sortOrder` integer ≥ 0).
   - Until a user customizes their Quick Actions in an organization (or when they reset to defaults),
     Lexon shows curated **default Quick Actions** linked to Built-in workflows on the new-chat
     screen (replacing the static F4.1 hardcoded starter pills while keeping the clean pill row look
     from LEX-DS-001).
   - Clicking a Quick Action pill attaches its bound workflow as a composer chip, inserts its
     default prompt (if any, preserving cursor/placeholder selection), and focuses the composer (or
     highlights/opens the document attachment picker when `requiresDocument` is true).
   - A compact **Customize** / **Manage quick actions** control opens a modal where the user can
     toggle Quick Actions on/off, reorder, edit, delete, or add a new Quick Action bound to any
     accessible workflow.
7. **Prototype first (revision 24).**
   - Before any UI task starts, Task 1 updates `docs/design/f4.1-prototype/` to revision 24 with the
     new visual states (desktop + mobile, light + dark) and registers them as `planned` in
     `docs/references/F4.1-visual/index.json`:
     - Workflows catalog page: populated (with scope filter tabs & search), empty (no custom
       workflows in Personal/Org filter).
     - Workflow detail/editor page: read-only Built-in / Viewer view, editable Personal/Org editor
       view, New Workflow creation dialog/page, Share Workflow dialog (visibility + member roles).
     - Chat composer & thread: `/` slash command menu open, composer with selected workflow chip,
       assistant turn showing compact "Workflow applied" indicator, Quick Actions row + Manage Quick
       Actions modal.

## In scope

### Backend & Storage

1. **Database schema & RLS (`backend/drizzle/0088+`):**
   - `workflows` table (custom Personal and Organization workflows, `org_id`, `created_by`,
     `scope`, `visibility`, `title`, `description`, `instructions`, `practice_area`,
     `jurisdictions`, `language`, timestamps) with fail-closed RLS enforcing org membership,
     visibility, and share grants.
   - `workflow_shares` table (`workflow_id`, `org_id`, `user_id`, `role` in
     `'viewer' | 'editor' | 'owner'`, timestamps, unique `(workflow_id, user_id)`) with fail-closed
     RLS and cascade delete on workflow deletion.
   - `quick_actions` table (`org_id`, `user_id`, `workflow_id` supporting both built-in keys and
     custom workflow IDs, `name`, `prompt`, `requires_document`, `enabled`, `sort_order`,
     timestamps) with fail-closed RLS scoped strictly to `(org_id, user_id)`.
   - Persistence of applied workflow metadata on chat messages/runs (or normalized join/JSONB
     column) so reloads show applied workflows without re-reading deleted workflows.
   - Built-in workflow catalog defined deterministically in backend/shared code (read-only, stable
     slug/IDs, localized to Indonesian legal practice).
2. **Workflows & Quick Actions module (`backend/src/modules/workflows/`):**
   - CRUD for custom workflows: list (paginated, searchable, filterable by scope, practice area,
     jurisdiction, language; includes Built-in workflows when scope is `all` or `built_in`), get
     detail (uniform 404 if missing or unauthorized), create, update, duplicate (from Built-in or
     any accessible workflow), delete.
   - Sharing endpoints: list people/shares for a workflow, update visibility (`private` vs
     `organization`), add/update/remove member shares within the active org (Owner only; rejecting
     non-members and self-demotion of sole owner).
   - Quick Actions endpoints: list (returns user's active-org Quick Actions hydrated with workflow
     title, silently filtering out any workflow the user can no longer access; falls back to curated
     defaults when uncustomized), create, update (including toggle/reorder), delete, reset to
     defaults.
   - Audit events (structurally K1-free — workflow ID, scope, action, target user ID only; never
     workflow instruction body or prompt text): `workflow.created`, `workflow.updated`,
     `workflow.deleted`, `workflow.duplicated`, `workflow.shared`, `workflow.share_revoked`,
     `workflow.visibility_changed`, `quick_action.created`, `quick_action.updated`,
     `quick_action.deleted`.

### AI Run Engine Integration

3. **Context provider & read-only tools:**
   - Register `WorkflowContextProvider` (`workflow`) on `chat` and `project-chat` profiles in
     `CHAT_PROFILES` with a bounded budget. When a user attaches a workflow to a message/run,
     re-verify access in the active organization at run start (fail closed if access was revoked),
     fence its instructions with the per-turn nonce, and record the applied workflow on the run/turn.
   - Register `list_workflows` and `read_workflow` read-only tools under capability
     `workflows.read` on `chat` and `project-chat` profiles. `read_workflow` re-verifies access in
     the active org at execution time, emits a structured `workflow_applied` event, and returns
     nonce-fenced workflow instructions.
   - Update `CHAT_INSTRUCTIONS` with the explicit precedence rule and workflow-fencing rule
     (bumping instruction version).
   - Shared-chat & matter-chat safety: a viewer of a read-only shared chat cannot invoke workflows;
     in a matter chat, workflows work alongside Matter instructions, Matter memory, and F8 document
     retrieval without leaking workflows from another organization.

### Frontend & Visual Governance

4. **Prototype revision 24 (Task 1, before UI tasks):**
   - Add all F10 visual states to `docs/design/f4.1-prototype/` across desktop/mobile and
     light/dark; register as `planned` in `docs/references/F4.1-visual/index.json`; wait for brief
     generator STOP (b) adjudication before starting UI implementation.
5. **Sidebar & Workflows catalog (`/workflows`, `/workflows/[id]`):**
   - Add **Workflows** navigation entry in the main sidebar (between Library and Matters, or under
     Assistant/Workspace per r24; govern any nav-cascade views in `index.json` + `deviations.md`).
   - Catalog page with scope tabs (`All`, `Built-in`, `Organization`, `Personal`), search, practice
     area / jurisdiction filters, "New workflow" primary action, and row actions (`Run in chat`,
     `Duplicate`, `Delete` for owners).
   - Workflow detail/editor page: read-only view for Built-in and Viewer roles (with `Run in chat`
     and `Duplicate`), full editor for Owner/Editor (title, description, practice area,
     jurisdictions, language, Markdown instructions textarea with character counter), and Share
     dialog for Owners (visibility toggle + org member role assignment).
6. **Chat composer integration & Quick Actions:**
   - **`/` slash command menu** in the Chat composer (both standalone and Matter chats): typing `/`
     at the start of input opens a keyboard-accessible listbox (`ArrowUp`/`ArrowDown`, `Enter`/`Tab`,
     `Esc`) filtering accessible workflows by `/slug` and title.
   - **Workflow picker button** in the composer toolbar (for users who prefer clicking over `/`),
     and a removable **selected workflow chip** above/inside the composer.
   - **Applied workflow indicator** on assistant turns (compact, quiet row/pill showing which
     workflow was applied, persisted across reloads).
   - **Quick Actions** pill row on the new-chat screen + **Manage quick actions** modal (toggle,
     create, edit, reorder, delete, reset to defaults).

### Evals & Browser E2E

7. **Evals (`evals/`):**
   - **Workflow adherence & precedence eval:** verifies an attached or `read_workflow`-loaded
     workflow shapes the assistant's structured output while the current user message overrides
     conflicting workflow steps.
   - **Prompt-injection resistance eval:** verifies a malicious workflow body attempting to override
     Lexon system policy, exfiltrate secrets, skip F5 approval panels, or fabricate citations is
     blocked by system precedence and fencing.
   - **Access-control / negative tool eval:** verifies `read_workflow` cannot read an unauthorized
     or cross-org workflow ID.
8. **Browser E2E (Playwright, Compose-backed):**
   - Browse Built-in workflows, filter by scope, duplicate a Built-in workflow into Personal scope,
     edit and save it.
   - Share a workflow within a team org (Viewer vs Editor vs Owner permissions verified; cross-org
     user gets 404).
   - Run a workflow in Chat via `/` slash menu and via catalog "Run in chat" → verify chip,
     applied-workflow indicator, and persistence across page reload.
   - Customize Quick Actions (create/edit/toggle) → verify updated pill appears on new chat and
     clicking it selects the bound workflow and populates the prompt.

## Out of scope

- **Tabular Review workflows (`type: tabular`, column schemas):** owned by **F13 (Tabular Review)**.
- **Workflow immutable document assets & template replication:** owned by **F14 (DOCX Editor)**.
- **Word add-in Quick Actions surface (`surface: word`):** owned by **F19 (Word add-in)** (F10 may
  keep the web surface clean and extensible without adding Word UI).
- **Personal data export (ZIP) of personal workflows & org archive purge:** owned by **F18
  (Retention, deletion & personal data export)**.
- **Open-source community workflow submission & external add-on marketplace sync:** out of scope for
  Lexon MVP.
- **Post-F8/F9 carried follow-ups (separate slices/hardening, not bundled into F10):** Library
  document viewer / citation click-through, `library-upload-collision` (`planned`), `chat-sse-load`
  admission-startup lease hardening, `document-upload-races` flake family, and generic access-loss
  decision-record copy.

## User flows

1. **Browse & run a Built-in workflow:** Lawyer opens **Workflows** from the sidebar → sees curated
   Indonesian legal Built-in workflows → opens _Contract Risk Review_ (read-only) → clicks **Run in
   chat** → lands in a new Chat with the _Contract Risk Review_ workflow chip attached → attaches a
   contract or asks a question → assistant follows the workflow structure and displays `Workflow
applied: Contract Risk Review`.
2. **Duplicate & customize:** Lawyer opens a Built-in workflow → clicks **Duplicate** → chooses
   Personal or Organization scope → edits the Markdown instructions and saves → the new workflow
   appears in the catalog and immediately becomes available in `/` slash commands.
3. **Share within a team organization:** Owner opens a workflow → clicks **Share** → switches
   visibility to `Organization` (all org members get Viewer access) or grants a specific colleague
   `Editor` access → colleague sees the workflow in their catalog and can edit/run it; a member of a
   different organization receives 404 on direct URL/API access.
4. **Invoke via `/` slash menu in Chat (standalone or Matter):** Lawyer types `/con` in the chat
   composer → slash menu filters matching accessible workflows → presses `Enter` → workflow chip is
   attached and `/con` text is cleared → sends message → assistant applies the workflow.
5. **Quick Actions on new chat:** Lawyer opens New Chat → sees enabled Quick Action pills → clicks
   one → workflow chip attaches and starter prompt populates → or clicks **Customize** to add a new
   Quick Action pointing to their custom workflow, reorder pills, or disable an unused default.
6. **Revoked access fail-closed:** Owner revokes a colleague's share (or deletes a workflow) →
   colleague's Quick Action bound to that workflow disappears cleanly from New Chat, and any
   in-flight attempt to run that `workflowId` fails closed (404 / unauthorized) without leaking
   existence.

## Data and contracts

Shared Zod contracts in `shared/` (e.g. `shared/src/workflows.ts`):

- `WorkflowScope` (`'built_in' | 'organization' | 'personal'`)
- `WorkflowVisibility` (`'private' | 'organization'`)
- `WorkflowRole` (`'viewer' | 'editor' | 'owner'`)
- `WorkflowSummary` and `WorkflowDetail` (`id`, `slug`, `scope`, `visibility`, `title`,
  `description`, `instructions`, `practiceArea`, `jurisdictions`, `language`, `role`, `canEdit`,
  `canDelete`, `canManageShares`, `createdAt`, `updatedAt`)
- `WorkflowShare` (`userId`, `email`, `displayName`, `role`, `createdAt`)
- `QuickAction` (`id`, `workflowId`, `workflowTitle`, `name`, `prompt`, `requiresDocument`,
  `enabled`, `sortOrder`, `isDefault?`)
- Request/response schemas for workflow CRUD, duplicate, share management, Quick Actions CRUD,
  chat message/run `workflowId` attachment, and `workflow_applied` stream/message metadata.

## Non-functional requirements

- **Security & tenancy:** Fail-closed RLS on `workflows`, `workflow_shares`, and `quick_actions`.
  Negative tests on every read, write, share, and tool path covering: cross-tenant access, another
  member's private Personal workflow (including org owner/admin attempting to read it), Viewer
  attempting edit/delete/share, Editor attempting delete/share, sharing to non-org user, and
  departed org member.
- **Prompt-injection safety:** Nonce-fenced `WORKFLOW INSTRUCTIONS` boundary tested in `evals/` so
  hostile instructions inside a workflow cannot bypass approvals, reveal secrets, or override system
  policy.
- **Privacy (K1):** Custom workflow instructions, descriptions, and Quick Action prompts are K1
  data — never logged, traced, emitted in error strings, or written to audit metadata.
- **Performance:** Catalog listing uses indexed pagination; slash-command list loads in a single
  lightweight query scoped to the active org; Quick Actions list hydrates workflow access in a
  single batched query (no N+1).
- **Accessibility:** Slash command menu implements WAI-ARIA `listbox`/`option` with full keyboard
  navigation and `aria-activedescendant`; all new pages and modals pass axe checks in light/dark
  and desktop/mobile.

## Research first

Read the pinned official docs before brainstorming and planning (LEX-TS-001):

- NestJS 12 (modules, guards, validation)
- Drizzle ORM + PostgreSQL 17 RLS policies (fail-closed tenant & share predicates)
- AI SDK 7 (`streamText`, read-only tools, context injection)
- `@assistant-ui/react` & shadcn/ui `base-nova` (Dialog, AlertDialog, Tabs, Popover/Listbox, Switch)
- Existing Lexon patterns on `main`: `backend/src/modules/memory/` (F9), `backend/src/modules/chat/chat-profiles.ts`, `backend/src/modules/chat/chat-tools.ts`, `frontend/src/components/chat/starter-pills.tsx`, `frontend/src/components/chat/composer-document.tsx`.

## Skills to use

- `brainstorming`, `writing-plans`, `test-driven-development`, `verification-before-completion`
- `ai-sdk`, `assistant-ui`, `shadcn`, `vitest`, `playwright-cli`

## Acceptance criteria

1. Built-in, Organization, and Personal workflows are browsable, searchable, filterable, and
   inspectable in `/workflows` and `/workflows/[id]`, with duplicate-to-customize working from any
   accessible workflow.
2. Within-organization sharing (`private` vs `organization` visibility + per-member Viewer / Editor
   / Owner roles) enforces exact permissions on API and UI; cross-org and non-member access fails
   closed with uniform 404.
3. Organization owners/admins cannot read or modify another member's unshared Personal workflow.
4. Workflows can be invoked in standalone and Matter chats via catalog "Run in chat", composer `/`
   slash menu, workflow picker, Quick Actions, and AI `list_workflows`/`read_workflow` tools;
   applied workflows render a persistent indicator across reloads.
5. `WorkflowContextProvider` and `list_workflows`/`read_workflow` plug into `CHAT_PROFILES` and the
   tool/capability registry with zero workflow-specific branches in the core run engine.
6. Workflow instructions are nonce-fenced with explicit precedence below Lexon system rules; evals
   prove both workflow adherence and prompt-injection resistance.
7. Quick Actions on New Chat default to curated Built-in workflow shortcuts, support full user
   customization (create, edit, toggle, reorder, delete, reset), and silently drop bindings if
   workflow access is revoked.
8. All workflow and Quick Action mutations emit K1-free audit events.
9. Prototype revision 24 is adjudicated before UI tasks start, and all new/affected Linux visual
   captures are adjudicated and promoted through the governed workflow (0 pending).
10. Full CI matrix (`unit-integration`, `compose-e2e` shards 1–3, `merge-e2e`, `osv-scanner`,
    `sbom`, evals) passes green on the integration head.

## References

- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§1, §3.1, §3.2, §4.7, §5.1, §6)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md` (§5.1, §5.3, §5.7, §6)
- `docs/briefs/README.md`

## Open questions

None blocking kickoff — all scope and permission boundaries follow LEX-ARC-001 and prior F6/F7.2/F9
precedents. Any implementation-level details (exact migration numbering starting at `0088`, exact
built-in catalog set, and exact slash-menu keyboard/chip composition) will be settled in STOP (a)
spec + plan and STOP (b) prototype r24.
