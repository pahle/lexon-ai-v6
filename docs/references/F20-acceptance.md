# F20 — Production Operations — acceptance ledger

Slice brief: `docs/briefs/F20-production-operations.md` (merged at `48254873` in #268).
Integration branch: `f20-production-ops`. Track B parallel lane (zero UI changes, zero
database schema migrations, zero visual baseline changes).

Every task PR targets `f20-production-ops` and self-merges only once the full required CI
matrix is green. Gate cadence (3 STOP gates):

- **STOP (a):** Spec (`docs/superpowers/specs/2026-12-12-f20-production-ops-design.md`) +
  Plan (`docs/superpowers/plans/2026-12-12-f20-production-ops.md`) PR ready against
  `f20-production-ops` (exact verified image digests/pins + `LEX-TS-001` pin-table additions).
- **STOP (b):** All implementation tasks merged into `f20-production-ops` with full CI green
  and automated proofs (production/staging Compose static-policy & network-isolation, Spike S5
  restore drill with deletion-ledger replay & measured RTO, OTel Collector & Sentry Relay
  K1/K2 scrubbing negative tests, `POST /api/telemetry/sentry-tunnel` security tests,
  `docs/operations/` runbooks).
- **STOP (c):** Final integration matrix on `f20-production-ops` 100% green
  (`unit-integration`, `compose-e2e`, `merge-e2e`, `osv-scanner`, `sbom`) — awaiting reviewer
  merge approval to `main`.

## Evidence log

### Integration branch opened — 2026-12-12

- Branch `f20-production-ops` branched from `origin/main` (`48254873`).
- Acceptance ledger initialized; STOP (a) spec + plan PR next.

### STOP (a) owner approval — 2026-12-12

- Spec + plan PR #270 merged into `f20-production-ops` at `d04ef448` after owner review.
- STOP (a) approved: implementation tasks may proceed against `f20-production-ops`.
