# F9 — Memory

| Field | Value |
|---|---|
| **Depends on** | F3 (AI run engine), F4 (chat & streaming), F5 (tools & approvals), F6 (matters & ethical wall), F8 (retrieval & citations) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §3.1 (Memory module), §3.2 (authorization predicate builder, RLS, ethical wall), §4.7 (context provider, tool provider, capability policy), §5.1 (prompt injection), §6 (audit, K1/K3), §9 (size limit of injected memory & policy for AI-proposed memory) |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) — no new technology or dependencies |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.2 (Settings dialog `sidebar-13`, `?settings=memory`), §5.3 (chat approval panel above composer), §5.7 (data views / list conventions) |
| **Visual target** | `docs/design/f4.1-prototype/` revision 23 (task 1 of this slice, reviewed by the brief generator before UI work starts; its new states enter `index.json` `planned` in the same PR) |

## Goal

Lawyers repeat the same preferences and matter facts across conversations — preferred citation
format, drafting tone, client background, opposing counsel details, and key procedural milestones.
F9 adds **scoped, inspectable, editable memory** at two levels: **Personal memory** (private to
one user per active organization) and **Matter memory** (shared across authorized members of a
matter). Users can add, edit, delete, and enable/disable memory directly, and the assistant can
**propose** new or updated memory items during a chat behind the F5 **approval panel** — never
writing silently without consent. Enabled memory is injected into eligible runs via a dedicated
`MemoryContextProvider` as delimited, untrusted data within a strict token budget, while enforcing
organization boundaries, ethical walls, and shared-audience isolation.

## Users and permissions

Everything from F1/F5/F6 applies unchanged. In addition:

| Who | Can | Cannot |
|---|---|---|
| **Any authenticated user (Personal memory)** | View, add, edit, delete, clear all, and toggle on/off their own Personal memory for their **active organization**; approve or reject AI memory proposals targeting their Personal memory in their own private chats | Read or modify another user's Personal memory; leak Personal memory from one organization into another |
| **Organization owner or admin** | Manage their own Personal memory only | Read, edit, or delete another member's Personal memory (Personal memory is strictly private per user per organization) |
| **Matter owner or editor (Matter memory)** | View, add, edit, delete, and toggle on/off Matter memory for matters they can edit (not walled); approve or reject AI memory proposals targeting Matter memory in their own matter chats | Read or write Matter memory for matters they do not belong to or are denied by an ethical wall |
| **Matter viewer (Matter memory)** | View Matter memory items read-only on the Matter page | Add, edit, delete, toggle, or approve Matter memory changes |
| **Denied member (ethical wall)** | Nothing on the walled matter | Read, list, inject, or propose Matter memory for a walled matter — uniform 404/empty (existence hiding) |
| **Departed / removed org member** | Nothing in the former organization | Read or inject Personal or Matter memory in an organization they no longer belong to (consistent with F6/F7.2 departed-member isolation; physical erasure is F18) |
| **Platform administrator** | Nothing new (LEX-ARC-001 §6.2) | Read any user or matter memory |

## Decisions settled for this slice

1. **Discrete memory items + per-scope toggle (not a single monolithic file).** Each memory entry
   is an individual editable record (plain text content, up to 500 characters, normalized to LF,
   rejecting unsafe control characters) with provenance (`manual` vs `ai_proposed`, optional source
   chat ID, author, timestamps). This makes AI proposals, edits, deletions, and audit trails exact
   and eliminates overwrite races against unrelated human-written facts.
2. **Explicit approval for all AI-proposed memories (no silent background curator).** Per
   LEX-ARC-001 §3.1, the assistant never writes to memory silently. It proposes additions or
   updates via an F5 approval-gated write tool (`propose_memory`) that pauses on the approval
   panel above the composer until the user clicks **Approve** or **Reject** (24-hour expiry,
   same lifecycle as F5 `chat.rename`).
