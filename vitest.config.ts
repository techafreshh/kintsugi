import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const sharedEntry = fileURLToPath(new URL("./packages/shared/src/index.ts", import.meta.url));
const coreEntry = fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url));
const runnerEntry = fileURLToPath(new URL("./runner/src/index.ts", import.meta.url));

export default defineConfig({
  resolve: {
    // Resolve workspace packages to source so tests run before a build.
    alias: [
      { find: /^@kintsugi\/shared$/, replacement: sharedEntry },
      { find: /^@kintsugi\/core$/, replacement: coreEntry },
      { find: /^@kintsugi\/runner$/, replacement: runnerEntry },
      {
        find: /^@\/(.*)$/,
        replacement: fileURLToPath(new URL("./apps/web/$1", import.meta.url)),
      },
    ],
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "e2e/**/*.test.ts", "apps/server/test/**/*.test.ts"],
    // The receiver module opens its default store at import time; point that
    // throwaway singleton at a private in-memory database so parallel workers
    // never contend on the `kintsugi.db` file lock. Tests pass explicit
    // stores, so production wiring (env-driven, file-backed when unset) is untouched.
    env: { KINTSUGI_DB_PATH: ":memory:" },
  },
});
