# F20 — Production Operations

| Field             | Value                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Depends on**    | F0 (foundation, Compose, container networks), F4 (loopback `infra/Caddyfile` & SSE), F7 / F7.1 / F7.2 (encrypted S3 storage, ClamAV, LibreOffice sandbox, `ops.deletion_ledger`)                                                                                       |
| **Architecture**  | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §2.1–2.2 (runtimes, networks, Sentry tunnel), §3.5 (origin & routing), §4.1 (unbuffered SSE), §5.1–5.6 (topology, sandbox hardening, resource budgets, Valkey, backups/recovery, key hygiene), §6.1–6.3, §7.1, §10 (S5) |
| **Stack**         | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) §7 (Caddy, Docker Compose, Docker secrets, pgBackRest, rclone, Sentry Relay, OpenTelemetry Collector — all exact tag + `@sha256` digest pinned), §9 P6 (Spike S5)                                                  |
| **Design system** | None — **no UI changes and no visual baseline changes**                                                                                                                                                                                                                |
| **Schema**        | **No database schema migrations** (operates on existing schemas including `ops.deletion_ledger` from F7.2)                                                                                                                                                             |

## Goal

Move Lexon from a local development/E2E Compose stack to a hardened, observable, recoverable
production deployment topology on a Linux VPS — without weakening any tenant, sandbox, or K1
confidentiality boundary. F20 delivers the production Caddy ingress configuration (TLS, security
headers, unbuffered SSE, isolated S3 data-plane host, and static host ready for the Word add-in),
the production and staging Docker Compose topologies with Docker secrets and `LEX-ARC-001 §5.3`
resource limits, end-to-end container and sandbox hardening verification, encrypted PostgreSQL
(`pgBackRest`) and object-storage (`rclone sync`) backups with a repeatable **automated restore
drill** that replays `ops.deletion_ledger` (closing the remaining restore-drill half of **Spike
S5**), and the internal **OpenTelemetry Collector** and **Sentry Relay** (plus the Backend API
`POST /api/telemetry/sentry-tunnel` endpoint) as the sole, second-layer-scrubbed egress path for
telemetry and error monitoring.

## Users and permissions

Everything from F0–F9 applies unchanged. Operational boundaries introduced or enforced by F20:

| Actor / Runtime                              | Can                                                                                                                                                                                                          | Cannot                                                                                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Platform operator (VPS / CLI)**            | Deploy production/staging Compose stacks, provision `0400` Docker secret files, run backup/export commands, execute the restore drill and deletion-ledger replay before reopening traffic                    | Commit plaintext secrets to the repository, bypass deletion-ledger replay during documented recovery, or expose internal database/Valkey/SeaweedFS admin endpoints on public IPs |
| **Web browser client**                       | Reach the primary app host over HTTPS (`/` → Frontend, `/api/*` → Backend API with SSE), upload presigned objects to the S3 data-plane host under strict CORS, and post browser error envelopes to `POST /api/telemetry/sentry-tunnel` | Reach OTel Collector, Sentry Relay, PostgreSQL, Valkey, SeaweedFS master/filer/admin, `clamd`, or LibreOffice Sandbox directly; use the Sentry tunnel to proxy arbitrary URLs/DSNs |
| **Frontend container (Next.js)**             | Serve SSR/static assets on `edge`, call Backend API on `edge`, and emit K3-only server telemetry to OTel Collector / Sentry Relay on `edge`                                                                  | Connect to `core` (PostgreSQL, Valkey, SeaweedFS) or `sandbox`, initiate internet egress, or read any server secret (`KEK`, DB passwords, `AUTH_SECRET`, model API keys)       |
| **Document Worker (`document-worker`)**      | Process documents on `core` + `sandbox` and emit K3-only telemetry/errors to OTel Collector / Sentry Relay on `core`                                                                                         | Initiate any outbound internet egress (no `egress` network) or leak K1 document/OCR text into telemetry or errors                                                              |
| **LibreOffice Sandbox & `clamd`**            | Serve conversion / AV scanning exclusively on internal `sandbox` network under non-root, read-only rootfs, `cap_drop: [ALL]`, `no-new-privileges`, and hard CPU/memory/PID bounds                            | Initiate outbound egress, reach `core` or `edge`, write outside bounded `tmpfs`/signature volume, or emit external telemetry                                                   |
| **OTel Collector & Sentry Relay**            | Receive telemetry/errors from `edge` and `core`, apply strict second-layer K1/K2 scrubbing / attribute allowlisting, and forward sanitized K3 data out via `egress`                                          | Accept inbound traffic through Caddy or forward any non-allowlisted K1 client content or K2 credential attributes                                                              |
| **External attacker / unauthenticated user** | Only reach Caddy `:80`/`:443` public routes                                                                                                                                                                  | Access internal ports, spoof `X-Forwarded-For` past `AUTH_TRUSTED_PROXIES`, exploit Sentry tunnel for SSRF/DoS, or access SeaweedFS master/filer/admin APIs                    |

