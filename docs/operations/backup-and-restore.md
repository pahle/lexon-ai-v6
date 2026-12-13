# Backup & restore runbook

Targets: **RPO <= 15 min** for the database, **RPO <= 1 h** for object
storage, **RTO <= 8 h** for full disaster recovery, retention window
**W = 35 days**.

## 1. What is backed up, and when

| Data             | Mechanism                                                 | Schedule                | RPO    |
| ---------------- | --------------------------------------------------------- | ----------------------- | ------ |
| Postgres cluster | pgBackRest full + diff + continuous WAL archiving         | weekly full, daily diff | 15 min |
| Object storage   | `infra/backup/rclone-sync.sh` through client-side `crypt` | hourly                  | 1 h    |
| Config & secrets | separate encrypted archive, stored outside data backups   | daily                   | 24 h   |

- `infra/backup/postgresql.prod.conf` enables WAL archiving into the
  pgBackRest stanza; `infra/backup/pgbackrest-backup.sh` runs the
  scheduled full/diff backups.
- The repository cipher is AES-256-CBC (`repo1-cipher-type`), so backup
  bytes are encrypted before they leave the host.
- `infra/backup/rclone-sync.sh` syncs object-storage buckets through an
  rclone `crypt` remote — the off-site provider only ever sees encrypted
  blobs. Run it with the `backup` argument on the hourly timer.

## 2. Retention (W = 35 days)

- `repo1-retention-full-type=time` with `repo1-retention-full=35` keeps
  35 days of full backup chains plus their WAL.
- The off-site object-storage bucket applies a 35-day
  `NoncurrentVersionExpiration` lifecycle so aged object versions expire
  automatically.
- Legal-hold or longer retention requires exporting the deletion ledger
  separately (see below), never weakening these expirations.
- Organization deletion ends with confirmed destruction of the organization
  DEK. Backup copies of rows and wrapped key material can physically persist
  until the 35-day window expires, but that residue is practically
  unrecoverable immediately after shredding because the DEK needed to unwrap
  it no longer exists. Complete eradication is therefore bounded by backup
  window W; do not claim immediate physical erasure from backups in customer
  or DPA wording.

## 3. Config & secrets backup (separate!)

Secret files and environment configuration are **never** part of the data
backups. Keep a separate, encrypted archive (operator key, offline media
or a distinct vault) of:

- every file in `LEXON_SECRETS_DIR` (mode `0440`, owner `root:lexon-secrets` — copy them with care),
- the hostnames/variables used at deploy time,
- `config/container-images.env` as deployed (it is in Git, but record the
  exact release checkout).

Restoring data backups without these secrets yields a stack that cannot
decrypt anything — treat the config/secrets backup as equally critical
and verify it quarterly.

## 4. KEK rotation

Document objects are encrypted with per-organization DEKs wrapped by the
key-encryption key `DOCUMENT_OBJECT_KEK_KID` / `DOCUMENT_OBJECT_KEK`.
Rotation never re-encrypts object payloads:

1. Generate the new KEK and store it as `DOCUMENT_OBJECT_KEK` with a new
   `DOCUMENT_OBJECT_KEK_KID` (the `kid` identifies the wrapping key).
2. Rewrap each organization DEK: decrypt the wrapped DEK with the
   previous key and re-wrap with the new `kid` — a metadata-only
   operation performed through the key-provider maintenance path.
3. Keep the previous KEK available until every wrapped DEK is rewrapped,
   then destroy it.

Because rotation is `kid`-based rewrapping, multi-gigabyte object stores
do not need re-encryption and rotation is an online operation.

## 5. Quarterly restore drill

`infra/backup/restore-drill.sh` executes the fully automated Spike S5
drill: it provisions an isolated Postgres+SeaweedFS environment, takes a
real pgBackRest backup and rclone-crypt object sync, destroys the
primaries, restores everything, replays the deletion ledger twice, and
verifies encryption/RLS/deletion invariants with a measured RTO. Run it
at least quarterly and record the `[SPIKE-S5-RTO]` output in the
operations log. Any failure blocks the next release.

## 6. Disaster recovery procedure

RTO target: <= 8 h. `infra/backup/restore.sh` performs the pgBackRest
restore onto a fresh host.

1. Provision the replacement host per `docs/operations/deploy-and-secrets.md`
   and `docs/operations/host-hardening.md` (LUKS, firewall, secrets).
2. Restore object storage from the off-site rclone `crypt` remote into a
   fresh bucket.
3. Restore Postgres: `infra/backup/restore.sh` (verifies the repository
   with `pgbackrest info` before restoring).
4. **Deletion-ledger export & double replay — mandatory before reopening
   traffic.** Any restore to a point-in-time before recent deletions
   resurrects deleted documents and objects. Re-apply them:
   - If a pre-disaster ledger export exists (export them routinely with
     `node backend/dist/infrastructure/db/deletion-ledger-command.js export --output <path>`),
     replay it; otherwise export the ledger rows that survived in the
     restored database itself.
   - Replay **twice** (the second run must report zero mutations):
     `node backend/dist/infrastructure/db/deletion-ledger-command.js replay --input <path>`.
   - The replay is fail-closed: it verifies zero residual rows in
     `app.documents` / `app.document_versions` / `app.document_chunks` and
     object absence before exiting zero. The `ops.deletion_ledger` table
     retains every row (idempotent `ON CONFLICT DO NOTHING`).
   - Ledger JSONL is explicitly versioned. `schemaVersion: 1` is the original
     strict document-entry shape and is still used for legacy document bases;
     `schemaVersion: 2` carries `resourceType`/`resourceId` plus object,
     stream, and cache key arrays for newer deletion bases. Replay validates
     every line before mutation and dispatches by version/resource type. For
     v2 rows it also uses the Valkey lane (`VALKEY_STREAMS_URL`) to delete and
     verify stream/cache keys; a missing keyspace lane or surviving key fails
     the replay.
   - Do **not** start Caddy or reopen traffic before the second replay
     completes cleanly.
5. Run staged startup (`docs/operations/deploy-and-secrets.md`), verify
   `/api/health`, then reopen traffic.
6. Record the measured RTO and any divergence in the operations log.
