/**
 * Workspace settings HTTP route (issue #351): authenticated read-only
 * snapshot of workspace identity and effective server limits. Handlers only
 * guard, serialize snake_case, and set `Cache-Control: no-store`; limits live
 * in `settings/service.ts`.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type { SettingsService, SettingsSnapshot } from "../settings/index.js";
import type { AppEnv } from "./types.js";

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

export function serializeSettingsSnapshot(
  snapshot: SettingsSnapshot,
): Record<string, unknown> {
  return {
    ok: true,
    workspace: {
      tenant_id: snapshot.workspace.tenantId,
      user_id: snapshot.workspace.userId,
      role: snapshot.workspace.role,
    },
    capture: {
      max_payload_bytes: snapshot.capture.maxPayloadBytes,
      rate_limit: snapshot.capture.rateLimit,
      rate_window_ms: snapshot.capture.rateWindowMs,
    },
    artifacts: {
      retention_days: snapshot.artifacts.retentionDays,
    },
    publish: {
      poll_interval_ms: snapshot.publish.pollIntervalMs,
      poll_timeout_ms: snapshot.publish.pollTimeoutMs,
    },
    notifications: {
      audit_log_enabled: snapshot.notifications.auditLogEnabled,
      channels: [...snapshot.notifications.channels],
    },
  };
}

export function registerSettingsRoutes(
  app: Hono<AppEnv>,
  settings: SettingsService,
): void {
  app.get("/api/settings", (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const snapshot = settings.snapshot(auth);
    c.header("Cache-Control", "no-store");
    return c.json(serializeSettingsSnapshot(snapshot), 200);
  });
}
