#!/usr/bin/env bash
# Creates a restic snapshot of the Postgres database plus staged artifacts and
# prints the full snapshot id on stdout (issue #116).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/env.sh
source "$SCRIPT_DIR/lib/env.sh"
# shellcheck source=lib/postgres.sh
source "$SCRIPT_DIR/lib/postgres.sh"
# shellcheck source=lib/restic.sh
source "$SCRIPT_DIR/lib/restic.sh"

env_init
restic_load_config
mkdir -p "$KINTSUGI_BACKUP_DIR"

stage_dir="$(mktemp -d "$KINTSUGI_BACKUP_DIR/stage-XXXXXX")"
output_file="$(mktemp "$KINTSUGI_BACKUP_DIR/.backup-output-XXXXXX")"
cleanup() {
  rm -rf "$stage_dir" 2>/dev/null || true
  rm -f "$output_file" 2>/dev/null || true
}
trap cleanup EXIT

if [[ ! -d "$KINTSUGI_ARTIFACTS_DIR" ]]; then
  echo "backup: artifacts directory not found: $KINTSUGI_ARTIFACTS_DIR" >&2
  exit 1
fi
mkdir -p "$stage_dir/artifacts"
cp -a "$KINTSUGI_ARTIFACTS_DIR/." "$stage_dir/artifacts/"
artifact_files="$(find "$stage_dir/artifacts" -type f | wc -l | tr -d '[:space:]')"

postgres_dump_file "$stage_dir/postgres.sql"

created_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '{"created_at":"%s","database":"%s","artifact_files":%s}\n' "$created_at" "$POSTGRES_DB" "$artifact_files" \
  >"$stage_dir/manifest.json"

restic_ensure_repo
stage_rel="$(basename "$stage_dir")"
if ! run_restic backup --json "$stage_rel" >"$output_file"; then
  echo "backup: restic backup failed" >&2
  exit 1
fi

snapshot_id="$(node "$RESTIC_OUTPUT_SCRIPT" backup <"$output_file")"
if [[ ! "$snapshot_id" =~ ^[0-9a-fA-F]{64}$ ]]; then
  echo "backup: restic did not return a full snapshot id" >&2
  exit 1
fi
printf '%s\n' "$snapshot_id"
