import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuthRepository, type AuthDbPool } from "../apps/server/src/db/auth-repository.js";
import { insertSession } from "../apps/server/src/db/session-writer.js";
import type { TenantClient } from "../apps/server/src/db/tenant-context.js";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN_HASH = "session-token-hash";
const EXPIRES_AT = new Date("2026-04-08T10:00:00.000Z");
const SESSION_INSERT_SQL =
  "INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)";

interface RecordedQuery {
  text: string;
  params: unknown[];
}

function normalizeSql(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function recordingClient(queries: RecordedQuery[]): TenantClient {
  return {
    async query(text: string, params?: unknown[]) {
      queries.push({ text: normalizeSql(text), params: params ?? [] });
      return { rows: [] };
    },
  };
}

describe("insertSession", () => {
  it("issues the single canonical session INSERT with ordered params", async () => {
    const queries: RecordedQuery[] = [];
    const client = recordingClient(queries);

    const result = await insertSession(client, {
      tenantId: TENANT_ID,
      userId: USER_ID,
      tokenHash: TOKEN_HASH,
      expiresAt: EXPIRES_AT,
    });

    expect(result).toBeUndefined();
    expect(queries).toEqual([
      {
        text: SESSION_INSERT_SQL,
        params: [TENANT_ID, USER_ID, TOKEN_HASH, EXPIRES_AT],
      },
    ]);
  });

  it("runs createSession inside tenant scope through the shared writer", async () => {
    const queries: RecordedQuery[] = [];
    const pool: AuthDbPool = {
      async connect() {
        return {
          query: recordingClient(queries).query,
          release() {},
        };
      },
      async query(text: string, params?: unknown[]) {
        queries.push({ text: normalizeSql(text), params: params ?? [] });
        return { rows: [] };
      },
    };
    const repository = createAuthRepository(pool);

    await repository.createSession({
      tenantId: TENANT_ID,
      userId: USER_ID,
      tokenHash: TOKEN_HASH,
      expiresAt: EXPIRES_AT,
    });

    expect(queries).toEqual([
      { text: "BEGIN", params: [] },
      { text: "SET LOCAL ROLE kintsugi_app", params: [] },
      {
        text: "SELECT set_config('app.tenant_id', $1, true)",
        params: [TENANT_ID],
      },
      {
        text: SESSION_INSERT_SQL,
        params: [TENANT_ID, USER_ID, TOKEN_HASH, EXPIRES_AT],
      },
      { text: "COMMIT", params: [] },
    ]);
  });
});

function dbSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...dbSourceFiles(path));
    else if (entry.name.endsWith(".ts")) files.push(path);
  }
  return files;
}

describe("session writer static contract", () => {
  it("routes session inserts through the shared writer instead of inline SQL", () => {
    const authSource = readFileSync(
      "apps/server/src/db/auth-repository.ts",
      "utf8",
    );
    const registrationSource = readFileSync(
      "apps/server/src/db/registration-repository.ts",
      "utf8",
    );

    for (const [file, source] of [
      ["auth-repository.ts", authSource],
      ["registration-repository.ts", registrationSource],
    ] as const) {
      expect(source, file).toContain('from "./session-writer.js"');
      expect(source, file).toContain("insertSession(");
      expect(source, file).not.toMatch(/INSERT\s+INTO\s+sessions/i);
    }

    const writers = dbSourceFiles("apps/server/src/db").filter((file) =>
      /INSERT\s+INTO\s+sessions/i.test(readFileSync(file, "utf8")),
    );
    expect(writers).toEqual(["apps/server/src/db/session-writer.ts"]);
  });
});
