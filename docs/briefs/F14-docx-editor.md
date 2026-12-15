# F14 — DOCX Editor

## Goal

Give lawyers in Lexon a canonical in-browser DOCX drafting and redlining workspace backed by EigenPal (`@docx-editor.dev/*`) behind a domain-owned `EditorPort` abstraction, with immutable version history, single-editor soft locking and conflict branching, OOXML-native tracked changes and comments, approval-gated AI redline suggestions attributed to `"Lexon AI (on behalf of <user>)"`, and DOCX/PDF export — so legal documents can be reviewed, redlined, and exported cleanly to Microsoft Word without losing revision fidelity or breaking tenancy, retention, or legal-hold invariants.

## Users and permissions

Authorization is derived exclusively from the owning container's access policy (Matter role via F6 or Library ownership/share via F7.2), never from chat standing alone, and is **fail-closed** while permissions are loading:

- **Matter Owner / Editor** (and **Library document owner / editor**):
  - Open DOCX documents in Read-only, Editing, or Suggesting (Track Changes) mode.
  - Acquire, renew, and release the document soft lock; autosave per-user working drafts; save immutable versions; create conflict branches when `baseVersionId` is stale.
  - Add, reply to, resolve, and delete comments; accept or reject tracked changes individually or in bulk.
  - Preview, restore, rename, and delete non-last document versions (unless blocked by an active F18 Legal Hold).
  - Approve AI `edit_document` write-tool proposals and accept or reject resulting AI tracked-change edits.
  - Export canonical DOCX (with tracked changes and comments preserved) and PDF (via the existing LibreOffice sandbox).
- **Matter Owner / Organization Owner (additional privilege):**
  - Force-release a stale or abandoned soft lock held by another user (audited).
- **Matter Viewer** and **read-only shared-chat readers**:
  - Open DOCX documents strictly in locked read-only view (including markup-mode viewing and historical version preview).
  - Must **never** acquire a soft lock, save drafts or versions, mutate comments/tracked changes, trigger `edit_document`, or accept/reject AI edits (`403` / fail-closed).
- **Cross-tenant / unauthorized / Ethical Wall denied users**:
  - Must receive fail-closed refusal (`404` / `403`, forced RLS) on every editor, lock, draft, version, edit-decision, and export endpoint, with zero metadata or K1 content leakage.
- **Active Legal Hold (F18):**
  - Blocks destructive version deletion and document deletion (`409` typed refusal, fail-closed) with zero silent bypass.

## In scope

### 1. Spike S1 (mandatory first gate before product implementation)
1. Validate EigenPal 2.x (`@docx-editor.dev/core`, `@docx-editor.dev/react`, `@docx-editor.dev/pro`, `@docx-editor.dev/editor-api`) pinned to an exact version published ≥7 days ago (e.g. `2.43.0`, React 19 compatible, `saveExact: true`).
2. Prove DOCX OOXML round-trip fidelity in automated tests: open → edit → insert/delete tracked changes with custom author `"Lexon AI (on behalf of <user>)"` and ISO timestamp → add/reply/resolve comment → save → reopen → inspect unzipped OOXML (`word/document.xml` `w:ins`/`w:del`/`w:author`/`w:date`, `word/comments.xml`) to confirm Word-compatible canonical output.
3. Verify zero outbound network calls or telemetry/content egress from all `@docx-editor.dev/*` packages in both browser and Node runtimes (no `@docx-editor.dev/telemetry` package installed; fail-closed test/audit).
4. Settle and document the server-side `editor-api` execution boundary (isolating CPU-bound OOXML manipulation so it does not starve the API SSE event loop, per LEX-ARC-001 §9) so F14 web AI suggestions and future F19 Word add-in attributed OOXML share one tested `EditorPort` backend adapter.
5. Record the commercial license gate notice (LEX-TS-001 §9 P1 / §10: `@docx-editor.dev/pro` and `@docx-editor.dev/editor-api` use the non-production evaluation license during development/CI; commercial subscription is required before production or customer pilots).

