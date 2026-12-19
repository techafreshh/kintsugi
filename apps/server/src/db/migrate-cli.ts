/**
 * `npm run migrate` entrypoint: composes config, pool, and migration runner,
 * waits briefly for Postgres to accept connections (compose startup), prints
 * the deterministic report, and exits non-zero on failure.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { PoolClient } from "pg";
import { loadServerConfig } from "../config.js";
import { createAdminPool } from "./pool.js";
import {
  formatMigrationReport,
  loadMigrations,
  runMigrations,
  type MigrationFile,
  type MigrationReport,
} from "./migrate.js";

const RETRY_ATTEMPTS = 30;
const RETRY_DELAY_MS = 500;

/** Connection-level failures worth retrying while Postgres finishes booting. */
const RETRYABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "57P03",
  "57P01",
  "08000",
  "08001",
  "08003",
  "08006",
]);

function isRetryable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && RETRYABLE_CODES.has(code)) return true;
  const message = error instanceof Error ? error.message : "";
  return /connect|timeout|starting up|shutting down/i.test(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface MigrateDeps {
  databaseUrl: string;
  migrations?: MigrationFile[];
  connect: (databaseUrl: string) => Promise<{ query: PoolClient["query"]; release: () => void }>;
}

/** Runs migrations once against a client, retrying transient connection errors. */
export async function migrate(deps: MigrateDeps): Promise<MigrationReport> {
  const migrations = deps.migrations ?? (await loadMigrations());
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
    let client: { query: PoolClient["query"]; release: () => void } | undefined;
    try {
      client = await deps.connect(deps.databaseUrl);
      // pg's client satisfies the structural MigrationClient shape.
      return await runMigrations(client as unknown as Parameters<typeof runMigrations>[0], migrations);
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === RETRY_ATTEMPTS) throw error;
      await sleep(RETRY_DELAY_MS);
    } finally {
      client?.release();
    }
  }
  throw lastError instanceof Error ? lastError : new Error("migration failed");
}

/** Production wiring: real pg pool, config from env, prints report. */
export async function main(env: NodeJS.ProcessEnv = process.env): Promise<MigrationReport> {
  const config = loadServerConfig(env);
  const pool = createAdminPool(config.databaseUrl);
  try {
    const report = await migrate({
      databaseUrl: config.databaseUrl,
      connect: async () => {
        const client = await pool.connect();
        return { query: client.query.bind(client), release: () => client.release() };
      },
    });
    console.log(formatMigrationReport(report));
    return report;
  } finally {
    await pool.end();
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  main().catch((error: unknown) => {
    console.error(`migrate failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
