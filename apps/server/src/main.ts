/**
 * Thin v2 API entrypoint: loads config, composes the app, and serves it.
 * Route handlers live under `src/api/`; database concerns under `src/db/`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { ArtifactStore } from "./artifacts/store.js";
import { createAuthService } from "./auth/service.js";
import { loadServerConfig } from "./config.js";
import { createAuthRepository } from "./db/auth-repository.js";
import { createInstanceRepository } from "./db/instance-repository.js";
import { createPool } from "./db/pool.js";
import { createInstanceService } from "./instances/service.js";
import { loadEncryptionConfig } from "./security/crypto.js";

export function startApi(env: NodeJS.ProcessEnv = process.env): () => void {
  const config = loadServerConfig(env);
  const pool = createPool(config.databaseUrl);
  pool.on("error", () => undefined);
  const auth = createAuthService({ repository: createAuthRepository(pool) });
  const artifacts = new ArtifactStore({ env });
  const instances = createInstanceService({
    repository: createInstanceRepository(pool),
    encryption: loadEncryptionConfig(env),
  });
  const app = createApp({ auth, artifacts, instances });
  const server = serve({ fetch: app.fetch, port: config.port });
  console.log(`kintsugi api listening on :${config.port}`);
  return () => {
    server.close();
    void pool.end().catch(() => undefined);
  };
}

/** Direct-execution guard that survives bin symlinks (mirrors `src/cli.ts`). */
function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  startApi();
}
