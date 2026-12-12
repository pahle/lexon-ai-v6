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

### Task 1 — pinned image supply chain (PR #271) — 2026-12-12

- PR #271 merged into `f20-production-ops` at `9f02ba59` with full CI green.
- 12 runtime images digest-pinned in `config/container-images.env`; `LEX-TS-001` revised
  to v1.17 with the pin-table additions.
- Zero new transitive packages in `pnpm-lock.yaml`; `osv-scanner` and `sbom` CI jobs green.

### Task 2 — secret env & production compose topology (PR #272) — 2026-12-12

- PR #272 merged at `7502ced1`.
- `resolveSecretEnv` (`backend/src/config/secret-env.ts`): 17/17 unit tests green.
- `scripts/test/prod-compose-policy.spec.mjs`: 12/12 static-policy proofs green.
- Live `prod-network-caddy.spec.ts`: 11/11 end-to-end proofs green — Caddy 3-host TLS,
  SSE `flush_interval -1` streaming, S3 strict CORS with 403 on master/filer/admin API
  surfaces, static add-in host, and edge/sandbox/core network isolation.

### Task 3 — encrypted backup tooling (PR #273) — 2026-12-12

- PR #273 merged at `8764d37a`.
- `infra/postgres/Dockerfile` pins `pgbackrest=2.60.1-1.pgdg12+1` exactly.
- `infra/backup/rclone-sync.sh` (rclone `crypt` remote, credentials piped via stdin,
  hardened `--user 1000:1000 --read-only --cap-drop ALL` container) and
  `infra/backup/restore.sh` (`pgbackrest info` before restore).
- `scripts/test/backup-config.spec.mjs`: 8/8 green.

### Task 4 — deletion-ledger export/replay + executable Spike S5 restore drill (PR #275) — 2026-12-12

- PR #275 merged at `e7f13dda` with the full required matrix green (including `merge-e2e`).
- `DeletionLedgerExportEntrySchema` shared contract + export/replay CLI
  (`backend/src/infrastructure/db/deletion-ledger-command.ts`): 13/13 unit tests green,
  including parse-before-connect, union of DB-derived + exported object keys,
  fail-closed post-replay verification, and idempotent second replay.
- Executable Spike S5 restore drill (`backend/test/integration/restore-drill-s5.spec.ts`,
  operator entrypoint `infra/backup/restore-drill.sh`) passes end-to-end with
  **measured RTO = 26.5 s** (target <= 8 h / 28,800 s): surviving rows + chunks intact,
  RLS forced with zero cross-tenant and zero no-context rows, multi-segment (>160 KiB)
  encrypted object decrypting byte-exact on full and boundary-crossing `Range` reads,
  post-backup-deleted rows/objects absent, double idempotent replay with zero mutations
  on the second run.

### Task 5 — OTel Collector + operational metrics + frontend instrumentation (PR #274) — 2026-12-12

- PR #274 merged at `a7cf1c81` with CI green.
- `infra/otel-collector/config.yaml` validated against the pinned
  `otel/opentelemetry-collector-contrib:0.166.0` image: memory limiter, fail-closed
  K3 transform (`error_mode: propagate`), span-event stripping, traces+metrics only.
- `OperationalMetrics` (7 instruments incl. exact 70% `lexon.valkey.memory_alarm`
  threshold), `ValkeyMemorySampler` (bounded scan, fail-soft), runtime telemetry wired
  into all four entrypoints, `frontend/src/instrumentation.ts` (`register()` /
  `onRequestError`, web-standard fetch only).
- Live `otel-collector-scrubbing.spec.ts` against the real collector container:
  zero forbidden attribute keys and zero canary bytes in captured upstream payloads;
  14/14 with `operational-metrics.spec.ts`, frontend 5/5.

### Task 6 — Sentry Relay, envelope tunnel & K3 clients (PR #277) — 2026-12-12

- PR #277 merged at `753ef44f` with the full required matrix green (including `merge-e2e`).

- `infra/sentry-relay/config.yml` (managed mode) + `infra/sentry-relay/pii-policy.json`
  canonical scrubbing policy; image digest-pinned as `SENTRY_RELAY_IMAGE` in
  `config/container-images.env`.
