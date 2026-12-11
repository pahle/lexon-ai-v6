# F20 — Production Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Lexon's hardened single-VPS production & staging Docker Compose topology, production Caddy ingress, fail-closed Docker secrets loader, encrypted `pgBackRest` + `rclone` backups with automated Spike S5 restore drill and `ops.deletion_ledger` replay, digest-pinned OpenTelemetry Collector with `LEX-ARC-001 §7.1` operational metrics, digest-pinned Sentry Relay with `POST /api/telemetry/sentry-tunnel`, and operator runbooks.

**Architecture:** Additive production artifacts under `infra/` and `docs/operations/` plus focused backend/frontend telemetry and config-secret modules (`backend/src/config/`, `backend/src/infrastructure/telemetry/`, `backend/src/infrastructure/db/`, `shared/src/deletion-ledger.ts`, `frontend/src/instrumentation.ts`), leaving existing `docker-compose.yml`, `infra/Caddyfile`, `root.module.ts`, database schemas, and UI completely intact for Track A parallel work.

**Tech Stack:** Docker Compose Specification, Caddy `2.11.9-alpine`, PostgreSQL `17.11-bookworm` + PGDG `pgbackrest=2.60.1-1.pgdg12+1`, Valkey `9.0.7`, SeaweedFS `4.51`, `rclone/rclone:1.76.0`, `otel/opentelemetry-collector-contrib:0.166.0`, `ghcr.io/getsentry/relay:26.11.0`, NestJS 12 ESM, Next.js 16, Zod 4.6.7, Vitest 5.0.5.

**Spec:** `docs/superpowers/specs/2026-12-12-f20-production-ops-design.md` — settlements S1–S10 are normative.

## Global Constraints

- **Track B isolation:** zero UI/CSS/DOM changes, zero prototype edits, zero visual baseline changes, zero database schema migrations. Never touch `/Users/pahle/Developer/Work/lexon-ai-v6` or Track A branches. Never call `add_workspace_directory`.
- **Docker isolation:** every local/CI Compose or container test uses `COMPOSE_PROJECT_NAME=lexon-f20-*` and non-colliding loopback ports (`127.0.0.1:0:...` or `13000+`), with guaranteed `finally` teardown of containers, networks, and volumes.
- **Zero K1/K2 leakage:** enforced at two independent layers (application scrubbing + OTel Collector OTTL allowlist / Sentry Relay Rust PII scrubber) and proven against live containers.
- **Supply chain & pinning:** every image pinned by exact tag and `@sha256` digest in `config/container-images.env`; zero new `pnpm-lock.yaml` external packages (only promoting already-locked OTel metrics packages to direct deps); `osv-scanner.toml` retains zero allowlist entries.
- **ESLint boundaries:** `backend/src/infrastructure/*` never imports `backend/src/modules/*`; `frontend/*` never imports `node:*` builtins or `server-only`; telemetry/provider env vars are read only inside `backend/src/config/`.
- **TDD & commit discipline:** RED-first failing test before every production code change; run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, and touched test suites before every push; task PRs target `f20-production-ops` and self-merge only when all required CI checks are green.
- **STOP-gate notifications:** only the Track B orchestrator calls `~/.config/devin/hooks/notify-brief.sh` prefixed with `[TRACK-B F20]` at STOP (a), STOP (b), STOP (c), or a blocking escalation. Subagents must never call `notify-brief.sh`.

## Review Focus

Five high-risk failure modes implied by the spec that must be pinned by explicit tests in their owning tasks:

1. **Both `KEY` and `KEY_FILE` set simultaneously, or `KEY_FILE` pointing to a trailing-newline/whitespace-only/directory path:** must fail closed with `RuntimeConfigurationError([KEY])` and never leak file path errors or secret bytes into thrown errors or logs (pinned in Task 2).
2. **Oversized or slow-loris chunked POST to `/api/telemetry/sentry-tunnel` (>256 KiB) with `Content-Type: application/x-sentry-envelope` or missing `Content-Length`:** must abort mid-stream at byte `262145` with `413` without buffering unbounded memory, and must never forward browser `Cookie` or `Authorization` headers to Relay (pinned in Task 6).
3. **Host/path confusion on DSN validation in `/api/telemetry/sentry-tunnel` (e.g. `https://key@allowed-host/123/../456`, userinfo mismatch, uppercase host, or `https://allowed-host.evil.com/123`):** must reject with `400`/`403` and construct the Relay URL exclusively from `config.telemetry.sentryRelayUrl` + numeric `matched.projectId` (pinned in Task 6).
4. **Partial or malformed JSONL input to `deletion-ledger-command.js replay` (invalid UUID on line 2, unknown K1 key, or transient S3 delete failure):** must reject the entire file before mutating DB/S3 on parse error and exit non-zero if any S3 or DB deletion fails verification (pinned in Task 4).
5. **OTel Collector receiving K1 canaries hidden inside span events (`exception.message` / `exception.stacktrace`), `span.status.message`, or resource attributes:** OTTL `transform/k3_allowlist` must strip span events, clear `span.status.message`, and restrict `resource.attributes` + `span.attributes` + `datapoint.attributes` so zero canary bytes survive (pinned in Task 5).

