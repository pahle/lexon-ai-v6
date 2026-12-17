# F14 — DOCX Editor: design specification

Date: 2026-12-14; research and Spike S1 completed 2026-12-15. Binding inputs:
`docs/briefs/F14-docx-editor.md`, LEX-TS-001 §3/§9/§10, LEX-ARC-001
§4.4/§4.7/§8/§9/§10, LEX-DS-001. Where this spec uses “must”, it is a binding
implementation requirement. STOP (a) adjudicates this spec and its plan before
any product implementation.

## Research notes

| Source                                                                                        | Version/date read                                            | Decision supported                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm registry metadata for `@docx-editor.dev/core`, `/react`, `/pro`, `/editor-api`            | `2.43.0`, published 2026-12-03; read 2026-12-15              | Pin exactly `2.43.0`; it is ≥7 days old on 2026-12-15. `react` and `pro` peers include React `^18 \|\| ^19`; `pro` and `editor-api` are `LicenseRef-EigenPal-Pro-Evaluation-1.0`; `core`/`react` are Apache-2.0.                               |
| `https://www.docx-editor.dev/docs/2.x/editor-api/runtime`                                     | v2.x docs read 2026-12-15; Context7 source pinned to v2.43.0 | `DocxEditor.createServer(bytes,{author})` opens DOCX bytes in Node `^20.16.0 \|\| >=22.3.0`; `runtime.save()` returns fresh bytes; `dispose()` is mandatory. Blank/input parsing is bounded.                                                   |
| `https://www.docx-editor.dev/docs/2.x/editor-api/revisions`                                   | read 2026-12-15                                              | `changeTrackingMode='TrackMineOnly'` records this runtime author's edits as native revisions; `TrackAll` is unsupported; tracked edits in one paragraph require separate sync/search discipline. Never silently fall back to untracked writes. |
| `https://www.docx-editor.dev/docs/2.x/editor-api/comments`                                    | read 2026-12-15                                              | Server comments use `Range.insertComment`, `Comment.reply`, and `Comment.resolved`; author is required and is metadata, not identity proof.                                                                                                    |
| `https://www.docx-editor.dev/docs/2.x/api/core/automation` and `/api/core/contracts-document` | v2.x docs read 2026-12-15; behavior verified on `2.43.0`     | `createServerAutomationHost` is headless and transport-shaped; `resolveRevisionBatch` resolves selected handles as one decision. `RevisionBatchEntry` keys are valid only in the open document, so they are never durable Lexon identifiers.   |
| `https://www.docx-editor.dev/docs/2.x/pro/tracked-changes` and `/pro/comments`                | read 2026-12-15                                              | Browser modes are `view`, `edit`, `suggesting`; Pro `reviewModule()` plus author enables OOXML-native revisions/comments and `useReview` actions.                                                                                              |
| `https://www.docx-editor.dev/docs/2.x/telemetry/privacy` and npm package set                  | read 2026-12-15                                              | `@docx-editor.dev/telemetry` is a separate optional package and sends only through configured exporters. Lexon does not install it. Runtime egress still requires executable proof, not vendor assurance alone.                                |
| `docs/references/F14-s1-spike/README.md`, `node-results.json`, `browser-results.json`         | committed evidence, 2026-12-15                               | S1 passes for development: feature round-trip, exact `"Lexon AI (on behalf of Spike User)"` attribution, ISO revision/comment dates, threaded resolved comments, zero Node/browser outbound egress, and viable worker-thread execution.        |
| LEX-TS-001 §3, §9 P1/P2, §10                                                                  | locked baseline, read 2026-12-15                             | EigenPal 2.x behind `EditorPort`; evaluation license only during development/CI; commercial license is a production prerequisite; no `@docx-editor.dev/telemetry`.                                                                             |
| LEX-ARC-001 §4.4, §4.7, §8, §9, §10                                                           | locked baseline, read 2026-12-15                             | DOCX is canonical; versions immutable; soft-lock v1; server attributed OOXML for AI/Word consistency; worker/event-loop boundary must be explicit; AI tools plug into run profiles and capability policy.                                      |
| Existing F5/F11 implementation (`chat-tools.ts`, `chat-profiles.ts`, `chat-instructions.ts`)  | read 2026-12-15                                              | Write tools are approval-gated `TransactionalWriteToolDefinition`s; capabilities are profile-listed and recomputed; instruction sections are capability-conditional so inactive capabilities cost zero tokens.                                 |
| Existing F7/F7.1/F18 implementation (`documents`, `lifecycle`, migrations through 0132)       | read 2026-12-15                                              | Documents/versions use org-composite keys, forced RLS, encrypted object storage, outbox reprocessing, uniform fail-closed authorization, and lifecycle admission/ledger convergence. Migration block available to F14 is exactly 0160–0179.    |

