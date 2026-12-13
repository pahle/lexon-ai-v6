# F18 implementation plan — retention, deletion & personal data export

**Spec:** `docs/superpowers/specs/2026-12-13-f18-retention-deletion-export-design.md`  
**Integration branch:** `f18-retention-deletion`  
**Migration reservation:** `0106` upward; Track A owns `0091`–`0100`; F17 consumed `0101`–`0105`.

Every product-code task is TDD: write the failing focused test first, implement the minimum, refactor with tests green, and cite exact verification output in the acceptance ledger. No production implementation begins before STOP (a) approval.

## Task 1 — prototype r27 (STOP b)

Worktree `/private/tmp/lexon-b-f18-proto`.

1. Read current visual governance (`PROTOTYPE_REVISION`, `scripts/visual-promote-pending.mjs`, visual tests) before editing.
2. Add prototype states for:
   - organization retention settings: unlimited default, enabled, warning pending, held item, execution error, member read-only, loading/error/empty;
   - legal hold on matter/document, including owner/admin override affordance;
   - personal export: empty/request queued/running/ready/expired/error;
   - account deletion confirmation;
   - organization deletion export-first + typed-name confirmation + progress/failure.
3. Roundtrip prototype HTML byte-exactly; run visual governance tests and browser-render smoke.
4. Open prototype PR into integration branch and pause at STOP (b).

## Task 2 — lifecycle schema and ledger v2 foundation

Worktree `/private/tmp/lexon-b-f18-schema`.

Failing tests first in a real-Postgres integration spec:

1. migration `0106_lifecycle_deletion.sql` applies after `0105` without collision;
2. `ops.deletion_ledger` preserves schemaVersion-1 document rows exactly and supports additive v2 resource rows;
3. ledger remains append-only under UPDATE/DELETE/TRUNCATE;
4. legal-hold uniqueness allows one active hold per resource and multiple historical rows;
5. retention policy defaults are null/unlimited and bounded 30–3650 days;
6. retention warning/job tables enforce K3 metadata shape and state transitions;
7. personal-export job table enforces status/object-key/expiry invariants.

Implement migration `0106` only after re-verifying latest `origin/main` and `origin/f11-web-research` migration numbers. Update schema definitions, test provisioning, and privilege inventory.

## Task 3 — versioned ledger export/replay

Worktree `/private/tmp/lexon-b-f18-ledger`.

Failing tests first:

1. schemaVersion-1 fixture exports byte-equivalent semantics and replays exactly as before;
2. malformed v2 lines fail before any mutation;
3. mixed v1/v2 exports validate fully before mutation;
4. replay is idempotent and convergent for document, chat, and workflow fixtures;
5. replay verification fails closed if any row/object/stream key survives.

Implement the versioned zod union in `shared/src/deletion-ledger.ts`, export mapping, and handler-dispatched replay in `backend/src/infrastructure/db/deletion-ledger-replay.ts`. Update F20 runbook wording only where the versioned union must be documented.

## Task 4 — deletion-executor core and legal-hold enforcement

Worktree `/private/tmp/lexon-b-f18-executor`.

Failing tests first:

1. manual document deletion with active document hold returns the typed 409 contract and writes no deletion/ledger rows;
2. hold created concurrently wins over deletion admission;
3. project hold blocks contained document deletion;
4. deletion execution writes exactly one ledger row under duplicate idempotency keys;
5. object deletion failure leaves retryable work and never a second ledger row;
6. audit metadata rejects note text and other non-whitelisted keys at SQLSTATE `23514`.

Implement `LifecycleDeletionService`, resource handler registry, legal-hold repository/service/controller, typed error mapping, audit taxonomy additions, and the SQL fail-closed hold check. Do not yet replace every endpoint; this task proves the core seam.

## Task 5 — converge existing deletion paths

Worktree `/private/tmp/lexon-b-f18-convergence`.

Failing tests first for the current behavior contracts plus the new convergence invariant:

1. single document delete and folder/bulk document delete use the executor;
2. project cascade composes document/chat handlers rather than duplicating divergent semantics;
3. chat delete uses executor, cancels active runs first, removes rows/objects/streams/cache, and writes ledger rows;
4. workflow delete uses executor and writes ledger rows while preserving immutable applied-workflow snapshots;
5. old endpoint response behavior remains compatible except legal-hold refusal.

Refactor `documents`, `folder-delete`, `project`, `chat-deletion`, and `workflows` services onto the executor. Keep existing grace/cancel semantics where active runs must finish cancellation before hard row deletion.

