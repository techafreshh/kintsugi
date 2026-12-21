#!/usr/bin/env bash
# Restic helpers for operator scripts (issue #116). Defaults to a local repo
# at <KINTSUGI_BACKUP_DIR>/restic with a generated 0600 password file; falls
# back to a mounted restic/restic container when host `restic` is unavailable.
# shellcheck shell=bash

_RESTIC_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -z "${_KINTSUGI_ENV_READY:-}" ]]; then
  # shellcheck source=env.sh
  source "$_RESTIC_LIB_DIR/env.sh"
fi

RESTIC_OUTPUT_SCRIPT="$_RESTIC_LIB_DIR/restic-output.mjs"
RESTIC_PASSWORD_MODE=""
RESTIC_PASSWORD_FILE_ABS=""

restic_load_config() {
  RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-restic}"
  RESTIC_IMAGE="${RESTIC_IMAGE:-restic/restic:latest}"
  mkdir -p "$KINTSUGI_BACKUP_DIR"
  if [[ -n "${RESTIC_PASSWORD:-}" ]]; then
    RESTIC_PASSWORD_MODE="env"
    export RESTIC_PASSWORD
  elif [[ -n "${RESTIC_PASSWORD_FILE:-}" ]]; then
    RESTIC_PASSWORD_FILE_ABS="$(resolve_project_path "$RESTIC_PASSWORD_FILE")"
    if [[ ! -f "$RESTIC_PASSWORD_FILE_ABS" ]]; then
      echo "restic: RESTIC_PASSWORD_FILE does not exist: $RESTIC_PASSWORD_FILE_ABS" >&2
      return 1
    fi
    RESTIC_PASSWORD_MODE="file"
  else
    local default_file="$KINTSUGI_BACKUP_DIR/restic-password"
    if [[ ! -f "$default_file" ]]; then
      local generated tmp_file
      generated="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
      tmp_file="$(mktemp "$KINTSUGI_BACKUP_DIR/.restic-password-XXXXXX")"
      ( umask 077; printf '%s\n' "$generated" >"$tmp_file" )
      chmod 600 "$tmp_file"
      # Publish atomically; a concurrent invocation may win the link and its
      # password file must be reused rather than overwritten.
      ln "$tmp_file" "$default_file" 2>/dev/null || true
      rm -f "$tmp_file"
      if [[ ! -s "$default_file" ]]; then
        echo "restic: could not create password file: $default_file" >&2
        return 1
      fi
    fi
    RESTIC_PASSWORD_FILE_ABS="$default_file"
    RESTIC_PASSWORD_MODE="file"
  fi
  export KINTSUGI_BACKUP_DIR RESTIC_REPOSITORY RESTIC_IMAGE
}

# Executes restic from the backup directory so staged relative paths resolve
# identically for the host binary and the mounted container fallback.
run_restic() {
  if command -v restic >/dev/null 2>&1; then
    (
      cd "$KINTSUGI_BACKUP_DIR"
      export RESTIC_REPOSITORY
      if [[ "$RESTIC_PASSWORD_MODE" == "file" ]]; then
        export RESTIC_PASSWORD_FILE="$RESTIC_PASSWORD_FILE_ABS"
        unset RESTIC_PASSWORD || true
      else
        export RESTIC_PASSWORD
        unset RESTIC_PASSWORD_FILE || true
      fi
      exec restic "$@"
    )
    return $?
  fi
  if ! command -v docker >/dev/null 2>&1; then
    echo "restic: neither restic nor docker is available" >&2
    return 127
  fi
  if ! docker info >/dev/null 2>&1; then
    echo "restic: restic is not installed and the docker daemon is unreachable" >&2
    return 127
  fi
  local -a args=(run --rm --user "$(id -u):$(id -g)" \
    -e HOME=/tmp -e RESTIC_CACHE_DIR=/tmp/restic-cache \
    -v "$KINTSUGI_BACKUP_DIR:/backup" -w /backup)
  if [[ "$RESTIC_REPOSITORY" = /* ]]; then
    mkdir -p "$RESTIC_REPOSITORY"
    args+=(-v "$RESTIC_REPOSITORY:$RESTIC_REPOSITORY")
  fi
  if [[ "$RESTIC_PASSWORD_MODE" == "file" ]]; then
    args+=(-v "$RESTIC_PASSWORD_FILE_ABS:/run/restic-password:ro" \
      -e RESTIC_PASSWORD_FILE=/run/restic-password)
  else
    export RESTIC_PASSWORD
    args+=(-e RESTIC_PASSWORD)
  fi
  args+=(-e "RESTIC_REPOSITORY=$RESTIC_REPOSITORY")
  args+=("$RESTIC_IMAGE" "$@")
  docker "${args[@]}"
}

# Initializes the repository once; init chatter goes to stderr so callers can
# keep stdout reserved for machine-readable output.
restic_ensure_repo() {
  if run_restic cat config >/dev/null 2>&1; then
    return 0
  fi
  run_restic init >&2
}

restic_latest_snapshot_id() {
  local output
  output="$(run_restic snapshots --json)" || return 1
  printf '%s' "$output" | node "$RESTIC_OUTPUT_SCRIPT" snapshots
}

restic_restore_snapshot() {
  local snapshot_id="$1"
  local target_rel="$2"
  run_restic restore "$snapshot_id" --target "$target_rel"
}
