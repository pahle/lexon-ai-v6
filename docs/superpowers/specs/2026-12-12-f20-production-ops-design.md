# F20 — Production Operations — design spec

| Field              | Value                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Brief              | `docs/briefs/F20-production-operations.md` (#268, merged at `48254873`)                  |
| Architecture       | LEX-ARC-001 §2.1–2.2, §3.5, §4.1, §5.1–5.6, §6.1–6.3, §7.1, §10 (Spike S5)               |
| Stack              | LEX-TS-001 v1.16 (§7, §9 P6, §10) — proposed v1.17 F20 pin additions below               |
| Status             | for owner review at STOP (a)                                                             |
| Integration branch | `f20-production-ops` (draft integration PR #269)                                         |
| Parallel lane      | Track B — zero UI changes, zero database schema migrations, zero visual baseline changes |

## 1. Intent and scope

F20 moves Lexon from its local development/E2E Compose stack to a hardened, observable,
recoverable single-VPS Linux production deployment topology without weakening any tenant,
sandbox, or K1 confidentiality boundary.

**Goals:** deliver all seven acceptance criteria in `docs/briefs/F20-production-operations.md`,
evidenced in `docs/references/F20-acceptance.md`:

1. Production Caddy ingress (`infra/Caddyfile.prod`) covering `LEXON_APP_HOST` (unbuffered SSE
   on `/api/*`, security headers), `LEXON_S3_HOST` (`seaweedfs:8333` data-plane only, strict
   CORS, master/filer/admin unreachable), and `LEXON_ADDIN_HOST` (static bundle root for F19).
2. Production (`infra/compose.prod.yml`) and 16 GB staging (`infra/compose.staging.yml`)
   Compose topologies matching `LEX-ARC-001 §5.3` resource profiles, full container hardening,
   and fail-closed Docker secrets (`*_FILE`) support in backend config loaders.
3. Static Compose policy checks plus live container network-isolation negative proofs.
4. Encrypted PostgreSQL (`pgBackRest`, AES-256-CBC, WAL archiving, W = 35d, RPO ≤ 15m) and
   object-storage (`rclone sync` + `crypt`, W = 35d, RPO ≤ 1h) backups, `ops.deletion_ledger`
   JSONL export and idempotent post-restore replay CLI, and an automated executable **Spike S5
   restore drill** proving PITR + object restore + encrypted `Range` decryption + deletion-ledger
   replay + RLS preservation + measured RTO.
5. Digest-pinned OpenTelemetry Collector with a strict K3 attribute allowlist, `LEX-ARC-001 §7.1`
   operational metrics (including periodic Valkey `MEMORY USAGE` prefix sampling and 70% alarm)
   across all four backend runtimes plus Next.js server (`frontend/src/instrumentation.ts`), and
   an automated K1/K2-scrubbing negative test against the live Collector container.
6. Digest-pinned Sentry Relay with server-side scrubbing, Backend API
   `POST /api/telemetry/sentry-tunnel` (DSN allowlist, 256 KiB body cap, Valkey rate limit,
   zero-SSRF internal Relay forwarding) mounted inside `TelemetryModule`, K3-scrubbed `beforeSend`
   client hooks, and automated negative tests against both the tunnel and the live Relay
   container.
7. Concise, path-verified operator runbooks in `docs/operations/` and exact version/digest pins
   in `config/container-images.env` and `docs/specs/LEXON-01-TECHNOLOGY-STACK.md`.

**Non-goals (brief out-of-scope):** usage/quota/audit UI (F17); retention/legal-hold/org-deletion
UI (F18); Word add-in application code (F19); external cloud KMS/Vault; multi-node/Kubernetes;
live VPS/DNS/SaaS account provisioning; any UI, CSS, DOM, prototype, or visual baseline edits;
any Drizzle/SQL database schema migrations.

**Anti-goals:**

- Any K1 client content (prompts, document text, chunks, OCR text, raw exception messages) or
  K2 credentials (cookies, bearer tokens, API keys, passwords, KEK/DEK) surviving into exported
  OTLP telemetry, Sentry Relay upstream envelopes, or application logs.
- Any SSRF or open-proxy path through `POST /api/telemetry/sentry-tunnel` or `LEXON_S3_HOST`.
- Any secret file or server secret exposed to `frontend`, `caddy`, `clamav`, or
  `libreoffice-sandbox`.
- Any resurrection of deleted client documents or S3 objects after a backup restore.
- Any breaking change to `docker-compose.yml`, `infra/Caddyfile`, `root.module.ts`, or existing
  CI E2E / visual / supply-chain lanes.

## 2. Research notes

All official documentation, container image manifests, package registries, and codebase files
were verified on **2026-12-12** on `origin/main` (`48254873`). Every newly introduced image or
package satisfies the repository's 7-day release-age rule (`minimumReleaseAge: "7 days"`,
published on or before `2026-12-05`) and supports both `linux/amd64` (CI / production VPS) and
`linux/arm64` (local development).

### 2.1 Container images & tool pins verified 2026-12-12

| Component                       | Exact pin                                                                                                              | Published        | Platforms                              | License                                                                                                        | Source verified                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenTelemetry Collector Contrib | `otel/opentelemetry-collector-contrib:0.166.0@sha256:3e18fe04181de50bdd72e23ad4a4d6214b54351e63d496f1c58127cc4541ad7f` | 2026-11-25 (17d) | `linux/amd64`, `linux/arm64` (+others) | Apache-2.0                                                                                                     | Docker Hub + `docker buildx imagetools inspect` (`0.167.0` published 2026-12-11 is <7d old, skipped)                                                                                      |
| Sentry Relay                    | `ghcr.io/getsentry/relay:26.11.0@sha256:730b1adebcb8b2ee560c35a7804e905dc60a9d82959640a80d69db32c706285c`              | 2026-11-15 (27d) | `linux/amd64`, `linux/arm64`           | **FSL-1.1-Apache-2.0** (converts to Apache-2.0 after 2 years; permits internal & non-competing commercial ops) | GitHub Releases + GHCR `imagetools inspect` + `LICENSE.md` (Docker Hub stops at `26.4.0`; GHCR is Sentry's current official registry per `docs.sentry.io/product/relay/getting-started/`) |
| rclone                          | `rclone/rclone:1.76.0@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466`                         | 2026-11-06 (36d) | `linux/amd64`, `linux/arm64` (+others) | MIT                                                                                                            | GitHub Releases + `docker buildx imagetools inspect` (`1.76.1` published 2026-12-09 is <7d old, skipped)                                                                                  |
| pgBackRest                      | `pgbackrest=2.60.1-1.pgdg12+1` (Debian PGDG package inside `infra/postgres/Dockerfile` on `postgres:17.11-bookworm`)   | 2026-11-16 (26d) | `amd64`, `arm64`                       | MIT                                                                                                            | GitHub `pgbackrest/pgbackrest` `release/2.60.1` + `apt-cache policy pgbackrest` inside `postgres:17.11-bookworm` + `apt.postgresql.org` `bookworm-pgdg` `binary-amd64/Packages.gz`        |
| Caddy (existing pin)            | `caddy:2.11.9-alpine@sha256:0bbb055bda6793c999bde78b1b5ce3e89f829fb031af2cf50056ea1246559fee`                          | Existing F4 pin  | `linux/amd64`, `linux/arm64`           | Apache-2.0                                                                                                     | `config/container-images.env:7`                                                                                                                                                           |

### 2.2 Official library & runtime facts

1. **Sentry Relay 26.11.0 (`https://docs.sentry.io/product/relay/modes/`, `getting-started/`, `monitoring/`, and `getsentry/relay@26.11.0/relay-config/src/config.rs`):**
   - **Critical finding:** `static` mode was deprecated in Relay `25.9.0` and **removed** from `enum RelayMode` in `26.x` — only `managed` and `proxy` modes exist (`config.rs:338-363`).
   - In `managed` mode, Relay fetches per-project `piiConfig` and `datascrubbingSettings` from `relay.upstream` (`/api/0/relays/register/...` and `/api/0/relays/projectconfigs/`) and runs full Rust server-side PII scrubbing before forwarding envelopes upstream. `proxy` mode does **not** fetch project scrubbing rules.
   - Image runs distroless (no `/bin/sh`) as non-root UID `65532` (`Workdir=/work`, `Entrypoint=["/bin/relay"]`), exposing port `3000` and shipping a built-in CLI healthcheck subcommand: `/bin/relay healthcheck --config /etc/relay --mode live` (verified via `docker run --rm ... healthcheck --help`).
   - **Decision supported:** Production uses `relay.mode: managed` (`infra/sentry-relay/config.yml`) with canonical scrubbing rules documented and versioned in `infra/sentry-relay/pii-policy.json`; the automated CI scrubbing test runs the real `ghcr.io/getsentry/relay:26.11.0` container in `managed` mode against an in-test mock Sentry upstream serving `pii-policy.json` on `/api/0/relays/projectconfigs/` so Relay's real Rust scrubber executes end-to-end.
2. **Sentry Tunnel (`https://docs.sentry.io/platforms/javascript/configuration/tunneling/`):**
   - Browsers post NDJSON Sentry Envelopes (`application/x-sentry-envelope` or `text/plain`) where line 1 is JSON containing `dsn`; the tunnel must validate the DSN against an explicit allowlist, forward **only** the envelope body (never browser `Cookie` or `Authorization` headers), and never route to arbitrary hosts.
3. **OpenTelemetry Collector Contrib 0.166.0 (`https://opentelemetry.io/docs/collector/configuration/`, `processor/transformprocessor/README.md`):**
   - Image runs scratch/distroless as non-root `10001:10001` (`Entrypoint=["/otelcol-contrib"]`), with built-in `validate --config=...` subcommand and `health_check` extension (`:13133`).
   - `transform` processor (OTTL) supports `keep_keys(resource.attributes, [...])`, `keep_keys(span.attributes, [...])`, `keep_keys(datapoint.attributes, [...])`, `truncate_all(..., 128)`, `set(span.status.message, "")`, and stripping `spanevent` attributes/names, with `error_mode: propagate` for fail-closed handling.
   - **Decision supported:** Second-layer K3 allowlist enforcement in `infra/otel-collector/config.yaml` using `memory_limiter` → `transform/k3_allowlist` → `batch` → `otlphttp`.
4. **pgBackRest 2.60.1 (`https://pgbackrest.org/configuration.html`):**
   - Supports `repo1-type=s3`, `repo1-s3-uri-style=path`, `repo1-cipher-type=aes-256-cbc`, `repo1-retention-full-type=time` + `repo1-retention-full=35` (enforcing retention window W = 35 days rather than backup count), `archive-async=y`, and `start-fast=y`.
   - `archive_command = 'pgbackrest --stanza=lexon archive-push %p'` executes inside the PostgreSQL server container as user `postgres`, with `archive_timeout = 900` (15 min RPO).
5. **rclone 1.76.0 (`https://rclone.org/crypt/`):**
   - `crypt` remote encrypts file contents with NaCl SecretBox (XSalsa20 + Poly1305) and filenames/directories (`filename_encryption=standard`, `directory_name_encryption=true`) on top of an S3 remote. `rclone sync` propagates source deletions to the destination; retention window W = 35 days is enforced by off-site S3 bucket versioning + 35-day `NoncurrentVersionExpiration` lifecycle rule.
   - Official image defaults to UID `0` (Alpine 3.24 static binary), so Compose/scripts must explicitly pass `user: "1000:1000"` + `read_only: true` + `cap_drop: [ALL]`.
6. **Caddy 2.11.9 (`https://caddyserver.com/docs/caddyfile/directives/reverse_proxy`):**
   - Global options `admin off`, `http_port 8080`, `https_port 8443` let Caddy bind unprivileged container ports under non-root `1000:1000` + `cap_drop: [ALL]` while Docker publishes `80:8080` and `443:8443`.
   - `reverse_proxy` supports `flush_interval -1` and `transport http { read_timeout 60s }` for unbuffered SSE, `request_body { max_size ... }`, `header`, and `file_server`.
7. **Next.js 16.4.6 instrumentation (`https://nextjs.org/docs/app/guides/instrumentation`):**
   - Next.js automatically invokes `export async function register()` (and `onRequestError`) in `frontend/src/instrumentation.ts` on server boot when `process.env.NEXT_RUNTIME === 'nodejs'`.
8. **Backend OTel packages already in `pnpm-lock.yaml`:**
   - `@opentelemetry/sdk-node@0.223.2` already resolves `@opentelemetry/exporter-metrics-otlp-http@0.223.2` and `@opentelemetry/sdk-metrics@2.12.1` in `pnpm-lock.yaml` (lines 2454, 2544). Promoting them to direct dependencies in `backend/package.json` adds **zero** new transitive packages or OSV risk.

### 2.3 Codebase facts verified on `main` (`48254873`)

1. **`ops.deletion_ledger` (`backend/drizzle/0074_library.sql:459-486`, `schema.ts:754-767`):**
   - Existing columns: `org_id uuid`, `id uuid`, `document_id uuid`, `document_version_ids jsonb`, `object_keys jsonb`, `actor_user_id uuid`, `cause text CHECK (cause IN ('document_delete','project_cascade'))`, `created_at timestamptz`. Append-only via triggers `deletion_ledger_no_update_delete` and `deletion_ledger_no_truncate`. Helper `ops.document_deletion_object_keys(p_org, p_document)` exists and computes all active/OCR/converted/preview/quarantine object keys.
   - `app.documents` delete cascades to `app.document_versions`, `app.document_chunks`, and `app.document_version_ocr_pages` (`ON DELETE CASCADE`). `lexon_migrator` owns `app` and `ops` schemas.
2. **ESLint boundary rules (`scripts/eslint/resolve-import.mjs`):**
   - Line 296–300 (`infrastructure-domain`): `backend/src/infrastructure/*` **cannot** import `backend/src/modules/*` (including `PublicRoute` / `ROUTE_ACCESS` from `modules/identity-access`).
   - Line 228 (`frontend-server`): `frontend/*` **cannot** import Node builtins (`node:*`) or `server-only`. Therefore `frontend/src/instrumentation.ts` must use standard Web APIs (`fetch`, `AbortSignal.timeout`).
3. **Auth & body parsing (`backend/src/bootstrap/api.ts:50`, `auth-runtime.ts:23`, `tenant.guard.ts:50`):**
   - `NestFactory.create(..., { bodyParser: false })`; Better Auth mounts `json({ limit: '32kb' })` for `application/json` only. `TenantGuard` (`APP_GUARD`) defaults routes without `ROUTE_ACCESS` metadata to authenticated `workspace` access.
   - NestJS `NestModule.configure(consumer)` middleware inside `TelemetryModule` runs **before** `APP_GUARD` (so unauthenticated pages like `/sign-in` can report browser errors), after `assignRequestId` and `nestjs-pino`, handles raw `application/x-sentry-envelope` / `text/plain` streams up to 256 KiB directly, requires zero `modules/*` imports, and requires zero edits to `root.module.ts`.
4. **Supply-chain & env guards:**
   - `scripts/test/supply-chain.spec.mjs:125,132` and `renovate.json:66` match `[A-Z0-9]+_IMAGE=` and assert exact image count (`9`); `scripts/test/container-topology.spec.mjs:150` also asserts `Object.keys(images).length === 9`. Adding 3 images (`OTEL_COLLECTOR_IMAGE`, `SENTRY_RELAY_IMAGE`, `RCLONE_IMAGE`) updates the regex to `[A-Z0-9_]+_IMAGE=` and count to `12`.
   - `scripts/test/no-raw-env.spec.mjs` restricts direct `process.env` reads of telemetry/provider variables to `backend/src/config/`.

## 3. Approaches considered

### A. PostgreSQL `pgBackRest` packaging & egress isolation

| Option               | Description                                                                                                                                                                                                                                                                                          | Trade-offs                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1 (Recommended)** | Bake pinned `pgbackrest=2.60.1-1.pgdg12+1` into `infra/postgres/Dockerfile`; keep `postgres` strictly on `core (internal)` (`LEX-ARC-001 §2.2`); route production S3 backup traffic through a narrow single-upstream Caddy proxy (`backup-egress`, reusing pinned `CADDY_IMAGE`) on `[core, egress]` | Zero third-party Postgres/pgBackRest images; native `archive_command` inside `postgres`; `postgres` has zero arbitrary internet egress; CI Spike S5 drill talks directly to an ephemeral S3 container on an isolated network. |
| A2                   | Run a separate community pgBackRest container on `[core, egress]` over SSH/mTLS to `postgres`                                                                                                                                                                                                        | Requires custom unvetted third-party image or bespoke Dockerfile plus TLS/SSH key provisioning between containers for every `archive-push`.                                                                                   |
| A3                   | Attach `postgres` directly to `egress`                                                                                                                                                                                                                                                               | Violates `LEX-ARC-001 §2.2` (`postgres` must remain internal-only on `core`).                                                                                                                                                 |

### B. Production network isolation for `seaweedfs` & `frontend`

| Option               | Description                                                                                                                                                                                                                                                                     | Trade-offs                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **B1 (Recommended)** | In `infra/compose.prod.yml`, split Caddy's public binding onto `ingress` (`internal: false`, Caddy-only), make `edge` **`internal: true`** (`caddy`, `frontend`, `api`, `otel-collector`, `sentry-relay`), and add `s3-edge` (`internal: true`, **only** `caddy` + `seaweedfs`) | Mathematically enforces Acceptance Criterion 3 at the Docker network layer without iptables hacks: `frontend` has zero route to `postgres`, `valkey`, `seaweedfs`, **or** the internet; Caddy proxies `LEXON_S3_HOST` → `seaweedfs:8333` with zero published SeaweedFS host ports. |
| B2                   | Keep `seaweedfs` on `edge` (`internal: false`) like dev `docker-compose.yml`                                                                                                                                                                                                    | Fails Acceptance Criterion 3: `frontend` would have a direct TCP route to `seaweedfs:8333` and outbound internet egress.                                                                                                                                                           |

### C. Mounting `POST /api/telemetry/sentry-tunnel`

| Option               | Description                                                                                                                                | Trade-offs                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **C1 (Recommended)** | Mount inside `TelemetryModule.forRuntime('api')` via NestJS `NestModule.configure(consumer)` middleware for `POST telemetry/sentry-tunnel` | Zero edits to `root.module.ts` or `modules/identity-access`; obeys `infrastructure-domain` ESLint boundary; works on unauthenticated routes (`/sign-in`); streams raw envelope bytes up to 256 KiB without colliding with Better Auth's 32 KiB JSON body parser; enforces same-origin, Content-Type, Valkey rate limit, and exact DSN allowlist before forwarding. |
| C2                   | Add a `@Controller` inside `PlatformModule` importing `@PublicRoute()`                                                                     | Touches `modules/platform` and `root.module.ts`, and still requires custom raw-stream reading to bypass JSON parsing.                                                                                                                                                                                                                                              |

### D. Sentry client SDK vs fail-closed K3 Envelope emitter

| Option               | Description                                                                                                                                                                                                                                                                                    | Trade-offs                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **D1 (Recommended)** | Zero-dependency, fail-closed K3 Sentry Envelope v7 emitter (`createSentryClient` with mandatory `beforeSend` scrubber) in `backend/src/infrastructure/telemetry/sentry-client.ts` and `frontend/src/lib/sentry-client.ts`, speaking standard `application/x-sentry-envelope` to Relay / tunnel | Zero new packages in `pnpm-lock.yaml` (zero OSV/SBOM churn); zero ESM loader hooks (`import-in-the-middle`) conflicting with NestJS 12 ESM / Vitest / Stryker; zero `@sentry/replay` bundle bloat; cannot accidentally auto-capture cookies/SQL/DOM; still verified end-to-end against real `ghcr.io/getsentry/relay:26.11.0`. |
| D2                   | Install pinned `@sentry/node@11.23.0` + `@sentry/browser@11.23.0` with `defaultIntegrations: false` and `beforeSend`                                                                                                                                                                           | Official SDK ergonomics, but adds large transitive dependency trees (`@sentry/bundler-plugins`, `@sentry/server-runtime-injection`, `@sentry/replay`, `@sentry/opentelemetry`) requiring extra `LEX-TS-001` pin entries and OSV/OTel conflict verification.                                                                    |

## 4. Normative settlements (S1–S10)

### S1 — Production Caddy (`infra/Caddyfile.prod`)

- Runs existing `CADDY_IMAGE` (`caddy:2.11.9-alpine@sha256:0bbb055b...`) as non-root `1000:1000`, `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `pids_limit: 128`, `mem_limit: 256m`, `cpus: 0.25`.
- Global options: `admin off`, `http_port 8080`, `https_port 8443` (Docker publishes `80:8080` and `443:8443`, requiring zero Linux capabilities). Persistent `caddy-data:/data` volume for ACME certs; `tmpfs: /config`.
- Static IP `${CADDY_EDGE_IP:-172.30.240.250}` on `edge`, aligned with Backend API `AUTH_TRUSTED_PROXIES`.
- Three explicit virtual hosts (env-configured; optional `{$LEXON_CADDY_TLS_DIRECTIVE}` blank in prod for ACME, `tls internal` in CI/staging tests):
  1. **`{$LEXON_APP_HOST}`:**
     - Security headers: `Strict-Transport-Security "max-age=31536000; includeSubDomains"`, `X-Content-Type-Options "nosniff"`, `Referrer-Policy "strict-origin-when-cross-origin"`, `Permissions-Policy "camera=(), microphone=(), geolocation=(), interest-cohort=()"`, `X-Frame-Options "SAMEORIGIN"`, `Content-Security-Policy "frame-ancestors 'self'"`, `-Server`.
     - `@api path /api/*` → `reverse_proxy api:3001 { flush_interval -1; transport http { read_timeout 60s } }`.
     - Fallback `handle` → `reverse_proxy frontend:3000`.
  2. **`{$LEXON_S3_HOST}`:**
     - Proxies **only** `seaweedfs:8333` with `request_body { max_size 512MB }`, `Strict-Transport-Security`, `X-Content-Type-Options "nosniff"`, `-Server`.
     - Strict CORS restricted exclusively to `https://{$LEXON_APP_HOST}` (allowing only `PUT` and `OPTIONS`, headers `content-type, x-amz-checksum-sha256`, `Access-Control-Max-Age: 300`); requests from foreign origins receive no `Access-Control-Allow-Origin` header; non-S3 methods/paths to master (`9333`), filer (`8888`), or volume admin are never routed or exposed.
  3. **`{$LEXON_ADDIN_HOST}`:**
     - `root * /srv/word-add-in` (read-only mount, ready for F19) + `file_server`, with `Strict-Transport-Security`, `X-Content-Type-Options "nosniff"`, `Referrer-Policy "strict-origin-when-cross-origin"`, `Permissions-Policy`, `Content-Security-Policy "default-src 'self'; script-src 'self' https://appsforoffice.microsoft.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://{$LEXON_APP_HOST}; frame-ancestors https://*.officeapps.live.com https://*.sharepoint.com 'self'"`, `-Server`.
- Neither `otel-collector` nor `sentry-relay` has any Caddy route or upstream entry.

### S2 — Production & Staging Compose + Docker Secrets (`*_FILE`)

- **`infra/compose.prod.yml`** (standalone production Compose file; does **not** alter `docker-compose.yml` except adding `security_opt: [no-new-privileges:true]` to `x-runtime` in `docker-compose.yml`):
  - **Networks:** `ingress` (`internal: false`), `edge` (`internal: true`, subnet `${EDGE_SUBNET:-172.30.240.0/24}`), `s3-edge` (`internal: true`), `core` (`internal: true`), `sandbox` (`internal: true`), `egress` (`internal: false`).
  - **Resource profile (`LEX-ARC-001 §5.3`, 32 GB / 8 vCPU VPS):**
    - `postgres`: `4g` / `2` CPU / `pids_limit: 256` (`core`)
    - `valkey`: `1g` / `0.5` CPU / `pids_limit: 128` (`core`, `--maxmemory 768mb --maxmemory-policy noeviction --appendonly yes --appendfsync everysec`)
    - `seaweedfs`: `1g` / `0.5` CPU / `pids_limit: 256` (`core`, `s3-edge`, zero published ports)
    - `api`: `1536m` / `1` CPU / `pids_limit: 256` (`edge`, `core`, `egress`)
    - `frontend`: `768m` / `0.5` CPU / `pids_limit: 256` (`edge` ONLY, zero secrets)
    - `ai-worker`: `1g` / `1` CPU / `pids_limit: 256` (`core`, `egress`)
    - `dispatcher`: `256m` / `0.25` CPU / `pids_limit: 128` (`core`)
    - `document-worker`: `3g` / `2` CPU / `pids_limit: 512` (`core`, `sandbox`, `/tmp` tmpfs `3g`)
    - `libreoffice-sandbox`: `2g` / `1` CPU / `pids_limit: 256` (`sandbox`)
    - `clamav`: `3g` / `1` CPU / `pids_limit: 128` (`sandbox`)
    - `caddy` (`256m`/`0.25`, `ingress`/`edge`/`s3-edge`), `clamav-freshclam` (`256m`/`0.1`, `egress`), `otel-collector` (`256m`/`0.25`, `edge`/`core`/`egress`), `sentry-relay` (`256m`/`0.25`, `edge`/`core`/`egress`), `backup-egress` (`64m`/`0.1`, `core`/`egress`) — ~1 GB combined.
  - **Universal hardening on every production service:** `init: true`, `read_only: true` (with explicit bounded `tmpfs` mounts for required writable dirs), `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, explicit non-root `user`, explicit `pids_limit`, explicit `mem_limit` & `cpus`, explicit `healthcheck`.
  - **Forbidden in production Compose:** zero `mailpit`, zero `clamav-seed`, zero `AUTH_LOCAL_DEVELOPMENT=true`, zero host-published ports on any service other than `caddy` (`80`, `443`).
  - **Docker secrets (`secrets:` top-level referencing `${LEXON_SECRETS_DIR}/<name>`):** mounted ONLY into services that require them (`api`, `ai-worker`, `document-worker`, `dispatcher`, `postgres`, `valkey`, `seaweedfs`, `bootstrap`, `migrate`, `storage-bootstrap`, `admin-setup`, `sentry-relay`, `backup` jobs). **Zero** secrets mounted into `frontend`, `caddy`, `clamav`, `clamav-freshclam`, `libreoffice-sandbox`, or `otel-collector`.
- **`infra/compose.staging.yml` (16 GB staging override):**
  - Lowers memory limits (`postgres: 2g`, `clamav: 1536m`, `document-worker: 2g`, `libreoffice-sandbox: 1536m`, `api: 1g`, `ai-worker: 768m`, `frontend: 512m`) so total ≤ 11 GB, and sets `CLAMD_CONF_ConcurrentDatabaseReload: "no"` on `clamav` (`LEX-ARC-001 §5.3`).
- **`*_FILE` secret loader (`backend/src/config/secret-env.ts`):**
  - `resolveSecretEnv(env: Record<string, string | undefined>): Record<string, string | undefined>` called inside `loadRuntimeConfig`, `runDatabaseSetup`, `provisionStorage`, and `runDeletionLedgerCommand`.
  - Covers every sensitive env key (`DATABASE_*_URL`, `DATABASE_*_PASSWORD`, `LEXON_SETUP_DATABASE_URL`, `VALKEY_*_URL`, `VALKEY_PASSWORD`, `AUTH_SECRET`, `AUTH_AUDIT_HMAC_SECRET`, `DOCUMENT_OBJECT_KEK`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `OPENROUTER_API_KEY`, `SMTP_URL`, `SENTRY_DSN`).
  - **Fail-closed rules:** (1) both `KEY` and `KEY_FILE` non-empty → throws `RuntimeConfigurationError([KEY])`; (2) `KEY_FILE` not absolute, unreadable, not a regular file, or empty/whitespace-only after stripping trailing `\r?\n` → throws `RuntimeConfigurationError([KEY])` with **zero** secret bytes or filesystem contents in error messages or logs; (3) `KEY_FILE` unset → preserves `env[KEY]` unchanged.

### S3 — Container Hardening & Live Network-Isolation Proofs

- Static policy test (`scripts/test/prod-compose-policy.spec.mjs`) renders both `infra/compose.prod.yml` and `infra/compose.prod.yml + infra/compose.staging.yml` via `docker compose config --format json` and asserts every S2 invariant.
- Live network-isolation test (`scripts/test/prod-network-isolation.spec.mjs` or `backend/test/integration/network-isolation.spec.ts`) spins up an isolated `COMPOSE_PROJECT_NAME=lexon-f20-netiso-<pid>` subset with ephemeral loopback ports (strict `finally` teardown) and proves:
  1. A probe container on `edge` (`frontend`'s exact network) fails to connect to `postgres:5432`, `valkey:6379`, `seaweedfs:8333`, and `1.1.1.1:443`.
  2. Probe containers on `sandbox` and `core`+`sandbox` (`document-worker`, `libreoffice-sandbox`, `clamav`) fail to connect to `1.1.1.1:443`.
  3. Production Caddy (`infra/Caddyfile.prod` with `LEXON_CADDY_TLS_DIRECTIVE=tls internal`) passes `caddy validate`, proxies `/api/*` with unbuffered SSE flushing, proxies `/` to frontend, emits all required security headers, exposes only S3 data-plane on `LEXON_S3_HOST` with restricted CORS (rejecting master/filer/admin paths), serves static assets on `LEXON_ADDIN_HOST`, and refuses external requests to OTel Collector or Sentry Relay.

### S4 — Backups (`pgBackRest` + `rclone sync`), Window W = 35 Days

- **`infra/postgres/Dockerfile`:** installs pinned `pgbackrest=2.60.1-1.pgdg12+1` (`apt-get install -y --no-install-recommends pgbackrest=2.60.1-1.pgdg12+1`), keeping existing `indonesian.stop` and `lexon_legal.syn` untouched and leaving `docker-compose.yml` dev/E2E behavior 100% unchanged (`archive_mode=off` unless `postgresql.prod.conf` is passed).
- **`infra/backup/postgresql.prod.conf`:** sets `shared_buffers = 1GB`, `wal_level = replica`, `archive_mode = on`, `archive_timeout = 900` (RPO ≤ 15m), `archive_command = 'pgbackrest --config=/etc/pgbackrest/pgbackrest.conf --stanza=lexon archive-push %p'`.
- **`infra/backup/pgbackrest.conf.tmpl` & `infra/backup/pgbackrest-backup.sh`:** configures `repo1-type=s3`, `repo1-cipher-type=aes-256-cbc`, `repo1-retention-full-type=time`, `repo1-retention-full=35` (W = 35 days), `repo1-s3-uri-style=path`, `start-fast=y`, reading S3 credentials and cipher passphrase from `/run/secrets/*` at runtime (never committed in plaintext).
- **`infra/backup/rclone.conf.tmpl` & `infra/backup/rclone-sync.sh`:** runs pinned `rclone/rclone:1.76.0@sha256:7cbeec24...` as non-root `1000:1000` (`read_only: true`, `cap_drop: [ALL]`) syncing SeaweedFS encrypted objects into an off-site S3 bucket wrapped in an rclone `crypt` remote (`filename_encryption=standard`, `directory_name_encryption=true`), propagating deletions via `rclone sync`, with off-site bucket versioning + 35-day `NoncurrentVersionExpiration` lifecycle rule (W = 35 days, RPO ≤ 1h schedule).

### S5 — Deletion-Ledger Export/Replay CLI & Executable Spike S5 Restore Drill

- **Zero database schema migrations:** reads existing `ops.deletion_ledger` (`0074_library.sql`).
- **Contract (`shared/src/deletion-ledger.ts`):**
  ```ts
  export const DeletionLedgerExportEntrySchema = z
    .object({
      schemaVersion: z.literal(1),
      id: z.uuid(),
      orgId: z.uuid(),
      resourceType: z.literal('document'),
      resourceId: z.uuid(),
      documentVersionIds: z.array(z.uuid()).default([]),
      objectKeys: z.array(z.string().min(1)).default([]),
      actorUserId: z.uuid().optional(),
      deletedAt: z.iso.datetime({ offset: true }),
      basis: z.enum(['document_delete', 'project_cascade']),
    })
    .strict();
  ```
  Strictly K3 metadata only — `.strict()` rejects any unknown/K1 field on both export and replay.
- **CLI (`backend/src/infrastructure/db/deletion-ledger-command.ts` + `deletion-ledger-replay.ts`):**
  - `export --output <path>`: connects via `DATABASE_MIGRATOR_URL` (`*_FILE`-capable), streams `ops.deletion_ledger` ordered by `(created_at, id)`, validates every record through `DeletionLedgerExportEntrySchema`, writes atomic `0600` JSONL, prints K3 count JSON only.
  - `replay --input <path>`: connects via `DATABASE_MIGRATOR_URL` + S3 credentials (`*_FILE`-capable), parses & validates every JSONL line **before** mutating anything (fail-closed on malformed JSONL), then for each entry:
    1. Queries `ops.document_deletion_object_keys(org_id, resource_id)` and unions with exported `objectKeys`.
    2. Deletes every S3 object key (`DeleteObjectCommand`; `404`/`NoSuchKey` treated as already absent; any real error fails non-zero).
    3. Deletes `app.documents WHERE org_id = $1 AND id = $2` (cascading `document_versions`, `document_chunks`, `document_version_ocr_pages`) and `app.document_deletion_work WHERE org_id = $1 AND document_id = $2`.
    4. Ensures the append-only `ops.deletion_ledger` row exists (`INSERT ... ON CONFLICT (org_id, id) DO NOTHING`) so subsequent exports remain complete.
    5. Runs a post-replay verification pass asserting 0 matching DB rows and `HeadObject` 404 on every replayed S3 key; exits non-zero if any entry remains. Re-running `replay` is 100% idempotent.
- **Executable Spike S5 Restore Drill (`backend/test/integration/restore-drill-s5.spec.ts` + `infra/backup/restore-drill.sh`):**
  - Isolated Docker network + ephemeral `infra/postgres` + primary SeaweedFS + off-site backup SeaweedFS (zero host port collisions, strict `finally` teardown).
  - Seeds Org A (surviving document + multi-segment >128 KiB per-org AES-256-GCM encrypted S3 object + second document slated for deletion) and Org B (isolation probe).
  - Runs real `pgBackRest` AES-256-CBC full backup + WAL switch/archive AND real `rclone/rclone:1.76.0` `crypt` `rclone sync` to off-site backup SeaweedFS.
  - Performs post-backup deletion via `ops.document_mark_deleted` (populating `ops.deletion_ledger`) and exports JSONL via `deletion-ledger-command.js export`.
  - Destroys primary Postgres + SeaweedFS volumes, restores fresh Postgres from `pgBackRest` backup (PITR before deletion so the deleted document temporarily reappears) and fresh SeaweedFS from `rclone crypt`, runs `deletion-ledger-command.js replay` twice (idempotency proof), and asserts:
    1. Surviving Org A rows intact; RLS enabled & forced (`relrowsecurity` & `relforcerowsecurity`); Org B cross-tenant query returns 0 rows; no-context query returns 0 rows.
    2. Surviving Org A encrypted S3 object decrypts cleanly on both full read AND partial `Range` read spanning 64 KiB segment boundaries.
    3. Post-backup deleted document, its versions/chunks, and its S3 object(s) are absent after replay.
    4. Second replay invocation exits 0 with 0 mutations.
    5. Elapsed drill duration (RTO measurement) logged and recorded in `docs/references/F20-acceptance.md` against the RTO ≤ 8h target.

### S6 — OpenTelemetry Collector & Operational Metrics (`LEX-ARC-001 §7.1`)

- **`infra/otel-collector/config.yaml`** (on `otel/opentelemetry-collector-contrib:0.166.0@sha256:3e18fe04...`):
  - `receivers.otlp`: HTTP `0.0.0.0:4318`, gRPC `0.0.0.0:4317`.
  - `extensions.health_check`: `0.0.0.0:13133`.
  - `processors.memory_limiter`: `limit_mib: 192`, `spike_limit_mib: 48`, `check_interval: 1s`.
  - `processors.transform/k3_allowlist` (`error_mode: propagate`):
    - **Traces:** `keep_keys(resource.attributes, ["service.name", "service.version", "deployment.environment"])`, `keep_keys(span.attributes, ["service.name", "runId", "stepId", "operationId", "attemptId", "model", "provider", "status", "safeCode", "http.request.method", "http.response.status_code", "http.route", "queue.name", "pipeline.stage", "valkey.prefix", "kind", "reason", "runtime"])`, `truncate_all(span.attributes, 128)`, `set(span.status.message, "")`, plus clearing all `spanevent` attributes/names so exception messages/stack traces cannot leak.
    - **Metrics:** `keep_keys(resource.attributes, ["service.name", "service.version", "deployment.environment"])`, `keep_keys(datapoint.attributes, ["service.name", "queue.name", "pipeline.stage", "valkey.prefix", "kind", "reason", "status", "runtime", "alarm"])`, `truncate_all(datapoint.attributes, 128)`.
  - `processors.batch`: `timeout: 2s`, `send_batch_size: 256`.
  - `exporters.otlphttp`: `${env:OTEL_EXPORTER_OTLP_ENDPOINT}`. No logs pipeline.
- **Backend instrumentation (`backend/src/infrastructure/telemetry/`):**
  - Promote `@opentelemetry/exporter-metrics-otlp-http@0.223.2` and `@opentelemetry/sdk-metrics@2.12.1` (already in `pnpm-lock.yaml`) to direct deps in `backend/package.json`.
  - `startRuntimeTelemetry({ collectorUrl, serviceName, metricExportIntervalMs })` exports both K3-sanitized spans (`SafeSpanExporter`) and OTLP metrics across all four entrypoints (`api`, `ai-worker`, `document-worker`, `dispatcher`); `startAiTelemetry` stays as a backward-compatible wrapper.
  - `OperationalMetrics` (`operational-metrics.ts`) + `ValkeyMemorySampler` (`valkey-memory-sampler.ts`):
    - `lexon.queue.latency_ms` (Histogram, `queue.name`) wired in `QueueConsumer` for all queues (`ai-interactive`, `ai-batch`, `document`, `doc-ocr`, `doc-convert`).
    - `lexon.document.stage.duration_ms` (Histogram, `pipeline.stage`) and `lexon.document.failure_total` (Counter, `pipeline.stage`, `reason`) wired in document pipeline stages (`scanning`, `validating`, `converting`, `extracting`, `chunking`, `ocr`, `preview`).
    - `lexon.valkey.prefix_memory_bytes` (Gauge, `valkey.prefix`: `'bull:' | 'run:' | 'rl:'`), `lexon.valkey.memory_utilization_ratio` (Gauge), `lexon.valkey.memory_alarm` (Gauge `0 | 1`, alarm when `used_memory / maxmemory >= 0.70`, `LEX-ARC-001 §5.4`) sampled periodically via bounded `SCAN` + `MEMORY USAGE <key> SAMPLES 5` + `INFO memory` + `CONFIG GET maxmemory` on `dispatcher`.
    - `lexon.sse.active_connections` (UpDownCounter per API process) wired on `StreamHub` subscribe/close.
    - `lexon.outbox.oldest_pending_age_ms` (Gauge) sampled in `OutboxDispatcher`.
- **Frontend Next.js server instrumentation (`frontend/src/instrumentation.ts`):**
  - Exports `register()` and `onRequestError()` guarded by `NEXT_RUNTIME === 'nodejs'` and env presence (`LEXON_OTEL_COLLECTOR_URL` / `SENTRY_RELAY_URL`); uses standard `fetch` (zero Node builtins, zero new frontend deps, zero UI/DOM/CSS changes).
- **Automated K1/K2 negative test (`backend/test/integration/otel-collector-scrubbing.spec.ts`):**
  - Sends synthetic K1/K2 spans (with forbidden attributes, span events, and status message canaries) and metrics into the real `otel/opentelemetry-collector-contrib:0.166.0` container and asserts allowlisted K3 data arrives at the local capture sink with **0** forbidden keys or canary values surviving.

### S7 — Sentry Relay & `POST /api/telemetry/sentry-tunnel`

- **`infra/sentry-relay/config.yml` & `infra/sentry-relay/pii-policy.json`:**
  - Runs `ghcr.io/getsentry/relay:26.11.0@sha256:730b1ade...` as `65532:65532`, `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `pids_limit: 128`, `mem_limit: 256m`, `cpus: 0.25`, on `[edge, core, egress]`, never exposed through Caddy.
  - `relay.mode: managed`, `host: 0.0.0.0`, `port: 3000`, `upstream: ${SENTRY_UPSTREAM_URL}`; healthcheck `["/bin/relay", "healthcheck", "--config", "/etc/relay", "--mode", "live"]`.
  - `pii-policy.json` defines canonical `datascrubbingSettings` + `piiConfig` K1/K2 scrubbing rules (stripping `prompt`, `documentText`, `documentContent`, `chunk`, `authorization`, `cookie`, `password`, `token`, `secret`, `apiKey`, `kek`, `dek`, `email`, Bearer/JWT tokens, Indonesian NIK/NPWP).
- **Backend tunnel (`backend/src/infrastructure/telemetry/sentry-tunnel.middleware.ts` + `sentry-tunnel.service.ts` + `backend/src/config/telemetry-config.ts`):**
  - Mounted inside `TelemetryModule.forRuntime('api')` via `NestModule.configure` for `POST telemetry/sentry-tunnel` (zero edits to `root.module.ts` or unrelated domain modules).
  - Enforces fail-closed checks in order:
    1. Tunnel configured (`SENTRY_RELAY_URL` + non-empty `SENTRY_TUNNEL_ALLOWED_DSNS`) → else `503`.
    2. Same-origin check (`Origin` if present must match `config.auth.origin`, `sec-fetch-site !== 'cross-site'`) → else `403`.
    3. `Content-Type` media type ∈ `{application/x-sentry-envelope, text/plain}` → else `400`.
    4. Valkey-backed rate limit (`rate-limiter-flexible`, prefix `rl:sentry-tunnel:`, keyed by trusted client IP via `AUTH_TRUSTED_PROXIES`, fail-open to local per-process limiter if Valkey is unavailable per `LEX-ARC-001 §5.4`) → else `429`.
    5. Raw stream byte cap ≤ `SENTRY_TUNNEL_MAX_BODY_BYTES` (default & max 256 KiB); aborts mid-stream with `413` on overflow; empty body → `400`.
    6. Parses **only** line 1 (≤ 8 KiB) JSON header, extracts `dsn`, parses `URL`, validates exact `(host, projectId, publicKey)` match against `SENTRY_TUNNEL_ALLOWED_DSNS` (numeric `projectId`, no path traversal, no query/fragment). Invalid header/DSN → `400`; non-allowlisted DSN → `403`.
    7. Forwards **only** raw envelope bytes to `${SENTRY_RELAY_URL}/api/${matched.projectId}/envelope/` (target host NEVER derived from request DSN — zero SSRF; browser `Cookie`/`Authorization` headers NEVER forwarded) with `AbortSignal.timeout(SENTRY_TUNNEL_TIMEOUT_MS)` → `200`/`202` on Relay 2xx, `503` on upstream failure/timeout.
    8. Never logs envelope bodies or K1 payloads.
- **K3-scrubbed Sentry client hooks (`beforeSend`):**
  - `backend/src/infrastructure/telemetry/sentry-client.ts` (wired into all 4 backend entrypoints only when `SENTRY_DSN` + `SENTRY_RELAY_URL` are set) and `frontend/src/lib/sentry-client.ts` (minimal browser hook posting to `/api/telemetry/sentry-tunnel` with `credentials: 'omit'`, enabled only when `NEXT_PUBLIC_SENTRY_DSN` is set). Both enforce a strict K3 `beforeSend` scrubber.
- **Automated negative tests:**
  - `backend/test/integration/sentry-tunnel.spec.ts`: foreign DSN (`403`), malformed/missing DSN (`400`), path-traversal projectId (`400`/`403`), oversized >256 KiB (`413`), bad Content-Type (`400`), cross-site Origin (`403`), rate limit (`429`), unconfigured/down upstream (`503`), valid allowlisted envelope (`200`/`202` without `Cookie`/`Authorization` forwarding), zero K1 strings in logs.
  - `backend/test/integration/sentry-relay-scrubbing.spec.ts`: real `ghcr.io/getsentry/relay:26.11.0` container in `managed` mode backed by local mock Sentry upstream serving `infra/sentry-relay/pii-policy.json`; verifies synthetic K1/K2 canary payloads are scrubbed to **0** surviving canary strings before upstream capture sink.

### S8 — Operator Runbooks (`docs/operations/`)

- `docs/operations/deploy-and-secrets.md`
- `docs/operations/host-hardening.md`
- `docs/operations/backup-and-restore.md`
- `docs/operations/observability.md`
- Automated path/command consistency verification in tests so every referenced file path, Compose flag, and env var exists in the repository.

### S9 — `LEX-TS-001` v1.17 Pin-Table & Supply-Chain Alignment

Proposed `LEX-TS-001` v1.17 additions (applied after STOP (a) owner sign-off):

1. **`config/container-images.env`** adds 3 digest-pinned entries (9 → 12 images):
   - `OTEL_COLLECTOR_IMAGE=otel/opentelemetry-collector-contrib:0.166.0@sha256:3e18fe04181de50bdd72e23ad4a4d6214b54351e63d496f1c58127cc4541ad7f`
   - `SENTRY_RELAY_IMAGE=ghcr.io/getsentry/relay:26.11.0@sha256:730b1adebcb8b2ee560c35a7804e905dc60a9d82959640a80d69db32c706285c`
   - `RCLONE_IMAGE=rclone/rclone:1.76.0@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466`
2. **`LEX-TS-001 §7` F20 exact dependency & tool pins table:** records the 3 images above, `pgbackrest=2.60.1-1.pgdg12+1` (PGDG package inside `infra/postgres/Dockerfile`), and the 2 direct backend promotions already in `pnpm-lock.yaml` (`@opentelemetry/exporter-metrics-otlp-http@0.223.2`, `@opentelemetry/sdk-metrics@2.12.1`).
3. **`LEX-TS-001 §10` License Notes:** adds rows for Sentry Relay (`FSL-1.1-Apache-2.0`, separate container service, non-competing internal/SaaS use permitted, converts to Apache-2.0 after 2 years), OpenTelemetry Collector Contrib (`Apache-2.0`), pgBackRest (`MIT`), and rclone (`MIT`).
4. **Supply-chain & CI guards updated in lockstep:** `scripts/container-images.mjs`, `scripts/compose-environment.mjs`, `renovate.json` (`[A-Z0-9_]+_IMAGE=`), `scripts/test/supply-chain.spec.mjs` (12 images + regex), `scripts/test/container-topology.spec.mjs` (12 images), `scripts/test/no-raw-env.spec.mjs` (new telemetry env vars). `osv-scanner.toml` retains **zero** allowlist exceptions.

### S10 — Track B Parallel Isolation & Cleanup Discipline

- Zero edits to UI components, CSS, DOM, prototypes, visual baselines, or Drizzle migrations.
- Existing `docker-compose.yml` and `infra/Caddyfile` remain intact for Track A and CI E2E shards.
- Every local/CI Docker Compose or container test introduced by F20 uses `COMPOSE_PROJECT_NAME=lexon-f20-*` and ephemeral loopback ports (`127.0.0.1:0:...` or `13000+`), tearing down all containers, networks, and volumes cleanly in `finally`.

## 5. Items flagged for owner sign-off at STOP (a)

1. **`LEX-TS-001` v1.17 pins & license note:** confirm the 3 new digest-pinned images (`otel/opentelemetry-collector-contrib:0.166.0`, `ghcr.io/getsentry/relay:26.11.0`, `rclone/rclone:1.76.0`), `pgbackrest=2.60.1-1.pgdg12+1` inside `infra/postgres/Dockerfile`, the 2 zero-lockfile-churn OTel metrics direct promotions, and the `LEX-TS-001 §10` license note for Sentry Relay (`FSL-1.1-Apache-2.0` as a separate service).
2. **Approach D1 (zero-dep fail-closed K3 Sentry Envelope client) vs D2 (`@sentry/node@11.23.0` + `@sentry/browser@11.23.0`):** confirm D1 is preferred (or direct D2 if the official JS SDK packages are required).
3. **Approach A1 (`pgBackRest` in `infra/postgres/` + single-upstream `backup-egress` Caddy proxy) and B1 (`ingress` + internal `edge` + internal `s3-edge` networks):** confirm both topology refinements satisfy `LEX-ARC-001 §2.2` and Acceptance Criterion 3.
