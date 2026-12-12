# F18 (Retention, deletion & personal data export) — reference research notes

Date: 2026-12-12. Reference: mike @ `1f7ae19` (scratch `/tmp/mike-ref-f11`, clean room).

## Spec constraints (Lexon docs — these WIN, LEX-ARC-001 §6.3)

- Retention configurable per org for conversations, documents, AI results.
- Hard delete: one coordinated flow — DB rows, chunks, objects (incl. OCR artifacts + versions), Valkey streams, cache; completion recorded in audit.
- Deletion ledger `ops.deletion_ledger` (already exists from F20): resource id, org, time, basis — no content. Ledger replay must finish before system opens after restore (F20 already ships the replay gate).
- Backup window W: deleted data gone from backups ≤ window, stated in DPA.
- Tenant deletion ends in crypto-shredding (org DEK destroyed after export+row deletion).
- Audit consistency: audit holds only ids/metadata so content deletion never touches audit rows.
- Legal hold: per-project/document flag preventing automatic AND manual deletion.
- Tenant deletion: data exported (at customer request) before deletion.
- Personal data export: archive built by worker, downloaded through Backend API, short-lived, audit-logged. Contents: profile, conversations, documents they uploaded, memory, personal workflows. Org content not belonging to user NOT exported.

## Reference product behavior (mike)

### What exists
1. **Personal data export** (`user.dataExport.ts` + `user.exportJobs.ts`): worker-built archive; per-section JSON files + audit CSV. Scoping rules worth copying as BEHAVIOR:
   - user's own content only; import records made in an org the user left STAY with that org;
   - never key material (encrypted keys/iv/auth tags) — only what the user can already see in settings;
   - review-chat transcripts controlled by parent review workspace, not creator id;
   - disabled provider keys retained, non-secret region/endpoint metadata included.
2. **Departure archives** (`orgs.retention.ts`): when a member departs an org, their orphaned work is bulk-archived per-departure with expiry; org admins list/resolve archives before permanent deletion; sweeps expire them. This is the reference's answer to "what happens to org work when someone leaves".
3. **Account deletion** (`user.account.ts`): auth-admin deleteUser + per-domain cleanup helpers incl. private memory deletion.

### What does NOT exist (greenfield for Lexon)
- No general configurable retention policies per org (only specific sweep-by-age cases).
- No legal hold concept anywhere.
- No deletion ledger (Lexon's exists since F20 and is stricter).
- No crypto-shredding choreography (mike is Supabase-managed; Lexon owns its DEK chain per §5.6).

## Design consequences for the brief
- F18 = mostly spec-driven greenfield; reference supplies personal-export scoping + departure-archive behavior only.
- Departure archiving interacts with retention: brief must define whether departure archives are part of F18 or a later org-lifecycle slice. Recommend including a minimal version since §6.3 org deletion + member departure overlap.
- Deletion execution must reuse F20's deletion_ledger + restore-replay gate; coordinate with encrypted storage (SeaweedFS versioned objects, DEK chain) — the hard-delete flow is the first real consumer of crypto-shredding primitives.