3. **Strict audience & cross-org isolation (data boundary, not prompt-only).**
   - Personal memory is scoped to `(org_id, user_id)` with fail-closed RLS. Switching active
     organization shows only that organization's Personal memory; nothing learned in one
     organization ever surfaces in another.
   - **Shared-audience protection:** Personal memory is injected **only** into private
     conversations — standalone chats owned by the actor with **no active read-only shares** (F6),
     and private personal-workspace matters (no team org, no other members). Any shared standalone
     chat or team-organization matter chat receives **no** participant's Personal memory (matter
     chats receive Matter memory only).
   - **Matter memory** is injected into every chat inside that matter when enabled and authorized.
4. **Precedence and untrusted-data fencing.** Memory is always injected as **delimited, untrusted
   reference data** via `MemoryContextProvider` (fenced with the per-turn nonce, LEX-ARC-001
   §4.7/§5.1). Precedence order communicated in system instructions: current conversation >
   matter instructions > Matter memory > Personal memory. Memory can never grant tools, change
   models, or bypass approvals.
5. **Size and count budgets (LEX-ARC-001 §9).**
   - Max **500 characters** per memory item (trimmed, non-empty).
   - Max **100 items** per scope (per `(org_id, user_id)` for Personal memory; per
     `(org_id, project_id)` for Matter memory). Creating or approving beyond the cap returns a
     clear validation error asking the user to remove or consolidate items first.
   - Injection budget: bounded per `MemoryContextProvider` budget in `CHAT_PROFILES` (target
     ~8 KiB / ~2,000 tokens per scope; deterministic ordering — newest updated first — with
     clean truncation at item boundaries if a scope exceeds the byte budget, never splitting an
     item mid-sentence).
6. **Per-scope enable/disable toggle.**
   - Both Personal memory (per user, per active org) and Matter memory (per matter) default to
     **enabled**.
   - Turning a scope **off** stops memory injection and disables AI memory proposals for that
     scope immediately, while **preserving** existing items so the user can inspect, delete, or
     re-enable without accidental data loss. Explicit destructive clearing ("Clear all memories")
     is a separate button behind an `AlertDialog` naming the exact item count.
7. **Prototype revision 23 before UI work.** Drawn and adjudicated before UI implementation starts
   (task 1 of this slice), covering: Settings → Memory (populated, empty, disabled, edit/add,
   clear-all confirmation), Matter page Memory card (owner/editor editable, viewer read-only,
   empty/disabled), and Chat approval card for `propose_memory` (add + update diff) across
   desktop/mobile and light/dark.

## In scope

### Backend — data model, RLS, and service (`backend/src/modules/memory/`)

1. **Schema & migrations:**
   - Hand-written SQL migrations (next sequential numbers after F8) with revert-chain functions in
     `provision.ts` and matching Drizzle `schema.ts`.
   - Memory items table supporting both `user` scope (`org_id`, `user_id`) and `project` scope
     (`org_id`, `project_id`), with check constraint enforcing `scope = 'user' XOR project_id IS NOT NULL`,
     `content`, `source` (`manual` | `ai_proposed`), optional `source_chat_id`, `created_by`,
     `updated_by`, `created_at`, `updated_at`.
   - Per-scope settings table (or columns on user-org preference & project) storing
     `memory_enabled` (default `true`) for `(org_id, user_id)` and `(org_id, project_id)`.
   - Fail-closed RLS policies on all memory tables:
     - `user` scope: `org_id = current_org AND user_id = current_user` AND active org membership.
     - `project` scope: authorized via the central authorization predicate builder (matter
       membership + ethical-wall deny check + active org membership).
     - Missing tenant/user claims return zero rows.
   - Cascade/cleanup behavior: deleting a matter deletes its Matter memory items and setting in
     the same transaction.
