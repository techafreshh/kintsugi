import { describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import {
  DEFAULT_DATABASE_URL,
  DEFAULT_PORT,
  loadServerConfig,
  resolveDatabaseUrl,
  resolvePort,
} from "../apps/server/src/config.js";

/**
 * Contract tests for the v2 API (issue #84): exact `/healthz` shape, JSON
 * fallbacks, and env parsing. Mirrors `test/receiver.test.ts` by calling the
 * Hono app directly (no socket, no Postgres).
 */
describe("GET /healthz", () => {
  it("returns 200 with body exactly {\"ok\":true} and JSON content type", async () => {
    const res = await createApp().request("/healthz");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).toBe('{"ok":true}');
  });
});

describe("unknown routes", () => {
  it("return JSON 404", async () => {
    const res = await createApp().request("/nope");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});

describe("server config", () => {
  it("defaults PORT to 8080 and DATABASE_URL to the local Postgres URL", () => {
    expect(DEFAULT_PORT).toBe(8080);
    expect(loadServerConfig({})).toEqual({
      port: 8080,
      databaseUrl: DEFAULT_DATABASE_URL,
    });
    expect(DEFAULT_DATABASE_URL).toBe("postgres://kintsugi:kintsugi@127.0.0.1:5432/kintsugi");
  });

  it("honors a valid PORT and trims surrounding whitespace", () => {
    expect(resolvePort({ PORT: "8091" })).toBe(8091);
    expect(resolvePort({ PORT: " 9000 " })).toBe(9000);
  });

  it("falls back to 8080 for blank or invalid PORT instead of throwing", () => {
    expect(resolvePort({ PORT: undefined })).toBe(8080);
    expect(resolvePort({ PORT: "" })).toBe(8080);
    expect(resolvePort({ PORT: "   " })).toBe(8080);
    expect(resolvePort({ PORT: "abc" })).toBe(8080);
    expect(resolvePort({ PORT: "0" })).toBe(8080);
    expect(resolvePort({ PORT: "70000" })).toBe(8080);
    expect(resolvePort({ PORT: "80.5" })).toBe(8080);
  });

  it("honors DATABASE_URL and falls back on blank", () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: "postgres://u:p@db:5432/x" })).toBe(
      "postgres://u:p@db:5432/x",
    );
    expect(resolveDatabaseUrl({ DATABASE_URL: "" })).toBe(DEFAULT_DATABASE_URL);
    expect(resolveDatabaseUrl({ DATABASE_URL: "   " })).toBe(DEFAULT_DATABASE_URL);
  });
});
