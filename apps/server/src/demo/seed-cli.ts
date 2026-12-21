/**
 * `npm run demo:seed` (alias `seed:demo`) entrypoint: loads config, creates
 * the admin pool (the tenant registry upsert is admin-only), runs the
 * idempotent demo seeder, and prints one compact JSON summary line; exits
 * non-zero on failure.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadServerConfig } from "../config.js";
import { createDemoRepository } from "../db/demo-repository.js";
import { createAdminPool } from "../db/pool.js";
import { createDemoSeeder } from "./seeder.js";
import type { DemoSeedSummary } from "./types.js";

export async function main(
  env: NodeJS.ProcessEnv = process.env,
): Promise<DemoSeedSummary> {
  const { databaseUrl } = loadServerConfig(env);
  const pool = createAdminPool(databaseUrl);
  pool.on("error", () => undefined);
  try {
    const seeder = createDemoSeeder({
      repository: createDemoRepository(pool),
    });
    const summary = await seeder.run();
    console.log(JSON.stringify(summary));
    return summary;
  } finally {
    await pool.end().catch(() => undefined);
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
    console.error(
      `demo seed failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
