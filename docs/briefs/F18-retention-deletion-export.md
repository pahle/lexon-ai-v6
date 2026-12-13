# F18 — Retention, deletion & personal data export

## Goal

Implement LEX-ARC-001 §6.3 end to end: configurable per-organization retention
with pre-deletion warning, one coordinated hard-delete flow recorded in the
deletion ledger, legal hold, user account deletion, organization deletion with
crypto-shredding, and worker-built personal data export archives. This slice is
the first real consumer of the F20 deletion-ledger/restore-replay machinery and
the DEK chain; it closes the data-lifecycle half of the compliance story.

## Owner decisions (2026-12-12, binding)

1. **Retention default: unlimited, opt-in.** New organizations retain
   everything forever unless an org owner/admin configures a retention period.
   No silent default deletion anywhere.
2. **Pre-sweep warning: yes.** Before the retention sweep hard-deletes
   anything, org owners/admins receive a notification with a list of what will
   be deleted, early enough to set legal hold or adjust/disable retention.
   Exact lead time settled in spec (recommend 7 days).
3. **Legal hold: matter owner + org owner/admin** can set and lift it, on
   matters and on individual documents. Org owner/admin may override a matter
   owner's hold (the override is audited). Hold blocks BOTH automatic and
   manual deletion.
4. **Account deletion: self-service, immediate** (no grace period). Personal
   content is deleted at once; the user's work inside organizations stays with
   the organization following the departure-archive behavior.

## Scope

### Retention policies

- Per-organization settings for conversations, documents, and AI results
  (independent periods per category or one period for all — spec settles the
  exact shape; recommend per-category with "unlimited" as the default state of
  each).
- Org owner/admin manages policies in organization settings; every change is
  audited.
- A retention sweep worker (bounded batches, service-lane, advisory-locked)
  evaluates age-based expiry continuously; nothing is ever deleted without the
  warning window having elapsed.
- **Warning flow:** before first deletion for each batch of expiring items,
  org owners/admins get an in-product notification listing the items (counts
  and identifiers/titles the member is already entitled to see) with the
  deletion date; the sweep respects items placed on legal hold in the
  meantime. The warning itself and the eventual deletion are both audited.

### Hard delete (the coordinated flow)

- One deletion executor per resource category covering: database rows, chunks,
  objects in encrypted storage (including OCR artifacts and document versions),
  Valkey streams, and cache entries.
- Every deletion writes the deletion-ledger row (resource id, org, time,
  basis — never content) transactionally with the delete itself, and a
  completion audit event when the coordinated flow finishes.
- Legal-hold check is enforced inside the executor (fail-closed), not only at
  the UI layer.
- Manual deletion entry points that already exist (document delete, chat
  delete, workflow delete) migrate onto the same coordinated flow — no parallel
  deletion semantics remain.

### Legal hold

- Flag on matters and on documents; visible state in the UI; set/lift audited
  with actor and basis note (optional short text, metadata-classified).
- Held items: excluded from retention sweeps, refused from manual deletion
  with an honest typed error naming the hold and who can lift it.

### Account deletion (self-service, immediate)

- Settings → Security (or the section the prototype settles) offers account
  deletion with an honest confirmation dialog listing exactly what happens:
  personal content deleted now (profile, personal chats, personal documents,
  memory, personal workflows/quick actions, settings), organization work stays
  with the organization, sessions revoked, action irreversible.
- Execution: coordinated per-domain cleanup + auth identity removal; the
  completion is audited; the user's org work transfers per departure-archive
  behavior.
- **Departure archives (minimal v1):** when a user leaves or is deleted, work
  they created inside an organization remains accessible to the organization
  under existing permissions — no orphaned-data loss. Full departure-archive
  admin tooling is deferred; v1 guarantees only that org work is never
  cascade-deleted with the user.

### Organization deletion + crypto-shredding