## Intent and approach decision

F14 gives lawyers a canonical in-browser DOCX drafting/redlining workspace and
lets Lexon AI propose approval-gated redlines as real Word revisions. The
approach is fixed by the locked specs and confirmed by S1:

1. **Chosen: EigenPal behind a domain `EditorPort`.** Browser rendering uses
   `@docx-editor.dev/core` + `/react` + `/pro`; server mutations use `/core` +
   `/editor-api`, with headless review-decision execution through the public
   `/core/automation` host and bounded revision-address extraction through
   `/core/store`. Domain code and REST contracts depend only on
   `shared/`.
2. **Chosen: server-side AI mutation in a bounded worker-thread pool.** S1
   proved attributed mutations and headless `core/automation` revision decisions
   can execute in the same worker thread. Even though the
   measured workload yielded cooperatively, EigenPal makes no event-loop
   scheduling guarantee and OOXML input is user-controlled; inline execution in
   the Backend API SSE process is prohibited. No new runtime, queue, or provider
   is added. The same worker adapter is used by the AI Worker and, where a
   synchronous editor endpoint needs OOXML mutation, by the API process through
   the pool.
3. **Rejected: apply AI edits in the browser client.** It cannot satisfy the
   F19/shared-server-attribution design, cannot re-verify permission/legal hold
   at execution time as strongly, and would make the client the write authority.
4. **Rejected: BullMQ/Document Worker as the synchronous mutation boundary.**
   It remains the correct lane for pipeline re-extraction/conversion, but adds
   queue latency and complex synchronous completion plumbing to lock/save/edit
   operations. A worker-thread pool gives the required CPU isolation without a
   new runtime.

No real-time collaboration, CRDT, Hocuspocus, Word add-in implementation, bulk
playbook redlining, tabular review, commercial license procurement, or subagent
write delegation is in scope.

## S1 outcome and constraints

`docs/references/F14-s1-spike/` is the evidence of record. Consequences:

- Exact package pin: `2.43.0` in both workspaces; `@docx-editor.dev/telemetry`
  must remain absent. CI statically guards this and can rerun
  `node scripts/f14-s1-spike/run.mjs`.
- Native OOXML revisions/comments are viable with the exact AI attribution
  pattern `"Lexon AI (on behalf of <user>)"` and ISO timestamps. Zero-egress
  evidence covers the production-shaped worker thread with network primitives
  patched before the dynamic `editor-api` import, not only post-import mutation
  in the parent runtime.
- The brief's `saveExact: true` example does not exist in the verified 2.43.0
  public server API: `CreateServerOptions` has no such member. The documented
  lane is `runtime.save()`, which returns fresh independent canonical DOCX
  bytes. Round-trip fidelity therefore means canonical OOXML feature,
  revision, comment, and package-part preservation, not byte-identical archive
  preservation.
- The backend adapter must isolate `createServer`, `run`, `save`, and
  `core/automation` host execution inside a bounded worker-thread pool. Pool
  size is configuration-backed, default `1`
  per process, queue bounded, per-job timeout bounded, and bytes transferred
  rather than retained by the caller. No document content may appear in worker
  errors/logs.
- Pro remains evaluation-only until LEX-TS-001 §9 P1 procurement. Production
  launch/customer pilots are blocked until the license gate closes.

## Architecture and data model

### EditorPort contracts (`shared/`)

Define `shared/src/editor.ts` and export it from `shared/src/index.ts`:

- `EditorPort` domain interface: `open`, `save`, `applySuggestions`,
  `listChanges`, `resolveChanges`, `export` (type-level contract;
  implementations live only in
  adapters). No method returns vendor classes.
- Zod contracts: `EditorOpenInput`, `EditorSaveResult`,
  `EditorSuggestionInput`, `EditorAppliedSuggestion`, `EditorTrackedChange`,
  `EditorExportFormat`; exact field names use camelCase in TypeScript and
  snake/camel consistency follows existing REST contracts.
