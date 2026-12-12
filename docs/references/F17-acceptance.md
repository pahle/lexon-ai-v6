# F17 — Usage, quotas & audit acceptance ledger

| Gate                    | State   | Evidence |
| ----------------------- | ------- | -------- |
| STOP (a) spec+plan      | pending | —        |
| STOP (b) prototype r26  | pending | —        |
| STOP (c) backend+tests  | pending | —        |
| STOP (d) Linux captures | pending | —        |
| STOP (e) final matrix   | pending | —        |

## Evidence log

### Integration branch opened — 2026-12-12

Branch `f17-usage-quotas-audit` opened from `origin/main` `5b96e9a95af7ab932bd1c920127454f2124a656e`.

### STOP (c) implementation evidence — in progress, 2026-12-12

Current task branch: `f17-backend-usage-audit`; PR #291 targets `f17-usage-quotas-audit`. Evidence collected before merge:

- Backend type build and frontend typecheck pass on the implementation branch.
- Focused F17 unit evidence passes: 3 files / 11 tests covering exact quota boundaries 79/80/100/101, CSV formula and CRLF escaping, audit taxonomy application validation, and malformed OpenRouter metadata rejection.
- Real migrated PostgreSQL proof passes for trusted audit insertion, actor-only personal audit visibility, application-role audit immutability, quota tenant write/read access, and audit-export service-lane claiming.
- Real migrated PostgreSQL taxonomy proof accepts all six metadata-only F17 event types and rejects a forbidden content-like metadata key (`prompt`) with SQLSTATE `23514`.
- Integration coverage added in `backend/test/integration/f17-audit-quota-security.spec.ts` for actor cross-org personal visibility, owner/admin-only organization visibility, audit immutability, quota tenant isolation, F17 taxonomy acceptance/rejection, reconciliation candidates, and export claiming.
- Corrective findings incorporated before STOP (c): trusted audit security-definer insertion requires a forced-RLS migration-owner insert policy; reconciliation/export security-definer lanes require non-runtime owner service-lane policies; OpenRouter generation metadata is `data`-wrapped; UTC quota accounting uses a true UTC month boundary; blocked quota audit persistence is awaited fail-closed.
- STOP (c) remains pending until PR #291 is fully green on its exact head and merged into the integration branch.
