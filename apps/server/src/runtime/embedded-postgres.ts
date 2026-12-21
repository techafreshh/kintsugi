/**
 * Postgres runtime selection (issue #339): use a reachable configured
 * Postgres when present (CI, compose, e2e), otherwise boot a real Postgres 16
 * cluster from `embedded-postgres` on loopback so the unified receiver runs
 * self-contained with no external database or Docker daemon.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type EmbeddedPostgres from "embedded-postgres";
import type { Logger } from "../logging/index.js";
import { createAdminPool } from "../db/pool.js";

export type EmbeddedPostgresMode = "auto" | "on" | "off";

export interface EmbeddedDataDir {
  dir: string;
  ephemeral: boolean;
}

export interface RuntimeDatabaseHandle {
  databaseUrl: string;
  embedded: boolean;
  stop: () => Promise<void>;
}

const EMBEDDED_USER = "kintsugi";
const EMBEDDED_DATABASE = "kintsugi";
const PROBE_TIMEOUT_MS = 1500;
const STOP_TIMEOUT_MS = 4000;

type EmbeddedPostgresConstructor = typeof import("embedded-postgres").default;
let embeddedModulePromise: Promise<EmbeddedPostgresConstructor> | null = null;

const EXIT_HOOK_EVENTS = [
  "SIGINT",
  "SIGTERM",
  "exit",
  "beforeExit",
  "message",
] as const;

/**
 * `embedded-postgres` installs a process-exit hook on import that exits with
 * 130/143 on SIGINT/SIGTERM, which would preempt the receiver's own graceful
 * drain. Capture listeners around the lazy import and drop only the hooks the
 * library added, leaving runtime/receiver handlers intact.
 */
async function loadEmbeddedPostgres(): Promise<EmbeddedPostgresConstructor> {
  if (embeddedModulePromise === null) {
    embeddedModulePromise = (async () => {
      const target = process as unknown as {
        listeners(event: string): Function[];
        removeListener(
          event: string,
          listener: (...args: unknown[]) => void,
        ): void;
      };
      const before = new Map<string, Set<Function>>();
      for (const event of EXIT_HOOK_EVENTS) {
        before.set(event, new Set(target.listeners(event)));
      }
      const { default: EmbeddedPostgresClass } = await import("embedded-postgres");
      for (const event of EXIT_HOOK_EVENTS) {
        const existing = before.get(event) as Set<Function>;
        for (const listener of target.listeners(event)) {
          if (!existing.has(listener)) {
            target.removeListener(
              event,
              listener as unknown as (...args: unknown[]) => void,
            );
          }
        }
      }
      return EmbeddedPostgresClass;
    })();
  }
  return embeddedModulePromise;
}

function lower(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function truthy(value: string | undefined): boolean {
  const normalized = lower(value);
  return (
    normalized === "1" ||
    normalized === "true" ||
    normalized === "on" ||
    normalized === "yes"
  );
}

export function parseEmbeddedMode(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddedPostgresMode {
  const value = lower(env.KINTSUGI_EMBEDDED_POSTGRES);
  if (value === "" || value === "auto") return "auto";
  if (truthy(value)) return "on";
  if (value === "0" || value === "false" || value === "off" || value === "no") {
    return "off";
  }
  return "auto";
}

export function isEphemeralDatabase(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.KINTSUGI_DB_PATH ?? "").trim() === ":memory:") return true;
  return truthy(env.KINTSUGI_EPHEMERAL_DB);
}

/**
 * Resolves the embedded cluster data directory: an ephemeral `mkdtemp` under
 * the OS temp dir for `KINTSUGI_DB_PATH=:memory:` (or `KINTSUGI_EPHEMERAL_DB`),
 * otherwise `KINTSUGI_PG_DATA_DIR` or `<cwd>/data/postgres`.
 */
export function resolveEmbeddedDataDir(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): EmbeddedDataDir {
  if (isEphemeralDatabase(env)) {
    return { dir: mkdtempSync(join(tmpdir(), "kintsugi-pg-")), ephemeral: true };
  }
  const configured = (env.KINTSUGI_PG_DATA_DIR ?? "").trim();
  return {
    dir: resolve(cwd, configured === "" ? "data/postgres" : configured),
    ephemeral: false,
  };
}

