/**
 * Node ESM source loader for the golden eval harness: maps workspace package
 * aliases to source entrypoints and resolves repo `.js` specifiers to their
 * `.ts` sources so eval runs against live sources without a build step.
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceAliases = new Map([
  ["@kintsugi/core", resolve(repoRoot, "packages/core/src/index.ts")],
  ["@kintsugi/shared", resolve(repoRoot, "packages/shared/src/index.ts")],
  ["@kintsugi/runner", resolve(repoRoot, "runner/src/index.ts")],
]);

function relativeSourceUrl(specifier, parentUrl) {
  if (!specifier.endsWith(".js")) return null;
  if (!parentUrl.startsWith("file:")) return null;
  const base = dirname(fileURLToPath(parentUrl));
  const candidate = resolve(base, `${specifier.slice(0, -3)}.ts`);
  return existsSync(candidate) ? pathToFileURL(candidate).href : null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const aliased = sourceAliases.get(specifier);
    if (aliased !== undefined) {
      return { url: pathToFileURL(aliased).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith(".") || specifier.startsWith("/")) &&
      context.parentURL !== undefined
    ) {
      const sourceUrl = relativeSourceUrl(specifier, context.parentURL);
      if (sourceUrl !== null) return { url: sourceUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
