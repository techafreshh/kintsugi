#!/usr/bin/env bash
# Postgres access helpers for operator scripts (issue #116). Prefers host
# `pg_dump`/`psql`; falls back to `docker compose exec -T db` when the compose
# db service is running so the scripts work on a compose-only host.
# shellcheck shell=bash

_POSTGRES_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -z "${_KINTSUGI_ENV_READY:-}" ]]; then
  # shellcheck source=env.sh
  source "$_POSTGRES_LIB_DIR/env.sh"
fi

_postgres_compose() {
  docker compose --project-directory "$PROJECT_ROOT" -f "$PROJECT_ROOT/docker-compose.yml" "$@"
}

_postgres_docker_db_running() {
  command -v docker >/dev/null 2>&1 || return 1
  _postgres_compose ps --status running --services </dev/null 2>/dev/null | grep -qx "db"
}

_postgres_can_use_docker() {
  case "${PG_HOST:-127.0.0.1}" in
    127.0.0.1|localhost|db) ;;
    *) return 1 ;;
  esac
  _postgres_docker_db_running
}

_postgres_host_env() {
  if [[ -n "${PG_PASSWORD:-}" ]]; then
    env PGHOST="$PG_HOST" PGPORT="$PG_PORT" PGUSER="$PG_USER" \
      PGDATABASE="$PG_DATABASE" PGPASSWORD="$PG_PASSWORD" "$@"
  else
    env PGHOST="$PG_HOST" PGPORT="$PG_PORT" PGUSER="$PG_USER" \
      PGDATABASE="$PG_DATABASE" "$@"
  fi
}

# Builds a target-database connection URI from DATABASE_URL while preserving
# its query string (TLS/options and other libpq parameters). The password is
# moved to PGPASSWORD by the caller so it never appears in argv.
_postgres_host_url_env() {
  local database="$1"
  shift
  local url
  url="$(DATABASE_URL="$PG_URL" POSTGRES_TARGET_DB="$database" node -e '
    const u = new URL(process.env.DATABASE_URL);
    u.pathname = "/" + encodeURIComponent(process.env.POSTGRES_TARGET_DB);
    u.password = "";
    process.stdout.write(u.toString());
  ')" || {
    echo "postgres: could not build connection URL for database: $database" >&2
    return 1
  }
  if [[ -n "${PG_PASSWORD:-}" ]]; then
    env PGPASSWORD="$PG_PASSWORD" "$@" --dbname="$url"
  else
    "$@" --dbname="$url"
  fi
}

