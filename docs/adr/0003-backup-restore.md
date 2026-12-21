# ADR 0003 — Restic backups and temporary-database restore drill

## Context

A self-hosted deployment needs a repeatable backup of both the Postgres state
and the artifact volume, plus a way to prove a backup actually restores. Restic
gives encrypted, content-addressed snapshots; the restore must not risk the
live database and must clean up after itself.

## Decision

- `scripts/backup.sh` dumps Postgres as plain SQL into a staging directory
  inside `KINTSUGI_BACKUP_DIR` with ownership stripped but privileges kept, so
  the `kintsugi_app` GRANTs survive restore; it copies `KINTSUGI_ARTIFACTS_DIR`
  (which must exist) into the same stage, writes a small non-secret manifest,
  and runs `restic backup --json`. It parses the summary line and prints the
  full 64-character snapshot id on stdout; staging artifacts are removed on
  exit.
- `scripts/restore-drill.sh` restores either an explicit snapshot id
  (`$1` or `RESTIC_SNAPSHOT_ID`) or the newest snapshot via
  `restic snapshots --json`, ensures the `kintsugi_app` role exists (fresh
  clusters lack the migration-created role), creates a uniquely named
  `kintsugi_restore_drill_*` temporary database, restores the dump, asserts
  the seeded demo verified failure (`DEMO_FAILURE_VERIFIED_ID`, status
  `verified`, non-null `verified_at`) exists while running as
  `SET ROLE kintsugi_app`, checks the restored artifact file count matches the
  snapshot manifest, prints one JSON summary line, and always drops the
  temporary database and restore directory in an exit trap.
- Defaults keep backup state outside git: `KINTSUGI_BACKUP_DIR=./backups`
  (gitignored), local restic repository `./backups/restic`, and a generated
  mode-600 `./backups/restic-password`. `RESTIC_REPOSITORY`,
  `RESTIC_PASSWORD`, and `RESTIC_PASSWORD_FILE` override those defaults.
- Shell libraries under `scripts/lib/` resolve the repo root from their own
  path, load `.env` without overriding exported variables, prefer host
  `pg_dump`/`psql`/`restic`, and fall back to the compose `db` service or a
  mounted `restic/restic` container when those binaries are absent.
- Scripts resolve connection settings from `DATABASE_URL` or `POSTGRES_*` and
  never print passwords or repository credentials.

## Consequences

- The restore drill needs a Postgres role that can create and drop temporary
  databases (the compose `kintsugi` superuser can) and demo data seeded before
  the backup (`npm run demo:seed`).
- Restic repository encryption is only as safe as the password file or
  environment value the operator supplies; offsite credentials and scheduling
  remain operator choices.
- The legacy root `Dockerfile` and v1 SQLite store are unaffected.
