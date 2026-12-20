/**
 * Post-publish verification HTTP routes (issue #101): synchronous poll
 * triggers (including `POST /api/verify-prod` body form and patch aliases)
 * plus verification state reads. Handlers parse/shape HTTP only; polling,
 * selection, MTTR, and persistence live in `verify-prod/` and `db/`.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import { isFailureId } from "../failures/index.js";
import type { VerifyProdOutcome, VerifyProdService } from "../verify-prod/index.js";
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

function verifiedPayload(
  outcome: Extract<VerifyProdOutcome, { status: "verified" }>,
): Record<string, unknown> {
  const context = outcome.context;
  return {
    ok: true,
    status: "verified",
    patch_status: context.status,
    failure_status: context.failureStatus,
    verified: true,
    already_verified: outcome.alreadyVerified,
    execution_id: outcome.verifiedExecutionId,
    verified_execution_id: outcome.verifiedExecutionId,
    mttr_ms: outcome.mttrMs,
    mttr_seconds: outcome.mttrSeconds,
    mttr: outcome.mttrMs,
    verified_at: outcome.verifiedAt,
    published_at: context.publishedAt,
    patch_id: context.id,
    failure_id: context.failureId,
    snapshot_artifact_key: context.snapshotArtifactKey,
    snapshot_version_id: context.snapshotVersionId,
    published_version_id: context.publishedVersionId,
    message: outcome.message,
  };
}

function pendingPayload(
  outcome: Extract<VerifyProdOutcome, { status: "pending" }>,
): Record<string, unknown> {
  const context = outcome.context;
  return {
    ok: true,
    status: "pending",
    patch_status: context.status,
    failure_status: context.failureStatus,
    verified: false,
    expired: outcome.expired,
    execution_id: null,
    verified_execution_id: null,
    mttr_ms: null,
    mttr_seconds: null,
    mttr: null,
    verified_at: context.verifiedAt,
    published_at: context.publishedAt,
    patch_id: context.id,
    failure_id: context.failureId,
    snapshot_artifact_key: context.snapshotArtifactKey,
    snapshot_version_id: context.snapshotVersionId,
    published_version_id: context.publishedVersionId,
    message: outcome.message,
  };
}

function respondVerify(
  c: Context<AppEnv>,
  outcome: VerifyProdOutcome,
  fallbackId: string,
) {
  if (outcome.status === "verified") {
    return c.json(verifiedPayload(outcome), 200);
  }
  if (outcome.status === "pending") {
    return c.json(pendingPayload(outcome), 200);
  }
  if (outcome.status === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (outcome.status === "conflict") {
    const context = outcome.context;
    return c.json(
      {
        error: outcome.code,
        message: outcome.message,
        status: context?.status ?? outcome.currentStatus ?? null,
        patch_status: context?.status ?? null,
        failure_status: context?.failureStatus ?? null,
        patch_id: context?.id ?? fallbackId,
        failure_id: context?.failureId ?? null,
      },
      409,
    );
  }
  const context = outcome.context;
  return c.json(
    {
      error: "verify_failed",
      message: outcome.message,
      detail: outcome.detail ?? null,
      reason: outcome.reason ?? null,
      http_status: outcome.httpStatus ?? null,
      patch_id: context?.id ?? fallbackId,
      failure_id: context?.failureId ?? null,
    },
    502,
  );
}

function routeId(c: Context<AppEnv>): string | null {
  const id = c.req.param("id");
  if (id === undefined || !isFailureId(id)) return null;
  return id;
}

export function registerVerifyProdRoutes(
  app: Hono<AppEnv>,
  verifyProd: VerifyProdService,
): void {
  const handlePatchVerify = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const outcome = await verifyProd.poll({
      tenantId: auth.tenantId,
      patchId: id,
    });
    return respondVerify(c, outcome, id);
  };

  for (const path of [
    "/api/patches/:id/verify",
    "/api/patches/:id/verify-prod",
    "/api/patches/:id/verify-production",
    "/api/patches/:id/verification",
    "/api/patches/:id/verify-poll",
    "/api/approvals/:id/verify",
    "/api/verify-prod/:id",
  ]) {
    app.post(path, handlePatchVerify);
  }

  const handleFailureVerify = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const outcome = await verifyProd.poll({
      tenantId: auth.tenantId,
      failureId: id,
    });
    return respondVerify(c, outcome, id);
  };
  app.post("/api/failures/:id/verify", handleFailureVerify);
  app.post("/api/failures/:id/verify-prod", handleFailureVerify);
  app.post("/api/failures/:id/verify-production", handleFailureVerify);

  app.post("/api/verify-prod", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    if (auth.role !== "owner") return forbidden(c);
    const body = await readOptionalJsonObject(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const query = c.req.query();
    const queryPatchId = firstString(query, ["patch_id", "patchId", "id"]);
    const queryFailureId = firstString(query, [
      "failure_id",
      "failureId",
      "failure",
    ]);
    const patchId =
      firstString(body.value, ["patch_id", "patchId", "id"]) ?? queryPatchId;
    const failureId =
      firstString(body.value, ["failure_id", "failureId", "failure"]) ??
      queryFailureId;
    if (patchId === null && failureId === null) {
      return c.json(
        { error: "invalid_request", message: "patch_id is required" },
        400,
      );
    }
    const outcome = await verifyProd.poll({
      tenantId: auth.tenantId,
      patchId,
      failureId,
    });
    return respondVerify(c, outcome, patchId ?? failureId ?? "");
  });

  const handleGetState = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = routeId(c);
    if (id === null) return c.json({ error: "not_found" }, 404);
    const outcome = await verifyProd.getState(auth.tenantId, id);
    return respondVerify(c, outcome, id);
  };

  for (const path of [
    "/api/patches/:id/verification",
    "/api/patches/:id/verify-prod",
    "/api/verify-prod/:id",
  ]) {
    app.get(path, handleGetState);
  }

  app.get("/api/verify-prod", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const query = c.req.query();
    const id = query.patch_id ?? query.patchId ?? query.id;
    if (typeof id !== "string" || !isFailureId(id)) {
      return c.json({ error: "not_found" }, 404);
    }
    const outcome = await verifyProd.getState(auth.tenantId, id);
    return respondVerify(c, outcome, id);
  });
}
