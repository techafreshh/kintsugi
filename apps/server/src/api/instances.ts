/**
 * Instance HTTP routes (issue #89): authenticated CRUD/rotation under
 * `/api/instances*` plus the public `POST /hooks/:token` validation entry.
 * Handlers only parse/shape HTTP; encryption, probing, and SQL live in the
 * instance service/security/db modules. Secrets are returned only at create
 * and rotate time and never listed or logged.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import {
  isInstanceId,
  type InstanceRecord,
  type InstanceService,
  type RotateKeyInput,
} from "../instances/service.js";
import type { AppEnv } from "./types.js";

export interface InstanceView {
  id: string;
  label: string;
  base_url: string;
  status: string;
  deployment_type: InstanceRecord["deploymentType"];
  scopes: string[];
  health_status: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

function toIso(value: Date | null): string | null {
  if (value === null) return null;
  return Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

/** Public wire shape: never includes ciphertext, hashes, or plaintext keys. */
export function serializeInstance(record: InstanceRecord): InstanceView {
  return {
    id: record.id,
    label: record.label,
    base_url: record.baseUrl,
    status: record.status,
    deployment_type: record.deploymentType,
    scopes: [...record.scopes],
    health_status: record.healthStatus,
    last_checked_at: toIso(record.lastCheckedAt),
    created_at: toIso(record.createdAt) ?? "",
    updated_at: toIso(record.updatedAt) ?? "",
  };
}

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

type JsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false };

async function readJsonBody(c: Context<AppEnv>): Promise<JsonBodyResult> {
  let text: string;
  try {
    text = await c.req.text();
  } catch {
    return { ok: false };
  }
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

function requiredString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    if (record[key] === undefined) continue;
    const value = record[key];
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  return null;
}

function optionalString(
  record: Record<string, unknown>,
  keys: readonly string[],
): { ok: boolean; value: string | null } {
  for (const key of keys) {
    if (!(key in record) || record[key] === undefined) continue;
    const value = record[key];
    if (value === null) return { ok: true, value: null };
    if (typeof value !== "string") return { ok: false, value: null };
    const trimmed = value.trim();
    if (trimmed === "") return { ok: false, value: null };
    return { ok: true, value: trimmed };
  }
  return { ok: true, value: null };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== ""
    );
  } catch {
    return false;
  }
}

function firstHeader(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const first = value.split(",")[0]?.trim();
  return first === undefined || first === "" ? undefined : first;
}

function requestOrigin(c: Context<AppEnv>): string {
  let protocol = "http";
  let host = "localhost";
  try {
    const url = new URL(c.req.url);
    protocol = url.protocol.replace(/:$/, "");
    host = url.host;
  } catch {
    // Direct app.request() calls still carry a URL; keep the fallback.
  }
  const forwardedProto = firstHeader(
    c.req.header("x-forwarded-proto"),
  )?.toLowerCase();
  if (forwardedProto === "http" || forwardedProto === "https") {
    protocol = forwardedProto;
  }
  const forwardedHost = firstHeader(c.req.header("x-forwarded-host"));
  const headerHost = firstHeader(c.req.header("host"));
  host = forwardedHost ?? headerHost ?? host;
  return `${protocol}://${host}`;
}

function hookUrl(c: Context<AppEnv>, token: string): string {
  return `${requestOrigin(c)}/hooks/${encodeURIComponent(token)}`;
}

async function readHookSecret(c: Context<AppEnv>): Promise<string | null> {
  const headerSecret =
    c.req.header("x-webhook-secret") ??
    c.req.header("x-kintsugi-webhook-secret");
  if (headerSecret !== undefined && headerSecret.trim() !== "") {
    return headerSecret.trim();
  }
  const authorization = c.req.header("authorization");
  if (authorization !== undefined) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    const value = match?.[1]?.trim() ?? "";
    if (value !== "") return value;
  }
  try {
    const raw = await c.req.text();
    if (raw.trim() === "") return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const candidate =
        record.secret ?? record.webhook_secret ?? record.webhookSecret;
      if (typeof candidate === "string" && candidate.trim() !== "") {
        return candidate.trim();
      }
    }
  } catch {
    // Non-JSON payloads without a header secret fail authorization.
  }
  return null;
}

export function registerInstanceRoutes(
  app: Hono<AppEnv>,
  instances: InstanceService,
): void {
  app.get("/api/instances", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const records = await instances.list(auth.tenantId);
    return c.json({ instances: records.map(serializeInstance) }, 200);
  });

  app.post("/api/instances", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const body = await readJsonBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const label = requiredString(body.value, ["label", "name"]);
    const baseUrl = requiredString(body.value, [
      "base_url",
      "baseUrl",
      "baseURL",
      "url",
    ]);
    const apiKey = requiredString(body.value, [
      "api_key",
      "apiKey",
      "n8n_api_key",
      "n8nApiKey",
    ]);
    if (
      label === null ||
      baseUrl === null ||
      apiKey === null ||
      !isValidHttpUrl(baseUrl)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await instances.create({
      tenantId: auth.tenantId,
      label,
      baseUrl,
      apiKey,
    });
    return c.json(
      {
        ...serializeInstance(result.instance),
        created: true,
        hook_url: hookUrl(c, result.webhookToken),
        webhook_token: result.webhookToken,
        webhook_secret: result.webhookSecret,
      },
      201,
    );
  });

  app.get("/api/instances/:id", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!isInstanceId(id)) return c.json({ error: "not_found" }, 404);
    const record = await instances.get(auth.tenantId, id);
    if (record === null) return c.json({ error: "not_found" }, 404);
    return c.json(serializeInstance(record), 200);
  });

  app.post("/api/instances/:id/rotate-key", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!isInstanceId(id)) return c.json({ error: "not_found" }, 404);
    const body = await readJsonBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const apiKey = optionalString(body.value, [
      "api_key",
      "apiKey",
      "new_api_key",
      "newApiKey",
      "n8n_api_key",
      "n8nApiKey",
    ]);
    if (!apiKey.ok) return c.json({ error: "invalid_request" }, 400);
    const input: RotateKeyInput =
      apiKey.value === null ? {} : { apiKey: apiKey.value };
    const result = await instances.rotateKey(auth.tenantId, id, input);
    if (result === null) return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        ...serializeInstance(result.instance),
        id: result.instance.id,
        rotated: true,
        webhook_secret: result.webhookSecret,
      },
      200,
    );
  });

  app.delete("/api/instances/:id", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!isInstanceId(id)) return c.json({ error: "not_found" }, 404);
    const record = await instances.disconnect(auth.tenantId, id);
    if (record === null) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true, id: record.id, status: record.status }, 200);
  });

  app.post("/hooks/:token", async (c) => {
    const token = c.req.param("token");
    const secret = await readHookSecret(c);
    const result = await instances.authenticateHook({ token, secret });
    if (result.status === "not_found") {
      return c.json({ error: "not_found" }, 404);
    }
    if (result.status === "unauthorized") {
      return c.json({ error: "unauthorized" }, 401);
    }
    return c.json({ ok: true }, 200);
  });
}