2. **HTTP API (REST, validated with Zod contracts in `shared/`):**
   - **Personal memory (active org):**
     - `GET /api/memory/personal` — returns `{ enabled, items, limit, count }`.
     - `PATCH /api/memory/personal/settings` — toggle `enabled`.
     - `POST /api/memory/personal/items` — add manual item (validates length, control chars, cap).
     - `PATCH /api/memory/personal/items/:id` — edit item content.
     - `DELETE /api/memory/personal/items/:id` — delete single item.
     - `DELETE /api/memory/personal/items` — clear all personal memory items in active org
       (requires exact `expectedCount` confirmation, consistent with F7.2).
   - **Matter memory:**
     - `GET /api/projects/:projectId/memory` — returns `{ enabled, items, limit, count, canEdit }`
       (readable by owner, editor, viewer; 404 if unauthorized or walled).
     - `PATCH /api/projects/:projectId/memory/settings` — toggle `enabled` (owner/editor only).
     - `POST /api/projects/:projectId/memory/items` — add manual item (owner/editor only).
     - `PATCH /api/projects/:projectId/memory/items/:id` — edit item (owner/editor only).
     - `DELETE /api/projects/:projectId/memory/items/:id` — delete single item (owner/editor only).
     - `DELETE /api/projects/:projectId/memory/items` — clear all matter memory items
       (owner/editor only, requires exact `expectedCount` confirmation).
3. **Audit events (no K1 content):**
   - Emit structured audit events for item created (manual / ai_approved), updated, deleted,
     scope cleared (with count), scope toggled, and AI proposal rejected/expired.
   - Never include memory text (`content`) in audit metadata, logs, traces, or error messages.

### AI Run Engine integration (LEX-ARC-001 §4.7 — zero engine branches)

4. **`MemoryContextProvider`:**
   - Registered as a standard `ContextProvider` in `CHAT_PROFILES` (`chat` and `project-chat`).
   - Enforces the strict audience rule:
     - `chat` profile: injects active org's Personal memory ONLY when Personal memory is enabled
       AND the chat has zero active read-only shares.
     - `project-chat` profile: injects Matter memory when enabled and authorized; injects Personal
       memory ONLY if the matter is in a personal workspace with zero other members and Personal
       memory is enabled (never in a team-org or shared matter).
   - Respects the configured byte/token budget with deterministic ordering and item-boundary
     truncation.
   - Every piece is fenced as untrusted data with the per-turn nonce via the engine's standard
     `renderContexts` fencing.
5. **`propose_memory` approval-gated tool (`memory.propose` capability):**
   - Registered as a standard F5 write tool requiring explicit user approval before execution.
   - Capability policy advertises `memory.propose` ONLY when at least one eligible target scope
     is enabled and writable by the actor (e.g., disabled for Matter Viewers, disabled when
     memory is turned off, restricted to `project` scope in shared team matters, restricted to
     `user` scope in private standalone chats).
   - Tool parameters: `scope` (`user` | `project`), `operation` (`add` | `update`), `content`
     (1–500 chars), optional `targetItemId` (required for `update`), and optional `reason`
     (short non-sensitive explanation shown in the approval card).
   - Server validates parameters before creating the approval request (verifying `targetItemId`
     exists in that scope for `update`, rejecting cap overflow, rejecting disallowed scope).
   - On approval: server re-checks actor authorization, ethical wall, active org membership,
     memory-enabled flag, and cap **inside the DB transaction** before writing; returns a
     non-sensitive confirmation to the run so the assistant can acknowledge cleanly.
   - On rejection or 24-hour expiry: no write occurs; the run resumes/completes cleanly without
     saving anything.
   - System instructions updated concisely to guide when to propose durable facts/preferences
     and explicitly forbid proposing secrets, credentials, ephemeral task details, or unendorsed
     claims from retrieved documents.

### Frontend UI & visual acceptance

6. **Settings → Memory (`?settings=memory` in `sidebar-13` Settings dialog, LEX-DS-001 §5.2):**
   - New **Memory** section under the **Account** group.
   - Shows which workspace/organization's Personal memory is being viewed, with clear privacy
     copy ("Private to you in <Org Name>. Organization admins cannot see your personal memory.").
   - Enable/disable switch, inline "Add memory" form with 500-character counter, editable item
     list (showing provenance badge/label such as `Added by you` vs `Approved from chat` and
     updated date), inline edit + save/cancel, single-item delete, and "Clear all memories"
     button with `AlertDialog` naming the exact count.
   - Empty state and disabled state clearly rendered.
