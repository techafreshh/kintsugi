import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_RUNNER_PROXY_PORT } from "../runner/src/config.js";

/**
 * Static docs contract (issue #224): every runner env key parsed via
 * `firstEnv` in runner/src/config.ts must be discoverable in `.env.example`
 * and the README Configuration table, with the proxy port documented as a
 * blank assignment whose default matches the exported constant.
 */

const runnerConfigSource = readFileSync("runner/src/config.ts", "utf8");
const envExample = readFileSync(".env.example", "utf8");
const readme = readFileSync("README.md", "utf8");

function parsedRunnerEnvKeys(): string[] {
  const keys = new Set<string>();
  for (const call of runnerConfigSource.matchAll(/firstEnv\(env,\s*\[([^\]]*)\]/g)) {
    for (const key of (call[1] ?? "").matchAll(/["']([A-Z][A-Z0-9_]*)["']/g)) {
      if (key[1]) keys.add(key[1]);
    }
  }
  return [...keys];
}

function readmeDefaultCell(variable: string): string | null {
  for (const line of readme.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 5) continue;
    if (cells[1] !== `\`${variable}\``) continue;
    return cells[2].replace(/`/g, "").trim();
  }
  return null;
}

const runnerEnvKeys = parsedRunnerEnvKeys();

describe("runner configuration documentation", () => {
  it("extracts the parsed runner env keys from runner/src/config.ts", () => {
    expect(runnerEnvKeys.length).toBeGreaterThan(0);
    expect(runnerEnvKeys).toContain("KINTSUGI_RUNNER_PROXY_PORT");
  });

  it("leaves every parsed runner env key as an active .env.example assignment", () => {
    for (const key of runnerEnvKeys) {
      expect(envExample, `.env.example missing active assignment for ${key}`).toMatch(
        new RegExp(`^${key}=`, "m"),
      );
    }
  });

  it("lists every parsed runner env key in the README", () => {
    for (const key of runnerEnvKeys) {
      expect(readme, `README missing ${key}`).toContain(key);
    }
  });

  it("leaves KINTSUGI_RUNNER_PROXY_PORT as a blank .env.example assignment", () => {
    expect(envExample).toMatch(/^KINTSUGI_RUNNER_PROXY_PORT=$/m);
  });

  it("documents the proxy port default matching DEFAULT_RUNNER_PROXY_PORT", () => {
    expect(readmeDefaultCell("KINTSUGI_RUNNER_PROXY_PORT")).toBe(
      String(DEFAULT_RUNNER_PROXY_PORT),
    );
  });
});
