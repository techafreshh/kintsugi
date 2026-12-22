import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLazyEncryptionConfig } from "../apps/server/src/app-defaults.js";

/**
 * Static budget/boundary contract (issue #426): `app.ts` stays a composition
 * entrypoint under the 400-line soft budget, and DB-backed default service
 * builders live in `app-defaults.ts`.
 */

const APP_PATH = "apps/server/src/app.ts";
const DEFAULTS_PATH = "apps/server/src/app-defaults.ts";
const SOFT_BUDGET_LINES = 400;

/** Trailing-newline-aware line count; an empty file has zero lines. */
function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("server app module budget", () => {
  it("keeps app.ts and app-defaults.ts at or under the 400-line soft budget", () => {
    const appLines = lineCount(readFileSync(APP_PATH, "utf8"));
    const defaultsLines = lineCount(readFileSync(DEFAULTS_PATH, "utf8"));
    expect(appLines).toBeLessThanOrEqual(SOFT_BUDGET_LINES);
    expect(defaultsLines).toBeLessThanOrEqual(SOFT_BUDGET_LINES);
  });

  it("keeps app.ts composition-only and delegating defaults to app-defaults.ts", () => {
    const source = readFileSync(APP_PATH, "utf8");
    expect(source).toContain("./app-defaults.js");
    expect(source).toContain("export function createApp");
    expect(source).toContain("registerHealthRoute(app)");
    expect(source).not.toContain("function createDefaultCaptureService");
    expect(source).not.toContain("function createDefaultTestFailureService");
    expect(source).not.toContain("createPool(");
  });

  it("owns default builders in app-defaults.ts without HTTP framework or route registration", () => {
    const source = readFileSync(DEFAULTS_PATH, "utf8");
    expect(source).toMatch(/export function createDefaultCaptureService/);
    expect(source).toMatch(/export function createDefaultTestFailureService/);
    expect(source).toMatch(/export function createLazyEncryptionConfig/);
    expect(source).not.toContain("hono");
    expect(source).not.toContain("registerHealthRoute");
    expect(source).not.toContain("registerHookRoutes");
  });

  it("memoizes one encryption config per resolver and isolates separate resolvers", () => {
    const first = createLazyEncryptionConfig();
    const second = createLazyEncryptionConfig();
    const memoized = first();
    expect(first()).toBe(memoized);
    expect(second()).not.toBe(memoized);
  });
});