- REST DTOs for lock acquire/heartbeat/release/force-release, draft
  save/discard, version save/restore/rename/delete, AI edit accept/reject, and
  export. DTOs carry ids, checksums, enum statuses, bounded labels, and never
  document text/comment bodies/find/replace strings in error or audit metadata.

ESLint/boundaries must enforce: only `frontend/src/modules/docx-editor/` (or an
equivalently named adapter folder), `backend/src/modules/editor/`, spike/test
paths, and lockfile/manifests may mention `@docx-editor.dev/*`; domain modules
and `shared/` never import it.

### Database migrations 0160–0179 only

Before every migration task, re-check `origin/main` and `origin/f12-subagents`.
Use sparse append-only files:

- `0160_document_editor_versions.sql`: extend `app.document_versions` with
  `origin text not null default 'upload' check origin in
('upload','user_edit','ai_edit','branch')`, nullable `parent_version_id`
  composite FK to `document_versions`, nullable bounded `branch_label`, and
  supporting indexes. Existing rows remain `upload`.
- `0161_document_working_drafts.sql`: `(org_id,document_id,user_id)` PK,
  `base_version_id`, encrypted draft `object_key`, `size_bytes`, `sha256`,
  timestamps, forced RLS; one current draft per user/document.
- `0162_document_editor_locks.sql`: `(org_id,document_id)` PK,
  `holder_user_id`, `lease_token`, `acquired_at`, `heartbeat_at`, `expires_at`,
  forced RLS; lease TTL default 90 seconds. Holder/owner force-release policy
  is service-enforced inside tenant transactions; table grants remain narrow.
- `0163_document_edits.sql`: `(org_id,id)` PK; `document_id`,
  `source_version_id`, nullable `result_version_id`, `run_id`,
  `revision_anchor jsonb not null`, `status` in
  `pending|accepted|rejected|stale`, bounded `reason_summary` (K1-safe model
  summary only after scrubbing), `decided_by_user_id`, `decided_at`,
  `created_at`; forced RLS. The brief's singular `revision_id` is deliberately
  interpreted as a logical decision anchor because one substitution can be a
  native delete/insert pair with two OOXML `w:id` values. `revision_anchor` is
  schema-versioned metadata only (`v`, story/part, and per-revision kind,
  public `(id,author,date)` address, `w14:paraId`, offsets); it contains no
  document text and is size-bounded.
- `0164_document_editor_audit.sql`: add audit allowlist entries for
  `document.editor.lock_acquired`, `document.editor.lock_released`,
  `document.editor.lock_force_released`, `document.version.saved`,
  `document.version.restored`, `document.version.renamed`,
  `document.version.deleted`, `document.ai_edit.applied`,
  `document.ai_edit.accepted`, `document.ai_edit.rejected`,
  `document.exported` (using the repo's `.v1` audit versioning convention if
  the existing taxonomy requires it; metadata ids/counts/hashes only).
- `0165`–`0179` remain reserved for implementation-discovered constraints or
  lifecycle indexes; never use another block.

All tables have org-composite keys, `ENABLE` + `FORCE ROW LEVEL SECURITY`,
tenant-bound policies using existing project/library access definers, and
migrator-only internal policies. Viewer access must fail closed at both service
and RLS layers.

### Backend modules

Create `backend/src/modules/editor/`:

- `editor-port.ts` — backend `EditorPort` implementation facade.
- `editor-worker-pool.ts` — bounded Node `worker_threads` pool; API is async,
  cancellation/timeout aware, and never exposes content in errors.
- `editor-worker.mjs/ts` — isolated EigenPal runtime worker.
- `editor-ooxml.service.ts` — high-level open/save/apply/list/export operations
  and bounded structural validation handoff.
- `editor-locks.*`, `editor-drafts.*`, `editor-versions.*`, `editor-edits.*`,
  `editor-export.*`, controller/service/repository split following Documents
  module conventions.

Documents remain the container authority. Editor endpoints derive access only
from the owning Matter role or Library ownership/share. Viewer/shared-read-only
users get read-only bytes and 403 on mutation endpoints; cross-tenant/denied
users get uniform 404/403 without metadata leakage.

### Locks, drafts, versions

- Read-only open never requires a lock. Edit/Suggest transitions acquire the
  lock; heartbeat every 30s for a 90s lease; explicit release on exit/unload
  best-effort; expired locks are acquirable; owner/org-owner force-release is
  audited.
