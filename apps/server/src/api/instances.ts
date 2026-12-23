/**
 * Instance HTTP routes (issue #89): authenticated CRUD/rotation under
 * `/api/instances*`. Handlers only parse/shape HTTP; encryption, probing, and
 * SQL live in the instance service/security/db modules. Secrets are returned
 * only at create and rotate time and never listed or logged. Public hook
 * intake lives in `hooks.ts`.
 */
import type { Context, Hono } from "hono";
import { normalizeInstanceScopes } from "@kintsugi/shared";
import type { AuthContext } from "../auth/service.js";
import type { TestFailureService } from "../capture/index.js";
import {
  buildErrorWorkflow,
  buildHookUrl,
  ERROR_WORKFLOW_FILENAME,
  ERROR_WORKFLOW_SECRET_PLACEHOLDER,
  ERROR_WORKFLOW_TOKEN_PLACEHOLDER,
} from "../instances/index.js";
import {
  isInstanceId,
  type InstanceRecord,
  type InstanceService,
  type RotateKeyInput,
} from "../instances/service.js";
import { readJsonObjectBody } from "./json-body.js";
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
    scopes: normalizeInstanceScopes(record.scopes),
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

export interface InstanceRouteOptions {
  publicUrl?: string | null;
}

const TOKEN_HEADER_ALIASES = [
  "x-kintsugi-webhook-token",
  "x-kintsugi-token",
] as const;
const SECRET_HEADER_ALIASES = [
  "x-kintsugi-webhook-secret",
  "x-kintsugi-secret",
] as const;
const TOKEN_BODY_ALIASES = [
  "token",
  "webhook_token",
  "webhookToken",
] as const;
const SECRET_BODY_ALIASES = [
  "secret",
  "webhook_secret",
  "webhookSecret",
] as const;

function trimmedNonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function headerCredential(
  c: Context<AppEnv>,
  names: readonly string[],
): string | null {
  for (const name of names) {
    const value = trimmedNonEmpty(c.req.header(name));
    if (value !== null) return value;
  }
  return null;
}

function bodyCredential(
  body: Record<string, unknown> | null,
  keys: readonly string[],
): string | null {
  if (body === null) return null;
  for (const key of keys) {
    const value = trimmedNonEmpty(body[key]);
    if (value !== null) return value;
  }
  return null;
}

async function respondWithErrorWorkflow(
  c: Context<AppEnv>,
  instances: InstanceService,
  options: InstanceRouteOptions,
  allowBody: boolean,
): Promise<Response> {
  const auth = requireAuth(c);
  if (auth === null) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  if (id === undefined || !isInstanceId(id)) {
    return c.json({ error: "not_found" }, 404);
  }
  const record = await instances.get(auth.tenantId, id);
  if (record === null || record.status !== "active") {
    return c.json({ error: "not_found" }, 404);
  }
  let body: Record<string, unknown> | null = null;
  if (allowBody) {
    const parsed = await readJsonObjectBody(c);
    if (!parsed.ok) return c.json({ error: "invalid_request" }, 400);
    body = parsed.value;
  }
  const token =
    headerCredential(c, TOKEN_HEADER_ALIASES) ??
    bodyCredential(body, TOKEN_BODY_ALIASES) ??
    ERROR_WORKFLOW_TOKEN_PLACEHOLDER;
  const secret =
    headerCredential(c, SECRET_HEADER_ALIASES) ??
    bodyCredential(body, SECRET_BODY_ALIASES) ??
    ERROR_WORKFLOW_SECRET_PLACEHOLDER;
  const hookUrl = buildHookUrl({
    publicUrl: options.publicUrl ?? null,
    requestUrl: c.req.url,
    token,
  });
  c.header(
    "Content-Disposition",
    `attachment; filename="${ERROR_WORKFLOW_FILENAME}"`,
  );
  return c.json(buildErrorWorkflow(hookUrl, secret), 200);
}

export function registerInstanceRoutes(
  app: Hono<AppEnv>,
  instances: InstanceService,
  testFailure: TestFailureService,
  options: InstanceRouteOptions = {},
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
    const body = await readJsonObjectBody(c);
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
    const result = await instances.create(
      {
        tenantId: auth.tenantId,
        label,
        baseUrl,
        apiKey,
      },
      auth.userId,
    );
    return c.json(
      {
        ...serializeInstance(result.instance),
        created: true,
        hook_url: buildHookUrl({
          publicUrl: options.publicUrl ?? null,
          requestUrl: c.req.url,
          token: result.webhookToken,
        }),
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

  app.get("/api/instances/:id/error-workflow", (c) =>
    respondWithErrorWorkflow(c, instances, options, false),
  );

  app.post("/api/instances/:id/error-workflow", (c) =>
    respondWithErrorWorkflow(c, instances, options, true),
  );

  app.post("/api/instances/:id/rotate-key", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!isInstanceId(id)) return c.json({ error: "not_found" }, 404);
    const body = await readJsonObjectBody(c);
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
    const result = await instances.rotateKey(
      auth.tenantId,
      id,
      input,
      auth.userId,
    );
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
    const record = await instances.disconnect(auth.tenantId, id, auth.userId);
    if (record === null) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true, id: record.id, status: record.status }, 200);
  });

  app.post("/api/instances/:id/test-failure", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!isInstanceId(id)) return c.json({ error: "not_found" }, 404);
    const result = await testFailure.create(auth.tenantId, id, auth.userId);
    if (result.status === "not_found") {
      return c.json({ error: "not_found" }, 404);
    }
    if (result.status === "inactive") {
      return c.json({ error: "instance_inactive" }, 409);
    }
    return c.json(
      { ok: true, failure_id: result.failureId, created: result.created },
      200,
    );
  });
}