function parsePort(value: string | undefined): number | null {
  const trimmed = (value ?? "").trim();
  if (trimmed === "" || !/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** Preferred embedded port: valid `POSTGRES_PORT`, else 5432. */
export function resolveEmbeddedPort(env: NodeJS.ProcessEnv = process.env): number {
  return parsePort(env.POSTGRES_PORT) ?? 5432;
}

function canBind(port: number): Promise<boolean> {
  return new Promise((resolveBind) => {
    const server = createServer();
    server.once("error", () => resolveBind(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.close(() => resolveBind(true));
    });
  });
}

function bindEphemeralPort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        rejectPort(new Error("could not resolve an ephemeral loopback port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

/** Uses the preferred loopback port when free, else a free ephemeral port. */
export async function selectFreePort(preferred: number): Promise<number> {
  const valid = Number.isInteger(preferred) && preferred >= 1 && preferred <= 65535;
  if (valid && (await canBind(preferred))) return preferred;
  return bindEphemeralPort();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolveResult, rejectResult) => {
    const timer = setTimeout(() => rejectResult(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolveResult(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectResult(error);
      },
    );
  });
}

function maskDatabaseUrl(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    const credentials =
      url.username === ""
        ? ""
        : `${url.username}${url.password === "" ? "" : ":<redacted>"}@`;
    return `${url.protocol}//${credentials}${url.host}${url.pathname}`;
  } catch {
    return "<unparseable database url>";
  }
}

/** Bounded readiness probe so startup can decide external vs embedded fast. */
export async function probePostgres(
  databaseUrl: string,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const pool = createAdminPool(databaseUrl, {
    max: 1,
    connectionTimeoutMillis: timeoutMs,
  });
  pool.on("error", () => undefined);
  try {
    await withTimeout(pool.query("SELECT 1"), timeoutMs + 250, "postgres probe");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function ensureDatabase(
  postgres: EmbeddedPostgres,
  name: string,
): Promise<void> {
  const client = postgres.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    const existing = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [name],
    );
    if (existing.rows.length > 0) return;
  } finally {
    await client.end().catch(() => undefined);
  }
  try {
    await postgres.createDatabase(name);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code !== "42P04") throw error;
  }
}

async function stopEmbedded(
  postgres: EmbeddedPostgres,
  dir: string,
  ephemeral: boolean,
  logger: Logger,
): Promise<void> {
  try {
    await withTimeout(postgres.stop(), STOP_TIMEOUT_MS, "embedded postgres stop");
  } catch (error) {
    logger.warn("embedded Postgres stop failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (ephemeral) rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Returns a usable Postgres connection URL: the configured one when reachable
 * (or forced off), otherwise a fresh embedded Postgres 16 cluster. The stop
 * handle is idempotent and a no-op for external databases.
 */
export async function ensureRuntimeDatabase(
  env: NodeJS.ProcessEnv,
  configuredUrl: string,
  logger: Logger,
): Promise<RuntimeDatabaseHandle> {
  const mode = parseEmbeddedMode(env);
  if (mode !== "on") {
    if (await probePostgres(configuredUrl)) {
      return {
        databaseUrl: configuredUrl,
        embedded: false,
        stop: async () => undefined,
      };
    }
    if (mode === "off") {
      throw new Error(
        `Postgres is not reachable at ${maskDatabaseUrl(configuredUrl)} and embedded Postgres is disabled (KINTSUGI_EMBEDDED_POSTGRES=${env.KINTSUGI_EMBEDDED_POSTGRES ?? ""}); start Postgres or set DATABASE_URL`,
      );
    }
  }

  const { dir, ephemeral } = resolveEmbeddedDataDir(env);
  mkdirSync(dir, { recursive: true });
  const preferredPort = resolveEmbeddedPort(env);
  const port = await selectFreePort(preferredPort);
  // Per-boot credential shared by the embedded cluster and the returned URL.
  const embeddedPassword = randomBytes(32).toString("hex");
  logger.info("starting embedded Postgres", {
    port,
    ephemeral,
    persistent: !ephemeral,
  });
  const EmbeddedPostgresClass = await loadEmbeddedPostgres();
  const postgres = new EmbeddedPostgresClass({
    databaseDir: dir,
    port,
    user: EMBEDDED_USER,
    password: embeddedPassword,
    authMethod: "password",
    initdbFlags: ["--auth-host=trust"],
    persistent: !ephemeral,
    createPostgresUser: process.getuid?.() === 0,
    autoRehydrateSymlinks: true,
    onLog: (message) => {
      if (truthy(env.KINTSUGI_PG_DEBUG)) {
        logger.info("embedded postgres output", {
          output: String(message).trim(),
        });
      }
    },
    onError: (error) => {
      logger.warn("embedded postgres error", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });
  try {
    if (!existsSync(join(dir, "PG_VERSION"))) {
      await postgres.initialise();
    }
    await postgres.start();
    await ensureDatabase(postgres, EMBEDDED_DATABASE);
  } catch (error) {
    await stopEmbedded(postgres, dir, ephemeral, logger);
    throw error;
  }

  const databaseUrl = `postgres://${EMBEDDED_USER}:${encodeURIComponent(embeddedPassword)}@127.0.0.1:${port}/${EMBEDDED_DATABASE}`;
  let stopPromise: Promise<void> | null = null;
  return {
    databaseUrl,
    embedded: true,
    stop: () => {
      if (stopPromise === null) {
        stopPromise = stopEmbedded(postgres, dir, ephemeral, logger);
      }
      return stopPromise;
    },
  };
}