---

## File Structure

- **Pins & supply chain (Task 1):**
  - Modify: `config/container-images.env`, `scripts/container-images.mjs`, `scripts/container-images.d.mts`, `scripts/compose-environment.mjs`, `renovate.json`, `scripts/test/supply-chain.spec.mjs`, `scripts/test/container-topology.spec.mjs`, `scripts/test/no-raw-env.spec.mjs`, `backend/package.json`, `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`
- **Secrets, Production Caddy & Compose Topology (Task 2):**
  - Create: `backend/src/config/secret-env.ts`, `backend/test/unit/secret-env.spec.ts`, `infra/Caddyfile.prod`, `infra/compose.prod.yml`, `infra/compose.staging.yml`, `infra/backup/provision-secrets.sh`, `scripts/test/prod-compose-policy.spec.mjs`, `scripts/test/prod-network-isolation.spec.mjs`
  - Modify: `backend/src/config/runtime-config.ts`, `backend/src/infrastructure/db/setup-command.ts`, `backend/src/infrastructure/storage/setup-command.ts`, `docker-compose.yml` (additive `no-new-privileges` on `x-runtime` only)
- **Backup Toolchain & Scripts (Task 3):**
  - Modify: `infra/postgres/Dockerfile`
  - Create: `infra/backup/postgresql.prod.conf`, `infra/backup/pgbackrest.conf.tmpl`, `infra/backup/pgbackrest-backup.sh`, `infra/backup/rclone.conf.tmpl`, `infra/backup/rclone-sync.sh`, `infra/backup/restore.sh`, `infra/backup/backup-egress.Caddyfile`, `scripts/test/backup-config.spec.mjs`
- **Deletion Ledger CLI & Spike S5 Restore Drill (Task 4):**
  - Create: `shared/src/deletion-ledger.ts`, `backend/src/infrastructure/db/deletion-ledger-replay.ts`, `backend/src/infrastructure/db/deletion-ledger-command.ts`, `backend/test/unit/deletion-ledger-replay.spec.ts`, `backend/test/integration/restore-drill-s5.spec.ts`, `infra/backup/restore-drill.sh`
  - Modify: `shared/src/index.ts`, `backend/src/infrastructure/db/index.ts`
- **OTel Collector & Operational Metrics (Task 5):**
  - Create: `infra/otel-collector/config.yaml`, `backend/src/config/telemetry-config.ts`, `backend/src/infrastructure/telemetry/runtime-telemetry.ts`, `backend/src/infrastructure/telemetry/operational-metrics.ts`, `backend/src/infrastructure/telemetry/valkey-memory-sampler.ts`, `backend/test/unit/operational-metrics.spec.ts`, `backend/test/integration/otel-collector-scrubbing.spec.ts`, `frontend/src/instrumentation.ts`, `frontend/test/instrumentation.spec.ts`
  - Modify: `backend/src/config/runtime-config.ts`, `backend/src/infrastructure/telemetry/index.ts`, `backend/src/infrastructure/telemetry/ai-telemetry.ts`, `backend/src/infrastructure/queue/queue-consumer.ts`, `backend/src/infrastructure/queue/stream-hub.ts`, `backend/src/modules/platform/outbox-dispatcher.ts`, `backend/src/infrastructure/db/outbox.repository.ts`, `backend/src/modules/documents/document-metrics.ts`, `backend/src/bootstrap/runtime-lifecycle.ts`, `backend/src/entrypoints/{api,ai-worker,document-worker,dispatcher}/main.ts`