- `POST /api/telemetry/sentry-tunnel` mounted inside `TelemetryModule` for the api
  runtime only (zero edits to `root.module.ts`): fail-closed pipeline 503/403/400/429/
  413-mid-stream, strict raw-path DSN allowlist validation (traversal-resistant),
  zero browser headers forwarded, `RateLimiterRedis` + memory insurance limiter.
- Approach D1 K3-scrubbed envelope clients in backend (all 4 entrypoints) and frontend.
- `sentry-tunnel.spec.ts` 3/3 integration proofs green; live
  `sentry-relay-scrubbing.spec.ts` against the real `ghcr.io/getsentry/relay:26.11.0`
  container (self-registration challenge/response + project configs): zero canary bytes
  survive in the decompressed upstream envelope.

### Task 7 — operator runbooks & final deployability hardening (PR #278) — 2026-12-12

- PR #278 merged at `2678e4da` with the full required matrix green (including `merge-e2e`).

- Four operator runbooks in `docs/operations/`: `deploy-and-secrets.md`,
  `host-hardening.md`, `backup-and-restore.md`, `observability.md`.
- `scripts/test/f20-runbooks.spec.mjs` 3/3 green: existence, mandatory topic coverage,
  and every backticked repository path referenced by the runbooks verified to exist
  on disk.
- Final deployability hardening: `infra/compose.prod.yml` gives every secret-consuming
  service numeric supplementary group `32017`; `infra/backup/provision-secrets.sh`
  hardens host files to `0440 root:32017`. This is required because Compose
  file-backed secrets are bind-mounted without service-level uid/gid/mode remapping;
  root-owned `0400` files would be unreadable to the non-root container processes.
- `sentry-relay` now explicitly boots with `run --config /etc/relay`. A production-layout
  container proof confirmed that omitting the argument exits with “launching relay
  without config folder”, while the explicit argument reads `/etc/relay/credentials.json`
  and starts the managed listener on `0.0.0.0:3000` even with a read-only root filesystem.
- `scripts/test/prod-compose-policy.spec.mjs` 17/17 green, including secret-group and
  Relay-command regression proofs.

### STOP (b) implementation completion — 2026-12-12

- Tasks 1–7 are all merged into `f20-production-ops`.
- Required proofs are recorded above: network isolation 11/11, Spike S5 RTO 26.5 s, live OTel/Relay zero-canary scrubbing, tunnel security tests, runbooks 5/5, and production Compose policy 17/17.

### STOP (c) final matrix and merge — 2026-12-12

- Final integration head before squash: `092c4faad50b5eff5c400274c809ef57e59638cc`.
- Exact-head required matrix green: `unit-integration`, `compose-e2e (1/3)`,
  `compose-e2e (2/3)`, `compose-e2e (3/3)`, `merge-e2e`, `osv-scanner`, and
  `sbom`; `visual-assemble` skipped because F20 intentionally has zero visual
  baseline changes.
- Exact-head supplemental gates green: `chat-sse-load` run `48926417454`,
  F4 `search-benchmark` run `48926420580`, and F6 `list-gate` run
  `48926423230`.
- PR #269 was marked ready for review on the same green head and squash-merged
  to `main` as `3de8a1b8744d786a52b01d6561d6677e1d3371a7` at 2026-12-12T04:06:41Z.

#### Deliberate out-of-scope-but-justified concurrency fix

The post-F10 final matrix exposed a genuine pre-existing race in
`backend/test/integration/document-upload-races.spec.ts`: one of five
concurrent upload-completion requests returned 404 instead of the idempotent
200 replay. Diagnostic instrumentation showed the losing transaction reached
`fileForUpdate`, waited behind the winner, and then received zero rows because
PostgreSQL READ COMMITTED re-evaluated the locked upload-file row while the
RLS parent-document existence probe still used the statement's pre-commit
snapshot. The completed file therefore disappeared precisely when the winner
had committed both the document and the upload-file update.

`DocumentUploadRepository.fileForUpdate` now retries the row-locking read once
in a fresh READ COMMITTED snapshot before treating the file as absent. This is
deliberately outside F20's original document-domain scope, but owner-adjudicated
as justified because it is small, idempotency-preserving, adds no migration,
weakens no RLS rule, and root-causes the long-carried `document-upload-races`
flake family instead of hiding it with a test retry. Evidence: the failure was
reproduced locally twice before the fix; after the fix the race spec passed
3/3 in three consecutive local runs, backend typecheck passed, and file-scoped
eslint passed. The exact-head CI `unit-integration` lane then passed.
