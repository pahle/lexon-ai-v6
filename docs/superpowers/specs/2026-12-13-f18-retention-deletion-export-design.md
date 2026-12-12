# F18 — Retention, deletion & personal data export design

**Status:** STOP (a) proposal for owner adjudication  
**Brief:** `docs/briefs/F18-retention-deletion-export.md`  
**Architecture:** LEX-ARC-001 §5.5/§5.6/§6.3

## 1. Intent

Implement the data-lifecycle half of the compliance story without weakening Lexon's content discipline:

- retention is unlimited by default and strictly opt-in per organization;
- people receive an itemized warning before automated deletion;
- manual and automatic deletion share one coordinated, idempotent executor;
- legal hold is enforced fail-closed inside that executor;
- account deletion is immediate but never cascades organization work;
- organization deletion ends only after confirmed crypto-shredding;
- personal data export is worker-built, correctly scoped, encrypted at rest, short-lived, and audited.

Audit, notifications, and deletion-ledger entries carry ids/counts/enums/timestamps/object keys only. They never carry prompts, document content, note text, email addresses, names, or key material.

## 2. Research notes

- `docs/briefs/F18-retention-deletion-export.md`, read 2026-12-13: owner decisions and acceptance criteria are binding.
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` §5.5/§5.6/§6.3, read 2026-12-13: deletion ledger, backup window W, organization DEK crypto-shredding, and personal export requirements.
- `docs/references/F20-acceptance.md` and implementation files `shared/src/deletion-ledger.ts`, `backend/src/infrastructure/db/deletion-ledger-replay.ts`, `backend/drizzle/0074_library.sql`, read 2026-12-13: exact restore-replay contract.
- `docs/references/F17-acceptance.md`, `backend/src/modules/audit/audit-export.service.ts`, migrations `0104`/`0105`, read 2026-12-13: async export jobs, encrypted object storage, completion-anchored 15-minute expiry, taxonomy extension discipline.
- Better Auth integration guide for installed `better-auth@1.7.14`, read 2026-12-13: `user.deleteUser` exists but is disabled by default and is not sufficient here because Lexon needs coordinated cross-schema cleanup, departure preservation, audit, and session revocation. F18 therefore uses a controlled application endpoint rather than exposing Better Auth's generic delete-user endpoint.
- Installed dependency inspection 2026-12-13: `fflate@0.8.3` is already a backend dependency and is enough for ZIP creation; no new archive dependency is required.
- Migration coordination 2026-12-13: `origin/main` ends at `0105`; `origin/f11-web-research` currently shows no migration files beyond `0090`, but the owner reservation stands: F11 owns `0091`-`0100`; F17 consumed `0101`-`0105`; F18 starts at **`0106`**.

No third-party legal-AI repository or `brief-generator` content was inspected.

## 3. Current-system inventory that shapes the design

### Existing deletion paths

1. **Single document delete** — `backend/src/modules/documents/documents.service.ts` calls `ops.document_mark_deleted`; `document.repository.ts` composes it. The SQL definer tombstones the document, captures version/object keys in `app.document_deletion_work`, writes `ops.deletion_ledger`, and the API enqueues `document.cleanup.v1`. `DocumentReconcileService` later deletes active objects and rows. This is already close to the target executor but has no legal-hold gate and is document-specific.
2. **Folder/bulk document delete** — `folder-delete.service.ts` uses the same `ops.document_mark_deleted` per document and audits per item.
3. **Project cascade delete** — `ops.project_delete` captures document keys/work rows and deletion-ledger rows before cascading rows away, tombstones chats, and creates `app.chat_deletion_work` rows. It is a separate coordinated implementation that must be folded into the same handler registry rather than left as parallel semantics.
4. **Chat delete** — `ChatDeletionService.request` uses `app.chat_deletion_work`, cancels/closes active runs, honors a grace window, and audits `chat.deletion_requested.v1`. It currently has no deletion-ledger row and no legal-hold gate.
5. **Workflow delete** — `WorkflowsService.remove` deletes the row after owner-role verification and audits `workflow.deleted.v1`. Applied-workflow snapshots on historical messages intentionally remain because they are immutable metadata snapshots. It has no ledger row.
6. **Memory item delete** — personal/matter memory controllers delete individual rows; these are ordinary user edits, not hard-delete lifecycle entry points. Account/org deletion must still include memory in its domain cleanup.
7. **Organization/member/session deletion** — membership removal, session revocation, and provisioning cancellation exist, but there is no self-service account deletion and no real organization hard deletion.

### F20 ledger/replay contract — exact facts

- Table: `ops.deletion_ledger(org_id,id,document_id,document_version_ids,object_keys,actor_user_id,cause,created_at)`, primary key `(org_id,id)`, append-only triggers, current cause enum `document_delete|project_cascade`.
- Export entry schemaVersion 1 is strict: `{schemaVersion:1,id,orgId,resourceType:'document',resourceId,documentVersionIds,objectKeys,actorUserId?,deletedAt,basis}`.
- Replay validates every line before mutation, derives document object keys again through `ops.document_deletion_object_keys`, deletes objects idempotently, deletes `app.documents` and `app.document_deletion_work`, restores the ledger row with `ON CONFLICT DO NOTHING`, then verifies rows/chunks/objects are absent.
- Therefore F18 must not silently change the meaning or shape of schemaVersion-1 document entries.

### F17 export machinery to reuse

- Queue row in PostgreSQL, service-lane `FOR UPDATE SKIP LOCKED` claim, one-minute worker, authorization recomputed at execution and download, encrypted object write under a non-document prefix, completion-anchored 15-minute expiry, ciphertext object deletion before job expiry, request/finish/download audit events.
- F18 copies this pattern but uses a separate `app.personal_export_jobs` table because archive scope is cross-org/user-centric, binary ZIP, and not filterable audit CSV.

## 4. Approaches considered

### A. Extend the existing document-specific ledger carefully (recommended)

Keep schemaVersion-1 document entries byte-compatible and add an explicitly versioned schemaVersion-2 union for non-document resources. Generalize `ops.deletion_ledger` in migration `0106` with additive nullable/versioned columns while preserving old rows and replay behavior. Upgrade replay in the same slice so the restore gate understands both versions.

Tradeoff: touches the most sensitive contract, but keeps one canonical ledger as required by §6.3. The schemaVersion split makes drift explicit and testable instead of accidental.

### B. Leave `ops.deletion_ledger` unchanged and add a second resource ledger

Avoids touching F20's table but creates two sources of truth and makes restore replay ordering/invariants harder. Rejected.

### C. Treat deletion as independent per-domain scripts

Least migration risk, but violates the brief's single coordinated executor invariant and preserves today's parallel semantics. Rejected.

## 5. Settled design decisions

### 5.1 Retention policy shape

Per organization, three independent nullable integer day periods:

- `conversationsRetentionDays`
- `documentsRetentionDays`
- `aiResultsRetentionDays`

`null` means unlimited and is the default. Minimum enabled period: 30 days; maximum: 3650 days. Org owner/admin can set or clear each independently. Every change is audited with ids/enums/numbers only.

**AI-results interpretation:** in the current product, assistant output is inseparable from the conversation branch that displays it. F18 therefore treats AI-result retention as applying to terminal run-scoped technical artifacts (run input, steps, attempts, operation payloads/snapshots, citation/search/workflow-application rows) for runs whose visible chat message is already deleted or whose chat itself is eligible/deleted. It does not partially redact a visible conversation. If a future non-chat AI result surface exists, it registers its own handler under the same category. This avoids pretending that deleting backend run rows removes content still visible in the chat tree.

### 5.2 Warning flow

- Lead time: **7 days exactly**.
- Sweep runs hourly, service-lane, per-org advisory locked, batch-limited.
- First pass creates a warning batch and item rows for resources that will become eligible, with `deleteAfter = warnedAt + 7 days`. Items are unique per resource while a batch is open.
- Org owners/admins see the warning in product (Settings → Organization → Retention plus a workspace-level warning indicator if prototype r27 settles it). The warning list can show titles the caller is already entitled to see; titles are product data rendered at read time and are never copied into audit/log/ledger rows.
- Warning creation, warning execution, and deletion completion are audited with counts/ids only.
- If retention is disabled/extended before `deleteAfter`, unaffected pending items are cancelled. If a legal hold is active at execution time, the item is skipped and remains visible in the warning as held.
- No deletion occurs unless its warning window has fully elapsed.

### 5.3 Legal hold

Central current-state table `app.legal_holds`:

- `org_id`, `resource_type` (`project`/`document`), `resource_id`
- `set_by_user_id`, `set_at`, `lifted_by_user_id`, `lifted_at`
- `basis_note` product column, optional, max 500 characters
- partial unique index on `(org_id,resource_type,resource_id)` where `lifted_at IS NULL`

Matter owners and org owners/admins may set/lift. An org owner/admin may lift a matter owner's hold; that is an `override` audit action. Audit metadata contains only `legalHoldId`, resource type/id, action, and `basisNotePresent`/`basisNoteLength` — never the note text.

The deletion executor checks hold inside its transaction/security-definer lane immediately before mutation. A project hold cascades to documents inside the project for deletion blocking. Held resources are skipped by sweeps and manual deletion returns typed `LEGAL_HOLD_ACTIVE` / HTTP 409 with honest guidance.

### 5.4 Coordinated deletion executor

New backend lifecycle module with a handler registry:

```ts
type DeletionResourceType =
  | 'document'
  | 'chat'
  | 'workflow'
  | 'project'
  | 'account'
  | 'organization'
  | 'ai_run_artifacts';