- **Sentry Relay, Tunnel & K3 Clients (Task 6):**
  - Create: `infra/sentry-relay/config.yml`, `infra/sentry-relay/pii-policy.json`, `backend/src/infrastructure/telemetry/sentry-tunnel.service.ts`, `backend/src/infrastructure/telemetry/sentry-tunnel.middleware.ts`, `backend/src/infrastructure/telemetry/sentry-client.ts`, `backend/test/integration/sentry-tunnel.spec.ts`, `backend/test/integration/sentry-relay-scrubbing.spec.ts`, `frontend/src/lib/sentry-client.ts`, `frontend/test/sentry-client.spec.ts`
  - Modify: `backend/src/infrastructure/telemetry/telemetry.module.ts`, `backend/src/infrastructure/telemetry/index.ts`, `backend/src/infrastructure/telemetry/logging.ts`, `backend/src/entrypoints/{api,ai-worker,document-worker,dispatcher}/main.ts`
- **Runbooks & Acceptance Evidence (Task 7):**
  - Create: `docs/operations/deploy-and-secrets.md`, `docs/operations/host-hardening.md`, `docs/operations/backup-and-restore.md`, `docs/operations/observability.md`, `scripts/test/f20-runbooks.spec.mjs`
  - Modify: `docs/references/F20-acceptance.md`

---

## Tasks

### Task 1: Image & Stack Pins + Supply-Chain Guard Alignment

**Files:**

- Modify: `config/container-images.env`, `scripts/container-images.mjs`, `scripts/container-images.d.mts`, `scripts/compose-environment.mjs`, `renovate.json`, `scripts/test/supply-chain.spec.mjs`, `scripts/test/container-topology.spec.mjs`, `scripts/test/no-raw-env.spec.mjs`, `backend/package.json`, `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`

**Interfaces:**

- Produces: `readContainerImages(path)` returning frozen 12-image map (`node`, `debian`, `postgres`, `valkey`, `seaweedfs`, `mailpit`, `caddy`, `k6`, `clamav`, `otelCollector`, `sentryRelay`, `rclone`); direct backend deps `@opentelemetry/exporter-metrics-otlp-http@0.223.2` and `@opentelemetry/sdk-metrics@2.12.1`; `LEX-TS-001` v1.17 pin table + §10 license rows.

- [ ] **Step 1: Write/update failing assertions in `scripts/test/supply-chain.spec.mjs` and `scripts/test/container-topology.spec.mjs`**
      Assert `config/container-images.env` has 12 digest-pinned entries (`[A-Z0-9_]+_IMAGE=`) matching Renovate's custom regex manager, and `readContainerImages` returns `otelCollector`, `sentryRelay`, and `rclone`. Add `SENTRY_RELAY_URL`, `SENTRY_DSN`, `SENTRY_TUNNEL_ALLOWED_DSNS` to `scripts/test/no-raw-env.spec.mjs`.
- [ ] **Step 2: Run tests to confirm RED**
      Run: `node --test scripts/test/supply-chain.spec.mjs scripts/test/container-topology.spec.mjs scripts/test/no-raw-env.spec.mjs`
      Expected: FAIL on expected image count (`9` vs `12`) and regex mismatch.
- [ ] **Step 3: Apply pins and update loaders, Renovate regex, `backend/package.json`, and `LEX-TS-001` v1.17**
      Add the exact verified digests from Spec §2.1 & S9 to `config/container-images.env`, update `scripts/container-images.{mjs,d.mts}`, `scripts/compose-environment.mjs`, and `renovate.json` (`[A-Z0-9_]+_IMAGE=`), promote `@opentelemetry/exporter-metrics-otlp-http@0.223.2` and `@opentelemetry/sdk-metrics@2.12.1` in `backend/package.json` (run `pnpm install --frozen-lockfile` or verify zero lockfile diff / zero new advisories), and add `LEX-TS-001` v1.17 pin table, §10 license notes, and §11 change history row.
- [ ] **Step 4: Verify GREEN**
      Run: `node --test scripts/test/supply-chain.spec.mjs scripts/test/container-topology.spec.mjs scripts/test/no-raw-env.spec.mjs && pnpm format:check`
      Expected: PASS (0 failures).
- [ ] **Step 5: Commit & open PR against `f20-production-ops`**

---

### Task 2: Fail-Closed Docker Secrets (`*_FILE`), Production Caddy & Production/Staging Compose

**Files:**

