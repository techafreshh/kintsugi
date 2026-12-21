#!/usr/bin/env bash
# Restore drill (issue #116): restores a snapshot into a uniquely named
# temporary database, verifies the seeded demo verified failure row, always
# drops the temporary database, and prints one JSON summary line.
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

snapshot_id="${1:-${RESTIC_SNAPSHOT_ID:-}}"
if [[ -z "$snapshot_id" ]]; then
  snapshot_id="$(restic_latest_snapshot_id)"
fi
if [[ ! "$snapshot_id" =~ ^[0-9a-fA-F]{64}$ ]]; then
  echo "restore-drill: snapshot id must be a full 64-char hex id" >&2
  exit 1
fi

failure_id="${KINTSUGI_RESTORE_DRILL_FAILURE_ID:-d2000000-0000-4000-8000-000000000001}"
tenant_id="${KINTSUGI_RESTORE_DRILL_TENANT_ID:-d0000000-0000-4000-8000-000000000001}"
if [[ ! "$failure_id" =~ ^[0-9a-fA-F-]{36}$ || ! "$tenant_id" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  echo "restore-drill: failure and tenant ids must be UUIDs" >&2
  exit 1
fi

restore_dir="$(mktemp -d "$KINTSUGI_BACKUP_DIR/restore-drill-XXXXXX")"
temp_db="kintsugi_restore_drill_$(date +%s)_$$"
temp_db="${temp_db//[^a-z0-9_]/_}"
db_created="0"

cleanup() {
  local exit_status=$?
  trap - EXIT
  if [[ "$db_created" == "1" ]]; then
    if ! postgres_drop_database "$temp_db" >/dev/null 2>&1; then
      echo "restore-drill: warning: could not drop temporary database $temp_db" >&2
    fi
  fi
  rm -rf "$restore_dir" 2>/dev/null || true
  exit "$exit_status"
}
trap cleanup EXIT

restore_rel="$(basename "$restore_dir")"
if ! restic_restore_snapshot "$snapshot_id" "$restore_rel" >&2; then
  echo "restore-drill: restic restore failed for snapshot $snapshot_id" >&2
  exit 1
fi

sql_file="$(find "$restore_dir" -type f -name postgres.sql ! -path "*/artifacts/*" -print -quit)"
if [[ -z "$sql_file" ]]; then
  echo "restore-drill: postgres.sql not found in snapshot $snapshot_id" >&2
  exit 1
fi
artifacts_dir="$(dirname "$sql_file")/artifacts"
if [[ ! -d "$artifacts_dir" ]]; then
  echo "restore-drill: staged artifacts directory missing from snapshot $snapshot_id" >&2
  exit 1
fi
artifact_files="$(find "$artifacts_dir" -type f | wc -l | tr -d '[:space:]')"
manifest_file="$(dirname "$sql_file")/manifest.json"
if [[ ! -f "$manifest_file" ]]; then
  echo "restore-drill: manifest.json missing from snapshot $snapshot_id" >&2
  exit 1
fi
if ! expected_files="$(node -e '
const fs = require("node:fs");
const parsed = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (!Number.isInteger(parsed.artifact_files) || parsed.artifact_files < 0) process.exit(1);
process.stdout.write(String(parsed.artifact_files));
' "$manifest_file" 2>/dev/null)"; then
  echo "restore-drill: manifest.json is missing a valid artifact_files count" >&2
  exit 1
fi
if [[ "$artifact_files" != "$expected_files" ]]; then
  echo "restore-drill: restored artifact count $artifact_files does not match manifest $expected_files" >&2
  exit 1
fi

postgres_create_database "$temp_db"
db_created="1"
postgres_restore_stdin "$temp_db" <"$sql_file" >/dev/null

if ! count="$(postgres_query "$temp_db" \
  "SET ROLE kintsugi_app; SET app.tenant_id = '$tenant_id'; SELECT count(*) FROM failures WHERE id = '$failure_id' AND status = 'verified' AND verified_at IS NOT NULL;" \
  | tail -n 1 | tr -d '[:space:]')"; then
  echo "restore-drill: kintsugi_app cannot query restored failures (missing role or grants)" >&2
  exit 1
fi
if [[ "$count" != "1" ]]; then
  found_status="$(postgres_query "$temp_db" \
    "SET app.tenant_id = '$tenant_id'; SELECT coalesce((SELECT status FROM failures WHERE id = '$failure_id'), 'missing');" \
    | tail -n 1 | tr -d '[:space:]')"
  echo "restore-drill: expected verified failure $failure_id, found status=${found_status:-missing}" >&2
  exit 1
fi

printf '{"ok":true,"snapshot_id":"%s","temp_database":"%s","verified_failure_id":"%s","status":"verified"}\n' \
  "$snapshot_id" "$temp_db" "$failure_id"
