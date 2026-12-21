# Shared operator-script .env loader and path defaults. Bash-only: reads
# repo-root `.env` without executing it and never overrides variables already
# exported by the caller.

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"

# Load KEY=VALUE assignments from a dotenv file. Blank/comment lines are
# skipped, optional `export ` prefixes and matching quotes are stripped, CRLF
# is normalized, and existing variables (including empty ones) win. Values are
# literal: no expansion, inline-comment stripping, or command substitution.
dotenv_load() {
  local file="${1:-${PROJECT_ROOT}/.env}"
  [[ -f "$file" && -r "$file" ]] || return 0

  local line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue

    if [[ "$line" == export[[:space:]]* ]]; then
      line="${line#export}"
      line="${line#"${line%%[![:space:]]*}"}"
    fi

    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"

    if (( ${#value} >= 2 )) && [[ "$value" == \"*\" || "$value" == \'*\' ]]; then
      local first="${value:0:1}"
      local last="${value:${#value}-1:1}"
      if [[ "$first" == "$last" ]]; then
        value="${value:1:${#value}-2}"
      fi
    fi

    if [[ -v "$key" ]]; then
      continue
    fi
    export "$key=$value"
  done < "$file"
}

resolve_project_path() {
  local value="$1"
  if [[ "$value" == /* ]]; then
    printf '%s\n' "$value"
  else
    value="${value#./}"
    printf '%s\n' "$PROJECT_ROOT/$value"
  fi
}

# Load the repo-root `.env` by default, or an explicit path when provided, then
# fill operator path/Postgres defaults without overriding loaded values.
env_init() {
  dotenv_load "${1:-${PROJECT_ROOT}/.env}"
  KINTSUGI_BACKUP_DIR="$(resolve_project_path "${KINTSUGI_BACKUP_DIR:-backups}")"
  KINTSUGI_ARTIFACTS_DIR="$(resolve_project_path "${KINTSUGI_ARTIFACTS_DIR:-data/artifacts}")"
  POSTGRES_HOST="${POSTGRES_HOST:-127.0.0.1}"
  POSTGRES_PORT="${POSTGRES_PORT:-5432}"
  POSTGRES_USER="${POSTGRES_USER:-kintsugi}"
  POSTGRES_DB="${POSTGRES_DB:-kintsugi}"
  export PROJECT_ROOT KINTSUGI_BACKUP_DIR KINTSUGI_ARTIFACTS_DIR
  export POSTGRES_HOST POSTGRES_PORT POSTGRES_USER POSTGRES_DB
  _KINTSUGI_ENV_READY=1
}

# Sourcing this helper is enough to populate the process environment.
if [[ -z "${_KINTSUGI_ENV_READY:-}" ]]; then
  env_init
fi