- Create: `backend/src/config/secret-env.ts`, `backend/test/unit/secret-env.spec.ts`, `infra/Caddyfile.prod`, `infra/compose.prod.yml`, `infra/compose.staging.yml`, `infra/backup/provision-secrets.sh`, `scripts/test/prod-compose-policy.spec.mjs`, `scripts/test/prod-network-isolation.spec.mjs`
- Modify: `backend/src/config/runtime-config.ts`, `backend/src/infrastructure/db/setup-command.ts`, `backend/src/infrastructure/storage/setup-command.ts`, `docker-compose.yml`

**Interfaces:**

- Consumes: Task 1's 12-entry `config/container-images.env` & `readContainerImages`.
- Produces: `resolveSecretEnv(env: Record<string, string | undefined>): Record<string, string | undefined>` in `backend/src/config/secret-env.ts`; validated `infra/Caddyfile.prod`, `infra/compose.prod.yml`, `infra/compose.staging.yml`.

- [ ] **Step 1: Write failing unit tests in `backend/test/unit/secret-env.spec.ts`**
      Cover: (a) `KEY_FILE` reads regular file and strips trailing `\r?\n` only; (b) `KEY` without `KEY_FILE` passes through unchanged; (c) **Review Focus #1:** both `KEY` and `KEY_FILE` set throws `RuntimeConfigurationError([KEY])`; (d) relative path, missing file, directory path, empty file, whitespace-only file each throw `RuntimeConfigurationError([KEY])` with **zero** secret bytes or path details in `error.message`; (e) `loadRuntimeConfig('api', ...)` succeeds with secrets loaded exclusively via `*_FILE`.
- [ ] **Step 2: Write failing static policy test (`scripts/test/prod-compose-policy.spec.mjs`) and live network/Caddy test (`scripts/test/prod-network-isolation.spec.mjs`)**
      Static policy asserts all Spec S2 invariants on rendered `infra/compose.prod.yml` and `infra/compose.prod.yml + infra/compose.staging.yml` (`docker compose config --format json`). Live test spins up isolated `COMPOSE_PROJECT_NAME=lexon-f20-netiso-<pid>` on ephemeral loopback ports (strict `finally` teardown) asserting: `caddy validate` clean; `/api/*` unbuffered SSE streaming + security headers; `/` → frontend; `LEXON_S3_HOST` proxies only `seaweedfs:8333` with strict `LEXON_APP_HOST` CORS (master/filer/admin unreachable); `LEXON_ADDIN_HOST` serves static files with headers; `edge` container cannot reach `postgres`, `valkey`, `seaweedfs`, or `1.1.1.1:443`; `sandbox` / `core`+`sandbox` containers cannot reach `1.1.1.1:443`; Caddy refuses external access to `otel-collector` and `sentry-relay`.
- [ ] **Step 3: Run tests to verify RED**
      Run: `pnpm --filter @lexon/backend exec vitest run test/unit/secret-env.spec.ts && node --test scripts/test/prod-compose-policy.spec.mjs`
      Expected: FAIL (missing module/files).
- [ ] **Step 4: Implement `resolveSecretEnv`, wire into config/setup loaders, author `infra/Caddyfile.prod`, `infra/compose.prod.yml`, `infra/compose.staging.yml`, `infra/backup/provision-secrets.sh`, and add `security_opt: [no-new-privileges:true]` to `x-runtime` in `docker-compose.yml`**
      Verify exact non-root UIDs of `postgres`, `valkey`, `seaweedfs`, `clamav` before locking volume/tmpfs ownership in `infra/compose.prod.yml`.
- [ ] **Step 5: Verify GREEN**
      Run: `pnpm --filter @lexon/backend exec vitest run test/unit/secret-env.spec.ts && node --test scripts/test/container-topology.spec.mjs scripts/test/prod-compose-policy.spec.mjs scripts/test/prod-network-isolation.spec.mjs`
      Expected: PASS.
- [ ] **Step 6: Commit & open PR against `f20-production-ops`**

---

### Task 3: `pgBackRest` + `rclone sync` Backup Infrastructure

**Files:**

- Modify: `infra/postgres/Dockerfile`
- Create: `infra/backup/postgresql.prod.conf`, `infra/backup/pgbackrest.conf.tmpl`, `infra/backup/pgbackrest-backup.sh`, `infra/backup/rclone.conf.tmpl`, `infra/backup/rclone-sync.sh`, `infra/backup/restore.sh`, `infra/backup/backup-egress.Caddyfile`, `scripts/test/backup-config.spec.mjs`

**Interfaces:**

