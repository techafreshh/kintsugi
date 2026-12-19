/**
 * Failure detail route (issue #92): `GET /api/failures/:id` requires a
 * session and returns the caller tenant's failure row with derived artifact
 * keys and node timeline. Malformed, unknown, and cross-tenant ids are JSON
 * 404.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type { CaptureFailureRecord } from "../pipeline/capture.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import type { AppEnv } from "./types.js";

export interface FailureDetailReader {
  findFailure(
    tenantId: string,
    failureId: string,
  ): Promise<CaptureFailureRecord | null>;
}

export interface FailureView {
  id: string;
  tenant_id: string;
  instance_id: string | null;
  workflow_id: string | null;
  execution_id: string | null;
  status: string;
  artifact_key: string | null;
  payload_object_key: string | null;
  timeline: TimelineNode[] | null;
  timeline_object_key: string | null;
  execution_object_key: string | null;
  workflow_object_key: string | null;
  error_message: string | null;
  payload: unknown;
  created_at: string;
  updated_at: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

export function serializeFailure(record: CaptureFailureRecord): FailureView {
  return {
    id: record.id,
    tenant_id: record.tenantId,
    instance_id: record.instanceId,
    workflow_id: record.workflowId,
    execution_id: record.executionId,
    status: record.status,
    artifact_key: record.artifactKey,
    payload_object_key: record.payloadObjectKey,
    timeline: record.timeline,
    timeline_object_key: record.timelineObjectKey,
    execution_object_key: record.executionObjectKey,
    workflow_object_key: record.workflowObjectKey,
    error_message: record.errorMessage,
    payload: record.payload,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function registerFailureRoutes(
  app: Hono<AppEnv>,
  failures: FailureDetailReader,
): void {
  app.get("/api/failures/:id", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    if (!UUID_PATTERN.test(id)) return c.json({ error: "not_found" }, 404);
    const record = await failures.findFailure(auth.tenantId, id);
    if (record === null) return c.json({ error: "not_found" }, 404);
    return c.json(serializeFailure(record), 200);
  });
}
