# F14 — DOCX Editor clean-room behavioral research

Date: 2026-12-14
Sources:
- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§3, §9 P1/P2, §10)
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§4.4, §4.7, §8, §9)
- `reference/mike-diagrams/20-fitur/04-dokumen/dokumen-viewer-editor-versi-dan-edit-accept-reject.excalidraw`
- Existing Lexon `main` (`8ec36055`): `backend/drizzle/0053_documents.sql`, `backend/src/modules/documents/`, `frontend/src/components/matters/documents/`

## Behavioral flows (translated to Lexon terms)

1. **Viewer vs Editor mode gating:**
   - DOCX documents render natively in the browser via EigenPal (`@docx-editor.dev/core` + `@docx-editor.dev/react` + `@docx-editor.dev/pro`) behind `EditorPort`.
   - Legacy `.doc`, PDFs, and images keep their existing F7/F7.1 viewers (PDF.js / image viewer).
   - Permissions come from the owning container (Matter role or Library ownership/share), fail-closed while loading: Viewers and read-only shared-chat readers see the document in locked read-only mode and cannot enter Editing/Suggesting mode or mutate versions.
   - Editors and Owners can switch between Read-only, Editing, and Suggesting (Track Changes) modes, and switch markup views (`All markup`, `Simple markup`, `Proposed`, `Original`).

2. **Soft lock & optimistic versioning (v1 concurrency):**
   - One active editor per document at a time via a server-managed soft lock with lease TTL, heartbeat renewal, and presence banner (`Editing: <name>`).
   - If another editor holds an active lock, other editors open read-only with a clear presence indicator; expired locks can be acquired normally; Matter/Org owners can force-release a stale lock (audited).
   - Autosave writes to a serialized per-user working draft queue (edits made during an in-flight upload are queued, not lost; auto-retry halts cleanly on terminal error with explicit user notice).
   - Explicit Save, AI suggestion application, and session close create an immutable `document_version` (`origin`: `upload` | `user_edit` | `ai_edit` | `branch`, `parent_version_id`).
   - Saves carry `baseVersionId`; if the document's `current_version_id` advanced, the server refuses blind overwrite (`409`) and offers saving a conflict branch version so user edits are never lost.

3. **Version history management (carried over from F7):**
   - Users can preview any historical version without changing the active version pointer.
   - Editors/Owners can restore a historical version (creates a new immutable version referencing the restored content; never rewrites history), rename a version's file name, and delete a non-last version (deleting the only remaining version is refused; deleting the current version promotes the newest remaining version; active Legal Hold blocks deletion).

4. **Tracked changes & comments:**
   - Stored canonically inside the DOCX OOXML (`w:ins`, `w:del`, `comments.xml`).
   - Users can list tracked changes, jump to a revision by OOXML revision ID, and accept/reject changes individually (plus accept-all / reject-all for editors).
   - Comments support create, reply, resolve, and delete inside the canonical DOCX.

5. **AI suggestions as attributed tracked changes (`edit_document`):**
   - Plugs into the §4.7 AI Run Engine as a write tool behind F5's approval gate — never silently mutates a document without explicit user approval.
   - Checks container write permission (`documents.write` on the Matter/Library owning the document) and Legal Hold status before executing.
   - Model emits minimal targeted edits (`find`, `replace`, optional surrounding context, `reason`); server-side `EditorPort` adapter (`@docx-editor.dev/editor-api`) applies them as OOXML tracked changes with author `"Lexon AI (on behalf of <user>)"`, producing a new immutable `ai_edit` version and `document_edits` tracking records (`pending` | `accepted` | `rejected` | `stale`).
   - Per-document edit serialization prevents concurrent chat runs or saves from racing.
   - Chat and editor surfaces show an edit card with reason, status, jump-to-revision, and per-edit Accept / Reject controls that record an explicit decision trail.

6. **Export & lifecycle:**
   - Export canonical DOCX (with tracked changes/comments intact) and PDF (via existing LibreOffice sandbox).
   - Full F18 deletion-lane convergence (working drafts, soft locks, `document_edits`, encrypted draft/version objects) with zero orphans and Legal Hold enforcement.

## Verified dependency facts (2026-12-14)

- `@docx-editor.dev/core@2.43.0` (`Apache-2.0`, published `2026-12-03` — ≥7 days old)
- `@docx-editor.dev/react@2.43.0` (`Apache-2.0`, peer: `react ^18 || ^19`)
- `@docx-editor.dev/pro@2.43.0` (`LicenseRef-EigenPal-Pro-Evaluation-1.0`, peer: `react ^18 || ^19`)
- `@docx-editor.dev/editor-api@2.43.0` (`LicenseRef-EigenPal-Pro-Evaluation-1.0`)
- Commercial license gate P1 (LEX-TS-001 §9/§10) applies before production/customer pilots; non-production evaluation is permitted for development & CI. Zero outbound telemetry/content egress must be verified in Spike S1.