- Consumes: Task 1's `RCLONE_IMAGE` & `POSTGRES_IMAGE`; Task 2's `infra/compose.prod.yml` `backup-egress` and `/run/secrets/*` layout.
- Produces: `infra/postgres/` image shipping pinned `pgbackrest=2.60.1-1.pgdg12+1`; production backup/restore templates & scripts configured for AES-256-CBC / NaCl `crypt`, W = 35d, RPO ≤ 15m (PG) and RPO ≤ 1h (S3).

- [ ] **Step 1: Write failing static & image-build test (`scripts/test/backup-config.spec.mjs`)**
      Assert: `infra/postgres/Dockerfile` pins `pgbackrest=2.60.1-1.pgdg12+1` and preserves `indonesian.stop` / `lexon_legal.syn`; `postgresql.prod.conf` sets `archive_mode = on`, `archive_timeout = 900`, `wal_level = replica`, `shared_buffers = 1GB`; `pgbackrest.conf.tmpl` sets `repo1-cipher-type=aes-256-cbc`, `repo1-retention-full-type=time`, `repo1-retention-full=35`, `repo1-type=s3`; `rclone.conf.tmpl` uses `type = crypt` with `filename_encryption = standard`; `backup-egress.Caddyfile` validates with `caddy validate` and forwards exclusively to `{$BACKUP_S3_UPSTREAM}`; no plaintext secrets in any file.
- [ ] **Step 2: Run test to verify RED**
      Run: `node --test scripts/test/backup-config.spec.mjs`
      Expected: FAIL.
- [ ] **Step 3: Update `infra/postgres/Dockerfile` and author `infra/backup/*` files**
      Pin `pgbackrest=2.60.1-1.pgdg12+1` in `infra/postgres/Dockerfile` using `--no-install-recommends` and clean apt lists. Build `infra/postgres/` locally and confirm `pgbackrest version` prints `pgBackRest 2.60.1` and `indonesian.stop` + `lexon_legal.syn` remain intact.
- [ ] **Step 4: Verify GREEN**
      Run: `node --test scripts/test/backup-config.spec.mjs scripts/test/prod-compose-policy.spec.mjs`
      Expected: PASS.
- [ ] **Step 5: Commit & open PR against `f20-production-ops`**

---

### Task 4: Deletion-Ledger Export/Replay CLI & Executable Spike S5 Restore Drill

**Files:**

- Create: `shared/src/deletion-ledger.ts`, `backend/src/infrastructure/db/deletion-ledger-replay.ts`, `backend/src/infrastructure/db/deletion-ledger-command.ts`, `backend/test/unit/deletion-ledger-replay.spec.ts`, `backend/test/integration/restore-drill-s5.spec.ts`, `infra/backup/restore-drill.sh`
- Modify: `shared/src/index.ts`, `backend/src/infrastructure/db/index.ts`

**Interfaces:**

- Consumes: Task 2's `resolveSecretEnv`; Task 3's `infra/postgres` image (`pgbackrest=2.60.1`), `rclone/rclone:1.76.0`, and backup configs; existing `ops.deletion_ledger` & `ops.document_deletion_object_keys` (`0074_library.sql`); existing `EncryptedObjectStorage` & `createOrganizationKeyProvider`.
- Produces: `DeletionLedgerExportEntrySchema` / `DeletionLedgerExportEntry` (`@lexon/contracts`); `exportDeletionLedger(options)` and `replayDeletionLedger(options)` (`backend/src/infrastructure/db/index.ts`); CLI `backend/dist/infrastructure/db/deletion-ledger-command.js {export|replay}`; repeatable Spike S5 drill proving RTO.

- [ ] **Step 1: Write failing unit tests in `backend/test/unit/deletion-ledger-replay.spec.ts`**
      Cover: (a) `DeletionLedgerExportEntrySchema` accepts valid K3 entry and rejects unknown/K1 fields (`content`, `displayName`, `prompt`, `email`); (b) **Review Focus #4:** malformed JSONL on line 2 aborts before any DB/S3 call; (c) S3 `NoSuchKey`/`404` treated as idempotent success while real S3 `500` fails closed non-zero; (d) replay unions DB-derived `ops.document_deletion_object_keys` with exported `objectKeys`, deletes S3 keys + `app.documents` + `app.document_deletion_work`, upserts `ops.deletion_ledger` `ON CONFLICT DO NOTHING`, and verifies post-replay absence; (e) second replay is a 0-mutation idempotent no-op.