7. **Matter page → Memory panel/card:**
   - Added to the Matter detail page alongside Instructions and Documents.
   - Shows Matter memory toggle (owner/editor), item count vs cap, add/edit/delete/clear-all
     controls (owner/editor), and clean read-only view for Viewers.
   - Reflects ethical-wall / removal immediately (404 / not-found state).
8. **Chat approval panel for `propose_memory`:**
   - Reuses the F5 approval panel above the composer.
   - Displays target scope (`Personal memory` or `Matter memory — <Matter Name>`), operation
     (`Save to memory` or `Update memory`), proposed text (and previous text struck/shown for
     updates), optional brief reason, and **Approve** / **Reject** buttons.
   - Keyboard accessible and axe-clean across light/dark and desktop/mobile.

### Evals & Browser E2E

9. **Evals (`evals/`):**
   - Memory recall eval: verifies injected Personal and Matter memory influence answers while
     respecting precedence (current conversation overrides stale memory).
   - Prompt-injection eval: verifies adversarial instructions placed inside a memory item OR
     inside a retrieved document cannot trigger unauthorized tools, override system rules, or
     silently mutate memory without approval.
   - Sensitive-data refusal eval: verifies the model does not propose saving passwords/API keys.
10. **Browser E2E (Playwright, Compose-backed):**
    - Add/edit/delete/toggle/clear Personal memory in Settings → Memory; verify persistence and
      cross-org isolation when switching organizations.
    - Add/edit/delete Matter memory as Owner/Editor; verify Viewer sees read-only view and
      denied (ethical wall) member gets 404.
    - End-to-end chat flow: AI calls `propose_memory` → approval panel renders → Approve saves
      the item and it appears in Settings/Matter Memory → Reject leaves memory unchanged →
      subsequent chat turn uses the approved memory.

## Out of scope

- Silent/automatic background memory curation without approval (explicitly rejected per
  LEX-ARC-001 §3.1).
- Personal data ZIP export and account/org physical purge of memory (F18 — Retention, deletion &
  personal data export).
- Organization-wide shared firm memory outside matters (not in LEX-ARC-001; firm knowledge uses
  Firm Library in F7.2 and Playbooks in F15).
- Library document viewer / citation click-through for Library documents (carried from F8 as a
  separate follow-up).
- `library-upload-collision` UI (remains `planned` from F7.2).

## User flows

1. **Manual Personal memory:** User opens Settings (`Cmd/Ctrl + ,` or user menu) → Memory →
   adds a preference (e.g., preferred Indonesian statutory citation format) → starts a new
   private chat → assistant follows the preference. User switches to another team organization →
   Settings → Memory shows that org's separate empty/own list; previous org's memory is absent.
2. **Manual Matter memory:** Matter Editor opens Matter → Memory card → adds a key matter fact →
   starts a matter chat → assistant uses the fact. Matter Viewer opens the same Matter → sees
   the fact read-only with no edit/delete/toggle controls.
3. **AI-proposed memory (Approve & Reject):** User states a durable preference or matter fact in
   chat → assistant pauses with `propose_memory` approval card above composer → user clicks
   **Approve** → item is persisted, visible in Settings/Matter Memory, and assistant confirms.
   On a second proposal, user clicks **Reject** → nothing is saved and assistant continues.
4. **Update existing memory via AI proposal:** Assistant proposes updating an outdated matter fact
   by `targetItemId` → approval card displays both the previous text and proposed replacement →
   Approve updates the item in place.
5. **Toggle off & Clear all:** User toggles Personal memory off → existing items remain visible
   with a "Memory is paused" notice; new chats do not inject them and AI cannot propose new ones.
   User clicks "Clear all memories" → `AlertDialog` confirms exact count → all items in the
   active org are deleted.
6. **Ethical wall & role revocation:** An org admin walls a member off a matter while an approval
   request for Matter memory is pending → approving fails closed (404/denied) and writes nothing.

## Data and contracts

