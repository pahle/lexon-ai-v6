# F17 (Usage, quotas & audit) — reference research notes

Date: 2026-12-12. Reference: mike @ `1f7ae19` (scratch `/tmp/mike-ref-f11`, clean room).
Library facts verified same day (links inline).

## Spec constraints (Lexon docs — these WIN)

- LEX-ARC-001 §3.2: "Usage & Quotas: Model usage recording, per-organization
  quotas, and cost metering" | "Audit: Append-only audit records of access, AI
  actions, exports, and permission changes".
- §6.3: audit holds only ids and metadata, never content — so content deletion
  never requires changing audit records; audit export accompanies the deletion
  ledger export; personal data export itself is F18 scope, but audit-export
  plumbing is F17.
- Module layout §3.4: `backend/src/modules/usage/` and `.../audit/` are already
  reserved in the tree; ai-worker runtime includes Usage + Audit.
- Roadmap README F17 row: "per-org quotas and rate limits, cost estimates,
  audit log views (org admin and 'my activity'), audit export". Depends only on
  F3 (already merged long ago).

## Reference product behavior (mike)

### Audit (exists, small and clean — copy the BEHAVIOR)

- One append-only table `audit_events`: `id, created_at, user_id, user_email,
  action, status (default 'completed'), title, surface, project_id, chat_id,
  document_id, review_id, model, detail jsonb`. RLS-enabled. Ids + metadata
  only — no content anywhere.
- Reads: `listAuditEvents` — caller's own activity ("my activity") OR an org's
  audit log only when the caller is org owner/admin (`canReadOrgAudit`); paged
  50/page; filters (org, actor search, action kinds) parsed strictly.
- Actor picker: `organization_audit_actors` RPC — searches only identities with
  events in orgs the caller administers (never leaks cross-org identities).
- Export: async `audit-csv` job reuses the same query primitives; CSV cell
  escaping; download through the API; the export itself is auditable.
- Frontend: `history/AuditHistory.tsx` — timeline rows with subject icons,
  actor filter, event detail modal. Org admin sees it inside the org settings
  shell; "my activity" is the same component scoped to self.
- 23 `recordAudit` call sites across modules: chat turn completion/failure,
  sharing changes, project/document actions, playbook runs, etc. Chat turns are
  audited by an async job (`handleChatTurnAudit`) so the stream path never
  blocks on audit writes.

### Usage & quotas (NOT present in the reference — greenfield design)

- mike records no per-org token/cost metering and has no quota system; only
  per-IP/user rate limits. So the usage/quota half of F17 is designed from
  spec + provider facts, not from the reference.

## Library facts verified 2026-12-12 (decision-critical)

- **OpenRouter usage accounting is automatic and exact**
  (https://openrouter.ai/docs/cookbook/administration/usage-accounting):
  every response carries `usage` with input/output/reasoning/cached token
  counts, **`cost` in credits charged to the account**, `cost_details`
  upstream breakdown, and `is_byok`. Streaming: terminal event. No extra
  parameters, no price table to maintain. Retrieval fallback:
  `GET /api/v1/generation?id=gen-…` returns `total_cost` later (e.g. for
  reconciliation).
  → Lexon must persist `usage.cost` per AI step/run as the metering source of
  truth instead of computing from token counts. Cost unit = OpenRouter
  credits (1 credit ≈ $1); the UI may show estimates in credits with a clear
  label.
- Lexon already centralizes generation in the ai-worker run engine, so one
  metering hook at the step-commit boundary covers chat + project-chat +
  future engines (tabular, subagents).

## Design directions the brief-generator can settle under delegation

- Usage rows are K3-safe metadata: org/user/run ids, model, token counts,
  cost credits, timestamp — never prompts/outputs. Append-only, RLS: members
  read own rows; org owner/admin read org rows.
- Quotas: per-org monthly credit budget, default unlimited-unless-set in v1;
  enforced at run admission (not mid-stream): 80% = warning banner to org
  admins; 100% = new runs blocked with an honest error, org admin can raise
  the limit self-service instantly (no support ticket). Rate limits stay as
  they are; quotas are budget caps, not rate caps.
- Audit retention aligns with F18 later; F17 only needs append-only writes +
  the two read views + CSV export job.
- The personal data export archive itself is F18; F17's export is org/personal
  AUDIT CSV only.

## Owner-facing business question (flagged in brief, default pre-decided)

- Enforcement default chosen: warn at 80%, block new runs at 100%, org admin
  self-service raise. Owner can override at STOP (a) review; not blocking the
  brief on it (owner delegation pattern + reversible decision).