### 2. `EditorPort` abstraction (`shared/`) and adapters (`frontend/`, `backend/`)
6. Define `EditorPort` and its versioned Zod contracts in `shared/` (`open`, `save`, `applySuggestions`, `listChanges`, `export`) so domain services and UI state never import `@docx-editor.dev/*` directly.
7. Implement the browser adapter in `frontend/` (`@docx-editor.dev/core` + `@docx-editor.dev/react` + `@docx-editor.dev/pro`) and the server-side adapter in `backend/src/modules/editor/` (`@docx-editor.dev/core` + `@docx-editor.dev/editor-api`).
8. Replace the F7.1 DOCX preview-only placeholder on the document detail page with the native EigenPal DOCX viewer/editor for `.docx` files while preserving existing F7/F7.1 PDF.js and image viewers for PDF, legacy `.doc` (PDF rendition), and images.

### 3. Immutable versions, working-draft autosave, and version management
9. Extend `app.document_versions` (via append-only migrations in reserved block **`0160–0179`**) with `origin` (`'upload' | 'user_edit' | 'ai_edit' | 'branch'`), `parent_version_id` (nullable FK to `document_versions`), and optional `branch_label`.
10. Provide per-user encrypted working-draft autosave (`app.document_working_drafts` + per-org DEK encrypted object in SeaweedFS): client uses a serialized queue so edits made while an upload is in flight are preserved, and auto-retry halts cleanly on terminal error with an explicit user-visible recovery banner.
11. Creating a new immutable `document_version` occurs on: (a) explicit **Save version**, (b) applying approved **AI suggestions**, (c) **Restore version**, and (d) explicit session close/finalize when unsaved draft changes exist. Each saved DOCX passes bounded structural DOCX validation, per-org object encryption, and triggers asynchronous F7/F8 re-extraction/re-chunking (and PDF rendition refresh) so retrieval and citations stay current.
12. Complete version-history management deferred from F7:
    - Preview any historical version without mutating `documents.current_version_id`.
    - Restore a historical version (creates a new immutable version with `parent_version_id` pointing to the restored version; history is never rewritten).
    - Rename a version's file name (`original_file_name`, bounded length).
    - Delete a historical or current version: refuse deleting the only remaining version (`409`); when deleting the current version, atomically promote the newest remaining ready version; refuse under active Legal Hold (`409`).

### 4. Soft lock and optimistic concurrency (v1 — no real-time collaboration)
13. Enforce one active editor per document via a server-managed soft lock (`app.document_editor_locks`) with lease TTL (e.g. 90s), periodic heartbeat renewal, explicit release on mode exit/unload, and a presence indicator (`Editing: <name>`).
14. While another user holds an active lock, other Editors open read-only with a clear presence banner; expired locks can be acquired normally; Matter/Org Owners can force-release a stale lock (emits audit event).
15. Every version save requires `baseVersionId` (optimistic concurrency). If `documents.current_version_id !== baseVersionId`, the server rejects blind overwrite with a typed `409` conflict carrying the latest version metadata and lets the user save their work as a conflict branch version (`origin = 'branch'`, `parent_version_id = baseVersionId`) for manual review/merge — never silently discarding edits.

### 5. Tracked changes, comments, and markup display
16. Support three editor modes for authorized editors: **Viewing** (read-only), **Editing**, and **Suggesting** (Track Changes).
17. Support markup display modes: **All markup**, **Simple markup**, **Proposed** (no markup), and **Original**.
18. Support listing tracked changes, jumping to a revision by OOXML revision ID, accepting/rejecting individual revisions (plus accept-all / reject-all), and creating, replying to, resolving, and deleting comments — persisted canonically inside the DOCX OOXML.