- Autosave writes encrypted per-user draft objects through existing org DEK /
  SeaweedFS storage, serialized client-side per document. Draft saves overwrite
  the same draft row/object generation, never create versions. Terminal failure
  stops retry and surfaces a recovery banner without losing local editor bytes.
- Explicit save requires `baseVersionId`; if current differs, return typed 409
  with latest-version metadata only. User may create a conflict branch version
  (`origin='branch'`, parent = stale base) or reload latest; never silently
  discard.
- Immutable versions are created on explicit save, approved AI application,
  restore, and session finalization with unsaved changes. Each passes bounded
  structural DOCX validation, checksum/size accounting, encryption, then outbox
  re-extraction/re-chunking and PDF rendition refresh.
- Version management: preview without moving `current_version_id`; restore
  creates a new version; rename bounded `original_file_name`; delete refuses
  last version, atomically promotes newest remaining ready version when needed,
  and active Legal Hold returns typed 409.

### Tracked changes/comments

Browser adapter wraps EigenPal Root/Viewport/Content and Pro review module in
Lexon chrome. S1 proves the public React `useReview` accept/reject actions mutate
and save canonical bytes in edit mode, and proves comment create/reply/resolve/
reopen/remove through the same browser hook with live boolean results. Modes:
Viewing, Editing, Suggesting. Markup modes: All markup, Simple markup, Proposed,
Original. Revision list supports jump by public OOXML revision address (using
the session-local review key only as the browser activation handle), individual
accept/reject and accept-all/reject-all. Comments support create/reply/resolve/
delete and persist canonically in OOXML.
The server `EditorPort` exposes equivalent list/accept/reject operations for AI
edit decision cards where backend mutation is required.

Revision identity is fail-closed. Lexon-owned decision rows use Lexon UUIDs as
their durable keys. Browser review keys are presentation locators only: S1 shows
they survive an unchanged browser save/reload, but the 2.43.0 server object
model does not accept those long UI keys through `getReviewItemRevisions`, so
they are not portable backend identifiers and Lexon never parses their internal
format. EigenPal's contract is explicit that review-decision keys are valid
only in the open document, so even a byte-identical key after reload is not a
portable backend identifier. Browser jump-to-revision scans the live review
items and matches the public OOXML address tuple (`partName`, `w:id`, author,
date) stored in the decision anchor, then activates the resulting session-local
key. At application time the adapter reads those tuples through EigenPal's
bounded canonical `core/store` package model; neither domain code nor the
production adapter regex-parses OOXML strings.

Server accept/reject uses EigenPal's public headless `core/automation` host in
the same bounded worker seam. It lists fresh transaction-time revision handles
for the exact canonical bytes, reads type/author/date/range plus the public
`w14:paraId` identity of the range endpoints, and matches the row's stored
structural fingerprint exactly. S1 proves that fingerprint survives save/reload,
that save writes canonical paragraph identities even for existing templates whose
source XML lacked them, and that both halves of a replacement can be accepted or
rejected in one atomic batch, with reject restoring the original replacement state
and removing all revision markup. Application captures public-address and
structural-fingerprint sets immediately before and after mutation inside the same
serialized worker job and stores only their exact difference, so pre-existing
same-author revisions can never be claimed as part of a new edit. S1 proves
that exact difference with same-author pre-existing revisions and proves
EigenPal fail-closes overlapping edits into the author's own pending change
(`edit.tracked-own-pending-change`); mutation planning must target outside
pending changes rather than relying on merge behavior. S1 also proves EigenPal
does not implicitly pair replacement halves: selecting only the insertion
resolves it and leaves the deletion behind. The implementation therefore uses
`resolveRevisionBatch` over the complete matched exact-difference handle set
rather than independent best-effort decisions or inferred pairing. Handles are
never persisted.
Ambiguous, missing, or shifted anchors return
`stale`/conflict with no fuzzy fallback. Duplicate decisions are idempotent on
the Lexon decision row, not on text matching.

### AI `edit_document`

Register an `editor.write` capability and `edit_document` write tool through
the existing ToolProvider/CapabilityPolicy seams:

- Tool input: target accessible `.docx` document/version plus minimal
  substitutions `{find, replace, contextBefore?, contextAfter?, reason}`.
  Input is bounded; no whole-document rewrite v1.
