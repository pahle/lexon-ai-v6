#!/bin/sh
# Operator restore orchestration (F20 spec S4/S5). Restores a fresh
# PostgreSQL data directory from pgBackRest and a fresh object bucket from
# the crypt-wrapped off-site copy, then — without exception — replays the
# deletion ledger before traffic is reopened. Restoring to a point before a
# deletion temporarily resurrects the object; the ledger replay is the only
# mechanism that re-applies the deletion, so this script fails closed when
# --ledger-file is missing, unreadable, or the replay itself fails.
#
# Usage (inside a context that can reach pgbackrest and Docker):
#   restore.sh --ledger-file <path> [--skip-postgres] [--skip-objects]
#
# Required environment: the same BACKUP_S3_* / OFFSITE_S3_* settings and
# /run/secrets layout pgbackrest-backup.sh and rclone-sync.sh consume.
# REPLAY_COMMAND overrides the deletion-ledger replay invocation for drills.
set -eu
umask 077

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=pgbackrest-render.sh
. "$script_dir/pgbackrest-render.sh"

ledger_file=""
skip_postgres=0
skip_objects=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --ledger-file)
      ledger_file=$2
      shift 2
      ;;
    --ledger-file=*)
      ledger_file=${1#--ledger-file=}
      shift
      ;;
    --skip-postgres)
      skip_postgres=1
      shift
      ;;
    --skip-objects)
      skip_objects=1
      shift
      ;;
    *)
      echo "usage: $0 --ledger-file <path> [--skip-postgres] [--skip-objects]" >&2
      exit 2
      ;;
  esac
done

if [ -z "$ledger_file" ]; then
  echo "error: --ledger-file is mandatory — restoring without the deletion" >&2
  echo "       ledger would silently resurrect deleted objects." >&2
  exit 2
fi
if [ ! -f "$ledger_file" ]; then
  echo "error: ledger file is unreadable" >&2
  exit 2
fi

echo "restore: step 1/3 postgres pgbackrest restore"
if [ "$skip_postgres" -eq 0 ]; then
  # The postgres service must already be stopped by the operator; pgBackRest
  # refuses a hot cluster by itself as a second line of defense.
  config=$(mktemp "${TMPDIR:-/tmp}/pgbackrest.conf.XXXXXX")
  trap 'rm -f "$config"' EXIT INT TERM
  pgbackrest_render_config "$config"
  # `info` verifies repository reachability and backup presence without
  # requiring a running cluster — `check` would fail outright on the
  # stopped/fresh data directory a restore host presents.
  pgbackrest --config="$config" --stanza=lexon info
  pgbackrest --config="$config" --stanza=lexon restore
  rm -f "$config"
  trap - EXIT INT TERM
else
  echo "restore: postgres step skipped by operator flag"
fi

echo "restore: step 2/3 object storage crypt restore"
if [ "$skip_objects" -eq 0 ]; then
  "$script_dir/rclone-sync.sh" restore
else
  echo "restore: object step skipped by operator flag"
fi

echo "restore: step 3/3 mandatory deletion-ledger replay"
REPLAY_COMMAND=${REPLAY_COMMAND:-node backend/dist/infrastructure/db/deletion-ledger-command.js replay}
# The replay runs twice: idempotency is part of the contract, and a crash
# between the two runs must leave the system no worse than a single replay.
# shellcheck disable=SC2086
$REPLAY_COMMAND --input "$ledger_file"
# shellcheck disable=SC2086
$REPLAY_COMMAND --input "$ledger_file"
echo "restore: deletion-ledger replay complete — safe to reopen traffic"
