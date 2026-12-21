/**
 * Approval, publish, rollback, send-back, dismiss, reject, and queue HTTP
 * routes (issue #101). Handlers parse/shape HTTP only; orchestration, snapshots,
 * audit ordering, and SQL live in `approvals/`, `publish/`, and `db/`.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type {
  ApprovalApproveOutcome,
  ApprovalConflictOutcome,
  ApprovalMutationOutcome,
  ApprovalRollbackOutcome,
  ApprovalService,
  ApprovalUpstreamOutcome,
} from "../approvals/index.js";
import { isFailureId } from "../failures/index.js";
import { serializeApprovalContext } from "./approval-view.js";
import type { AppEnv } from "./types.js";

type OptionalBody =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false };

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

function forbidden(c: Context<AppEnv>) {
  return c.json({ error: "forbidden" }, 403);
}

async function readOptionalJsonObject(c: Context<AppEnv>): Promise<OptionalBody> {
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

function firstString(
  body: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

function conflictResponse(
  c: Context<AppEnv>,
  outcome: ApprovalConflictOutcome,
  fallbackId: string,
) {
  const context = outcome.context;
  return c.json(
    {
      error: outcome.code,
      message: outcome.message,
      status: context?.status ?? null,
      patch_status: context?.status ?? null,
      failure_status: context?.failureStatus ?? null,
      rolled_back_at: context?.rolledBackAt ?? null,
      patch_id: outcome.patchId ?? context?.id ?? fallbackId,
      failure_id: outcome.failureId ?? context?.failureId ?? null,
      reason: outcome.reason ?? null,
      detail: outcome.detail ?? null,
      operation: outcome.operation ?? null,
    },
    409,
  );
}

function upstreamResponse(
  c: Context<AppEnv>,
  outcome: ApprovalUpstreamOutcome,
  fallbackId: string,
) {
  const status =
    outcome.httpStatus === 500 || outcome.httpStatus === 502
      ? outcome.httpStatus
      : 502;
  const context = outcome.context;
  return c.json(
    {
      error: outcome.code ?? "publish_failed",
      message: outcome.message,
      patch_id: outcome.patchId ?? context?.id ?? fallbackId,
      failure_id: outcome.failureId ?? context?.failureId ?? null,
      reason: outcome.reason ?? null,
      detail: outcome.detail ?? null,
    },
    status,
  );
}

function respondApprove(
  c: Context<AppEnv>,
  outcome: ApprovalApproveOutcome,
  fallbackId: string,
) {
  if (outcome.status === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (outcome.status === "conflict") {
    return conflictResponse(c, outcome, fallbackId);
  }
  if (outcome.status === "upstream_error") {
    return upstreamResponse(c, outcome, fallbackId);
  }
  const view = serializeApprovalContext(outcome.context);
  return c.json(
    {
      ...view,
      ok: true,
      status: "published",
      patch_status: outcome.context.status,
      failure_status: outcome.context.failureStatus,
      patch_id: outcome.context.id,
      failure_id: outcome.context.failureId,
      snapshot_artifact_key: outcome.snapshotArtifactKey,
      snapshot_artifact_id: outcome.snapshotArtifactId,
      snapshot_version_id: outcome.snapshotVersionId,
      published_version_id: outcome.publish.publishedVersionId,
      published_at: outcome.publish.publishedAt,
      publication_status: outcome.publish.publicationStatus,
      version_id: outcome.publish.versionId,
      message: "patch published",
    },
    200,
  );
}

function respondRollback(
  c: Context<AppEnv>,
  outcome: ApprovalRollbackOutcome,
  fallbackId: string,
) {
  if (outcome.status === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (outcome.status === "conflict") {
    return conflictResponse(c, outcome, fallbackId);
  }
  if (outcome.status === "upstream_error") {
    return upstreamResponse(c, outcome, fallbackId);
  }
  const view = serializeApprovalContext(outcome.context);
  return c.json(
    {
      ...view,
      ok: true,
      status: "rolled_back",
      patch_status: outcome.context.status,
      failure_status: outcome.context.failureStatus,
      patch_id: outcome.context.id,
      failure_id: outcome.context.failureId,
      restored_version_id: outcome.publish.restoredVersionId,
      published_version_id: outcome.publish.publishedVersionId,
      rolled_back_at: outcome.context.rolledBackAt ?? outcome.publish.rolledBackAt,
      snapshot_artifact_key: outcome.snapshotArtifactKey,
      snapshot_version_id: outcome.snapshotVersionId,
      publication_status: outcome.publish.publicationStatus,
      message: "patch rolled back to snapshot",
    },
    200,
  );
}

function respondMutation(
  c: Context<AppEnv>,
  outcome: ApprovalMutationOutcome,
  fallbackId: string,
) {
  if (outcome.status === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (outcome.status === "conflict") {
    return conflictResponse(c, outcome, fallbackId);
  }
  if (outcome.status === "upstream_error") {
    return upstreamResponse(c, outcome, fallbackId);
  }
  const view = serializeApprovalContext(outcome.context);
  return c.json(
    {
      ...view,
      ok: true,
      status: outcome.status,
      patch_status: outcome.context.status,
      failure_status: outcome.context.failureStatus,
      patch_id: outcome.context.id,
      failure_id: outcome.context.failureId,
      message:
        outcome.status === "sent_back"
          ? "patch sent back for changes"
          : outcome.status === "rejected"
            ? "patch rejected"
            : "patch dismissed",
    },
    200,
  );
}

function routeId(c: Context<AppEnv>): string | null {
  const id = c.req.param("id");
  if (id === undefined || !isFailureId(id)) return null;
  return id;
}

export function registerApprovalRoutes(
  app: Hono<AppEnv>,
  approvals: ApprovalService,
): void {
  const handleApprove = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const outcome = await approvals.approve({
      tenantId: auth.tenantId,
      patchId: id,
      actor: auth.userId,
    });
    return respondApprove(c, outcome, id);
  };

  const handleRollback = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const outcome = await approvals.rollback({
      tenantId: auth.tenantId,
      patchId: id,
      actor: auth.userId,
    });
    return respondRollback(c, outcome, id);
  };

  const handleSendBack = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const body = await readOptionalJsonObject(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const outcome = await approvals.sendBack({
      tenantId: auth.tenantId,
      patchId: id,
      actor: auth.userId,
      message: firstString(body.value, ["message", "feedback", "comment", "note"]),
      reason: firstString(body.value, ["reason"]),
    });
    return respondMutation(c, outcome, id);
  };

  const handleDismiss = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const body = await readOptionalJsonObject(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const outcome = await approvals.dismiss({
      tenantId: auth.tenantId,
      patchId: id,
      actor: auth.userId,
      reason: firstString(body.value, ["reason", "message"]),
    });
    return respondMutation(c, outcome, id);
  };

  const handleReject = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const body = await readOptionalJsonObject(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const outcome = await approvals.reject({
      tenantId: auth.tenantId,
      patchId: id,
      actor: auth.userId,
      reason: firstString(body.value, ["reason"]),
      message: firstString(body.value, ["message", "feedback", "comment", "note"]),
    });
    return respondMutation(c, outcome, id);
  };

  for (const path of [
    "/api/patches/:id/approve",
    "/api/approvals/:id/approve",
  ]) {
    app.post(path, handleApprove);
  }
  for (const path of [
    "/api/patches/:id/rollback",
    "/api/approvals/:id/rollback",
  ]) {
    app.post(path, handleRollback);
  }
  for (const path of [
    "/api/patches/:id/send-back",
    "/api/patches/:id/send_back",
    "/api/patches/:id/sendback",
    "/api/patches/:id/request-changes",
    "/api/approvals/:id/send-back",
    "/api/approvals/:id/send_back",
    "/api/approvals/:id/request-changes",
  ]) {
    app.post(path, handleSendBack);
  }
  for (const path of [
    "/api/patches/:id/dismiss",
    "/api/approvals/:id/dismiss",
  ]) {
    app.post(path, handleDismiss);
  }
  for (const path of [
    "/api/patches/:id/reject",
    "/api/approvals/:id/reject",
  ]) {
    app.post(path, handleReject);
  }

  app.get("/api/approvals", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const contexts = await approvals.list(auth.tenantId);
    const items = contexts.map((context) => serializeApprovalContext(context));
    const queueStatuses = new Set([
      "patch_ready",
      "awaiting_approval",
      "approved",
      "patched",
    ]);
    const queue = contexts
      .filter((context) => queueStatuses.has(context.status))
      .map((context) => serializeApprovalContext(context));
    return c.json({ ok: true, approvals: items, queue }, 200);
  });

  const handleGet = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const context = await approvals.get(auth.tenantId, id);
    if (context === null) return c.json({ error: "not_found" }, 404);
    return c.json(
      serializeApprovalContext(context, {
        preferPatchId: c.req.path.startsWith("/api/patches/"),
      }),
      200,
    );
  };

  app.get("/api/patches/:id", handleGet);
  app.get("/api/approvals/:id", handleGet);
  app.get("/api/patches/:id/approval", handleGet);
}
