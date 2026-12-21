import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Operator script behavior tests (issue #116): restic JSON parsers, demo
 * row-id sync, and live uptime checks against a loopback HTTP server. No
 * persistent Postgres or Docker daemon is required.
 */

function runResticParser(mode: string, input: string) {
  return spawnSync(process.execPath, ["scripts/lib/restic-output.mjs", mode], {
    input,
    encoding: "utf8",
  });
}

describe("restic output parser", () => {
  const first = "a".repeat(64);
  const second = "b".repeat(64);

  it("extracts the full snapshot id from backup summary JSON lines", () => {
    const input = [
      JSON.stringify({ message_type: "status", percent_done: 0.5 }),
      JSON.stringify({ message_type: "summary", files_new: 2, snapshot_id: second }),
      "",
    ].join("\n");
    const result = runResticParser("backup", input);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(second);
  });

  it("falls back to a snapshot_id line when message_type is absent", () => {
    const result = runResticParser("backup", `${JSON.stringify({ snapshot_id: first })}\n`);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(first);
  });

  it("fails on backup output without a full snapshot id", () => {
    const result = runResticParser("backup", `${JSON.stringify({ message_type: "summary", snapshot_id: "abc123" })}\n`);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("snapshot_id");
  });

  it("selects the newest snapshot from snapshots JSON regardless of order", () => {
    const input = JSON.stringify([
      { id: first, time: "2026-03-10T09:00:00Z" },
      { id: second, time: "2026-03-10T10:00:00Z" },
    ]);
    const result = runResticParser("snapshots", input);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(second);
  });

  it("supports snapshot_id fields and wrapped snapshot lists", () => {
    const input = JSON.stringify({
      snapshots: [
        { snapshot_id: first, time: "2026-03-10T09:00:00Z" },
        { snapshot_id: second, time: "2026-03-10T11:00:00Z" },
      ],
    });
    const result = runResticParser("snapshots", input);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(second);
  });

  it("uses the last valid snapshot when times are missing", () => {
    const result = runResticParser("snapshots", JSON.stringify([{ id: first }, { id: second }]));
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(second);
  });

  it("fails on empty or invalid snapshot lists", () => {
    const empty = runResticParser("snapshots", "[]");
    expect(empty.status).not.toBe(0);
    expect(empty.stderr).toContain("no snapshots");
    const invalid = runResticParser("snapshots", "not json");
    expect(invalid.status).not.toBe(0);
  });
});

describe("restic default password file", () => {
  it("creates the password file atomically under concurrent first runs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-restic-password-"));
    try {
      const script = [
        "set -euo pipefail",
        "source scripts/lib/restic.sh",
        "restic_load_config",
        "cat \"$RESTIC_PASSWORD_FILE_ABS\"",
      ].join("\n");
      const runs = Array.from({ length: 8 }, () =>
        new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
          const child = spawn("bash", ["-c", script], {
            env: {
              PATH: process.env.PATH ?? "",
              HOME: process.env.HOME ?? "/tmp",
              KINTSUGI_BACKUP_DIR: dir,
            },
            stdio: ["ignore", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          child.stdout.setEncoding("utf8");
          child.stderr.setEncoding("utf8");
          child.stdout.on("data", (chunk: string) => {
            stdout += chunk;
          });
          child.stderr.on("data", (chunk: string) => {
            stderr += chunk;
          });
          child.on("error", reject);
          child.on("close", (code) => resolve({ code, stdout, stderr }));
        }),
      );
      const results = await Promise.all(runs);
      for (const result of results) {
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout.trim()).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(new Set(results.map((result) => result.stdout.trim())).size).toBe(1);
      const file = join(dir, "restic-password");
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(readFileSync(file, "utf8").trim()).toBe(results[0]?.stdout.trim());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("postgres backup and restore privileges", () => {
  function writeStub(dir: string, name: string, content: string): void {
    const file = join(dir, name);
    writeFileSync(file, content, "utf8");
    chmodSync(file, 0o755);
  }

  it("dumps with ownership stripped but privileges preserved", () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-pg-dump-"));
    try {
      const binDir = join(dir, "bin");
      const argsFile = join(dir, "args.txt");
      const outFile = join(dir, "postgres.sql");
      mkdirSync(binDir, { recursive: true });
      writeStub(
        binDir,
        "pg_dump",
        [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          `printf '%s\\n' \"$@\" > \"${argsFile}\"`,
          "for arg in \"$@\"; do",
          "  case \"$arg\" in --file=*) printf 'SELECT 1;\\n' > \"${arg#--file=}\" ;; esac",
          "done",
        ].join("\n"),
      );
      const result = spawnSync(
        "bash",
        ["-c", 'source scripts/lib/postgres.sh; postgres_dump_file "$OUT_FILE"'],
        {
          input: "",
          encoding: "utf8",
          env: scriptEnv({
            PATH: `${binDir}:${process.env.PATH ?? ""}`,
            OUT_FILE: outFile,
            DATABASE_URL: "",
            POSTGRES_HOST: "127.0.0.1",
            POSTGRES_PORT: "5432",
            POSTGRES_USER: "kintsugi",
            POSTGRES_PASSWORD: "test-password",
            POSTGRES_DB: "kintsugi",
          }),
        },
      );
      expect(result.status, result.stderr).toBe(0);
      const args = readFileSync(argsFile, "utf8").trim().split("\n");
      expect(args).toContain("--no-owner");
      expect(args).toContain("--format=plain");
      expect(args).not.toContain("--no-privileges");
      expect(readFileSync(outFile, "utf8")).toContain("SELECT 1;");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ensures the kintsugi_app role exists before restoring the dump", () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-pg-restore-"));
    try {
      const binDir = join(dir, "bin");
      const logFile = join(dir, "psql.log");
      const commandFile = join(dir, "commands.sql");
      const stdinFile = join(dir, "stdin.sql");
      mkdirSync(binDir, { recursive: true });
      writeStub(
        binDir,
        "psql",
        [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          `printf '%s\\n---\\n' \"$*\" >> \"${logFile}\"`,
          "has_command=0",
          "for arg in \"$@\"; do",
          "  case \"$arg\" in",
          `    --command=*) has_command=1; printf '%s\\n' \"\${arg#--command=}\" >> \"${commandFile}\" ;;`,
          "  esac",
          "done",
          `if [[ \"$has_command\" == 1 ]]; then cat >/dev/null || true; else cat > \"${stdinFile}\"; fi`,
        ].join("\n"),
      );
      const result = spawnSync(
        "bash",
        ["-c", 'source scripts/lib/postgres.sh; printf "SELECT 1;\\n" | postgres_restore_stdin target_db'],
        {
          input: "",
          encoding: "utf8",
          env: scriptEnv({
            PATH: `${binDir}:${process.env.PATH ?? ""}`,
            DATABASE_URL: "",
            POSTGRES_HOST: "127.0.0.1",
            POSTGRES_PORT: "5432",
            POSTGRES_USER: "kintsugi",
            POSTGRES_PASSWORD: "test-password",
            POSTGRES_DB: "kintsugi",
          }),
        },
      );
      expect(result.status, result.stderr).toBe(0);
      const commands = readFileSync(commandFile, "utf8");
      expect(commands).toContain("CREATE ROLE kintsugi_app NOLOGIN NOSUPERUSER NOBYPASSRLS");
      expect(commands).toContain("duplicate_object");
      const log = readFileSync(logFile, "utf8");
      expect(log).toContain("--dbname=postgres");
      expect(log).toContain("--dbname=target_db");
      expect(log).toContain("ON_ERROR_STOP=1");
      expect(readFileSync(stdinFile, "utf8")).toBe("SELECT 1;\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves DATABASE_URL query parameters for host pg_dump and psql", () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-pg-url-query-"));
    try {
      const binDir = join(dir, "bin");
      const dumpArgsFile = join(dir, "dump-args.txt");
      const psqlArgsFile = join(dir, "psql-args.txt");
      const pwFile = join(dir, "pw.txt");
      const outFile = join(dir, "postgres.sql");
      mkdirSync(binDir, { recursive: true });
      writeStub(
        binDir,
        "pg_dump",
        [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          `printf '%s\\n' \"$@\" > \"${dumpArgsFile}\"`,
          `printf '%s' \"\${PGPASSWORD:-}\" > \"${pwFile}\"`,
          "for arg in \"$@\"; do",
          "  case \"$arg\" in --file=*) printf 'SELECT 1;\\n' > \"\${arg#--file=}\" ;; esac",
          "done",
        ].join("\n"),
      );
      writeStub(
        binDir,
        "psql",
        [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          `printf '%s\\n' \"$*\" > \"${psqlArgsFile}\"`,
        ].join("\n"),
      );
      const databaseUrl =
        "postgres://custom%20user:p%40ss@db.example:6543/custom%20db?sslmode=verify-full&sslrootcert=/tmp/ca.pem&options=-c%20statement_timeout%3D5000";
      const result = spawnSync(
        "bash",
        ["-c", 'source scripts/lib/postgres.sh; postgres_dump_file "$OUT_FILE" && postgres_query "postgres" "SELECT 1"'],
        {
          input: "",
          encoding: "utf8",
          env: scriptEnv({
            PATH: `${binDir}:${process.env.PATH ?? ""}`,
            OUT_FILE: outFile,
            DATABASE_URL: databaseUrl,
          }),
        },
      );
      expect(result.status, result.stderr).toBe(0);
      const dumpArgs = readFileSync(dumpArgsFile, "utf8").trim().split("\n");
      const dumpDb = dumpArgs.find((arg) => arg.startsWith("--dbname="));
      expect(dumpDb).toBeDefined();
      expect(dumpDb).not.toContain("p%40ss");
      const dumpUrl = new URL((dumpDb as string).slice("--dbname=".length));
      expect(decodeURIComponent(dumpUrl.pathname)).toBe("/custom db");
      expect(dumpUrl.searchParams.get("sslmode")).toBe("verify-full");
      expect(dumpUrl.searchParams.get("sslrootcert")).toBe("/tmp/ca.pem");
      expect(dumpUrl.searchParams.get("options")).toBe("-c statement_timeout=5000");
      expect(readFileSync(pwFile, "utf8")).toBe("p@ss");

      const psqlArgs = readFileSync(psqlArgsFile, "utf8");
      expect(psqlArgs).toContain("sslmode=verify-full");
      expect(psqlArgs).toContain("sslrootcert=/tmp/ca.pem");
      const psqlDb = /--dbname=(\S+)/.exec(psqlArgs)?.[1];
      expect(psqlDb).toBeDefined();
      expect(decodeURIComponent(new URL(psqlDb as string).pathname)).toBe("/postgres");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("backup fails clearly when the artifacts directory is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-backup-missing-"));
    try {
      const result = spawnSync("/bin/bash", ["scripts/backup.sh"], {
        encoding: "utf8",
        env: scriptEnv({
          KINTSUGI_BACKUP_DIR: join(dir, "backups"),
          KINTSUGI_ARTIFACTS_DIR: join(dir, "does-not-exist"),
        }),
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("artifacts directory not found");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("demo verification row contract", () => {
  it("keeps restore-drill defaults in sync with the demo fixture ids", () => {
    const ids = readFileSync("apps/server/src/demo/ids.ts", "utf8");
    const failureId = /export const DEMO_FAILURE_VERIFIED_ID = "([^"]+)"/.exec(ids)?.[1];
    const tenantId = /export const DEMO_TENANT_ID = "([^"]+)"/.exec(ids)?.[1];
    expect(failureId).toBeTruthy();
    expect(tenantId).toBeTruthy();
    const script = readFileSync("scripts/restore-drill.sh", "utf8");
    expect(script).toContain(failureId as string);
    expect(script).toContain(tenantId as string);
  });
});

interface LoopbackServer {
  url: string;
  close: () => Promise<void>;
}

const openServers: LoopbackServer[] = [];

afterEach(async () => {
  while (openServers.length > 0) {
    await openServers.pop()?.close();
  }
});

function startServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<LoopbackServer> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("no port assigned"));
        return;
      }
      const entry: LoopbackServer = {
        url: `http://127.0.0.1:${address.port}/healthz`,
        close: () => new Promise((done) => server.close(() => done())),
      };
      openServers.push(entry);
      resolve(entry);
    });
  });
}

function scriptEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "/tmp",
    ...extra,
  };
}

interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function runUptime(
  args: string[],
  env: Record<string, string>,
  command: string = process.execPath,
  prefix: string[] = ["scripts/uptime-check.mjs"],
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...prefix, ...args], {
      env: scriptEnv(env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

function parseSingleJsonLine(text: string): Record<string, unknown> {
  const lines = text.trim().split("\n");
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0] as string) as Record<string, unknown>;
}

describe("uptime check script", () => {
  it("exits 0 and logs a JSON line on 200 {\"ok\":true}", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    const result = await runUptime([], { KINTSUGI_HEALTH_URL: server.url });
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const log = parseSingleJsonLine(result.stdout);
    expect(log.level).toBe("info");
    expect(typeof log.msg).toBe("string");
    expect(log.service).toBe("uptime");
    expect(log.status).toBe(200);
  });

  it("exits 1 with an error JSON line on a non-200 status", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(503, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    const result = await runUptime([], { KINTSUGI_HEALTH_URL: server.url });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    const log = parseSingleJsonLine(result.stderr);
    expect(log.level).toBe("error");
    expect(typeof log.msg).toBe("string");
    expect(log.error).toBe("unexpected_status_503");
  });

  it("exits 1 when the body is not valid ok JSON", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("not json");
    });
    const result = await runUptime([], { KINTSUGI_HEALTH_URL: server.url });
    expect(result.code).toBe(1);
    const log = parseSingleJsonLine(result.stderr);
    expect(log.level).toBe("error");
    expect(log.error).toBe("unexpected_body");
  });

  it("exits 1 with a timeout error when the endpoint hangs", async () => {
    const server = await startServer(() => {
      // Intentionally never respond.
    });
    const result = await runUptime([], {
      KINTSUGI_HEALTH_URL: server.url,
      KINTSUGI_UPTIME_TIMEOUT_SECONDS: "0.1",
    });
    expect(result.code).toBe(1);
    const log = parseSingleJsonLine(result.stderr);
    expect(log.level).toBe("error");
    expect(["timeout", "network_error"]).toContain(log.error);
  });

  it("exits 1 with a network error when the target refuses connections", async () => {
    const server = await startServer((_req, res) => res.end("ok"));
    const closedUrl = server.url;
    await server.close();
    openServers.pop();
    const result = await runUptime([], {
      KINTSUGI_HEALTH_URL: closedUrl,
      KINTSUGI_UPTIME_TIMEOUT_SECONDS: "0.5",
    });
    expect(result.code).toBe(1);
    const log = parseSingleJsonLine(result.stderr);
    expect(log.level).toBe("error");
    expect(log.error).toBe("network_error");
  });

  it("runs through the shell wrapper with exported environment values", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    const result = await runUptime(
      [],
      { KINTSUGI_HEALTH_URL: server.url },
      "bash",
      ["scripts/uptime-check.sh"],
    );
    expect(result.code).toBe(0);
    expect(parseSingleJsonLine(result.stdout).level).toBe("info");
  });

  it("polls repeatedly with --loop and exits cleanly on SIGTERM", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    const child = spawn(process.execPath, ["scripts/uptime-check.mjs", "--loop"], {
      env: scriptEnv({
        KINTSUGI_HEALTH_URL: server.url,
        KINTSUGI_UPTIME_INTERVAL_SECONDS: "0.05",
        KINTSUGI_UPTIME_TIMEOUT_SECONDS: "1",
      }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("loop did not emit two checks")), 4000);
        const check = (): void => {
          if (stdout.split("\n").filter((line) => line.trim() !== "").length >= 2) {
            clearTimeout(timer);
            resolve();
          } else {
            setTimeout(check, 20);
          }
        };
        check();
      });
    } finally {
      child.kill("SIGTERM");
    }
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const lines = stdout.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line.level).toBe("info");
      expect(typeof line.msg).toBe("string");
    }
  });
});