- [ ] **Step 2: Write failing integration test (`backend/test/integration/restore-drill-s5.spec.ts`)**
      Implement the full isolated Spike S5 restore drill per Spec S5 (isolated Docker network, ephemeral `infra/postgres` + primary SeaweedFS + off-site SeaweedFS, 2 orgs, >128 KiB multi-segment per-org AES-256-GCM encrypted object, real `pgBackRest` AES-256-CBC backup + WAL switch + real `rclone` `crypt` `sync`, post-backup `ops.document_mark_deleted` + JSONL export, primary volume destruction, fresh restore from off-site backup, double idempotent replay CLI, asserting: surviving rows + forced RLS + cross-tenant 0 rows + no-context 0 rows + full & mid-segment `Range` decryption + deleted document/versions/chunks/S3 absent + measured RTO < 8h).
- [ ] **Step 3: Run unit test to verify RED**
      Run: `pnpm --filter @lexon/backend exec vitest run test/unit/deletion-ledger-replay.spec.ts`
      Expected: FAIL (missing modules).
- [ ] **Step 4: Implement `shared/src/deletion-ledger.ts`, `deletion-ledger-replay.ts`, `deletion-ledger-command.ts`, and `infra/backup/restore-drill.sh`**
- [ ] **Step 5: Verify GREEN (unit + full live Spike S5 restore drill) and record measured RTO**
      Run: `pnpm --filter @lexon/contracts build && pnpm --filter @lexon/backend build && pnpm --filter @lexon/backend exec vitest run test/unit/deletion-ledger-replay.spec.ts test/integration/restore-drill-s5.spec.ts`
      Expected: PASS with measured RTO logged.
- [ ] **Step 6: Commit & open PR against `f20-production-ops`**

---

### Task 5: OpenTelemetry Collector & `LEX-ARC-001 §7.1` Operational Metrics

**Files:**

- Create: `infra/otel-collector/config.yaml`, `backend/src/config/telemetry-config.ts`, `backend/src/infrastructure/telemetry/runtime-telemetry.ts`, `backend/src/infrastructure/telemetry/operational-metrics.ts`, `backend/src/infrastructure/telemetry/valkey-memory-sampler.ts`, `backend/test/unit/operational-metrics.spec.ts`, `backend/test/integration/otel-collector-scrubbing.spec.ts`, `frontend/src/instrumentation.ts`, `frontend/test/instrumentation.spec.ts`
- Modify: `backend/src/config/runtime-config.ts`, `backend/src/infrastructure/telemetry/index.ts`, `backend/src/infrastructure/telemetry/ai-telemetry.ts`, `backend/src/infrastructure/queue/queue-consumer.ts`, `backend/src/infrastructure/queue/stream-hub.ts`, `backend/src/modules/platform/outbox-dispatcher.ts`, `backend/src/infrastructure/db/outbox.repository.ts`, `backend/src/modules/documents/document-metrics.ts`, `backend/src/bootstrap/runtime-lifecycle.ts`, `backend/src/entrypoints/{api,ai-worker,document-worker,dispatcher}/main.ts`

**Interfaces:**

- Consumes: Task 1's `OTEL_COLLECTOR_IMAGE` and direct `@opentelemetry/{exporter-metrics-otlp-http,sdk-metrics}`; Task 2's `resolveSecretEnv`.
- Produces: `readTelemetryConfig(env)` (`backend/src/config/telemetry-config.ts`); `startRuntimeTelemetry(options)` + `OperationalMetrics` + `ValkeyMemorySampler` (`backend/src/infrastructure/telemetry/index.ts`); `infra/otel-collector/config.yaml`; `frontend/src/instrumentation.ts` (`register`, `onRequestError`).

- [ ] **Step 1: Write failing unit tests (`backend/test/unit/operational-metrics.spec.ts`, `frontend/test/instrumentation.spec.ts`)**
      Cover: every `LEX-ARC-001 §7.1` instrument (`lexon.queue.latency_ms`, `lexon.document.stage.duration_ms`, `lexon.document.failure_total`, `lexon.valkey.prefix_memory_bytes`, `lexon.valkey.memory_utilization_ratio`, `lexon.valkey.memory_alarm` firing at `>= 0.70` and `0` below `0.70`, `lexon.sse.active_connections`, `lexon.outbox.oldest_pending_age_ms`) emits K3-only attributes; `ValkeyMemorySampler` bounds `SCAN` keys and degrades safely on Valkey errors; `frontend/src/instrumentation.ts` is a zero-network no-op when env unset and emits K3-only OTLP payload when configured.
