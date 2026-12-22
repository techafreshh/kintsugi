import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  API_ENTRY,
  RECEIVER_ENTRY,
  buildReceiverEnv,
  freePort,
  killIfRunning,
  sleep,
  spawnReceiver,
  spawnRuntimeEntry,
  stopWithSignal,
  waitForHealthy,
  withTimeout,
} from "./support/spawned-runtime.js";

/**
 * Shared spawned-runtime harness contract (issue #369): root black-box suites
 * compose one support module for process spawning, readiness, shutdown, and
 * unified-receiver boot env instead of reintroducing local helper copies.
 */

const GUARD_FILE = "spawned-runtime-support.test.ts";
const LOCAL_HELPERS = [
  "freePort",
  "spawnReceiver",
  "spawnRuntimeEntry",
  "spawnRuntime",
  "spawnEntry",
  "spawnApi",
  "waitForHealthy",
  "stopWithSignal",
  "killIfRunning",
];
const RECEIVER_SUITES = [
  "runtime-unified.test.ts",
  "capture-runtime-contract.test.ts",
  "reports-runtime-contract.test.ts",
  "replay-runtime-contract.test.ts",
];

describe("shared spawned-runtime harness", () => {
  it("exports supervision helpers and builds receiver env defaults with overrides winning", async () => {
    for (const helper of [
      freePort,
      spawnRuntimeEntry,
      spawnReceiver,
      buildReceiverEnv,
      waitForHealthy,
      stopWithSignal,
      killIfRunning,
    ]) {
      expect(helper).toBeTypeOf("function");
    }
    expect(sleep).toBeTypeOf("function");
    expect(withTimeout).toBeTypeOf("function");
    expect(API_ENTRY).toMatch(/apps\/server\/src\/main\.ts$/);
    expect(RECEIVER_ENTRY).toMatch(/src\/receiver\/app\.ts$/);

    const env = buildReceiverEnv({
      port: 4311,
      pgPort: 5433,
      artifactsDir: "/tmp/kintsugi-artifacts",
      webRoot: "/tmp/kintsugi-web",
    });
    expect(env.PORT).toBe("4311");
    expect(env.POSTGRES_PORT).toBe("5433");
    expect(env.KINTSUGI_EMBEDDED_POSTGRES).toBe("1");
    expect(env.KINTSUGI_DB_PATH).toBe(":memory:");
    expect(env.DATABASE_URL).toBe("");
    expect(env.POSTGRES_PASSWORD).toBe("");
    expect(env.KINTSUGI_ARTIFACTS_DIR).toBe("/tmp/kintsugi-artifacts");
    expect(env.KINTSUGI_WEB_ROOT).toBe("/tmp/kintsugi-web");
    expect(env.KINTSUGI_SEED_DEMO).toBe("");
    expect(env.OPENROUTER_API_KEY).toBe("");
    expect(env.N8N_API_KEY).toBe("");
    expect(env.KINTSUGI_RUNNER_URL).toBe("");
    expect(env.KINTSUGI_RUNNER_TOKEN_SECRET).toBe("");
    expect(env.DASHBOARD_TOKEN).toBe("");
    expect(env.KINTSUGI_PUBLIC_URL).toBe("");

    const overridden = buildReceiverEnv({
      port: 4312,
      pgPort: 5434,
      artifactsDir: "/tmp/other-artifacts",
      webRoot: "/tmp/other-web",
      overrides: {
        KINTSUGI_SEED_DEMO: "1",
        KINTSUGI_HOOK_MAX_BYTES: "1024",
        KINTSUGI_RUNNER_URL: "http://127.0.0.1:4010",
      },
    });
    expect(overridden.KINTSUGI_SEED_DEMO).toBe("1");
    expect(overridden.KINTSUGI_HOOK_MAX_BYTES).toBe("1024");
    expect(overridden.KINTSUGI_RUNNER_URL).toBe("http://127.0.0.1:4010");

    const port = await freePort();
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65536);
  });

  it("prevents root test suites from reintroducing local harness definitions", () => {
    const suites = readdirSync("test")
      .filter((name) => name.endsWith(".test.ts") && name !== GUARD_FILE)
      .sort();
    expect(suites.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const name of suites) {
      const text = readFileSync(`test/${name}`, "utf8");
      for (const helper of LOCAL_HELPERS) {
        const pattern = new RegExp(
          `\\b(?:async\\s+)?function\\s+${helper}\\b|\\b(?:const|let|var)\\s+${helper}\\s*=`,
        );
        if (pattern.test(text)) offenders.push(`${name}: ${helper}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the unified-receiver suites on the shared support module", () => {
    for (const name of RECEIVER_SUITES) {
      const text = readFileSync(`test/${name}`, "utf8");
      expect(text, name).toContain('from "./support/spawned-runtime.js"');
      expect(text, name).toContain("buildReceiverEnv");
      expect(text, name).toContain("spawnReceiver");
    }
  });

  it("keeps the embedded-Postgres cleanup suite on the shared entry spawner", () => {
    const text = readFileSync("test/runtime-embedded-cleanup.test.ts", "utf8");
    expect(text).toContain('from "./support/spawned-runtime.js"');
    expect(text).toContain("spawnRuntimeEntry");
    expect(text).not.toMatch(/\bfunction\s+spawnRuntime\b/);
  });

  it("pipes stdin to an entry spawned with stdin enabled and captures echoed output", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-stdin-spawn-"));
    const scriptPath = join(tempRoot, "stdin-entry.mjs");
    writeFileSync(
      scriptPath,
      'process.stdout.write("READY\\n");\n' +
        'process.stdin.setEncoding("utf8");\n' +
        'process.stdin.once("data", (chunk) => {\n' +
        '  process.stdout.write(`MODE:${String(chunk).trim()}\\n`);\n' +
        '});\n',
    );
    let spawned: ReturnType<typeof spawnRuntimeEntry> | null = null;
    try {
      spawned = spawnRuntimeEntry(scriptPath, process.env, { stdin: true });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !spawned.logs().includes("READY")) {
        if (spawned.child.exitCode !== null || spawned.child.signalCode !== null) {
          throw new Error(`spawned entry exited before READY:\n${spawned.logs()}`);
        }
        await sleep(50);
      }
      expect(spawned.logs()).toContain("READY");
      spawned.child.stdin?.write("throw\n");
      spawned.child.stdin?.end();
      const exit = await withTimeout(
        spawned.exited,
        10_000,
        `spawned entry did not exit:\n${spawned.logs()}`,
      );
      expect(exit.code).toBe(0);
      expect(spawned.logs()).toContain("MODE:throw");
    } finally {
      if (spawned !== null) await killIfRunning(spawned);
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
