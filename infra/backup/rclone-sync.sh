#!/bin/sh
# Encrypted off-site object-storage replication (F20 spec S4). Runs the
# digest-pinned rclone image as a hardened, non-root, read-only container:
# renders rclone.conf from Docker secrets under umask 077 into a scratch
# directory removed on exit, obscuring the crypt password and salt through
# ephemeral `rclone obscure` invocations. `rclone sync` propagates deletions;
# the 35-day retention window is enforced by off-site bucket versioning plus
# its NoncurrentVersionExpiration lifecycle rule.
#
# Usage:
#   rclone-sync.sh backup     primary SeaweedFS -> crypt-wrapped off-site
#   rclone-sync.sh restore    crypt-wrapped off-site -> restore target
#
# Configuration environment variables:
#   LEXON_SECRETS_DIR      secret directory (default /run/secrets)
#   SOURCE_BUCKET          primary bucket name (default lexon-objects)
#   SOURCE_S3_ENDPOINT     primary gateway endpoint (default seaweedfs:8333)
#   OFFSITE_S3_PROVIDER    rclone provider token (default Other)
#   OFFSITE_S3_ENDPOINT    off-site endpoint host[:port] (required)
#   OFFSITE_S3_REGION      off-site region (default us-east-1)
#   OFFSITE_S3_BUCKET      off-site bucket name (required)
#   OFFSITE_S3_PATH_STYLE  true/false (default true)
#   RESTORE_BUCKET         target bucket for restore (default SOURCE_BUCKET)
#   RCLONE_NETWORK         optional docker network to attach (default none)
set -eu
umask 077

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(CDPATH='' cd -- "$script_dir/../.." && pwd)

# The pinned image always comes from the supply-chain manifest, never from
# an operator-overridable variable.
RCLONE_IMAGE=$(sed -n 's/^RCLONE_IMAGE=//p' "$repo_root/config/container-images.env")
if [ -z "$RCLONE_IMAGE" ]; then
  echo "error: RCLONE_IMAGE missing from config/container-images.env" >&2
  exit 2
fi

SECRETS_DIR=${LEXON_SECRETS_DIR:-/run/secrets}
TEMPLATE="$script_dir/rclone.conf.tmpl"
SOURCE_BUCKET=${SOURCE_BUCKET:-lexon-objects}
SOURCE_S3_ENDPOINT=${SOURCE_S3_ENDPOINT:-seaweedfs:8333}
OFFSITE_S3_PROVIDER=${OFFSITE_S3_PROVIDER:-Other}
OFFSITE_S3_REGION=${OFFSITE_S3_REGION:-us-east-1}
OFFSITE_S3_PATH_STYLE=${OFFSITE_S3_PATH_STYLE:-true}
RESTORE_BUCKET=${RESTORE_BUCKET:-$SOURCE_BUCKET}

for variable in OFFSITE_S3_ENDPOINT OFFSITE_S3_BUCKET; do
  eval "value=\${$variable:-}"
  if [ -z "$value" ]; then
    echo "error: set $variable" >&2
    exit 2
  fi
done

action=${1:-}
case "$action" in
  backup|restore) ;;
  *)
    echo "usage: $0 backup|restore" >&2
    exit 2
    ;;
esac

read_secret() {
  if [ ! -f "$SECRETS_DIR/$1" ]; then
    echo "error: missing secret $1 in $SECRETS_DIR" >&2
    exit 2
  fi
  cat "$SECRETS_DIR/$1"
}

escape_sed() {
  printf '%s' "$1" | sed -e 's/[&|\\]/\\&/g'
}

scratch=$(mktemp -d "${TMPDIR:-/tmp}/rclone-sync.XXXXXX")
chmod 0700 "$scratch"
trap 'rm -rf "$scratch"' EXIT INT TERM

network_args=""
if [ -n "${RCLONE_NETWORK:-}" ]; then
  network_args="--network $RCLONE_NETWORK"
fi

# Hardened container execution: non-root, read-only rootfs, every capability
# dropped, no privilege escalation, writable space limited to a small tmpfs.
run_rclone_image() {
  # shellcheck disable=SC2086
  docker run --rm \
    --user 1000:1000 \
    --read-only \
    --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=16777216,uid=1000,gid=1000,mode=0700 \
    $network_args \
    "$@"
}

# Obscure the crypt password and salt using the pinned image itself. rclone's
# obscuring is reversible by design — the protection boundary is the secret
# file plus the short-lived hardened container, never the obscure transform.
crypt_password=$(read_secret rclone_crypt_password)
crypt_salt=$(read_secret rclone_crypt_password2)
obscured_password=$(printf '%s' "$crypt_password" | run_rclone_image -i "$RCLONE_IMAGE" obscure -)
obscured_salt=$(printf '%s' "$crypt_salt" | run_rclone_image -i "$RCLONE_IMAGE" obscure -)

source_key=$(read_secret s3_access_key)
source_secret=$(read_secret s3_secret_key)
offsite_key=$(read_secret rclone_offsite_key)
offsite_secret=$(read_secret rclone_offsite_key_secret)

config="$scratch/rclone.conf"
sed \
  -e "s|__SOURCE_S3_KEY__|$(escape_sed "$source_key")|g" \
  -e "s|__SOURCE_S3_KEY_SECRET__|$(escape_sed "$source_secret")|g" \
  -e "s|__SOURCE_S3_ENDPOINT__|$(escape_sed "$SOURCE_S3_ENDPOINT")|g" \
  -e "s|__OFFSITE_S3_PROVIDER__|$(escape_sed "$OFFSITE_S3_PROVIDER")|g" \
  -e "s|__OFFSITE_S3_KEY__|$(escape_sed "$offsite_key")|g" \
  -e "s|__OFFSITE_S3_KEY_SECRET__|$(escape_sed "$offsite_secret")|g" \
  -e "s|__OFFSITE_S3_ENDPOINT__|$(escape_sed "$OFFSITE_S3_ENDPOINT")|g" \
  -e "s|__OFFSITE_S3_REGION__|$(escape_sed "$OFFSITE_S3_REGION")|g" \
  -e "s|__OFFSITE_S3_PATH_STYLE__|$(escape_sed "$OFFSITE_S3_PATH_STYLE")|g" \
  -e "s|__OFFSITE_S3_BUCKET__|$(escape_sed "$OFFSITE_S3_BUCKET")|g" \
  -e "s|__CRYPT_PASSWORD_OBSCURED__|$(escape_sed "$obscured_password")|g" \
  -e "s|__CRYPT_SALT_OBSCURED__|$(escape_sed "$obscured_salt")|g" \
  "$TEMPLATE" >"$config"
# Readable by the in-container rclone user (1000) regardless of the host
# operator UID, matching scripts/compose-environment.mjs; the scratch
# directory itself stays operator-private at 0700.
chmod 0444 "$config"

# --fast-list minimizes round-trips on large object counts; sync propagates
# source deletions into the crypt remote, and the off-site bucket's versioned
# 35-day lifecycle keeps the retention window recoverable.
if [ "$action" = backup ]; then
  run_rclone_image \
    -v "$config:/config/rclone/rclone.conf:ro" \
    "$RCLONE_IMAGE" \
    sync "source:$SOURCE_BUCKET" "offsite-crypt:" \
    --fast-list \
    --config /config/rclone/rclone.conf
else
  run_rclone_image \
    -v "$config:/config/rclone/rclone.conf:ro" \
    "$RCLONE_IMAGE" \
    sync "offsite-crypt:" "source:$RESTORE_BUCKET" \
    --fast-list \
    --config /config/rclone/rclone.conf
fi