- [ ] **Step 2: Write failing live OTel Collector negative test (`backend/test/integration/otel-collector-scrubbing.spec.ts`)**
      Spin up real `otel/opentelemetry-collector-contrib:0.166.0` with `infra/otel-collector/config.yaml` pointing to an in-test HTTP OTLP capture sink. **Review Focus #5:** send synthetic spans & metrics carrying K1/K2 canaries in span attributes (`prompt`, `document.content`, `authorization`, `cookie`, `email`, `db.statement`), resource attributes, span events (`exception.message`, `exception.stacktrace`), and `span.status.message`. Assert allowlisted K3 attributes arrive and **0** forbidden keys or canary bytes appear anywhere in exported payloads.
- [ ] **Step 3: Run unit test to verify RED**
      Run: `pnpm --filter @lexon/backend exec vitest run test/unit/operational-metrics.spec.ts && pnpm --filter @lexon/frontend exec vitest run test/instrumentation.spec.ts`
      Expected: FAIL.
- [ ] **Step 4: Implement `infra/otel-collector/config.yaml`, `telemetry-config.ts`, `runtime-telemetry.ts`, `operational-metrics.ts`, `valkey-memory-sampler.ts`, wire metrics into all 4 entrypoints + `QueueConsumer` + `StreamHub` + `OutboxDispatcher` + `DocumentMetrics`, and implement `frontend/src/instrumentation.ts`**
- [ ] **Step 5: Verify GREEN (unit + live OTel Collector scrubbing negative test + boundary & lint checks)**
      Run: `pnpm --filter @lexon/backend exec vitest run test/unit/operational-metrics.spec.ts test/integration/otel-collector-scrubbing.spec.ts && pnpm --filter @lexon/frontend exec vitest run test/instrumentation.spec.ts && pnpm lint`
      Expected: PASS.
- [ ] **Step 6: Commit & open PR against `f20-production-ops`**

---

### Task 6: Sentry Relay, `POST /api/telemetry/sentry-tunnel` & K3 Sentry Clients

**Files:**

- Create: `infra/sentry-relay/config.yml`, `infra/sentry-relay/pii-policy.json`, `backend/src/infrastructure/telemetry/sentry-tunnel.service.ts`, `backend/src/infrastructure/telemetry/sentry-tunnel.middleware.ts`, `backend/src/infrastructure/telemetry/sentry-client.ts`, `backend/test/integration/sentry-tunnel.spec.ts`, `backend/test/integration/sentry-relay-scrubbing.spec.ts`, `frontend/src/lib/sentry-client.ts`, `frontend/test/sentry-client.spec.ts`
- Modify: `backend/src/infrastructure/telemetry/telemetry.module.ts`, `backend/src/infrastructure/telemetry/index.ts`, `backend/src/infrastructure/telemetry/logging.ts`, `backend/src/entrypoints/{api,ai-worker,document-worker,dispatcher}/main.ts`

**Interfaces:**

- Consumes: Task 1's `SENTRY_RELAY_IMAGE`; Task 5's `readTelemetryConfig` (`SENTRY_RELAY_URL`, `SENTRY_TUNNEL_ALLOWED_DSNS`, `SENTRY_TUNNEL_MAX_BODY_BYTES`, `SENTRY_TUNNEL_TIMEOUT_MS`, `SENTRY_DSN`); `RUNTIME_CONFIG` (`@Global()`).
- Produces: `POST /api/telemetry/sentry-tunnel` mounted inside `TelemetryModule.forRuntime('api')` via `NestModule.configure` (zero edits to `root.module.ts` or unrelated domain modules); `createSentryClient` (backend & frontend K3-scrubbed `beforeSend` envelope clients); `infra/sentry-relay/{config.yml,pii-policy.json}`.

