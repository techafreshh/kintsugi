/**
 * Thin v2 API entrypoint: loads config, composes the app, and serves it.
 * Route handlers live under `src/api/`; database concerns under `src/db/`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadServerConfig } from "./config.js";

export function startApi(env: NodeJS.ProcessEnv = process.env): () => void {
  const { port } = loadServerConfig(env);
  const server = serve({ fetch: createApp().fetch, port });
  console.log(`kintsugi api listening on :${port}`);
  return () => server.close();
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
