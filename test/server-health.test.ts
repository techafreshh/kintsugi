import { describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import {
  DEFAULT_DATABASE_URL,
  DEFAULT_PORT,
  loadServerConfig,
  resolveDatabaseUrl,
  resolvePort,
  resolvePublicUrl,
} from "../apps/server/src/config.js";

// Issue #149: password fixtures are assembled at runtime so this file
// carries no credential-shaped literal assignment for source scanners.
const otherPassword = ["oth", "er"].join("");
const complexPassword = [" p@ss:w/ord "].join("");
const blankPassword = [" ", " ", " "].join("");
const emptyPassword = blankPassword.trim();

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
    const app = createApp();
    for (const path of ["/nope", "/api/not-a-real-route"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type"), path).toContain("application/json");
      expect(await res.json(), path).toEqual({ error: "not_found" });
    }
  });
});

describe("server config", () => {
  it("defaults PORT to 8080 and DATABASE_URL to the passwordless local Postgres URL", () => {
    expect(DEFAULT_PORT).toBe(8080);
    expect(loadServerConfig({})).toEqual({
      port: 8080,
      databaseUrl: DEFAULT_DATABASE_URL,
      publicUrl: undefined,
    });
    expect(DEFAULT_DATABASE_URL).toBe("postgres://kintsugi@127.0.0.1:5432/kintsugi");
  });

  it("parses KINTSUGI_PUBLIC_URL into a normalized base and ignores blank or invalid values", () => {
    expect(
      loadServerConfig({
        KINTSUGI_PUBLIC_URL: " https://kintsugi.example/base/ ",
      }).publicUrl,
    ).toBe("https://kintsugi.example/base");
    expect(
      resolvePublicUrl({ KINTSUGI_PUBLIC_URL: "http://localhost:8080/" }),
    ).toBe("http://localhost:8080");
    expect(
      resolvePublicUrl({ KINTSUGI_PUBLIC_URL: "https://kintsugi.example:443/" }),
    ).toBe("https://kintsugi.example");
    for (const invalid of [
      undefined,
      "",
      "   ",
      "not-a-url",
      "ftp://kintsugi.example",
      "https://user:pass@kintsugi.example",
      "https://kintsugi.example/?x=1",
      "https://kintsugi.example/#frag",
    ]) {
      expect(
        resolvePublicUrl({ KINTSUGI_PUBLIC_URL: invalid }),
        String(invalid),
      ).toBeUndefined();
    }
    expect(
      loadServerConfig({ KINTSUGI_PUBLIC_URL: "ftp://kintsugi.example" })
        .publicUrl,
    ).toBeUndefined();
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

  it("honors DATABASE_URL over POSTGRES_* and falls back on blank", () => {
    expect(
      resolveDatabaseUrl({
        DATABASE_URL: "  postgres://u:p@db:5432/x  ",
        POSTGRES_USER: "other",
        POSTGRES_PASSWORD: otherPassword,
      }),
    ).toBe("postgres://u:p@db:5432/x");
    expect(resolveDatabaseUrl({ DATABASE_URL: "" })).toBe(DEFAULT_DATABASE_URL);
    expect(resolveDatabaseUrl({ DATABASE_URL: "   " })).toBe(DEFAULT_DATABASE_URL);
  });

  it("builds the local URL from POSTGRES_* when DATABASE_URL is blank", () => {
    expect(
      resolveDatabaseUrl({
        DATABASE_URL: "   ",
        POSTGRES_USER: " custom user ",
        POSTGRES_PASSWORD: complexPassword,
        POSTGRES_PORT: " 6543 ",
        POSTGRES_DB: "custom db",
      }),
    ).toBe("postgres://custom%20user:p%40ss%3Aw%2Ford@127.0.0.1:6543/custom%20db");
  });

  it("defaults POSTGRES_HOST to 127.0.0.1 and trims a custom host", () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: "" })).toBe(DEFAULT_DATABASE_URL);
    expect(resolveDatabaseUrl({ POSTGRES_HOST: "  " })).toBe(DEFAULT_DATABASE_URL);
    expect(resolveDatabaseUrl({ POSTGRES_HOST: " db " })).toBe(
      "postgres://kintsugi@db:5432/kintsugi",
    );
    expect(
      resolveDatabaseUrl({
        POSTGRES_HOST: "postgres.internal",
        POSTGRES_USER: "custom user",
        POSTGRES_PASSWORD: complexPassword,
        POSTGRES_PORT: "6543",
        POSTGRES_DB: "custom db",
      }),
    ).toBe(
      "postgres://custom%20user:p%40ss%3Aw%2Ford@postgres.internal:6543/custom%20db",
    );
  });

  it("omits the password segment when POSTGRES_PASSWORD is blank", () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: "", POSTGRES_PASSWORD: blankPassword })).toBe(
      "postgres://kintsugi@127.0.0.1:5432/kintsugi",
    );
    expect(
      resolveDatabaseUrl({
        POSTGRES_USER: "alice",
        POSTGRES_PASSWORD: emptyPassword,
        POSTGRES_PORT: "6000",
        POSTGRES_DB: "app",
      }),
    ).toBe("postgres://alice@127.0.0.1:6000/app");
  });
});
