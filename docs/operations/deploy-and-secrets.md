# Deploy & secrets runbook

Production deployment of Lexon on a single VPS per `LEX-ARC-001 §5.3`.
Everything here assumes a fresh operator shell at the repository root of a
release checkout.

## 1. VPS profile

| Tier    | vCPU | RAM   | Disk        | Compose overlay                                        |
| ------- | ---- | ----- | ----------- | ------------------------------------------------------ |
| prod    | 8    | 32 GB | NVMe (LUKS) | `infra/compose.prod.yml`                               |
| staging | 4    | 16 GB | NVMe        | `infra/compose.prod.yml` + `infra/compose.staging.yml` |

The staging overlay (`infra/compose.staging.yml`) shrinks resource limits
and sets `ConcurrentDatabaseReload: no` on ClamAV so signature reloads fit
in 16 GB RAM.

## 2. Host prerequisites

- Docker Engine 24+ with the compose plugin.
- LUKS full-disk encryption verified (see `docs/operations/host-hardening.md`).
- Firewall inbound allowlist: 80, 443, operator SSH only.
- DNS A records for the three public hosts.

## 3. Secret provisioning

Secrets live **outside the repository** and are mounted as Docker secrets.
They are generated once, mode `0440` under umask 077, owned by
`root:lexon-secrets` (numeric group `32017`), and never printed or
overwritten. Docker Compose file-backed secrets are bind-mounted; the
numeric group is what lets the non-root container processes read exactly the
secret files mounted into them.

Create the dedicated host group once, add the deploy operator to it, and
start a new login session so the supplementary group is active:

```sh
sudo groupadd --system --gid 32017 lexon-secrets 2>/dev/null || true
sudo usermod -aG lexon-secrets "$USER"   # log out/in afterwards
```

Provision in a root shell because `/etc/lexon/secrets` and the ownership
change require root:

```sh
sudo -i
cd /opt/lexon/release   # the release checkout
export LEXON_SECRETS_DIR=/etc/lexon/secrets
export LEXON_INIT_SMTP_URL='smtps://user:pass@relay.example:465'
export LEXON_INIT_OPENROUTER_API_KEY='sk-or-…'   # external, operator-supplied
export LEXON_INIT_SENTRY_DSN='https://…@sentry.example/1'   # optional
export LEXON_INIT_PGBACKREST_S3_KEY='…'          # off-site backup bucket
export LEXON_INIT_PGBACKREST_S3_KEY_SECRET='…'
sh infra/backup/provision-secrets.sh "$LEXON_SECRETS_DIR"
ls -l "$LEXON_SECRETS_DIR"   # every file must be -r--r----- root lexon-secrets
exit
```

- `infra/backup/provision-secrets.sh` generates internal secrets itself.
- External values (`smtp_url`, `openrouter_api_key`, `sentry_dsn`,
  `sentry_relay_credentials`, `pgbackrest_s3_key*`) are never invented: the
  script reports them as operator-required when the matching `LEXON_INIT_*`
  variable is unset. Compose fails closed until they exist.
- `sentry_relay_credentials` is a managed-mode Relay keypair, not a Sentry
  API token. Generate it with the pinned Relay image when enabling Sentry:

```sh
set -a; . ./config/container-images.env; set +a
sudo docker run --rm "$SENTRY_RELAY_IMAGE" credentials generate --stdout \
  | sudo tee "$LEXON_SECRETS_DIR/sentry_relay_credentials" >/dev/null
sudo sh infra/backup/provision-secrets.sh "$LEXON_SECRETS_DIR"   # re-applies 0440 root:32017
```

- Rotating a secret means replacing the file and recreating the affected
  service; there is no in-place secret mutation path.

## 4. Image pins

After leaving the root provisioning shell, make the secret path visible to
the deploy operator as well; every subsequent compose command in this
runbook runs as that operator, not as root:

```sh
export LEXON_SECRETS_DIR=/etc/lexon/secrets
```

All runtime images are digest-pinned in `config/container-images.env`.
Source it (compose files reference the variables) before every compose
invocation:

```sh
set -a; . ./config/container-images.env; set +a
docker compose -f infra/compose.prod.yml config --quiet   # validates pins + secrets wiring
```

`docker compose … config` failing means an unset variable, a missing
secret file, or a malformed override — fix before continuing.

## 5. Public hosts & TLS

`infra/Caddyfile.prod` terminates TLS for exactly three hosts:

- `LEXON_APP_HOST` — the application (API + frontend).
- `LEXON_S3_HOST` — the object-storage endpoint, strict CORS, no console.
- `LEXON_ADDIN_HOST` — the static Word add-in host.

```sh
export LEXON_APP_HOST=app.example.id
export LEXON_S3_HOST=s3.example.id
export LEXON_ADDIN_HOST=addin.example.id
```

Nothing else is exposed; the OTel collector, Sentry relay, Valkey, and
Postgres never leave the internal networks.

## 6. Staged startup

Startup is ordered; do not start the traffic-bearing services before the
one-shot jobs succeed:

```sh
docker compose -f infra/compose.prod.yml up --wait bootstrap
docker compose -f infra/compose.prod.yml up --wait migrate
docker compose -f infra/compose.prod.yml up --wait storage-bootstrap
docker compose -f infra/compose.prod.yml up -d
docker compose -f infra/compose.prod.yml up --wait admin-setup   # first deploy only
```

- `bootstrap` runs schema bootstrap, `migrate` applies all migrations,
  `storage-bootstrap` creates buckets/policies.
- `admin-setup` mints the first organization owner exactly once on a new
  deployment; capture its one-time output and destroy the terminal scrollback.

## 7. Health verification

```sh
curl -fsS "https://$LEXON_APP_HOST/api/health"   # expect {"status":"ok"}
docker compose -f infra/compose.prod.yml ps      # zero restarts
```

## 8. Deploy rollback checklist

1. Re-deploy the previous release checkout with the same
   `LEXON_SECRETS_DIR` — secrets are release-independent.
2. Database migrations are forward-only: if the new release already
   migrated, restore with `docs/operations/backup-and-restore.md` instead
   of rolling back in place.
3. Verify `/api/health`, then re-open traffic (Caddy is the only ingress).
4. Record the rollback reason in the operations log with the exact image
   digests from `config/container-images.env` that were running.
