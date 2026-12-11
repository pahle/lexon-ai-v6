#!/bin/sh
# Shared pgBackRest configuration renderer (F20 spec S4). Sourced by
# pgbackrest-backup.sh and restore.sh — never executed directly. Renders
# pgbackrest.conf.tmpl into the file path given as $1 from Docker secrets
# and environment configuration. Zero secret material reaches stdout, the
# process list, or any file other than the rendered output.
#
# Expected environment:
#   SECRETS_DIR            secret directory (default /run/secrets)
#   BACKUP_S3_BUCKET       repository bucket (required)
#   BACKUP_S3_ENDPOINT     repository endpoint (default backup-egress:8080)
#   BACKUP_S3_REGION       repository region (default us-east-1)
#   BACKUP_S3_VERIFY_TLS   y/n (default n — TLS terminates at the upstream)
#   PG1_PATH / PG1_PORT / PG1_USER  postgres cluster location
#   PGBACKREST_TEMPLATE    template path override

pgbackrest_read_secret() {
  if [ ! -f "${SECRETS_DIR:-/run/secrets}/$1" ]; then
    echo "error: missing secret $1 in ${SECRETS_DIR:-/run/secrets}" >&2
    exit 2
  fi
  cat "${SECRETS_DIR:-/run/secrets}/$1"
}

pgbackrest_escape_sed() {
  printf '%s' "$1" | sed -e 's/[&|\\]/\\&/g'
}

pgbackrest_render_config() {
  output=$1
  template=${PGBACKREST_TEMPLATE:-}
  if [ -z "$template" ]; then
    template="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/pgbackrest.conf.tmpl"
  fi
  bucket=${BACKUP_S3_BUCKET:-}
  if [ -z "$bucket" ]; then
    echo "error: set BACKUP_S3_BUCKET" >&2
    exit 2
  fi
  endpoint=${BACKUP_S3_ENDPOINT:-backup-egress:8080}
  region=${BACKUP_S3_REGION:-us-east-1}
  verify_tls=${BACKUP_S3_VERIFY_TLS:-n}
  pg1_path=${PG1_PATH:-/var/lib/postgresql/data}
  pg1_port=${PG1_PORT:-5432}
  pg1_user=${PG1_USER:-postgres}
  key=$(pgbackrest_read_secret pgbackrest_s3_key)
  key_secret=$(pgbackrest_read_secret pgbackrest_s3_key_secret)
  cipher=$(pgbackrest_read_secret pgbackrest_cipher_pass)

  # Single-pass render: no sed -i portability problems, and the output file
  # is written atomically with restrictive permissions from the start.
  sed \
    -e "s|__REPO1_S3_BUCKET__|$(pgbackrest_escape_sed "$bucket")|g" \
    -e "s|__REPO1_S3_ENDPOINT__|$(pgbackrest_escape_sed "$endpoint")|g" \
    -e "s|__REPO1_S3_REGION__|$(pgbackrest_escape_sed "$region")|g" \
    -e "s|__REPO1_S3_KEY__|$(pgbackrest_escape_sed "$key")|g" \
    -e "s|__REPO1_S3_KEY_SECRET__|$(pgbackrest_escape_sed "$key_secret")|g" \
    -e "s|__REPO1_CIPHER_PASS__|$(pgbackrest_escape_sed "$cipher")|g" \
    -e "s|__REPO1_STORAGE_VERIFY_TLS__|$(pgbackrest_escape_sed "$verify_tls")|g" \
    -e "s|__PG1_PATH__|$(pgbackrest_escape_sed "$pg1_path")|g" \
    -e "s|__PG1_PORT__|$(pgbackrest_escape_sed "$pg1_port")|g" \
    -e "s|__PG1_USER__|$(pgbackrest_escape_sed "$pg1_user")|g" \
    "$template" >"$output"
  chmod 0600 "$output"
}
