import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ensureRuntimeDatabase,
  isEphemeralDatabase,
  parseEmbeddedMode,
  resolveEmbeddedDataDir,
  resolveEmbeddedPort,
  selectFreePort,
} from "../apps/server/src/runtime/embedded-postgres.js";
import { parseSeedDemoSetting } from "../apps/server/src/runtime/migrate-seed.js";
import {
  createUnifiedDispatcher,
  isV2Path,
} from "../apps/server/src/runtime/unified.js";
import type { Logger } from "../apps/server/src/logging/index.js";

function fakeLogger(): Logger & { lines: Array<{ level: string; msg: string }> } {
  const lines: Array<{ level: string; msg: string }> = [];
  return {
    lines,
    info: (msg) => lines.push({ level: "info", msg }),
    warn: (msg) => lines.push({ level: "warn", msg }),
    error: (msg) => lines.push({ level: "error", msg }),
  };
}

function occupyPort(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        rejectPort(new Error("no tcp address"));
        return;
      }
      resolvePort({
        port: address.port,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe("embedded Postgres mode parsing", () => {
  it("maps blank/auto, forced-on, and disabled values", () => {
    expect(parseEmbeddedMode({})).toBe("auto");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "  " })).toBe("auto");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "auto" })).toBe("auto");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "1" })).toBe("on");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: " TRUE " })).toBe("on");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "on" })).toBe("on");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "0" })).toBe("off");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "false" })).toBe("off");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: " OFF " })).toBe("off");
    expect(parseEmbeddedMode({ KINTSUGI_EMBEDDED_POSTGRES: "unexpected" })).toBe("auto");
  });

  it("detects ephemeral databases from :memory: or KINTSUGI_EPHEMERAL_DB", () => {
    expect(isEphemeralDatabase({ KINTSUGI_DB_PATH: ":memory:" })).toBe(true);
    expect(isEphemeralDatabase({ KINTSUGI_DB_PATH: " :memory: " })).toBe(true);
    expect(isEphemeralDatabase({ KINTSUGI_EPHEMERAL_DB: "true" })).toBe(true);
    expect(isEphemeralDatabase({ KINTSUGI_DB_PATH: "data/kintsugi.db" })).toBe(false);
    expect(isEphemeralDatabase({})).toBe(false);
  });

  it("resolves ephemeral and persistent data directories", () => {
    const persistent = resolveEmbeddedDataDir(
      { KINTSUGI_DB_PATH: "data/kintsugi.db" },
      "/work",
    );
    expect(persistent).toEqual({
      dir: resolve("/work", "data/postgres"),
      ephemeral: false,
    });
    const custom = resolveEmbeddedDataDir(
      { KINTSUGI_PG_DATA_DIR: "var/pg" },
      "/work",
    );
    expect(custom).toEqual({ dir: resolve("/work", "var/pg"), ephemeral: false });

    const ephemeral = resolveEmbeddedDataDir(
      { KINTSUGI_DB_PATH: ":memory:" },
      "/work",
    );
    try {
      expect(ephemeral.ephemeral).toBe(true);
      expect(ephemeral.dir.startsWith(tmpdir())).toBe(true);
      expect(existsSync(ephemeral.dir)).toBe(true);
    } finally {
      rmSync(ephemeral.dir, { recursive: true, force: true });
    }
  });

  it("prefers a valid POSTGRES_PORT and falls back to 5432", () => {
    expect(resolveEmbeddedPort({ POSTGRES_PORT: " 6543 " })).toBe(6543);
    expect(resolveEmbeddedPort({ POSTGRES_PORT: "" })).toBe(5432);
    expect(resolveEmbeddedPort({ POSTGRES_PORT: "not-a-port" })).toBe(5432);
    expect(resolveEmbeddedPort({ POSTGRES_PORT: "70000" })).toBe(5432);
  });

  it("selects a free ephemeral port when the preferred port is occupied", async () => {
    const occupied = await occupyPort();
    try {
      const selected = await selectFreePort(occupied.port);
      expect(selected).not.toBe(occupied.port);
      expect(selected).toBeGreaterThan(0);
      expect(selected).toBeLessThanOrEqual(65535);
    } finally {
      await occupied.close();
    }
  });

  it("fails loudly without leaking credentials when disabled and unreachable", async () => {
    const logger = fakeLogger();
    await expect(
      ensureRuntimeDatabase(
        { KINTSUGI_EMBEDDED_POSTGRES: "off" },
        "postgres://kintsugi:topsecret@127.0.0.1:1/kintsugi",
        logger,
      ),
    ).rejects.toThrow(/embedded Postgres is disabled/);
    try {
      await ensureRuntimeDatabase(
        { KINTSUGI_EMBEDDED_POSTGRES: "off" },
        "postgres://kintsugi:topsecret@127.0.0.1:1/kintsugi",
        logger,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain("topsecret");
      expect(message).toContain("127.0.0.1:1");
    }
  });
});

