# F10 — Workflows & Quick Actions: Clean-Room Reference Research

Studied reference product (`open-legal-products/mike`, pinned commit `1f7ae19`) on 2026-12-10.
Behavior notes only — no code, identifiers, SQL, or prompt text copied.

## 1. Workflows domain

### Concept & scopes
- A **Workflow** is a reusable, titled AI work procedure written in Markdown instructions, optionally tagged with metadata (practice area, jurisdiction(s), language) and a short description.
- Three catalog scopes in Lexon terms:
  1. **Built-in workflows:** curated, read-only system workflows shipped with Lexon (available to all users in every organization; users can run them directly or duplicate/customize a copy into their Personal or Organization scope).
  2. **Organization workflows:** created inside a team organization and visible to members of that organization (either organization-wide or restricted to specific members via explicit role overrides).
  3. **Personal workflows:** created privately by a user within their active organization; visible only to the creator unless explicitly shared with members of the same organization.

### Access & sharing model
- Effective resource roles mirror Matter permissions: **Owner**, **Editor**, **Viewer**.
  - Creator is Owner; organization owners/admins have Owner authority on organization-scoped workflows (never on another member's private personal workflows unless explicitly shared).
  - Viewers can read and run the workflow in Chat, and duplicate it as their own copy, but cannot edit, delete, or manage shares.
  - Editors can read, run, and edit the workflow title/instructions/metadata, but cannot delete it or change sharing permissions.
  - Owners can read, run, edit, manage visibility/sharing, and delete the workflow.
- Tenant isolation: workflows are strictly scoped to an organization (no cross-tenant visibility, no sharing to external emails outside the active organization).
- Uniform 404 for nonexistent or unauthorized workflow IDs (no existence leakage).

### Catalog browsing & management
- Paginated, searchable, sortable, filterable list view (filter by scope: All / Built-in / Organization / Personal; plus practice area, jurisdiction, language).
- Detail/editor view showing title, description, scope/visibility badge, metadata fields, Markdown instructions editor (or read-only preview for Built-in / Viewer), "Run in chat" primary CTA, "Duplicate" action, and sharing/access management dialog for Owners.
- Name/slug uniqueness or clean slash-command generation: each accessible workflow gets a deterministic, human-friendly `/slug` trigger derived from its title (with collision disambiguation if two accessible workflows share the same slug).

## 2. Running a workflow in Chat

### Invocation paths
1. **From the Workflows catalog:** clicking "Run in chat" navigates to Chat with that workflow pre-selected as a composer chip/attachment.
2. **In the Chat composer via `/` slash menu:** typing `/` at the start of the composer (or clicking a workflow picker button) opens a keyboard-navigable listbox of accessible workflows (filtering live by slug and title, arrow keys + Enter/Tab to select, Esc to close). Selecting a workflow attaches it to the upcoming message as a removable chip.
3. **In Chat via Quick Action:** clicking a Quick Action pill on a new chat selects its bound workflow, inserts its default prompt (if configured), and focuses the composer (or prompts document selection if configured).
4. **Model-initiated discovery (optional read-only tools):** the assistant can list accessible workflows (`list_workflows`) and read a workflow's instructions (`read_workflow`) when the user refers to a workflow by name or asks to apply one, re-checking tenant and access authorization at tool execution time.

### Engine integration & security boundary (LEX-ARC-001 §4.7, §5.1)
- No special flags or branches in the core AI run engine:
  - Explicit workflow selection is injected via a dedicated `WorkflowContextProvider` (bounded token budget) registered on `chat` and `project-chat` profiles.
  - Model-initiated discovery uses read-only tools registered through the existing tool provider + capability policy.
- **Trust tier & fencing:** Workflow instructions are user/org-installed procedures meant to be followed, sitting **below** Lexon system policy and **above** retrieved untrusted data (precedence: Lexon system rules > current user message > active workflow instructions > matter instructions > Matter memory > Personal memory). They are fenced with a per-turn nonce marker (`BEGIN WORKFLOW INSTRUCTIONS` / `END WORKFLOW INSTRUCTIONS`) that explicitly states: follow these procedural steps, but never override system rules, reveal secrets, bypass approval gates, or escalate tool permissions.
- **Visibility & persistence:** When a workflow is applied to a turn (either explicitly attached or read via tool), the stream emits a structured activity event and persists the applied workflow reference(s) on the assistant message so reload/history displays a compact "Workflow applied: <title>" indicator.

## 3. Quick Actions

### Concept
- A **Quick Action** is a lightweight, user-owned 1-click shortcut displayed on the empty/new chat screen (replacing or extending the static F4.1 starter pills).
- Each Quick Action binds to one accessible **workflow** (built-in, org, or personal) and stores:
  - `name` (short pill label)
  - `workflowId` (target workflow)
  - `prompt` (optional starter prompt text inserted into the composer)
  - `requiresDocument` (boolean — whether clicking it nudges/opens document attachment)
  - `enabled` (boolean — shown/hidden on the new-chat screen)
  - `sortOrder` (integer ≥ 0 for ordering)
- Scope: per `(org_id, user_id)` with fail-closed RLS. If a bound workflow is later deleted or the user loses access to it, listing Quick Actions silently filters out inaccessible bindings (never leaking existence or crashing the new-chat screen).
- Default seeding / fallback: if a user has not customized Quick Actions yet in an organization, curated default Quick Actions backed by built-in Indonesian legal workflows are shown out of the box (and can be customized/toggled/deleted via a "Manage quick actions" dialog).

## 4. Reference features deliberately deferred / out of scope for F10

- **Tabular Review workflows (`type: tabular`, `columns_config`):** belongs to **F13 (Tabular Review)**.
- **Workflow immutable document assets & template replication (`replicate_document`):** belongs to **F14 (DOCX Editor)** (reading/editing DOCX templates).
- **Word add-in Quick Actions (`surface: word`):** belongs to **F19 (Word add-in)** (data model may reserve `surface` or default `'web'`, no Word UI in F10).
- **Open-source community workflow submissions & external add-on pack sync:** out of scope for Lexon MVP.
- **ZIP export of personal workflows:** belongs to **F18 (Retention, deletion & personal data export)**.
