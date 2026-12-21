import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static deployment/ops contract (issue #116): Dockerfiles, compose, ADRs,
 * README, env names, script syntax/modes, and secret hygiene — no Docker or
 * Postgres needed so this runs in ordinary CI.
 */

const read = (file: string): string => readFileSync(file, "utf8");

describe("deployment files and docs exist", () => {
  const files = [
    "apps/server/Dockerfile",
    "apps/web/Dockerfile",
    "docker-compose.yml",
    ".dockerignore",
    ".gitignore",
    ".env.example",
    "data/artifacts/.gitkeep",
    "scripts/backup.sh",
    "scripts/restore-drill.sh",
    "scripts/uptime-check.sh",
    "scripts/uptime-check.mjs",
    "scripts/lib/env.sh",
    "scripts/lib/postgres.sh",
    "scripts/lib/restic.sh",
    "scripts/lib/restic-output.mjs",
    "docs/adr/README.md",
    "docs/adr/0001-container-deployment.md",
    "docs/adr/0002-structured-logging.md",
    "docs/adr/0003-backup-restore.md",
    "docs/adr/0004-uptime-monitoring.md",
  ];
  for (const file of files) {
    it(`ships ${file}`, () => {
      expect(existsSync(file), file).toBe(true);
    });
  }
});

describe("ADR records", () => {
  const adrs = [
    "docs/adr/0001-container-deployment.md",
    "docs/adr/0002-structured-logging.md",
    "docs/adr/0003-backup-restore.md",
    "docs/adr/0004-uptime-monitoring.md",
  ];
  for (const file of adrs) {
    it(`${file} records context, decision, and consequences`, () => {
      const text = read(file);
      expect(text).toMatch(/^# ADR /m);
      expect(text).toMatch(/^## Context$/m);
      expect(text).toMatch(/^## Decision$/m);
      expect(text).toMatch(/^## Consequences$/m);
    });
  }

  it("ADR index links every record", () => {
    const index = read("docs/adr/README.md");
    for (const name of [
      "0001-container-deployment.md",
      "0002-structured-logging.md",
      "0003-backup-restore.md",
      "0004-uptime-monitoring.md",
    ]) {
      expect(index).toContain(name);
    }
  });
});

describe("operator environment variables", () => {
  const envExample = read(".env.example");
  const keys = [
    "POSTGRES_HOST",
    "WEB_PORT",
    "KINTSUGI_API_URL",
    "KINTSUGI_BACKUP_DIR",
    "RESTIC_REPOSITORY",
    "RESTIC_PASSWORD",
    "RESTIC_PASSWORD_FILE",
    "RESTIC_IMAGE",
    "RESTIC_SNAPSHOT_ID",
    "KINTSUGI_RESTORE_DRILL_FAILURE_ID",
    "KINTSUGI_RESTORE_DRILL_TENANT_ID",
    "KINTSUGI_HEALTH_URL",
    "KINTSUGI_UPTIME_TIMEOUT_SECONDS",
    "KINTSUGI_UPTIME_INTERVAL_SECONDS",
  ];

  it("lists every new operator variable as a blank active .env.example assignment", () => {
    for (const key of keys) {
      expect(envExample, `.env.example missing ${key}=`).toMatch(
        new RegExp(`^${key}=$`, "m"),
      );
    }
  });

  it("documents every new operator variable in the README configuration table", () => {
    const readme = read("README.md");
    for (const key of keys) {
      expect(readme, `README missing ${key}`).toContain(`\`${key}\``);
    }
  });
});

describe("secret hygiene in deployment artifacts", () => {
  const files = [
    "docker-compose.yml",
    "Dockerfile",
    "apps/server/Dockerfile",
    "apps/web/Dockerfile",
    ".env.example",
    "scripts/backup.sh",
    "scripts/restore-drill.sh",
    "scripts/uptime-check.mjs",
    "docs/adr/0001-container-deployment.md",
    "docs/adr/0002-structured-logging.md",
    "docs/adr/0003-backup-restore.md",
    "docs/adr/0004-uptime-monitoring.md",
  ];

  it("never embeds an encryption-key or API-key value", () => {
    for (const file of files) {
      const text = read(file);
      expect(text, file).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*=\s*["']?[A-Za-z0-9+/=_-]{8,}/);
      expect(text, file).not.toMatch(/\b(?:API_KEY|TOKEN_SECRET)\s*=\s*["']?[A-Za-z0-9_/-]{8,}/);
    }
  });

  it("keeps .env ignored and the artifact mount placeholder tracked", () => {
    const gitignore = read(".gitignore");
    expect(gitignore).toMatch(/^\.env$/m);
    expect(gitignore).toMatch(/^backups\/$/m);
    expect(gitignore).toContain("!data/artifacts/.gitkeep");
    expect(read(".dockerignore")).toMatch(/^backups\/$/m);
    expect(read(".dockerignore")).toMatch(/^\.env$/m);
  });

  it("keeps core compose services secret-free interpolations and required password", () => {
    const compose = read("docker-compose.yml");
    expect(compose).toContain("${POSTGRES_PASSWORD:?");
    expect(compose).not.toContain("${POSTGRES_PASSWORD:-");
    expect(compose).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*[:=]\s*["']?[0-9a-f]{16,}/i);
  });
});

describe("scripts and package aliases", () => {
  const executable = [
    "scripts/backup.sh",
    "scripts/restore-drill.sh",
    "scripts/uptime-check.sh",
    "scripts/uptime-check.mjs",
  ];
  const shells = [
    "scripts/lib/env.sh",
    "scripts/lib/postgres.sh",
    "scripts/lib/restic.sh",
    "scripts/backup.sh",
    "scripts/restore-drill.sh",
    "scripts/uptime-check.sh",
  ];

  it("marks operator entry scripts executable", () => {
    for (const file of executable) {
      expect(statSync(file).mode & 0o111, file).not.toBe(0);
    }
  });

  it("passes bash syntax checks for every shell library and script", () => {
    for (const file of shells) {
      expect(() => execFileSync("bash", ["-n", file], { stdio: "pipe" }), file).not.toThrow();
    }
  });

  it("passes node syntax checks for JS operator modules", () => {
    for (const file of ["scripts/uptime-check.mjs", "scripts/lib/restic-output.mjs"]) {
      expect(() => execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }), file).not.toThrow();
    }
  });

  it("preserves Postgres privileges in backups and proves them on restore", () => {
    const postgresLib = read("scripts/lib/postgres.sh");
    expect(postgresLib).not.toContain("--no-privileges");
    expect(postgresLib).toContain("--no-owner");
    expect(postgresLib).toContain("postgres_ensure_app_role");
    expect(postgresLib).toContain("CREATE ROLE kintsugi_app NOLOGIN NOSUPERUSER NOBYPASSRLS");
    const drill = read("scripts/restore-drill.sh");
    expect(drill).toContain("SET ROLE kintsugi_app");
    expect(drill).toContain("artifact_files");
    expect(read("scripts/backup.sh")).toContain("artifacts directory not found");
  });

  it("exposes backup, restore drill, and uptime npm aliases", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.["backup"]).toContain("scripts/backup.sh");
    expect(pkg.scripts?.["restore:drill"]).toContain("scripts/restore-drill.sh");
    expect(pkg.scripts?.["uptime:check"]).toContain("scripts/uptime-check.sh");
    expect(pkg.scripts?.["migrate"]).toContain("apps/server/dist/db/migrate-cli.js");
    expect(pkg.scripts?.["worker"]).toContain("apps/server/dist/worker/main.js");
  });
});
