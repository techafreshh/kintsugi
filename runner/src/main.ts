/**
 * Thin runner workspace entrypoint (issue #84): background job wiring lands
 * here in later laps; the walking skeleton only proves the workspace builds.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function main(): void {
  console.log("kintsugi runner idle: no jobs configured");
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
  main();
}
