import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Contract + behavior tests for issue #303: `npm run uptime:check` must load
 * repo-root `.env` values (PORT, KINTSUGI_HEALTH_URL, uptime settings) via the
 * shell wrapper, with already-exported variables taking precedence.
 */

const read = (path: string): string => readFileSync(path, "utf8");

const rootPkg = JSON.parse(read("package.json")) as {
  scripts?: Record<string, string>;
};

const STRIPPED_ENV_KEYS = [
  "PORT",
  "KINTSUGI_HEALTH_URL",
  "KINTSUGI_UPTIME_TIMEOUT_SECONDS",
  "KINTSUGI_UPTIME_INTERVAL_SECONDS",
] as const;

type HealthServer = {
  port: number;
  url: string;
  requests: string[];
};

const tempDirs: string[] = [];
const servers: HealthServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop() as HealthServer;
    await new Promise<void>((resolve) => {
      (server as HealthServer & { close?: (cb: () => void) => void }).close?.(() => resolve());
      resolve();
    });
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

/** Loopback /healthz stub; status/body are fixed per test. */
function startHealthServer(status: number, body: string): Promise<HealthServer> {
  return new Promise((resolve, reject) => {
    const requests: string[] = [];
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      requests.push(req.url ?? "");
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("no tcp address")));
        return;
      }
      const port = address.port;
      const handle: HealthServer & { close: (cb: () => void) => void } = {
        port,
        url: `http://127.0.0.1:${port}`,
        requests,
        close: (cb: () => void) => server.close(cb),
      };
      servers.push(handle);
      resolve(handle);
    });
  });
}

/** Isolated temp project carrying the real alias, scripts and a `.env` file. */
function makeProject(envContent: string): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-uptime-"));
  tempDirs.push(dir);
  cpSync(join(process.cwd(), "scripts"), join(dir, "scripts"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "kintsugi-uptime-fixture",
      private: true,
      scripts: { "uptime:check": rootPkg.scripts?.["uptime:check"] },
    }),
  );
  writeFileSync(join(dir, ".env"), envContent);
  return dir;
}

type RunResult = { code: number; stdout: string; stderr: string };

function runNpmUptime(cwd: string, extraEnv: Record<string, string> = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of STRIPPED_ENV_KEYS) delete env[key];
    Object.assign(env, extraEnv);
    const child = spawn("npm", ["run", "--silent", "uptime:check"], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("npm run uptime:check timed out"));
    }, 15000);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

describe("uptime:check static contract", () => {
  it("points the npm alias at the .env-loading shell wrapper", () => {
    expect(rootPkg.scripts?.["uptime:check"]).toBe("bash scripts/uptime-check.sh");
  });

  it("sources the shared env loader and execs the node checker with all args", () => {
    const wrapper = read("scripts/uptime-check.sh");
    expect(wrapper).toContain('source "$SCRIPT_DIR/lib/env.sh"');
    expect(wrapper).toContain('exec node "$SCRIPT_DIR/uptime-check.mjs" "$@"');
    expect(existsSync("scripts/lib/env.sh")).toBe(true);
    expect(existsSync("scripts/uptime-check.mjs")).toBe(true);
  });

  it("keeps the wrapper and checker executable and syntax-valid", () => {
    for (const file of ["scripts/uptime-check.sh", "scripts/uptime-check.mjs"]) {
      expect(statSync(file).mode & 0o111, `${file} must be executable`).not.toBe(0);
    }
    expect(spawnSync("bash", ["-n", "scripts/lib/env.sh"]).status).toBe(0);
    expect(spawnSync("bash", ["-n", "scripts/uptime-check.sh"]).status).toBe(0);
    expect(spawnSync("node", ["--check", "scripts/uptime-check.mjs"]).status).toBe(0);
  });
});

describe("uptime:check behavior via npm alias", () => {
  it("honors a `.env`-only KINTSUGI_HEALTH_URL and logs one JSON info line", async () => {
    const server = await startHealthServer(200, '{"ok":true}');
    const project = makeProject(`KINTSUGI_HEALTH_URL=${server.url}/healthz\n`);

    const result = await runNpmUptime(project);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const lines = result.stdout.trim().split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    const log = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(log.service).toBe("uptime");
    expect(log.level).toBe("info");
    expect(log.status).toBe(200);
    expect(log.url).toBe(`${server.url}/healthz`);
    expect(typeof log.duration_ms).toBe("number");
    expect(typeof log.ts).toBe("string");
    expect(typeof log.msg).toBe("string");
    expect(server.requests).toContain("/healthz");
  });

  it("honors a `.env`-only PORT for the default /healthz URL", async () => {
    const server = await startHealthServer(200, '{"ok":true}');
    const project = makeProject(`PORT=${server.port}\n`);

    const result = await runNpmUptime(project);

    expect(result.code).toBe(0);
    const log = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
    expect(log.level).toBe("info");
    expect(log.status).toBe(200);
    expect(log.url).toBe(`http://127.0.0.1:${server.port}/healthz`);
    expect(server.requests).toContain("/healthz");
  });

  it("lets an exported KINTSUGI_HEALTH_URL override the `.env` value", async () => {
    const failing = await startHealthServer(503, '{"ok":false}');
    const healthy = await startHealthServer(200, '{"ok":true}');
    const project = makeProject(`KINTSUGI_HEALTH_URL=${failing.url}/healthz\n`);

    const result = await runNpmUptime(project, {
      KINTSUGI_HEALTH_URL: `${healthy.url}/healthz`,
    });

    expect(result.code).toBe(0);
    const log = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
    expect(log.level).toBe("info");
    expect(log.status).toBe(200);
    expect(log.url).toBe(`${healthy.url}/healthz`);
    expect(failing.requests).toHaveLength(0);
    expect(healthy.requests).toContain("/healthz");
  });

  it("exits 1 with one stderr JSON error line when the `.env` URL returns 503", async () => {
    const failing = await startHealthServer(503, '{"ok":false}');
    const project = makeProject(`KINTSUGI_HEALTH_URL=${failing.url}/healthz\n`);

    const result = await runNpmUptime(project);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    const lines = result.stderr.trim().split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    const log = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(log.level).toBe("error");
    expect(log.status).toBe(503);
    expect(log.error).toBe("unexpected_status_503");
    expect(log.url).toBe(`${failing.url}/healthz`);
  });
});