describe("unified path dispatch", () => {
  const v2 = {
    fetch: (request: Request) =>
      Promise.resolve(
        new Response(JSON.stringify({ from: "v2", path: new URL(request.url).pathname }), {
          status: 201,
          headers: { "content-type": "application/json", "x-handler": "v2" },
        }),
      ),
  };
  const legacy = {
    fetch: (request: Request) =>
      Promise.resolve(
        new Response(`legacy:${new URL(request.url).pathname}`, {
          status: 202,
          headers: { "content-type": "text/html", "x-handler": "legacy" },
        }),
      ),
  };

  it("classifies only /healthz, /metrics, /api, /api/*, and /hooks/* as v2", () => {
    expect(isV2Path("/healthz")).toBe(true);
    expect(isV2Path("/metrics")).toBe(true);
    expect(isV2Path("/api")).toBe(true);
    expect(isV2Path("/api/demo")).toBe(true);
    expect(isV2Path("/hooks/abc")).toBe(true);
    expect(isV2Path("/")).toBe(false);
    expect(isV2Path("/dashboard")).toBe(false);
    expect(isV2Path("/error-hook")).toBe(false);
    expect(isV2Path("/apiary")).toBe(false);
    expect(isV2Path("/hooks")).toBe(false);
    expect(isV2Path("/metrics/")).toBe(false);
    expect(isV2Path("/metricsx")).toBe(false);
  });

  it("routes v2 paths to the v2 app and preserves status/headers/body", async () => {
    const dispatcher = createUnifiedDispatcher(v2, legacy);
    for (const path of [
      "/healthz",
      "/metrics",
      "/api/auth/login",
      "/api/demo",
      "/api",
      "/hooks/token",
    ]) {
      const response = await dispatcher.fetch(new Request(`http://localhost${path}`));
      expect(response.status).toBe(201);
      expect(response.headers.get("x-handler")).toBe("v2");
      expect(await response.json()).toEqual({ from: "v2", path });
    }
  });

  it("routes legacy and unknown paths to the fallback app verbatim", async () => {
    const dispatcher = createUnifiedDispatcher(v2, legacy);
    for (const path of [
      "/",
      "/dashboard",
      "/error-hook",
      "/missing",
      "/apiary",
      "/metrics/",
      "/metricsx",
    ]) {
      const response = await dispatcher.fetch(new Request(`http://localhost${path}`));
      expect(response.status).toBe(202);
      expect(response.headers.get("x-handler")).toBe("legacy");
      expect(await response.text()).toBe(`legacy:${path}`);
    }
  });

  it("sends everything to the v2 app when no fallback is provided", async () => {
    const dispatcher = createUnifiedDispatcher(v2);
    const response = await dispatcher.fetch(new Request("http://localhost/dashboard"));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ from: "v2", path: "/dashboard" });
  });
});

describe("seed setting parsing", () => {
  it("defaults to seeding and disables only on explicit falsy values", () => {
    expect(parseSeedDemoSetting({})).toBe(true);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: "  " })).toBe(true);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: "1" })).toBe(true);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: "true" })).toBe(true);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: "0" })).toBe(false);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: " FALSE " })).toBe(false);
    expect(parseSeedDemoSetting({ KINTSUGI_SEED_DEMO: "off" })).toBe(false);
  });
});