interface DeletionRequest {
  resourceType: DeletionResourceType;
  resourceId: string;
  orgId: string;
  actorUserId: string | null;
  basis: DeletionBasis;
  idempotencyKey: string;
}
```

Every handler exposes `plan`, `execute`, and `verify` stages. `plan` captures ids/object keys/stream keys/cache keys transactionally; `execute` performs bounded object/stream/cache/row deletion idempotently; `verify` proves convergence. Rows are never silently dropped. Partial failure leaves a work row/lease that a retry or sweeper can resume.

Coverage requirements:

- document: documents, versions, chunks, OCR artifacts, converted PDFs, preview renditions, upload-session references, original objects, derived objects;
- chat: chats/messages/tree references, citations/search activity/workflow applications, runs/steps/attempts/outbox rows, active-run cancellation first, Valkey streams and snapshot/cache keys;
- workflow: workflow row and quick-action bindings; historical applied-workflow snapshots remain because they are immutable metadata copies, not foreign-keyed content;
- project: uses document/chat handlers rather than bespoke cascade semantics;
- account: personal org content, personal chats/documents/memory/workflows/quick actions/settings/sessions/auth credentials; team-org work remains in place under existing org ownership/permissions;
- organization: all org-scoped domain handlers, exports, keys, Valkey/cache residue, then DEK destruction;
- AI artifacts: terminal run-scoped rows/streams not part of a surviving visible conversation.

Existing document, chat, workflow, folder/bulk, and project delete endpoints converge onto this service. UI/API behavior stays unchanged except legal-hold errors.

### 5.5 Ledger contract evolution without drift

SchemaVersion-1 document export entries remain exactly as F20 defined and continue to be produced for document deletions. Migration `0106` generalizes storage additively:

- `schema_version` (`1` for all pre-F18 rows), `resource_type` default `document`, `resource_id`, `stream_keys`, `cache_keys`;
- existing rows backfilled `schema_version=1`, `resource_type='document'`, `resource_id=document_id`;
- document rows continue populating `document_id` exactly as before;
- cause enum is expanded deliberately for new bases.

`shared/src/deletion-ledger.ts` becomes a versioned union:

- v1 document shape unchanged; new v1 rows are emitted only for the legacy document bases (`document_delete`, `project_cascade`) so old restore tooling semantics remain pinned;
- v2 strict shape for new bases and all non-document resources, with resource type/id plus object-key/stream-key/cache-key arrays and basis only.

Replay becomes a versioned union dispatcher. V1 document replay behavior is pinned by unchanged tests; v2 resource handlers replay through the same coordinated executor. Restore still validates all lines before mutation and still verifies convergence fail-closed. This is a deliberate version extension, not schema drift.

### 5.6 Personal data export

New `app.personal_export_jobs` and worker, patterned after F17:

- authenticated user requests at most one active export;
- service-lane claim; authorization recomputed at execution and download;
- ZIP built with existing `fflate@0.8.3`;
- encrypted at rest under `personal-exports/<userId>/<exportId>.zip` using the requester’s active organization DEK only as the storage tenant boundary; key material is never included;
- download expiry exactly 15 minutes after completion; ciphertext deleted first on expiry;
- request/completion/download audited.

Archive layout:

```text
README.txt
manifest.json
profile.json
conversations/index.json
conversations/<orgId>/<chatId>.json
documents/<orgId>/<documentId>/<versionId>-<safeOriginalName>
memory/personal.json
memory/matter-created-by-user.json
workflows/personal.json
quick-actions/personal.json
```

Scoping rules:

- profile/account metadata the user owns;
- chats owned by the user, including messages, across active organizations;
- original document versions uploaded by the user; org-shared documents created by others are excluded even if visible;
- memory items created by the user;
- personal workflows/quick actions;
- organization content that belongs to the organization rather than the user is excluded; imports made in an org the user left stay with the org; shared/review content follows parent workspace permissions rather than creator id;
- no key material, wrapped DEKs, secrets, password hashes, tokens, sessions, or foreign-org content.

### 5.7 Account deletion

Self-service Settings → Security action, immediate after explicit confirmation. No grace period.

Execution order:

1. lock the auth user row and revoke sessions;
2. export is optional, never required;
3. delete personal-organization content through the coordinated executor;
4. delete personal cross-org resources owned by the user;
5. remove memberships/invitations and anonymize identity references required for auth uniqueness, without altering org-owned work authorship metadata beyond what existing permissions require;
6. delete auth user/account/session/two-factor rows;
7. ledger and audit completion rows.

Org work is never cascade-deleted. If a foreign-key requires a survivor, the minimal v1 behavior is departure-preserving reassignment to the owning organization/personal-org tombstone rather than deleting content. Exact mappings are pinned in implementation tests.

### 5.8 Organization deletion and crypto-shredding

Org owner initiates in organization settings. Confirmation requires typing the exact organization name plus a second explicit irreversible-action checkbox/step. The UI offers organization export first but does not force it.

Execution:

1. service-lane org deletion job enters `running`;
2. all org resources are deleted through registered handlers in bounded batches;
3. object deletion is verified;
4. organization DEK row is marked destroyed through the ops-only key path;
5. a readback verification proves `destroyed_at` is present and key unwrap fails closed;
6. organization row/state is terminal and completion audited.

If DEK destruction or verification fails, org deletion does **not** complete. The job remains operator-visible/retryable. Because wrapped DEKs exist in backups, runbook wording must state that backup residue becomes practically unrecoverable immediately after shred, while complete eradication is bounded by backup window W.

### 5.9 Audit taxonomy additions

New metadata-only event types, implemented in both application zod taxonomy and SQL validation in the same migration:

- `retention.policy_changed.v1`
- `retention.warning_created.v1`
- `retention.sweep_completed.v1`
- `legal_hold.set.v1`
- `legal_hold.lifted.v1`
- `legal_hold.override_lifted.v1`
- `deletion.completed.v1`
- `deletion.failed.v1`
- `account.deletion_completed.v1`
- `organization.deletion_completed.v1`
- `personal_export.requested.v1`
- `personal_export.finished.v1`
- `personal_export.downloaded.v1`

Metadata whitelists admit ids, enums, counts, timestamps, byte counts, object counts, basis enums, error codes, and note presence/length only.

## 6. UI surfaces for prototype r27

- Organization Settings → Retention: three independent unlimited/period controls, warning list, held/disabled states, audit-honest copy.
- Matter/document legal-hold affordances: state, set/lift dialogs, override indication without exposing note text in audit.
- Settings → Security → Delete account: irreversible multi-step confirmation and exact consequences.
- Settings → Security or Account → Personal data export: request/status/download/expiry states.
- Organization Settings → Danger zone: export-first option, typed-name confirmation, deletion progress/failure state.

## 7. Non-goals and constraints

- No full departure-archive admin review tooling.
- No backup machinery changes; F20 owns backup. F18 only updates runbook wording.
- No retention for audit events themselves.
- No new archive dependency; use `fflate@0.8.3`.
- No prompts/content in logs, audit, notifications, telemetry, or deletion ledger.
- No silent schema drift in schemaVersion-1 deletion ledger entries.

## 8. Main risks to pin in tests

1. schemaVersion-1 replay compatibility for existing document rows;
2. legal-hold race: hold set concurrently with deletion admission must win fail-closed;
3. restore replay ordering for mixed document/chat/workflow entries;
4. account deletion must never cascade team-org documents/chats;
5. crypto-shredding verification must fail closed;
6. export scoping must exclude foreign org content and key material even when the requester is org admin;
7. retention warning items must not deletable early after retention is shortened again;
8. object deletion partial failure must retry idempotently without duplicate ledger rows.