Shared Zod contracts in `shared/` (e.g. `shared/src/memory.ts`):
- `MemoryScope` (`'user' | 'project'`)
- `MemorySource` (`'manual' | 'ai_proposed'`)
- `MemoryItem` (`id`, `scope`, `projectId?`, `content`, `source`, `sourceChatId?`, `createdAt`, `updatedAt`)
- `MemoryScopeState` (`enabled`, `items`, `count`, `limit`, `canEdit?`)
- Request/response schemas for create, update, toggle settings, clear-all (`expectedCount`), and
  `propose_memory` tool input/approval payload.

## Non-functional requirements

- **Security & tenancy:** Fail-closed RLS on every table; negative cross-tenant, cross-user
  (including org owner/admin attempting to read a member's Personal memory), cross-matter,
  ethical-wall, viewer-write, and departed-member tests on every read and write path.
- **Shared-audience isolation:** Automated tests proving Personal memory is NEVER injected into
  a shared standalone chat or a team-org matter chat, and `propose_memory` cannot target `user`
  scope from a shared matter chat.
- **Privacy (K1):** Memory content is K1 client/user data — never logged, traced, returned in
  unhandled error strings, or placed in audit metadata.
- **Performance:** Memory lookup adds a single indexed query per run start (`(org_id, user_id)`
  or `(org_id, project_id)`), bounded by the 100-item cap and ~8 KiB injection budget.
- **Accessibility:** Keyboard navigable settings section, matter card, and approval card;
  zero axe violations across light/dark and desktop/mobile.

## Research first

Read current official documentation at the versions pinned in LEX-TS-001 before brainstorming:
- AI SDK 7 — tool calling & approval pause/resume (`backend/src/modules/chat/` F5 patterns)
- assistant-ui — approval UI / tool call rendering in thread & composer area
- shadcn/ui (Base UI) — `sidebar-13` Settings dialog, `Switch`, `AlertDialog`
- PostgreSQL 17 — RLS policy patterns & check constraints

## Skills to use

- `brainstorming`, `writing-plans`, `test-driven-development`, `verification-before-completion`
- `ai-sdk`, `assistant-ui`, `shadcn`, `vitest`, `playwright-cli`

## Acceptance criteria

- [ ] Prototype revision 23 approved before UI implementation; all new states captured on Linux CI
      and promoted via the governed visual workflow (0 pending).
- [ ] Migrations (`0085+`) hand-written with revert-chain functions in `provision.ts`, matching
      `schema.ts`, and passing migration-chain replay tests.
- [ ] Negative security matrix passes for every read/write/approval path: cross-tenant,
      org-admin reading another member's Personal memory (denied), cross-matter, ethical wall
      (uniform 404/empty), Viewer write (403), departed member (denied), missing tenant claims
      (0 rows), and race where ethical wall or toggle-off lands before approval confirmation.
- [ ] Shared-audience isolation tests pass: Personal memory is never injected into shared
      standalone chats or team-org matter chats.
- [ ] `MemoryContextProvider` injects fenced untrusted data within budget, respecting precedence
      and per-scope enable/disable toggles; zero branches added inside the run engine.
- [ ] `propose_memory` tool enforces F5 approval pause/resume, 24h expiry, server-side
      reauthorization on approve, and zero writes on reject/expiry.
- [ ] Audit events emitted for all memory lifecycle mutations with zero K1 content in metadata or
      logs.
- [ ] `evals/` includes memory recall/precedence, prompt-injection via memory/documents, and
      secret-proposal refusal cases.
- [ ] Compose-backed Playwright E2E covers Settings → Memory, Matter Memory (owner/editor/viewer/
      walled), cross-org isolation, and chat `propose_memory` approve/reject/recall flow.
- [ ] All CI checks green (`unit-integration`, `compose-e2e` shards, `merge-e2e`, `osv-scanner`,
      `sbom`, `changes`).

## References

- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§3.1, §3.2, §4.7, §5.1, §6, §9)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md` (§5.2, §5.3, §5.7)
- `docs/briefs/F5-tools-approvals.md`
- `docs/briefs/F6-projects-ethical-wall.md`

## Open questions

None blocking — all product decisions are settled above under owner delegation. Any
implementation-level ambiguity discovered during research should be settled in the spec and
flagged at STOP (a).
