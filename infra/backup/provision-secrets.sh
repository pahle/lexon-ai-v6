#!/bin/sh
# Provisions the Docker secret files infra/compose.prod.yml consumes into a
# target directory outside the repository. Existing files are never
# overwritten or printed; missing files are generated with mode 0440 under
# umask 077 for the dedicated numeric Lexon secret-reader group 32017.
#
# Internal secrets are generated locally. External operator-supplied secrets
# (smtp_url, openrouter_api_key, sentry_dsn, sentry_relay_credentials) are
# never invented: they are read from LEXON_INIT_SMTP_URL,
# LEXON_INIT_OPENROUTER_API_KEY, LEXON_INIT_SENTRY_DSN, and
# LEXON_INIT_SENTRY_RELAY_CREDENTIALS when set, and otherwise reported as
# operator-required without writing garbage values.
#
# Usage: provision-secrets.sh <target-directory>
set -eu

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  echo "usage: $0 <target-directory>" >&2
  exit 2
fi
target=$1
if [ -e "$target" ] && [ ! -d "$target" ]; then
  echo "error: $target exists and is not a directory" >&2
  exit 2
fi
mkdir -p "$target"
umask 077

random_hex() {
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
}

random_base64_32() {
  head -c 32 /dev/urandom | base64 | tr -d '\n'
}

# write_generated <name> <generator-command>: creates the file only when
# missing. The generator command writes the value to stdout.
write_generated() {
  name=$1
  generator=$2
  path="$target/$name"
  if [ -e "$path" ]; then
    echo "kept: $name (already provisioned)"
    return 0
  fi
  value=$(eval "$generator")
  printf '%s\n' "$value" >"$path"
  chmod 0440 "$path"
  echo "created: $name"
}

# write_external <name> <env-var>: copies the operator-supplied value when
# present; otherwise prints an operator-required reminder and writes nothing.
write_external() {
  name=$1
  variable=$2
  path="$target/$name"
  if [ -e "$path" ]; then
    echo "kept: $name (already provisioned)"
    return 0
  fi
  eval "value=\${$variable:-}"
  if [ -z "$value" ]; then
    echo "operator-required: $name (set $variable and re-run to provision it)"
    return 0
  fi
  printf '%s\n' "$value" >"$path"
  chmod 0440 "$path"
  echo "created: $name"
}

# read_secret <name>: reads a stored value for composing derived secrets.
read_secret() {
  cat "$target/$1"
}

# --- internal secrets -------------------------------------------------------
write_generated postgres_admin_password random_hex
write_generated database_migrator_password random_hex
write_generated database_app_password random_hex
write_generated database_auth_password random_hex
write_generated database_setup_password random_hex
write_generated valkey_password random_hex
write_generated auth_secret random_hex
write_generated auth_audit_hmac_secret random_hex
# DOCUMENT_OBJECT_KEK decodes to exactly 32 bytes (AES-256 key-encryption
# key); readDocumentObjectKeys rejects any other length.
write_generated document_object_kek random_base64_32
write_generated s3_access_key random_hex
write_generated s3_secret_key random_hex

database_name=${DATABASE_NAME:-lexon}

# --- derived connection URLs ------------------------------------------------
derived() {
  name=$1
  path="$target/$name"
  if [ -e "$path" ]; then
    echo "kept: $name (already provisioned)"
    return 0
  fi
  value=$2
  printf '%s\n' "$value" >"$path"
  chmod 0440 "$path"
  echo "created: $name"
}

# One evaluation pass: passwords are hex-only, so URL embedding needs no
# escaping. Each derived URL uses its least-privilege role; the setup URL
# uses lexon_setup (never the postgres superuser).
postgres_admin=$(read_secret postgres_admin_password)
migrator_pw=$(read_secret database_migrator_password)
app_pw=$(read_secret database_app_password)
auth_pw=$(read_secret database_auth_password)
setup_pw=$(read_secret database_setup_password)
valkey_pw=$(read_secret valkey_password)

derived database_admin_url "postgresql://postgres:${postgres_admin}@postgres:5432/postgres"
derived database_migrator_url "postgresql://lexon_migrator:${migrator_pw}@postgres:5432/${database_name}"
derived database_app_url "postgresql://lexon_app:${app_pw}@postgres:5432/${database_name}"
derived database_auth_url "postgresql://lexon_auth:${auth_pw}@postgres:5432/${database_name}"
derived lexon_setup_database_url "postgresql://lexon_setup:${setup_pw}@postgres:5432/${database_name}"
# All Valkey logical databases stay on /0: per-use isolation is the URL
# prefix configuration, matching scripts/compose-environment.mjs.
derived valkey_queue_url "redis://:${valkey_pw}@valkey:6379/0"
derived valkey_streams_url "redis://:${valkey_pw}@valkey:6379/0"
derived valkey_limiter_url "redis://:${valkey_pw}@valkey:6379/0"

# --- s3 gateway identity config ---------------------------------------------
s3_config_path="$target/s3_config"
if [ -e "$s3_config_path" ]; then
  echo "kept: s3_config (already provisioned)"
else
  access=$(read_secret s3_access_key)
  secret=$(read_secret s3_secret_key)
  cat >"$s3_config_path" <<JSON
{
  "identities": [
    {
      "name": "lexon",
      "credentials": [
        { "accessKey": "$access", "secretKey": "$secret" }
      ],
      "actions": ["Admin", "Read", "List", "Tagging", "Write"]
    }
  ]
}
JSON
  chmod 0440 "$s3_config_path"
  echo "created: s3_config"
fi

# --- backup infrastructure secrets ------------------------------------------
write_generated pgbackrest_cipher_pass random_hex
write_generated rclone_crypt_password random_hex
write_generated rclone_crypt_password2 random_hex
write_external pgbackrest_s3_key LEXON_INIT_PGBACKREST_S3_KEY
write_external pgbackrest_s3_key_secret LEXON_INIT_PGBACKREST_S3_KEY_SECRET
write_external rclone_offsite_key LEXON_INIT_RCLONE_OFFSITE_KEY
write_external rclone_offsite_key_secret LEXON_INIT_RCLONE_OFFSITE_KEY_SECRET

# --- external operator-supplied secrets -------------------------------------
write_external smtp_url LEXON_INIT_SMTP_URL
write_external openrouter_api_key LEXON_INIT_OPENROUTER_API_KEY
write_external sentry_dsn LEXON_INIT_SENTRY_DSN
write_external sentry_relay_credentials LEXON_INIT_SENTRY_RELAY_CREDENTIALS

# Docker Compose file-backed secrets are bind-mounted, so service-level
# uid/gid/mode attributes cannot remap them. Keep every file root:32017 and
# mode 0440 on the production host; secret-consuming containers receive
# numeric supplementary group 32017 through group_add in compose.prod.yml.
chmod 0750 "$target"
find "$target" -type f -exec chmod 0440 {} +
if [ "$(id -u)" -eq 0 ]; then
  chown 0:32017 "$target"
  find "$target" -type f -exec chown 0:32017 {} +
else
  echo "warning: run as root on the production host so files become root:32017" >&2
fi

echo "done: secrets provisioned in $target"
