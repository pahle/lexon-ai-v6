#!/bin/sh
# pgBackRest operator entrypoint (F20 spec S4). Runs inside the postgres
# container (or any context with the backup secrets mounted): renders
# pgbackrest.conf from /run/secrets/* into a mktemp file under umask 077,
# removes it on exit, and never prints secret material.
#
# Usage:
#   pgbackrest-backup.sh --type=full|diff|incr   run a backup
#   pgbackrest-backup.sh stanza-create           initialize the stanza
#   pgbackrest-backup.sh check                   verify archiving/config
#   pgbackrest-backup.sh info                    list repository contents
set -eu
umask 077

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=pgbackrest-render.sh
. "$script_dir/pgbackrest-render.sh"

command=${1:-}
case "$command" in
  --type=full|--type=diff|--type=incr)
    type=${command#--type=}
    action="backup --type=$type"
    ;;
  stanza-create|check|info)
    action=$command
    ;;
  *)
    echo "usage: $0 --type=full|diff|incr | stanza-create | check | info" >&2
    exit 2
    ;;
esac

config=$(mktemp "${TMPDIR:-/tmp}/pgbackrest.conf.XXXXXX")
trap 'rm -f "$config"' EXIT INT TERM
pgbackrest_render_config "$config"

# shellcheck disable=SC2086
exec pgbackrest --config="$config" --stanza=lexon $action
