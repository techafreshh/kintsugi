/**
 * Audit log HTTP routes (issue #102): authenticated tenant-scoped event list
 * and hash-chain verification. Handlers parse/shape HTTP only; chain rules
 * live in `security/audit-chain.ts` and persistence in `db/`.
 */
import type { Context, Hono } from "hono";
import type { AuditEventRecord, AuditService } from "../audit/index.js";
import type { AuthContext } from "../auth/service.js";
import type { AppEnv } from "./types.js";

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

function serializeAuditEvent(event: AuditEventRecord): Record<string, unknown> {
  return {
    id: event.id,
    tenant_id: event.tenant_id,
    actor: event.actor,
    action: event.action,
    target: event.target,
    payload: event.payload,
    before_hash: event.before_hash,
    after_hash: event.after_hash,
    prev_hash: event.prev_hash,
    hash: event.hash,
    created_at: event.created_at,
    timestamp: event.created_at,
  };
}

export function registerAuditRoutes(
  app: Hono<AppEnv>,
  audit: AuditService,
): void {
  app.get("/api/audit", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const events = await audit.list(auth.tenantId);
    const serialized = events.map(serializeAuditEvent);
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, events: serialized, audit_events: serialized });
  });

  app.get("/api/audit/verify", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const result = await audit.verify(auth.tenantId);
    c.header("Cache-Control", "no-store");
    if (result.valid) return c.json({ valid: true }, 200);
    return c.json(
      { valid: false, first_broken_id: result.first_broken_id },
      200,
    );
  });
}
