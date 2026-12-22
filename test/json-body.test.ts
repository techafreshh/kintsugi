import { readFileSync } from "node:fs";
import type { Context } from "hono";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { readJsonObjectBody } from "../apps/server/src/api/json-body.js";
import type { AppEnv } from "../apps/server/src/api/types.js";

const ROUTE_FILES = [
  "apps/server/src/api/accounts.ts",
  "apps/server/src/api/failures.ts",
  "apps/server/src/api/instances.ts",
  "apps/server/src/api/approvals.ts",
  "apps/server/src/api/patches.ts",
  "apps/server/src/api/replays.ts",
  "apps/server/src/api/verify-prod.ts",
];

const LOCAL_PARSER_NAMES = [
  "readJsonBody",
  "readOptionalJsonObject",
  "readOptionalJsonBody",
];

async function readThroughApp(
  body?: string,
): Promise<Record<string, unknown>> {
  const app = new Hono<AppEnv>();
  app.post("/body", async (c) => {
    const result = await readJsonObjectBody(c);
    return c.json(result, 200);
  });
  const requestInit: RequestInit =
    body === undefined
      ? { method: "POST" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        };
  const response = await app.request("/body", requestInit);
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

describe("readJsonObjectBody", () => {
  it("treats an absent or whitespace-only body as unsupplied empty object", async () => {
    expect(await readThroughApp()).toEqual({
      ok: true,
      supplied: false,
      value: {},
    });
    expect(await readThroughApp("  \n\t  ")).toEqual({
      ok: true,
      supplied: false,
      value: {},
    });
  });

  it("parses a JSON object and marks it supplied", async () => {
    expect(await readThroughApp('{"a":1,"nested":{"b":[2]}}')).toEqual({
      ok: true,
      supplied: true,
      value: { a: 1, nested: { b: [2] } },
    });
    expect(await readThroughApp("{}")).toEqual({
      ok: true,
      supplied: true,
      value: {},
    });
  });

  it("rejects malformed JSON and non-object JSON", async () => {
    for (const raw of ["{bad", "{", "[]", "null", "42", '"text"', "true"]) {
      expect(await readThroughApp(raw), raw).toEqual({ ok: false });
    }
  });

  it("returns an error result when reading the body fails", async () => {
    const fakeContext = {
      req: {
        text: async () => {
          throw new Error("stream aborted");
        },
      },
    } as unknown as Context<AppEnv>;
    expect(await readJsonObjectBody(fakeContext)).toEqual({ ok: false });
  });
});

describe("json body parser static contract", () => {
  it("routes all request-body parsing through the shared helper", () => {
    for (const file of ROUTE_FILES) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain('from "./json-body.js"');
      for (const name of LOCAL_PARSER_NAMES) {
        expect(
          new RegExp(`function\\s+${name}\\b`).test(source),
          `${file} defines local ${name}`,
        ).toBe(false);
      }
    }
  });
});
