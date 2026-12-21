/**
 * Legacy receiver launcher (issue #339): keeps the v1 receiver/dashboard app
 * while delegating HTTP serving and lifecycle to the unified v2 runtime, which
 * also brings up Postgres, migrations, the seeded demo workspace, the v2 API,
 * and the durable worker on the same port.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSettings } from "../config/settings.js";
import { app, defaultStore } from "./app.js";

interface FetchApp {
  fetch(request: Request): Response | Promise<Response>;
}

interface UnifiedRuntimeHandle {
  port: number;
  stop(): Promise<void>;
}

interface UnifiedRuntimeModule {
  startUnifiedRuntime(
    env: NodeJS.ProcessEnv,
    options: {
      fallbackApp?: FetchApp;
      port?: number;
      onStop?: () => void | Promise<void>;
    },
  ): Promise<UnifiedRuntimeHandle>;
}

function unifiedRuntimeCandidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const cwd = process.cwd();
  const fromSource = import.meta.url.endsWith(".ts");
  const candidates = fromSource
    ? [
        resolve(here, "../../apps/server/src/runtime/unified.ts"),
        resolve(cwd, "apps/server/src/runtime/unified.ts"),
        resolve(here, "../../apps/server/dist/runtime/unified.js"),
        resolve(cwd, "apps/server/dist/runtime/unified.js"),
      ]
    : [
        resolve(cwd, "apps/server/dist/runtime/unified.js"),
        resolve(here, "../../../apps/server/dist/runtime/unified.js"),
        resolve(here, "../../../apps/server/src/runtime/unified.ts"),
      ];
  return [...new Set(candidates)];
}

async function loadUnifiedRuntime(): Promise<UnifiedRuntimeModule> {
  for (const candidate of unifiedRuntimeCandidates()) {
    if (!existsSync(candidate)) continue;
    const loaded = (await import(pathToFileURL(candidate).href)) as Partial<UnifiedRuntimeModule>;
    if (typeof loaded.startUnifiedRuntime === "function") {
      return loaded as UnifiedRuntimeModule;
    }
  }
  throw new Error(
    "kintsugi receiver: unified v2 runtime module not found; run npm run build first",
  );
}

export async function main(): Promise<void> {
  const settings = loadSettings();
  const runtime = await loadUnifiedRuntime();
  const handle = await runtime.startUnifiedRuntime(process.env, {
    fallbackApp: app,
    port: settings.port,
    onStop: () => defaultStore.close(),
  });
  console.log(`kintsugi receiver listening on port ${handle.port}`);

  let shuttingDown = false;
  let stopPromise: Promise<void> | null = null;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`kintsugi receiver stopping (${signal})`);
    if (stopPromise === null) stopPromise = Promise.resolve(handle.stop());
    stopPromise.then(
      () => {
        process.exit(0);
      },
      (error: unknown) => {
        console.error(
          `kintsugi receiver shutdown failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
