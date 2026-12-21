/**
 * Account HTTP routes (issue #341): public self-serve registration
 * (`POST /api/auth/register`, alias `/api/auth/signup`) and owner-only user
 * creation (`POST /api/users`). Handlers parse/shape HTTP only; account rules
 * live in `auth/registration.ts` and SQL in `db/registration-repository.ts`.
 */
import type { Context, Hono, MiddlewareHandler } from "hono";
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
  type RateLimitDecision,
} from "../auth/rate-limit.js";
import type {
  CreateUserInput,
  RegistrationService,
} from "../auth/registration.js";
import {
  isSecureRequest,
  serializeSessionCookie,
  sessionHintSetCookie,
} from "../auth/session.js";
import type { AuthContext } from "../auth/service.js";
import { clientAddress } from "./client-ip.js";
import type { AppEnv } from "./types.js";

type JsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false };

type TextField = { ok: true; value: string | null } | { ok: false };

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

function readRequiredString(
  record: Record<string, unknown>,
  keys: readonly string[],
): TextField {
  for (const key of keys) {
    if (!(key in record) || record[key] === undefined) continue;
    const value = record[key];
    if (typeof value !== "string") return { ok: false };
    const trimmed = value.trim();
    return { ok: true, value: trimmed === "" ? null : trimmed };
  }
  return { ok: true, value: null };
}

function readOptionalString(
  record: Record<string, unknown>,
  keys: readonly string[],
): TextField {
  let selected: string | null = null;
  for (const key of keys) {
    if (!(key in record) || record[key] === undefined || record[key] === null) {
      continue;
    }
    const value = record[key];
    if (typeof value !== "string") return { ok: false };
    const trimmed = value.trim();
    if (trimmed !== "" && selected === null) selected = trimmed;
  }
  return { ok: true, value: selected };
}

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

function rateLimited(
  c: Context<AppEnv>,
  decision: RateLimitDecision,
): Response {
  c.header("Retry-After", String(decision.retryAfterSeconds));
  return c.json({ error: "rate_limited" }, 429);
}

function createRegistrationRateLimitMiddleware(
  rateLimiter: LoginRateLimiter,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const decision = rateLimiter.consume({ ip: clientAddress(c) });
    if (!decision.allowed) return rateLimited(c, decision);
    await next();
  };
}

interface ParsedRegister {
  email: string;
  password: string;
  name: string | null;
  tenantName: string | null;
  tenantSlug: string | null;
}

function parseRegisterBody(
  record: Record<string, unknown>,
): ParsedRegister | null {
  const email = readRequiredString(record, ["email", "username"]);
  if (!email.ok || email.value === null) return null;
  const password = record.password;
  if (typeof password !== "string" || password === "") return null;
  const name = readOptionalString(record, ["name", "full_name", "fullName"]);
  const tenantName = readOptionalString(record, [
    "tenant_name",
    "tenantName",
    "workspace",
    "workspace_name",
  ]);
  const tenantSlug = readOptionalString(record, [
    "tenant_slug",
    "tenantSlug",
    "slug",
  ]);
  if (!name.ok || !tenantName.ok || !tenantSlug.ok) return null;
  return {
    email: email.value,
    password,
    name: name.value,
    tenantName: tenantName.value,
    tenantSlug: tenantSlug.value,
  };
}

function parseCreateUserBody(
  record: Record<string, unknown>,
): Omit<CreateUserInput, "tenantId"> | null {
  const email = readRequiredString(record, ["email", "username"]);
  if (!email.ok || email.value === null) return null;
  const password = record.password;
  if (typeof password !== "string" || password === "") return null;
  const name = readOptionalString(record, ["name", "full_name", "fullName"]);
  const role = readOptionalString(record, ["role"]);
  if (!name.ok || !role.ok) return null;
  return {
    email: email.value,
    password,
    name: name.value,
    role: role.value,
  };
}

export interface AccountRouteOptions {
  rateLimiter?: LoginRateLimiter;
}

export function registerAccountRoutes(
  app: Hono<AppEnv>,
  registration: RegistrationService,
  options: AccountRouteOptions = {},
): void {
  const rateLimiter = options.rateLimiter ?? createLoginRateLimiter();
  const throttle = createRegistrationRateLimitMiddleware(rateLimiter);

  const handleRegister = async (c: Context<AppEnv>): Promise<Response> => {
    const body = await readJsonBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const parsed = parseRegisterBody(body.value);
    if (parsed === null) return c.json({ error: "invalid_request" }, 400);
    const outcome = await registration.register(parsed);
    if (outcome.status === "invalid_input") {
      return c.json({ error: "invalid_request" }, 400);
    }
    if (outcome.status === "slug_taken") {
      return c.json({ error: "tenant_exists" }, 409);
    }
    const result = outcome.result;
    const secure = isSecureRequest(c.req.url, c.req.header("x-forwarded-proto"));
    c.header(
      "Set-Cookie",
      serializeSessionCookie(result.token, {
        maxAgeSeconds: result.ttlSeconds,
        secure,
      }),
    );
    c.header("Set-Cookie", sessionHintSetCookie(secure), { append: true });
    return c.json(
      {
        ok: true,
        tenant_id: result.tenant.id,
        tenant_slug: result.tenant.slug,
        tenant_name: result.tenant.name,
        user_id: result.user.id,
        role: result.user.role,
        email: result.user.email,
      },
      201,
    );
  };

  app.post("/api/auth/register", throttle, handleRegister);
  app.post("/api/auth/signup", throttle, handleRegister);

  app.post("/api/users", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return c.json({ error: "forbidden" }, 403);
    const body = await readJsonBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const parsed = parseCreateUserBody(body.value);
    if (parsed === null) return c.json({ error: "invalid_request" }, 400);
    const outcome = await registration.createUser({
      tenantId: auth.tenantId,
      ...parsed,
    });
    if (outcome.status === "invalid_input") {
      return c.json({ error: "invalid_request" }, 400);
    }
    if (outcome.status === "duplicate_email") {
      return c.json({ error: "email_exists" }, 409);
    }
    const user = outcome.user;
    return c.json(
      {
        ok: true,
        id: user.id,
        tenant_id: user.tenantId,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      201,
    );
  });
}