## Decisions settled for this slice

1. **Zero UI and zero database migrations.**
   - F20 adds no pages, components, visual states, or Drizzle schema migrations. Existing
     `docker-compose.yml` and `infra/Caddyfile` remain intact for local dev and existing CI E2E
     lanes so nothing in active feature slices breaks.
   - Production topology lives in dedicated files (`infra/compose.prod.yml`,
     `infra/compose.staging.yml`, `infra/Caddyfile.prod`, `infra/otel-collector/`,
     `infra/sentry-relay/`, `infra/backup/`, `docs/operations/`).
2. **Production Caddy ingress (`infra/Caddyfile.prod`).**
   - Uses the already pinned `CADDY_IMAGE` (`caddy:2.11.9-alpine@sha256:...`), `admin off`,
     non-root user, read-only rootfs with persistent `/data` volume for ACME certificates in
     production (and automated validation/smoke testing with internal TLS / loopback test config in
     CI).
   - Serves three explicit hosts configured via environment variables:
     - **App host (`LEXON_APP_HOST`)**: routes `/api/*` straight to `api:3001` with SSE buffering
       disabled (`flush_interval -1`) and heartbeat-compatible read timeout; routes all other paths
       to `frontend:3000`; enforces security headers (`Strict-Transport-Security`,
       `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
       `Permissions-Policy`, framing policy compatible with same-origin PDF viewing).
     - **S3 data-plane host (`LEXON_S3_HOST`)**: proxies ONLY the SeaweedFS S3 data-plane port
       (`seaweedfs:8333`) with strict CORS limited to `LEXON_APP_HOST` and request-size bounds.
       SeaweedFS master (`9333`), filer (`8888`), volume, and administrative endpoints are **never**
       routed or published.
     - **Word add-in static host (`LEXON_ADDIN_HOST`)**: serves the static bundle mount point
       (`/srv/word-add-in`, ready for F19) with strict static security headers and zero backend
       secret exposure.
   - Aligns Caddy's static IP on `edge` with `AUTH_TRUSTED_PROXIES` so Backend API only trusts
     forwarding headers from Caddy.
3. **Production & staging Compose topologies + Docker secrets.**
   - `infra/compose.prod.yml` defines the complete production deployment matching `LEX-ARC-001 §5.3`
     (32 GB RAM / 8 vCPU target profile: PostgreSQL 4 GB/2 CPU, Valkey 1 GB / `maxmemory 768mb`
     `noeviction` AOF `everysec`, SeaweedFS 1 GB/0.5 CPU, Backend API 1.5 GB/1 CPU, Frontend
     0.75 GB/0.5 CPU, AI Worker 1 GB/1 CPU, Outbox Dispatcher 256 MB/0.25 CPU, Document Worker
     3 GB/2 CPU, LibreOffice Sandbox 2 GB/1 CPU, `clamd` 3 GB/1 CPU, Caddy + `freshclam` + OTel
     Collector + Sentry Relay ~1 GB total).
   - `infra/compose.staging.yml` provides the 16 GB staging override including
     `ConcurrentDatabaseReload no` on `clamd` (`LEX-ARC-001 §5.3`).
   - Production Compose **never** includes `mailpit`, `clamav-seed`, `AUTH_LOCAL_DEVELOPMENT=true`,
     or host-published ports for PostgreSQL, Valkey, SeaweedFS, Backend API, Frontend, OTel
     Collector, or Sentry Relay — **only Caddy binds public ports (`80`, `443`)**.
   - **Docker secrets (`*_FILE` support):** Backend config loading supports reading sensitive
     credentials (`DATABASE_*_URL` / passwords, `VALKEY_PASSWORD`, `AUTH_SECRET`,
     `AUTH_AUDIT_HMAC_SECRET`, `DOCUMENT_OBJECT_KEK`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
     `OPENROUTER_API_KEY`, `SMTP_URL`, backup repo encryption keys) from mounted Docker secret files
     (`/run/secrets/*`) with fail-closed validation on missing/empty secret files. No secret is
     mounted into `frontend`, `caddy`, `clamav`, or `libreoffice-sandbox`.
4. **Container & sandbox hardening across all runtimes.**
   - Enforce `security_opt: [no-new-privileges:true]`, `cap_drop: [ALL]`, non-root `user`, bounded
     `pids_limit`, explicit `mem_limit` / `cpus`, and `read_only: true` (with bounded `tmpfs` where
     needed) across all application and auxiliary containers in `infra/compose.prod.yml` (and
     propagate `no-new-privileges` into the shared runtime anchor).
   - Automated topology & network-isolation tests verify:
     - rendered production Compose config validates cleanly (`docker compose config`), has zero
       unpinned (`latest` or digest-less) images, zero forbidden dev services, zero secret mounts on
       `frontend`, and zero non-Caddy published ports;
     - runtime network isolation proves `frontend` has no route to `postgres`/`valkey`/`seaweedfs`
       or egress; `document-worker`, `libreoffice-sandbox`, and `clamav` have no outbound egress;
       and Caddy refuses direct access to OTel Collector and Sentry Relay.
5. **Backups, retention window W (35 days), deletion-ledger replay, and Spike S5 restore drill.**
   - **PostgreSQL (`pgBackRest`):** extend `infra/postgres/` (or dedicated pinned PostgreSQL backup
     image/sidecar — exact architecture settled in spec) with pinned `pgBackRest` supporting
     AES-256-CBC encrypted full/differential backups and continuous WAL archiving (`archive_mode=on`)
     to an S3-compatible off-site repository, retention window **W = 35 days**, RPO ≤ 15 minutes
     (`archive_timeout`).
   - **Object storage (`rclone sync`):** pinned digest-referenced `rclone` backup job/script syncing
     SeaweedFS encrypted objects to an off-site S3 bucket with client-side encryption, deletion
     propagation (`rclone sync`), retention window **W = 35 days**, RPO ≤ 1 hour schedule.
   - **Deletion ledger export & mandatory post-restore replay (`ops.deletion_ledger`):**
     - Build an operator CLI/script to export `ops.deletion_ledger` rows (K3 metadata only: resource
       id, org id, resource type, deleted_at, basis — zero K1 content) to separate off-site storage
       alongside audit exports.
     - Build an idempotent **post-restore deletion-ledger replay CLI** (run via the migrator/operator
       role before traffic reopens) that reads the exported ledger and enforces deletion of any
       still-present database rows and S3 objects (including versions/OCR artifacts) that were
       deleted after the backup point-in-time — guaranteeing deleted client data **never** resurrects
       after a restore (`LEX-ARC-001 §5.5, §6.3`).
   - **Executable automated restore drill (closing Spike S5):**
     - An automated, CI-runnable drill script/integration test spins up an ephemeral backup target
       (local S3/min-bucket or isolated SeaweedFS repo), seeds a tenant with database records and
       per-org AES-256-GCM encrypted S3 objects, runs a real `pgBackRest` backup + WAL archive +
       `rclone` object backup, performs a post-backup deletion recorded in `ops.deletion_ledger` and
       exports the ledger, destroys the primary Postgres + SeaweedFS data volumes, restores from
       backup into fresh containers, runs the mandatory deletion-ledger replay, and asserts:
       1. surviving tenant rows are intact and RLS policies remain enabled and forced;
       2. surviving encrypted S3 objects decrypt cleanly including partial **`Range` reads**;
       3. the post-backup deleted record and its S3 object(s) are **absent** after replay;
       4. end-to-end drill duration is measured and recorded against the RTO ≤ 8h target.
6. **OpenTelemetry Collector & K3-only telemetry export.**
   - Digest-pinned `otel/opentelemetry-collector-contrib` (or official OTel Collector image providing
     the required allowlist/transform processors — exact version + digest pinned in
     `config/container-images.env` and documented in `LEX-TS-001`).
   - Joined to `edge`, `core`, and `egress`; **never** exposed through Caddy.
   - Configured with a strict **attribute-allowlist processor** (second layer of defense behind SDK
     scrubbing) that drops all span/metric/log attributes outside the explicit K3 allowlist
     (`service.name`, `runId`, `stepId`, `operationId`, `attemptId`, `model`, `provider`, `status`,
     `safeCode`, `http.request.method`, `http.response.status_code`, `queue.name`, `pipeline.stage`,
     `valkey.prefix`, etc.) and strips span events/status messages that could carry K1/K2 text.
   - Extend backend telemetry (`backend/src/infrastructure/telemetry/`) to export K3 traces and
     `LEX-ARC-001 §7.1` operational metrics to the internal OTel Collector across all four backend
     runtimes (`api`, `ai-worker`, `document-worker`, `dispatcher`) and Next.js server
     (`frontend/src/instrumentation.ts`), covering:
     - queue latency per job type (`ai-interactive`, `doc-scan`, `doc-ocr`, `doc-chunk`, `doc-convert`),
     - document pipeline stage duration and OCR/conversion failure rate,
     - periodic Valkey `MEMORY USAGE` sampling per key prefix (`bull:`, `run:`, `rl:`) and alarm
       signal at 70% of `maxmemory` (`LEX-ARC-001 §5.4`),
     - active SSE connections per API process,
     - age of oldest pending outbox entry.
   - **Automated K1-leak negative test:** send synthetic spans/metrics containing forbidden K1/K2
     fields (`prompt`, `document.content`, `authorization`, `cookie`, `email`, raw exception body)
     through the real OTel Collector container to a local OTLP capture sink and verify **zero**
     forbidden keys or values survive into exported telemetry.
7. **Sentry Relay & Backend `POST /api/telemetry/sentry-tunnel`.**
   - Digest-pinned official `getsentry/relay` image in `config/container-images.env`, running on
     `edge`, `core`, and `egress`, **never** exposed through Caddy.
   - Configured in managed/static proxy mode with server-side PII/data scrubbing (`scrub_data`,
     `scrub_defaults`, custom K1/K2 field/regex rules) so K1 client content and K2 credentials are
     stripped even if an SDK misconfigures `beforeSend`.
   - **Backend API tunnel (`POST /api/telemetry/sentry-tunnel`)** wired inside `TelemetryModule`
     (no changes to unrelated domain modules):
     - Parses only the Sentry envelope header JSON line safely (bounded size, e.g. max 256 KiB per
       envelope).
     - Validates the envelope `dsn` against an explicit configured **DSN allowlist** (host + project
       ID exact match; rejects any unknown/missing DSN with `400`/`403` — zero SSRF).
     - Enforces Valkey-backed rate limiting per IP / session.
     - Forwards valid envelopes strictly to the internal Sentry Relay upstream on `core` with a
       bounded timeout.
     - Never logs envelope bodies or K1 payloads.
   - Wire Sentry SDK scrubbing (`beforeSend`) in backend runtimes (and minimal browser/server client
     hook pointing to `/api/telemetry/sentry-tunnel` / internal Relay, enabled only when DSN is
     configured so dev/CI stays zero-network).
   - **Automated negative tests:** foreign DSN rejected, malformed/oversized envelope rejected,
     rate limit enforced, and synthetic K1/K2 payloads scrubbed by Relay before upstream capture sink.
8. **Operator runbooks (`docs/operations/`).**
   - Concise, actionable Markdown runbooks covering:
     - Production deployment & Docker secret provisioning (`deploy-and-secrets.md`),
     - Host OS hardening checklist — LUKS disk encryption & host firewall (`nftables`/`ufw`)
       egress allowlists for `freshclam`, OTel Collector, and Sentry Relay (`host-hardening.md`),
     - Backup schedule, separate encrypted config/secrets backup, KEK rotation, and quarterly
       restore drill with mandatory deletion-ledger replay (`backup-and-restore.md`),
     - Telemetry & error monitoring verification (`observability.md`).

## In scope

1. **Production Caddy (`infra/Caddyfile.prod`):**
   - HTTPS routing for `LEXON_APP_HOST` (`/api/*` → `api:3001` with `flush_interval -1` and long
     read timeout; everything else → `frontend:3000`), `LEXON_S3_HOST` (`seaweedfs:8333` data-plane
     only, strict CORS), and `LEXON_ADDIN_HOST` (static bundle root).
   - Hardened security headers, `admin off`, non-root execution, trusted-proxy alignment, and
     automated Caddyfile validation + header/routing/SSE-flushing integration tests.
2. **Production & staging Compose (`infra/compose.prod.yml`, `infra/compose.staging.yml`):**
   - Full service topology with `edge`, `egress`, `core` (internal), and `sandbox` (internal)
     networks; `LEX-ARC-001 §5.3` memory/CPU profiles; staging 16 GB override with
     `ConcurrentDatabaseReload no`.
   - Docker secret file (`*_FILE`) loader in backend config with fail-closed startup validation;
     Frontend isolated on `edge` with zero server secrets.
   - Every container image pinned by exact tag and `@sha256` digest in `config/container-images.env`.
3. **Sandbox & container hardening:**
   - `no-new-privileges`, `cap_drop: [ALL]`, non-root users, `pids_limit`, `read_only` + bounded
     `tmpfs`, and automated Compose static-policy + live network-isolation verification tests.
4. **Backup, deletion-ledger replay & Spike S5 restore drill (`infra/backup/`, backend operator CLI):**
   - Pinned `pgBackRest` PostgreSQL backup/WAL configuration & scripts (encrypted, W = 35d, RPO ≤
     15m).
   - Pinned `rclone sync` off-site object replication configuration & scripts (encrypted, deletion
     propagating, W = 35d, RPO ≤ 1h).
   - `ops.deletion_ledger` off-site export & idempotent post-restore replay CLI.
   - Automated executable restore drill proving PITR + object restore + encrypted `Range` read +
     deletion-ledger replay + RLS preservation + measured RTO.
5. **OpenTelemetry Collector & operational metrics (`infra/otel-collector/`, backend + frontend instrumentation):**
   - Pinned OTel Collector service on `edge` + `core` + `egress` with strict K3 attribute allowlist.
   - K3 trace & metric instrumentation across Backend API, AI Worker, Document Worker, Outbox
     Dispatcher, and Next.js server (`LEX-ARC-001 §7.1` operational metrics + Valkey prefix memory
     sampling).
   - Automated K1/K2-scrubbing negative test against the live OTel Collector container.
6. **Sentry Relay & `POST /api/telemetry/sentry-tunnel` (`infra/sentry-relay/`, `TelemetryModule`):**
   - Pinned Sentry Relay service on `edge` + `core` + `egress` with server-side scrubbing.
   - Backend API `POST /api/telemetry/sentry-tunnel` with DSN allowlist, body limit, Valkey rate
     limit, and internal Relay forwarding.
   - Automated SSRF/DSN-allowlist, body-limit, rate-limit, and Relay scrubbing negative tests.
7. **Operator runbooks & spec pins:**
   - `docs/operations/` runbooks and exact new image/tool pins recorded in
     `config/container-images.env`, `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (with change-history
     row), and `docs/references/F20-acceptance.md`.

## Out of scope

- **Usage dashboards, per-org quota UI, and audit log viewer/export UI** — owned by **F17**.
- **Configurable retention policies, legal hold UI/enforcement, account/org deletion workflows, and
  personal data export archives** — owned by **F18** (F20 only exports and replays the existing
  `ops.deletion_ledger` during restore drills).
- **Word add-in application code and static bundle build** — owned by **F19** (F20 only provides the
  Caddy static-bundle host configuration and mount contract).
- **External KMS migration (cloud KMS / Vault)** — post-MVP evolution (`LEX-ARC-001 §5.6`).
- **Multi-node / Kubernetes orchestration** — post-MVP scaling (`LEX-ARC-001 §5.1`).
- **Live cloud VPS procurement, DNS registration, and external Sentry/OTel vendor account creation**
  — operator deployment step outside the repository.
- **UI changes, prototype updates, or visual screenshot captures** — none in F20.

## User flows (Operator & system flows)

1. **Production stack validation & startup:**
   - Operator runs the manifest loader + secret provisioning script (creating `0400` secret files
     outside the repository), validates `infra/compose.prod.yml` with `docker compose config`, and
     starts the stack. All services reach healthy state; only Caddy binds public ports; Frontend has
     zero secrets and zero access to `core`.
2. **Ingress routing & SSE streaming through production Caddy:**
   - Browser requests `/` → served by `frontend:3000` with security headers.
   - Browser requests `/api/chats/:id/stream` → proxied directly to `api:3001` with immediate SSE
     flushing (`flush_interval -1`) and no buffering.
   - Browser uploads a document via presigned PUT to `LEXON_S3_HOST` → proxied to `seaweedfs:8333`
     with CORS restricted to `LEXON_APP_HOST`; attempts to reach SeaweedFS master/filer/admin paths
     or ports fail closed.
3. **Backup & automated restore drill (Spike S5):**
   - Scheduled `pgBackRest` backup + WAL archiving and `rclone sync` replicate encrypted PostgreSQL
     and object data off-site.
   - A document/chat is deleted after the backup; `ops.deletion_ledger` records the deletion and is
     exported off-site.
   - On simulated disaster, operator restores PostgreSQL + SeaweedFS into fresh storage, runs the
     **mandatory deletion-ledger replay CLI** before starting public ingress, verifies integrity
     checks (RLS active, surviving data & `Range`-decrypted files readable, post-backup deleted
     items absent), and records measured RTO.
4. **Telemetry & error export without K1 leaks:**
   - Document Worker (no egress) and Frontend (no egress) emit K3 spans/metrics to OTel Collector
     and errors to Sentry Relay on `core`/`edge`.
   - Browser emits error envelopes to `POST /api/telemetry/sentry-tunnel`; Backend API validates the
     DSN allowlist, size limit, and rate limit before forwarding to Sentry Relay.
   - Both OTel Collector and Sentry Relay strip any non-allowlisted K1/K2 fields before forwarding
     out through `egress`.

## Data and contracts

- **No new database tables or Drizzle migrations.** Uses existing `ops.deletion_ledger` (created in
  F7.2 migration `0074_library.sql`).
- **Deletion ledger export format (JSONL, K3-only):** versioned schema (`schemaVersion: 1`) carrying
  only `id`, `orgId`, `resourceType`, `resourceId`, `deletedAt`, `basis` — strictly zero K1 fields,
  validated by Zod on both export and replay.
- **Sentry tunnel HTTP contract:** `POST /api/telemetry/sentry-tunnel` (`Content-Type:
  application/x-sentry-envelope` or `text/plain`), returns `200`/`202` on accepted allowlisted
  envelope, `400`/`403` on invalid/non-allowlisted DSN, `413` on oversized body, `429` on rate-limit
  exceeded, `503` when Relay upstream is unavailable or tunnel is disabled.
- **Secret file configuration contract:** optional `<SECRET_VAR>_FILE` convention supported by
  backend config modules (fails closed if both are unset in production or if the referenced file is
  unreadable/empty; never logs file contents).
- **Container image manifest (`config/container-images.env`):** extended with digest-pinned entries
  for OTel Collector, Sentry Relay, `rclone`, and any `pgBackRest` package/image pins.

## Non-functional requirements

- **Zero K1/K2 leakage:** enforced at two independent layers (application SDK scrubbing + OTel
  Collector attribute allowlist / Sentry Relay server scrubbing) and proven by automated negative
  tests against real containers.
- **Fail-closed security:** Sentry tunnel rejects non-allowlisted DSNs and oversized/malformed
  payloads; secret file loader fails startup on missing/empty secrets; restore drill refuses to mark
  recovery healthy unless deletion-ledger replay completes with zero un-replayed entries.
- **Supply chain & pinning:** every container image pinned by exact version tag and `@sha256`
  digest; OSV-Scanner and SBOM CI gates remain 100% green with zero new allowlist exceptions.
- **Isolation from active slices:** existing `docker-compose.yml`, `infra/Caddyfile`, and all CI
  E2E lanes stay untouched or strictly backward-compatible; local tests use isolated Compose project
  names and non-colliding loopback ports so parallel slice work never collides.
- **Zero visual regressions:** no frontend UI/CSS/DOM changes.

## Research first

Read current official documentation before brainstorming and planning (record URLs, versions, and
dates in the spec's Research notes):

- **Caddy 2.11.x** — Caddyfile TLS, `reverse_proxy` `flush_interval`, security headers, trusted
  proxies, static file server: `https://caddyserver.com/docs/`
- **Docker Compose Specification** — `secrets`, `internal` networks, `read_only`, `tmpfs`,
  `cap_drop`, `security_opt`, `pids_limit`, resource limits: `https://docs.docker.com/reference/compose-file/`
- **pgBackRest** — PostgreSQL 17 WAL archiving, AES-256-CBC cipher encryption, S3 repository,
  retention (`repo1-retention-full`), PITR restore: `https://pgbackrest.org/user-guide.html`
- **rclone** — `rclone sync`, `crypt` remote encryption, S3 backend, exit codes & verification:
  `https://rclone.org/docs/`
- **OpenTelemetry Collector** — OTLP receiver/exporter, `attributes` / `transform` (OTTL) allowlist
  processors, health check extension, memory limiter: `https://opentelemetry.io/docs/collector/`
- **Sentry Relay & Sentry Tunnel** — Relay standalone/proxy configuration, PII scrubbing rules,
  envelope format, tunnel security checklist: `https://docs.sentry.io/product/relay/` and
  `https://docs.sentry.io/platforms/javascript/troubleshooting/#using-the-tunnel-option`

## Skills to use

- `.agents/skills/docker-build-strategies/`
- `.agents/skills/docker-compose-patterns/`
- `.agents/skills/valkey/`
- `.agents/skills/vitest/`
- `.agents/skills/test-driven-development/`
- `.agents/skills/verification-before-completion/`

## Acceptance criteria

1. **Production Caddy (`infra/Caddyfile.prod`):**
   - `caddy validate` succeeds cleanly.
   - Automated test verifies `/api/*` proxies to Backend API with unbuffered SSE flushing, other
     paths proxy to Frontend, required security headers are present, `LEXON_S3_HOST` exposes only
     the S3 data-plane with restricted CORS (master/filer/admin unreachable), and `LEXON_ADDIN_HOST`
     serves static assets cleanly.
2. **Production & staging Compose + Docker secrets:**
   - `docker compose -f infra/compose.prod.yml config` and staging override validate cleanly.
   - Automated static-policy test verifies: every image is digest-pinned (`@sha256:`), zero dev
     services (`mailpit`, `clamav-seed`), zero `AUTH_LOCAL_DEVELOPMENT=true`, zero non-Caddy host
     port publications, `no-new-privileges` + `cap_drop: [ALL]` + resource limits + `pids_limit` on
     production services, and zero server secrets mounted into `frontend`.
   - Unit/integration tests verify `*_FILE` secret loading (happy path + fail-closed on
     missing/empty/unreadable file, zero secret values in error messages/logs).
3. **Sandbox & network isolation (negative tests):**
   - Automated container-network isolation proof verifies: `frontend` cannot reach `postgres`,
     `valkey`, `seaweedfs`, or external internet; `document-worker`, `libreoffice-sandbox`, and
     `clamav` cannot reach external internet; Caddy rejects external access to OTel Collector and
     Sentry Relay.
4. **Backup, deletion-ledger replay & Spike S5 restore drill:**
   - Automated end-to-end restore drill executes real `pgBackRest` backup + WAL archive + `rclone`
     encrypted object sync + `ops.deletion_ledger` export → fresh Postgres & SeaweedFS restore →
     mandatory deletion-ledger replay → integrity assertions:
     - surviving tenant rows readable & RLS enabled+forced (cross-tenant negative check still returns
       0 rows);
     - surviving per-org encrypted S3 objects readable including partial **`Range` decryption**;
     - post-backup deleted database record & S3 object(s) do **not** resurrect after replay;
     - replay CLI is idempotent when re-run;
     - measured RTO logged in `docs/references/F20-acceptance.md`.
5. **OpenTelemetry Collector & K3 operational metrics:**
   - Real OTel Collector container receives OTLP traces/metrics from backend runtimes and exports
     only allowlisted K3 attributes.
   - Automated negative test sends synthetic K1/K2 attributes (`prompt`, `document.content`,
     `authorization`, `cookie`, raw SQL/exception text) into OTel Collector and asserts **0**
     forbidden keys or values appear in exported OTLP payloads.
   - Operational metrics (`LEX-ARC-001 §7.1`, including Valkey `MEMORY USAGE` prefix sampling) are
     emitted with K3-only attributes and unit/integration tested.
6. **Sentry Relay & `POST /api/telemetry/sentry-tunnel`:**
   - Real Sentry Relay container scrubs synthetic K1/K2 payloads before upstream forwarding.
   - Automated negative tests for `POST /api/telemetry/sentry-tunnel` prove: non-allowlisted /
     foreign DSN rejected (`400`/`403`), malformed envelope rejected, oversized payload rejected
     (`413`), rate limit enforced (`429`), valid allowlisted envelope forwarded to internal Relay,
     and zero K1 content written to logs.
7. **Runbooks, pins & CI:**
   - Operator runbooks exist in `docs/operations/` and match actual file paths, commands, and env
     vars.
   - New pinned images/tools are recorded in `config/container-images.env`, `LEX-TS-001`, and
     `docs/references/F20-acceptance.md`.
   - Full repository CI matrix (`unit-integration`, `compose-e2e`, `merge-e2e`, `osv-scanner`,
     `sbom`) is 100% green with zero visual baseline diffs.

## References

- [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) §7 (Operations, Quality & Delivery), §9 P6
  (Spike S5)
- [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §2.1–2.2, §3.5, §4.1, §5.1–5.6, §6.1–6.3,
  §7.1, §10 (S5)
- `docker-compose.yml`, `infra/Caddyfile`, `config/container-images.env`,
  `backend/src/infrastructure/telemetry/`, `backend/test/integration/storage-contract-s5.spec.ts`

## Open questions

None blocking. Exact digest-pinned versions of OpenTelemetry Collector, Sentry Relay, `pgBackRest`,
and `rclone` (and whether `pgBackRest` runs inside `infra/postgres/` vs a dedicated companion image)
are verified from official sources and settled during brainstorming/spec review at STOP (a).