- [ ] **Step 1: Write failing integration tests (`backend/test/integration/sentry-tunnel.spec.ts`, `backend/test/integration/sentry-relay-scrubbing.spec.ts`) and frontend unit test (`frontend/test/sentry-client.spec.ts`)**
      Tunnel spec covers: unconfigured/down Relay (`503`), cross-site `Origin`/`sec-fetch-site` (`403`), invalid `Content-Type` (`400`), missing/malformed DSN header (`400`), **Review Focus #3** (foreign DSN, subdomain spoof, path-traversal projectId, userinfo mismatch → `400`/`403`, upstream URL strictly derived from `SENTRY_RELAY_URL` + numeric `projectId`), **Review Focus #2** (chunked >256 KiB payload without `Content-Length` → `413` mid-stream, browser `Cookie`/`Authorization` stripped before forwarding), Valkey rate limit (`429`), valid allowlisted envelope (`200`/`202`), and zero K1 strings in captured pino logs.
      Relay scrubbing spec spins up real `ghcr.io/getsentry/relay:26.11.0` in `managed` mode backed by an in-test mock Sentry upstream serving `infra/sentry-relay/pii-policy.json` on `/api/0/relays/register/...` and `/api/0/relays/projectconfigs/`, sends an envelope carrying synthetic K1/K2 canaries (`prompt`, `documentText`, `authorization: Bearer ...`, `cookie`, `email`), and asserts **0** canary bytes survive into the upstream capture sink.
- [ ] **Step 2: Run tests to verify RED**
      Run: `pnpm --filter @lexon/backend exec vitest run test/integration/sentry-tunnel.spec.ts && pnpm --filter @lexon/frontend exec vitest run test/sentry-client.spec.ts`
      Expected: FAIL.
- [ ] **Step 3: Implement `infra/sentry-relay/{config.yml,pii-policy.json}`, `sentry-tunnel.service.ts`, `sentry-tunnel.middleware.ts`, `sentry-client.ts` (backend + frontend), mount in `TelemetryModule.forRuntime('api')`, add K3 log events (`sentry_tunnel_forwarded`, `sentry_tunnel_rejected`) in `logging.ts`, and wire backend entrypoints**
- [ ] **Step 4: Verify GREEN (tunnel tests + live Sentry Relay scrubbing test + frontend unit test + lint/boundaries)**
      Run: `pnpm --filter @lexon/backend exec vitest run test/integration/sentry-tunnel.spec.ts test/integration/sentry-relay-scrubbing.spec.ts && pnpm --filter @lexon/frontend exec vitest run test/sentry-client.spec.ts && pnpm lint`
      Expected: PASS.
- [ ] **Step 5: Commit & open PR against `f20-production-ops`**

---

### Task 7: Operator Runbooks (`docs/operations/`), Acceptance Ledger & Final CI Gate

**Files:**

- Create: `docs/operations/deploy-and-secrets.md`, `docs/operations/host-hardening.md`, `docs/operations/backup-and-restore.md`, `docs/operations/observability.md`, `scripts/test/f20-runbooks.spec.mjs`
- Modify: `docs/references/F20-acceptance.md`

**Interfaces:**

- Consumes: All file paths, scripts, Compose files, env vars, and measured RTO evidence from Tasks 1–6.
- Produces: Complete path-verified operator runbooks, automated consistency test, populated `docs/references/F20-acceptance.md`, and STOP (b) / STOP (c) readiness.

- [ ] **Step 1: Write failing runbook consistency test (`scripts/test/f20-runbooks.spec.mjs`)**
      Assert all four runbook files exist, every backticked repository file path (`infra/...`, `config/...`, `backend/...`, `docs/...`) exists on disk, and every referenced secret/env var matches `infra/compose.prod.yml` and `backend/src/config/`.
- [ ] **Step 2: Run test to verify RED**
      Run: `node --test scripts/test/f20-runbooks.spec.mjs`
      Expected: FAIL.
- [ ] **Step 3: Author all four runbooks in `docs/operations/` and record complete STOP (b) evidence + measured Spike S5 RTO in `docs/references/F20-acceptance.md`**
- [ ] **Step 4: Verify GREEN and run full verification gate**
      Run: `node --test scripts/test/*.spec.mjs && pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`
      Expected: PASS.
- [ ] **Step 5: Commit, merge PR into `f20-production-ops` once CI is green, verify full integration matrix (`unit-integration`, `compose-e2e`, `merge-e2e`, `osv-scanner`, `sbom`), and deliver STOP (b) / STOP (c) reports**

---

## Dependency Order

1 → 2 → 3 → 4 (infrastructure, Compose/Caddy, backups, and Spike S5 restore drill spine); 5 and 6 depend on 1 + 2 (and 6 depends on 5's `telemetry-config.ts`, so 5 → 6 can run in parallel with 3 → 4!); 7 runs last once all paths and proof measurements are final.