# Resolves DATABASE_URL (when non-blank) or POSTGRES_* into PG_* variables.
postgres_resolve_config() {
  local url="${DATABASE_URL:-}"
  url="${url#"${url%%[![:space:]]*}"}"
  url="${url%"${url##*[![:space:]]}"}"
  if [[ -n "$url" ]]; then
    local -a parts=()
    mapfile -t parts < <(DATABASE_URL="$url" node -e '
      const u = new URL(process.env.DATABASE_URL);
      const dec = (v) => decodeURIComponent(v);
      const fields = [
        u.hostname,
        u.port || "5432",
        dec(u.username),
        u.password ? dec(u.password) : "",
        dec(u.pathname.replace(/^\//, "")),
      ];
      process.stdout.write(fields.join("\n") + "\n");
    ')
    if (( ${#parts[@]} < 5 )); then
      echo "postgres: could not parse DATABASE_URL" >&2
      return 1
    fi
    PG_HOST="${parts[0]}"
    PG_PORT="${parts[1]}"
    PG_USER="${parts[2]}"
    PG_PASSWORD="${parts[3]}"
    PG_DATABASE="${parts[4]}"
    PG_URL="$url"
  else
    PG_URL=""
    PG_HOST="${POSTGRES_HOST:-127.0.0.1}"
    PG_PORT="${POSTGRES_PORT:-5432}"
    PG_USER="${POSTGRES_USER:-kintsugi}"
    PG_PASSWORD="${POSTGRES_PASSWORD:-}"
    PG_DATABASE="${POSTGRES_DB:-kintsugi}"
  fi
}

# Dumps the configured database as plain SQL into the given file.
postgres_dump_file() {
  local output="$1"
  postgres_resolve_config || return 1
  mkdir -p "$(dirname "$output")"
  if command -v pg_dump >/dev/null 2>&1; then
    if [[ -n "${PG_URL:-}" ]]; then
      _postgres_host_url_env "$PG_DATABASE" pg_dump --no-owner --format=plain \
        --file="$output" || return 1
    else
      _postgres_host_env pg_dump --no-owner --format=plain \
        --file="$output" --dbname="$PG_DATABASE" || return 1
    fi
  elif _postgres_can_use_docker; then
    _postgres_compose exec -T db pg_dump -U "$PG_USER" -d "$PG_DATABASE" \
      --no-owner --format=plain >"$output" || return 1
  else
    echo "postgres: pg_dump not found on PATH and the compose db service is not running" >&2
    return 1
  fi
  if [[ ! -s "$output" ]]; then
    echo "postgres: pg_dump produced an empty dump" >&2
    return 1
  fi
}

# Runs one SQL statement/query against a database, returning tuple-only rows.
# Stdin is closed so setup queries never drain a dump piped to the final psql.
postgres_query() {
  local database="$1"
  local sql="$2"
  postgres_resolve_config || return 1
  if command -v psql >/dev/null 2>&1; then
    if [[ -n "${PG_URL:-}" ]]; then
      _postgres_host_url_env "$database" psql -X -q -t -A -v ON_ERROR_STOP=1 \
        --command="$sql" </dev/null
    else
      _postgres_host_env psql -X -q -t -A -v ON_ERROR_STOP=1 \
        --dbname="$database" --command="$sql" </dev/null
    fi
  elif _postgres_can_use_docker; then
    _postgres_compose exec -T db psql -X -q -t -A -v ON_ERROR_STOP=1 \
      -U "$PG_USER" --dbname="$database" --command="$sql" </dev/null
  else
    echo "postgres: psql not found on PATH and the compose db service is not running" >&2
    return 1
  fi
}

# Ensures the least-privilege application role exists before restoring GRANT
# statements into a fresh cluster; idempotent like migration 0002.
postgres_ensure_app_role() {
  postgres_query "postgres" "DO \$\$
BEGIN
  CREATE ROLE kintsugi_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
\$\$;" >/dev/null
}

# Restores a plain SQL dump from stdin into the target database, ensuring the
# application role exists so privilege GRANT statements apply.
postgres_restore_stdin() {
  local database="$1"
  postgres_resolve_config || return 1
  postgres_ensure_app_role || return 1
  if command -v psql >/dev/null 2>&1; then
    if [[ -n "${PG_URL:-}" ]]; then
      _postgres_host_url_env "$database" psql -X -q -v ON_ERROR_STOP=1
    else
      _postgres_host_env psql -X -q -v ON_ERROR_STOP=1 --dbname="$database"
    fi
  elif _postgres_can_use_docker; then
    _postgres_compose exec -T db psql -X -q -v ON_ERROR_STOP=1 -U "$PG_USER" --dbname="$database"
  else
    echo "postgres: psql not found on PATH and the compose db service is not running" >&2
    return 1
  fi
}

_validate_db_name() {
  local name="$1"
  if [[ ! "$name" =~ ^[a-z_][a-z0-9_]*$ ]]; then
    echo "postgres: unsafe database name: $name" >&2
    return 1
  fi
}

postgres_create_database() {
  local name="$1"
  _validate_db_name "$name" || return 1
  postgres_query "postgres" "CREATE DATABASE \"$name\"" >/dev/null
}

postgres_drop_database() {
  local name="$1"
  _validate_db_name "$name" || return 1
  postgres_query "postgres" "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)" >/dev/null
}