### 6. AI suggestions as attributed tracked changes (`edit_document` tool)
19. Register `edit_document` via the §4.7 AI Run Engine (`ToolProvider` + `CapabilityPolicy` + capability-conditional instructions) as a **write tool** behind F5's existing **approval panel** — never silently mutating a document without explicit user approval.
20. Enforce capability-conditional instruction assembly (F11/F21 discipline): when `editor.write` is inactive on a run, zero editor tool schemas or instructions are added so the **16,384-token base/memory eval envelope** remains byte-identical.
21. Model proposes minimal targeted substitutions (`find`, `replace`, optional `contextBefore`/`contextAfter`, `reason`) against a specific accessible `.docx` document version. Upon user approval, the backend re-verifies container write permission (`documents.write`) and Legal Hold, serializes concurrent mutations per document (Valkey/DB lock), applies the substitutions via the server-side `EditorPort` adapter as OOXML tracked changes (`w:ins`/`w:del`) authored by **`"Lexon AI (on behalf of <user>)"`**, saves a new immutable `ai_edit` version, and records `app.document_edits` rows (`status`: `pending` | `accepted` | `rejected` | `stale`).
22. If the target text can no longer be uniquely matched (e.g. document changed since proposal), fail closed with a typed `stale` / `anchor_not_found` result without corrupting the document.
23. Surface AI edit cards in both Chat and the DOCX Editor side panel showing summary/reason, status badge, jump-to-revision in the DOCX canvas, and per-edit **Accept** / **Reject** actions that update the canonical DOCX OOXML, save a new version (or record in current session), update `app.document_edits` with actor and timestamp, and emit audit events.

### 7. Export, audit, evals, and F18 lifecycle convergence
24. Export canonical **DOCX** (preserving tracked changes and comments) and **PDF** (via the existing LibreOffice sandbox) with authenticated, tenant-scoped download responses and `Content-Disposition` hygiene.
25. Add F14 audit events to the `ops.audit_events` allowlist (`document.editor.lock_acquired`, `document.editor.lock_released`, `document.editor.lock_force_released`, `document.version.saved`, `document.version.restored`, `document.version.renamed`, `document.version.deleted`, `document.ai_edit.applied`, `document.ai_edit.accepted`, `document.ai_edit.rejected`, `document.exported`) with zero K1 content in metadata.
26. Converge all F14 tables (`document_working_drafts`, `document_editor_locks`, `document_edits`) and encrypted draft objects into the F18 lifecycle deletion lane (document delete, matter delete, account delete, org delete) with zero-orphan proofs.
27. Add deterministic F14 evaluation scenarios in `evals/` covering targeted `edit_document` proposal quality, approval-gating, prompt-injection resistance (untrusted DOCX body trying to hijack edits or exfiltrate content), stale-anchor refusal, and 16,384 inactive envelope preservation.

### 8. Prototype and visual governance
28. Draw **prototype revision 30** (desktop/mobile × light/dark) covering F14 editor states (`document-docx-editor-readonly`, `document-docx-editor-editing`, `document-docx-editor-suggesting`, `document-docx-editor-locked-by-other`, `document-docx-editor-conflict`, `document-docx-editor-comments`, `document-docx-editor-ai-edits`, `document-versions-manage`, `chat-document-edit-approval`, `chat-document-edit-card`) and obtain STOP (b) adjudication before product frontend UI implementation.

## Out of scope

- **Real-time multi-user collaboration (CRDT / Yjs / Hocuspocus):** explicitly not a v1 goal (LEX-ARC-001 §4.4); single-editor soft lock + conflict branch covers v1.
- **Microsoft Word add-in (`word-add-in/`, Office.js `insertOoxml`, Bearer Dialog login):** owned by **F19 (Word add-in)**, which will reuse the backend `EditorPort` adapter built here.
- **Playbook automated bulk redlining across contracts:** owned by **F15 (Playbooks, deferred)**.
- **Tabular Review grid and multi-document extraction:** owned by **F13 (Tabular Review)**.
- **Subagent write delegation to `edit_document`:** F12 v1 subagents remain strictly read-only; write delegation is deferred to a future slice.
- **Commercial EigenPal Pro subscription procurement:** operational prerequisite P1 (LEX-TS-001 §9) owned by the product owner before production launch.

## User flows

1. **Open DOCX as Viewer vs Editor:**
   - Viewer opens a Matter `.docx` → renders natively in EigenPal read-only mode; Edit/Suggesting controls are hidden/disabled; markup mode switcher works for reading; attempting lock or save APIs returns `403`.
   - Editor opens a Matter `.docx` → views read-only by default; clicks **Edit** or **Suggest changes** → acquires soft lock → toolbar and review panel unlock.
2. **Soft lock contention & recovery:**
   - Editor B opens a `.docx` while Editor A holds an active lock → sees banner `"Currently being edited by <Editor A>"` and stays read-only.
   - If Editor A's tab crashes and lease expires, Editor B can acquire the lock cleanly.
   - A Matter/Org Owner can force-release a stale lock with confirmation (audited).