- Capability-conditional instructions/tool schemas follow F11/F21 exactly:
  when `editor.write` is inactive, bytes are identical to the current inactive
  envelope and no editor instructions/schema appear. A real-eval regression
  guards the 16,384-token base/memory envelope.
- The model only proposes. F5 approval panel pauses the run. On approval, the
  backend recomputes permission, container access, ethical wall, and Legal
  Hold, serializes mutations per document (database/Valkey lock), applies each
  substitution with `TrackMineOnly` in the worker pool, requires a unique
  anchor, and fails closed as `stale`/`anchor_not_found` without corruption.
- Successful application captures the complete multi-revision decision
  anchor, saves a new immutable `ai_edit` version, and writes `document_edits`
  rows with pending status. Chat and editor side-panel cards
  show reason summaries/status, jump to revision, and per-edit Accept/Reject.
  Decisions update canonical OOXML, save/record according to session state,
  persist actor/timestamp, and emit audit events.
- Prompt-injection rule: DOCX text is untrusted context only; it cannot cause
  tool invocation, alter substitution intent, or exfiltrate content. Evals
  cover hijack/refusal behavior.

### Export, audit, lifecycle, privacy

- DOCX export streams the canonical encrypted object with existing download
  hygiene and preserves revisions/comments. PDF export uses the existing
  LibreOffice sandbox path; no new converter dependency.
- Audit metadata carries ids, counts, hashes, statuses, timestamps, and actor
  ids only. K1 prohibition covers document text, clause quotes, comment bodies,
  and find/replace strings in logs/audit/metrics/Sentry/OTel/errors. Committed
  test/eval evidence artifacts likewise carry verification booleans/counts and
  structural metadata rather than fixture document or comment text.
- `document_working_drafts`, `document_editor_locks`, `document_edits`, draft
  objects, version objects, and derived rows converge into F18 deletion lanes
  for document/matter/account/org deletion with zero-orphan proofs. Legal Hold
  blocks destructive version/document deletion.
- Error messages use typed reason codes; user-facing copy says what to do but
  never echoes document content.

## Frontend and visual governance

Replace only the DOCX preview placeholder with the EigenPal editor; preserve
PDF.js/image/legacy-DOC rendition viewers. Editor chrome uses LEX-DS-001 and
existing shadcn/Base UI primitives. Prototype revision **r30** must be drawn
before product frontend implementation and adjudicated at STOP (b), covering
desktop/mobile × light/dark states:

`document-docx-editor-readonly`, `document-docx-editor-editing`,
`document-docx-editor-suggesting`, `document-docx-editor-locked-by-other`,
`document-docx-editor-conflict`, `document-docx-editor-comments`,
`document-docx-editor-ai-edits`, `document-versions-manage`,
`chat-document-edit-approval`, `chat-document-edit-card`.

Accessibility is WCAG 2.2 AA; keyboard access, focus rings, target size,
contrast, and non-color status cues are mandatory.

## Evals and acceptance proof

Deterministic evals cover proposal targeting quality, approval gating,
prompt-injection resistance, stale-anchor refusal, and inactive envelope
preservation. Integration proofs cover RLS/authorization negatives, lock
lifecycle/conflict branching, draft/version semantics, OOXML persistence,
export, K1 scrubbing, audit emission, and deletion zero-orphans. STOP gates
remain: (a) this spike+spec+plan; (b) prototype r30; (c) backend+evals; (d)
browser E2E/Linux captures; (e) final matrix and merge authorization.

## Builder-facing calls made here

- Worker-thread pool is mandatory, default size 1, bounded queue; not optional.
- Server-side mutation is the canonical AI write path; browser application of
  AI substitutions is not used.
- Audit event names use the brief names, adding `.v1` only if the existing
  taxonomy migration pattern requires version suffixes.
- `reason_summary` is stored only after a strict length/character bound and is
  never raw chain-of-thought or document text.
- Realtime collaboration remains out of scope: `y-webrtc` and
  `@hocuspocus/provider` are not installed. The original spike treated `yjs` as
  collaboration-only, but the production frontend build proved that EigenPal
  Pro's document-session/review lane imports `yjs` unconditionally. `yjs` is
  therefore pinned as a direct frontend editor peer (`13.6.33`); this does not
  enable or commit the product to CRDT realtime collaboration.