## Task 6 — retention settings, warnings, and sweep

Worktree `/private/tmp/lexon-b-f18-retention`.

Failing tests first:

1. owner/admin can set/clear independent periods; member cannot;
2. defaults are unlimited;
3. policy changes are audited;
4. sweep creates exactly one seven-day warning item per expiring resource;
5. shortening or disabling retention recomputes/cancels pending items correctly;
6. nothing deletes before `deleteAfter`, even if the sweep is run manually/repeatedly;
7. legal-hold items are skipped at execution and remain visible as held;
8. sweep batches are bounded, advisory-locked, and idempotent;
9. warning/deletion audit rows contain ids/counts only.

Implement retention repository/service/controller, hourly service-lane sweep worker, warning read API, and execution path. UI implementation waits for Task 9 after prototype adjudication.

## Task 7 — personal data export backend

Worktree `/private/tmp/lexon-b-f18-personal-export`.

Failing tests first:

1. user can queue one active export; duplicate active requests conflict honestly;
2. worker authorization is recomputed; membership revocation does not leak foreign org content;
3. archive contains README/manifest/profile/owned chats/owned uploaded original documents/owned memory/personal workflows/quick actions;
4. archive excludes other members' org content, shared/review content not owned by requester, sessions, tokens, password hashes, wrapped/plain keys;
5. downloads are authenticated, completion-anchored, and expire after 15 minutes;
6. request/completion/download are audited;
7. expiry deletes ciphertext before marking job expired;
8. large exports stream/batch without loading unbounded row sets into memory.

Implement `app.personal_export_jobs` backend services/routes/worker using existing encrypted object storage and `fflate@0.8.3` (already installed). Add focused unit tests for ZIP manifest/scope and real-Postgres integration tests for authorization/expiry/audit.

## Task 8 — account and organization deletion backend

Worktree `/private/tmp/lexon-b-f18-account-org`.

Failing tests first:

1. account deletion revokes sessions immediately and is irreversible;
2. personal-org content is deleted; team-org chats/documents survive and remain visible to surviving members;
3. memberships/invitations/auth rows converge without foreign-key orphaning;
4. foreign-key fixtures prove no cascade delete of org work;
5. organization deletion requires owner and typed-name confirmation;
6. organization deletion is export-first optional, not mandatory;
7. deletion cannot complete if DEK destruction/readback verification fails;
8. destroyed DEK makes object decryption fail closed;
9. partial org deletion is operator-visible and retryable idempotently;
10. completion/failure audit rows carry ids/counts/error codes only.

Implement account-deletion endpoint/service, organization deletion job/worker, ops-only DEK destruction path, backup-window runbook wording, and platform-console visibility consistent with existing patterns.

## Task 9 — product UI implementation (STOP c evidence)

Worktree `/private/tmp/lexon-b-f18-ui`.

After prototype r27 approval only:

1. implement organization retention settings and warning list states;
2. implement matter/document legal-hold controls and honest blocked-delete errors;
3. implement personal export request/status/download/expiry UI;
4. implement account deletion confirmation flow;
5. implement organization deletion danger-zone flow;
6. add API clients/contracts and focused unit tests;
7. run frontend typecheck and full frontend suite.

Backend evidence from Tasks 2–8 plus UI unit evidence constitutes STOP (c); pause and notify.

## Task 10 — browser E2E, visual captures, and final matrix

Worktree `/private/tmp/lexon-b-f18-e2e`.

1. Add real-compose browser E2E proving retention warning visibility, legal-hold blocked deletion, personal export download, account deletion consequences, and organization deletion confirmation as far as browser-safe fixtures permit.
2. Add deterministic visual capture specs for all approved r27 states, move them through governed pending captures, and assemble the Linux capture package; pause at STOP (d).
3. After capture adjudication, promote baselines only through the approved governance mechanism.
4. Run exact-head lint/type/unit/integration/compose matrix; update `docs/references/F18-acceptance.md`; pause at STOP (e) for merge authorization.

## Coordination and safety rules

- Never edit migrations below `0106`; if Track A lands `0091`–`0100` mid-flight, F18 files remain `0106+` unless a genuine conflict requires owner-visible renumbering.
- Do not run two local compose stacks at once; use `COMPOSE_PROJECT_NAME=lexon-f18-*` and ports `13200+`. CI is authoritative.
- Never inspect `brief-generator` or third-party legal-AI repositories.
- Acceptance evidence must include exact SHAs, commands, counts, and failures corrected; no green-by-memory claims.