3. **Autosave draft → explicit Save → conflict branch:**
   - Editor makes edits → serialized autosave updates encrypted working draft (`Saved draft` indicator).
   - Editor clicks **Save version** with `baseVersionId` → creates new immutable `user_edit` version, clears working draft, triggers background re-chunking/preview refresh.
   - If `current_version_id` moved while editing → `409` conflict dialog offers **Save as conflict branch** (creates `branch` version without losing edits) or **Reload latest**.
4. **Tracked changes & comments:**
   - Editor switches to **Suggesting** → inserts/deletes text → recorded as OOXML `w:ins`/`w:del` under user's name; adds/replies/resolves comments; toggles All / Simple / Proposed / Original markup; accepts/rejects revisions.
5. **AI redline suggestion via Chat (`edit_document`):**
   - User asks Lexon in Matter chat to redline a clause in an attached `.docx`.
   - AI proposes `edit_document` → F5 approval panel pauses run and shows target document + proposed substitutions + reasons.
   - User approves → server verifies `documents.write` + Legal Hold + per-document lock → `editor-api` applies attributed OOXML tracked changes (`"Lexon AI (on behalf of <user>)"`) → creates `ai_edit` version + `pending` `document_edits` rows → Chat renders edit card with **Open in editor**, **Accept**, **Reject**.
   - Accepting/rejecting updates the DOCX and `document_edits` decision trail.
6. **Version history management:**
   - User opens Versions → previews v1 without changing active v3; restores v1 (creates v4); renames v4; deletes v2 (succeeds); attempts to delete last remaining version (refused `409`); attempts delete under Legal Hold (refused `409`).
7. **Export:**
   - User clicks **Export DOCX** (downloads canonical `.docx` with tracked changes & comments intact) or **Export PDF** (renders via LibreOffice sandbox).

## Data and contracts

- **Migration reservation:** **`0160–0179`** (strictly append-only; never collides with F21 `0125–0132` or F12 `0140–0155`). Recheck `origin/main` and `origin/f12-subagents` before every migration task.
- **Core entities (all with `org_id` composite PK/FK and `ENABLE` + `FORCE ROW LEVEL SECURITY`):**
  - `app.document_versions` extensions: `origin` (`'upload' | 'user_edit' | 'ai_edit' | 'branch'`, default `'upload'`), `parent_version_id` (nullable FK), `branch_label` (nullable bounded text).
  - `app.document_working_drafts`: per-(org, document, user) encrypted draft object key, `base_version_id`, `size_bytes`, `sha256`, `updated_at`.
  - `app.document_editor_locks`: per-(org, document) single active lock (`holder_user_id`, `lease_token`, `acquired_at`, `heartbeat_at`, `expires_at`).
  - `app.document_edits`: per-AI-suggestion record (`document_id`, `source_version_id`, `result_version_id`, `run_id`, `revision_id`, `status` [`pending` | `accepted` | `rejected` | `stale`], `reason_summary`, `decided_by_user_id`, `decided_at`, `created_at`).
- **`shared/` contracts:**
  - `EditorPort` interface + Zod schemas for `EditorOpenInput`, `EditorSaveResult`, `EditorSuggestionInput`, `EditorAppliedSuggestion`, `EditorTrackedChange`, `EditorExportFormat`.
  - Versioned REST DTOs for lock acquire/heartbeat/release/force-release, draft save/discard, version save/restore/rename/delete, AI edit accept/reject, and export.

## Non-functional requirements

- **Security & tenancy:** Forced RLS on all new tables; cross-tenant, cross-project, Ethical Wall, and Viewer negative tests on every endpoint; bounded structural DOCX validation (ZIP bomb / XXE / DTD / corrupt package rejection) on every saved draft and version; per-org DEK encryption for all draft and version objects in SeaweedFS.
- **Privacy (K1/K2/K3):** Zero K1 document text, clause quotes, comment bodies, or `find`/`replace` strings in logs, audit metadata, metrics, Sentry events, OTel attributes, or error messages.
- **Performance & isolation:** Server-side `editor-api` OOXML work must not starve the API SSE event loop (run in worker thread / bounded queue or Document Worker seam, verified in S1); autosave debounced and serialized; soft-lock heartbeat lightweight.
- **Token envelope:** Inactive `editor.write` runs add zero tokens to the 16,384 base/memory eval ceiling.
- **Accessibility:** All new editor shell chrome, toolbar controls, version history dialogs, conflict dialogs, and AI edit cards pass axe WCAG 2.2 AA checks (LEX-DS-001 §6).