- Org owner initiates; requires explicit multi-step confirmation with the org
  name typed out; the flow first offers/produces the organization data export
  at the customer's request, then deletes rows/objects, then destroys the
  organization's DEK (crypto-shredding per §5.6/§6.3) so any backup residue is
  unrecoverable. Completion audited; platform admin visibility per existing
  console patterns.
- Deleted-tenant backup window behavior is documented in the operations
  runbook (DPA-aligned wording) — implementation relies on the F20 backup
  pipeline's versioning; no new backup machinery in this slice.

### Personal data export

- User requests an export of their own data in Settings; a worker builds the
  archive asynchronously; download through an authenticated API endpoint,
  short-lived (aligned with the F17 audit-export pattern); the request,
  completion, and download are all audited.
- **Contents (§6.3):** profile, conversations (their chats incl. messages),
  documents they uploaded (original files), memory items, personal workflows
  and quick actions. Organization content that does not belong to the user is
  not exported. Reference-derived scoping rules: never key material; imports
  made in an org the user left stay with the org; shared/review content is
  controlled by its parent workspace permissions, not creator id.
- Format settled in spec (recommend: zip with per-domain JSON manifests +
  original document files in a folder tree, plus a human-readable README
  inside the archive).

## Out of scope

- Full departure-archive admin review tooling (list/resolve UI) — v1 guarantee
  only; future org-lifecycle slice.
- Backup machinery changes (F20 owns it); legal consultation items of §6.4.
- Retention for audit events themselves (the audit is append-only; its
  lifecycle is a platform decision outside this slice).

## Non-functional requirements

- Deletion executor throughput bounded; sweeps batch-limited and idempotent;
  partial failure retries without double-deleting (idempotency keys per
  resource).
- Crypto-shredding is fail-closed: org deletion does not complete unless DEK
  destruction is confirmed; partial states are operator-visible.
- K3 discipline: notifications, audit, and ledger entries carry ids/metadata
  only; titles shown in the warning notification come from the member-visible
  product surface, never logged.
- Restore-replay interaction honored: deletion ledger rows must be written in
  the format F20's replay gate already consumes (verify exact contract at spec
  time — no schema drift).

## Research first

- brief-generator `notes/f18-reference-research.md` (reference export scoping,
  departure behavior, greenfield list).
- F20 acceptance ledger for deletion-ledger + restore-gate contracts;
  LEX-ARC-001 §5.5/§5.6/§6.3; F7 document-version/storage layout; F17 audit
  and async-export patterns (reuse the same job/download machinery).
- Existing manual deletion paths in the codebase (document delete F7, chat
  delete, workflow delete F10) — inventory at spec time; all must converge on
  the coordinated executor.

## Skills to use

- superpowers brainstorming → spec → plan → TDD; subagents; worktrees;
  cadence: STOP (a) spec+plan, STOP (b) prototype r27, STOP (c) backend+tests,
  STOP (d) Linux captures, STOP (e) final matrix.

## Acceptance criteria

1. Retention opt-in per org with per-category periods; warning notification +
   list lands before any deletion; sweep respects legal hold; everything
   audited.
2. Coordinated hard delete covers rows+chunks+objects+versions+streams+cache
   with ledger write transactional per deletion; all pre-existing manual
   delete paths routed through it.
3. Legal hold set/lift by matter owner and org owner/admin, override audited,
   enforced fail-closed in the executor.
4. Account deletion self-service immediate with honest confirmation; org work
   never cascade-deleted.
5. Org deletion with typed-name confirmation, export-first option, verified
   crypto-shredding completion.
6. Personal data export end-to-end: correct scoping (never key material, never
   foreign org content), short-lived authenticated download, audited
   lifecycle.
7. Visual governance for the new surfaces (retention settings, legal-hold
   affordances, deletion confirmations, export UI) through prototype r27 and
   Linux capture adjudication; full CI matrix green at integration.

## Open questions

None blocking. Spec settles: warning lead time (recommend 7 days), exact
retention policy shape (per-category recommended), export archive format.
