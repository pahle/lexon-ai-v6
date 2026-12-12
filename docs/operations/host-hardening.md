# Host hardening runbook

Single-VPS production hardening baseline. Verify each item at provisioning
time and after every OS maintenance window.

## 1. LUKS full-disk encryption

The database, object store, and backups all land on the host disk, so the
disk itself must be encrypted at rest:

```sh
lsblk -o NAME,TYPE,MOUNTPOINT            # root must sit on a "crypt" device
cryptsetup status cryptroot              # expect "is active" with LUKS2 header
```

If `lsblk` shows the root filesystem directly on a plain partition, the
host is **not** compliant — reprovision; encryption cannot be retrofitted
to a running root volume safely.

## 2. Host firewall (inbound)

Use `nftables` directly or `ufw` — either is acceptable, both must produce
this exact inbound shape:

- allow `80/tcp` and `443/tcp` (Caddy is the only ingress),
- allow the operator SSH port from operator networks only,
- drop everything else inbound.

```sh
# nftables
nft list ruleset | grep -E 'dport (80|443|22)'
# or ufw
ufw status verbose
```

## 3. Egress allowlist

Restrict outbound traffic from the Docker `egress` subnet to exactly what
the stack needs:

| Purpose                    | Destination                                 |
| -------------------------- | ------------------------------------------- |
| `freshclam` ClamAV updates | ClamAV CDN mirrors (database.clamav.net)    |
| AI inference               | OpenRouter API (openrouter.ai)              |
| Transactional email        | the configured SMTP relay host              |
| Telemetry export           | the OTel Collector export endpoint upstream |
| Error reporting            | the Sentry upstream (behind `sentry-relay`) |
| Off-site backups           | the backup S3 endpoint, via `backup-egress` |

The backup traffic is funneled through the dedicated `backup-egress`
Caddy proxy (`infra/backup/backup-egress.Caddyfile`) so the allowlist can
pin a single internal hop instead of a broad internet rule. The
`otel-collector` and `sentry-relay` containers sit on their own isolated
networks and have no direct internet path other than their upstreams.

## 4. Docker daemon hardening

- Every service runs `no-new-privileges` and drops capabilities (already
  encoded in `infra/compose.prod.yml` — do not weaken overrides).
- Bounded json-file logging so the disk cannot fill with logs:

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "16m", "max-file": "4" }
}
```

in `/etc/docker/daemon.json` (restart Docker after editing).

- No service runs as root inside its container except where the pinned
  upstream image requires it transiently; verify with:

```sh
docker compose -f infra/compose.prod.yml exec api id -u   # expect non-zero
```

## 5. Host OS baseline

- Automatic security updates enabled.
- SSH key-only authentication, root login disabled.
- Time synchronization active (pgBackRest retention math and TLS depend
  on correct time).
- No additional listening services besides sshd — audit with
  `ss -tlnp` and compare against the firewall allowlist.

## 6. Secrets hygiene

- `LEXON_SECRETS_DIR` lives outside the repository, mode `0440` files,
  owned by `root:lexon-secrets` (numeric group `32017`) (see `docs/operations/deploy-and-secrets.md`).
- Never copy secret files into the repository, containers' writable
  layers, or backup payloads other than the dedicated encrypted
  config/secrets backup described in
  `docs/operations/backup-and-restore.md`.