## Research first

Before brainstorming and before writing the plan, read current official documentation at the pinned versions:
- EigenPal DOCX Editor (`@docx-editor.dev/core`, `@docx-editor.dev/react`, `@docx-editor.dev/pro`, `@docx-editor.dev/editor-api` at exact pinned version ≥7 days old, e.g. `2.43.0`) — React 19 integration, Pro review/tracked-changes/comments API, `editor-api` server-side OOXML tracked-change attribution, and telemetry/network behavior.
- Existing Lexon code on `main`: `backend/src/modules/documents/`, `backend/src/modules/chat/` (F5 approval panel & write tools, F11/F21 conditional instructions), `backend/src/modules/retention/` (F18 deletion lane & legal hold), `frontend/src/components/matters/documents/`.
- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§3, §9 P1/P2, §10), `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§4.4, §4.7, §8, §9), and `docs/specs/LEXON-03-DESIGN-SYSTEM.md`.

## Skills to use

- Existing `.agents/skills/`: `brainstorming`, `writing-plans`, `test-driven-development`, `subagent-driven-development`, `executing-plans`, `systematic-debugging`, `verification-before-completion`, `shadcn`, `assistant-ui`, `ai-sdk`, `playwright-cli`, `vitest`, `pnpm`.
- No new vendor skills required.

## Acceptance criteria

1. **Spike S1 report committed:** OOXML round-trip fidelity with `"Lexon AI (on behalf of <user>)"` attribution proven via automated XML inspection, zero outbound telemetry/egress verified, and server-side `editor-api` isolation settled.
2. **`EditorPort` isolation:** ESLint/boundary checks prove no domain service outside the `editor` adapters imports `@docx-editor.dev/*` directly.
3. **Soft lock & conflict branching:** Concurrent-editor integration tests prove single-holder lock, heartbeat renewal, lease expiry takeover, owner force-release (audited), and `409` stale `baseVersionId` → conflict branch creation without data loss.
4. **Immutable versions & autosave:** Integration tests prove working-draft overwrite without version spam, explicit save creates encrypted validated `user_edit` version and triggers F8 re-indexing, historical preview does not move `current_version_id`, restore creates a new version, last-version delete is refused (`409`), current-version delete promotes newest remaining, and Legal Hold blocks deletion (`409`).
5. **Tracked changes & comments:** Automated tests prove OOXML-native `w:ins`/`w:del` and `comments.xml` persistence across save → reload → DOCX export, plus PDF export via LibreOffice sandbox.
6. **AI `edit_document` flow:** Integration + eval tests prove F5 approval gating, container `documents.write` check, per-document serialization, attributed OOXML tracked changes (`"Lexon AI (on behalf of <user>)"`), stale-anchor fail-closed refusal, per-edit Accept/Reject decision trail, prompt-injection resistance, and 16,384 inactive envelope preservation.
7. **Security, privacy, audit, and F18 deletion:** Negative cross-tenant/cross-project/Viewer/Ethical-Wall tests pass; K1 scrubbing proofs pass; all F14 audit events are allowlisted and emitted; F18 document/matter/account/org deletion leaves zero orphan rows or SeaweedFS draft objects.
8. **Visual & E2E gates:** Prototype r30 adjudicated at STOP (b); real-browser E2E + Linux visual captures adjudicated at STOP (d) before baseline promotion; exact-head CI green at STOP (e).

## References

- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§3, §9 P1/P2, §10)
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§4.4, §4.7, §8, §9)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md`
- `docs/briefs/F5-tools-approvals.md`, `F7-documents.md`, `F7.1-ocr-conversion.md`, `F7.2-library.md`, `F8-retrieval-citations.md`, `F18-retention-deletion-export.md`

## Open questions

None blocking — Spike S1 settles the exact `editor-api` worker/thread isolation mechanism during brainstorming/spec before STOP (a).
