/**
 * Failure HTTP routes (issues #92/#93): authenticated list with filters,
 * detail with diagnosis/patches/replays/audit summary, idempotent dismiss,
 * and guarded status transitions. Handlers only parse/shape HTTP; lifecycle
 * rules and SQL live in the failures domain and repository modules.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type { DiagnosisService } from "../pipeline/diagnose.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { serializeReplay } from "./replay-view.js";
import type {
  FailureDetailEntry,
  FailureDiagnosis,
  FailureListEntry,
  FailurePatch,
  FailureAuditEvent,
  FailureMutationOutcome,
  FailureRecord,
  FailureService,
  LlmTrace,
} from "../failures/index.js";
import { isFailureId } from "../failures/index.js";
import type { AppEnv } from "./types.js";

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
  patch_refusal_reason: string | null;
  refusal_reason: string | null;
  snapshot_artifact_key: string | null;
  snapshot_version_id: string | null;
  published_version_id: string | null;
  published_at: string | null;
  rolled_back_at: string | null;
  restored_version_id: string | null;
  verified_at: string | null;
  verified_execution_id: string | null;
  mttr_ms: number | null;
  mttr_seconds: number | null;
  created_at: string;
  updated_at: string;
}

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

export function serializeFailure(record: FailureRecord): FailureView {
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
    patch_refusal_reason: record.patchRefusalReason ?? null,
    refusal_reason: record.patchRefusalReason ?? null,
    snapshot_artifact_key: record.snapshotArtifactKey ?? null,
    snapshot_version_id: record.snapshotVersionId ?? null,
    published_version_id: record.publishedVersionId ?? null,
    published_at: record.publishedAt ?? null,
    rolled_back_at: record.rolledBackAt ?? null,
    restored_version_id: record.restoredVersionId ?? null,
    verified_at: record.verifiedAt ?? null,
    verified_execution_id: record.verifiedExecutionId ?? null,
    mttr_ms: record.mttrMs ?? null,
    mttr_seconds:
      record.mttrMs === null || record.mttrMs === undefined
        ? null
        : Math.round(record.mttrMs / 1000),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function serializeDiagnosis(diagnosis: FailureDiagnosis): Record<string, unknown> {
  const evidence = diagnosis.evidence ?? [];
  return {
    id: diagnosis.id,
    tenant_id: diagnosis.tenantId,
    failure_id: diagnosis.failureId,
    failure_class: diagnosis.failureClass,
    summary: diagnosis.summary,
    root_cause: diagnosis.rootCause ?? diagnosis.summary ?? null,
    confidence: diagnosis.confidence,
    rule_hits: diagnosis.ruleHits ?? [],
    evidence,
    evidence_pointers: evidence,
    model: diagnosis.model ?? null,
    mode: diagnosis.mode ?? null,
    affected_nodes: diagnosis.affectedNodes ?? [],
    recommended_fix: diagnosis.recommendedFix ?? null,
    complex: diagnosis.complex ?? false,
    created_at: diagnosis.createdAt,
  };
}

function serializeTrace(trace: LlmTrace): Record<string, unknown> {
  return {
    id: trace.id,
    tenant_id: trace.tenantId,
    failure_id: trace.failureId,
    diagnosis_id: trace.diagnosisId,
    stage: trace.stage,
    model: trace.model,
    mode: trace.mode,
    duration_ms: trace.durationMs,
    tokens_in: trace.tokensIn,
    tokens_out: trace.tokensOut,
    cost: trace.cost,
    prompt: trace.prompt,
    response: trace.response,
    parsed_verdict: trace.parsedVerdict ?? null,
    error: trace.error,
    created_at: trace.createdAt,
  };
}

export function serializePatch(patch: FailurePatch): Record<string, unknown> {
  const rich =
    typeof patch.patch === "object" && patch.patch !== null && !Array.isArray(patch.patch)
      ? (patch.patch as Record<string, unknown>)
      : {};
  const risk = patch.riskLevel ?? (typeof rich.risk_level === "string" ? rich.risk_level : null);
  return {
    id: patch.id,
    tenant_id: patch.tenantId,
    failure_id: patch.failureId,
    diagnosis_id: patch.diagnosisId,
    status: patch.status,
    risk_level: risk,
    risk,
    patch: patch.patch,
    ops: rich.ops ?? null,
    diff: rich.diff ?? null,
    changed_nodes: rich.changed_nodes ?? rich.changedNodes ?? [],
    affected_nodes: rich.affected_nodes ?? rich.affectedNodes ?? [],
    snapshot_artifact_key: patch.snapshotArtifactKey ?? null,
    snapshot_version_id: patch.snapshotVersionId ?? null,
    published_version_id: patch.publishedVersionId ?? null,
    published_at: patch.publishedAt ?? null,
    rolled_back_at: patch.rolledBackAt ?? null,
    restored_version_id: patch.restoredVersionId ?? null,
    verified_at: patch.verifiedAt ?? null,
    verified_execution_id: patch.verifiedExecutionId ?? null,
    mttr_ms: patch.mttrMs ?? null,
    mttr_seconds:
      patch.mttrMs === null || patch.mttrMs === undefined
        ? null
        : Math.round(patch.mttrMs / 1000),
    created_at: patch.createdAt,
    updated_at: patch.updatedAt,
  };
}

function serializeAuditEvent(event: FailureAuditEvent): Record<string, unknown> {
  return {
    id: event.id,
    tenant_id: event.tenantId,
    actor: event.actor,
    action: event.action,
    payload: event.payload,
    created_at: event.createdAt,
  };
}

export function serializeFailureListEntry(
  entry: FailureListEntry,
): FailureView & { fingerprint: string } {
  return {
    ...serializeFailure(entry.failure),
    fingerprint: entry.fingerprint,
  };
}

export function serializeFailureDetail(entry: FailureDetailEntry): Record<string, unknown> {
  const events = entry.auditEvents;
  const traces = entry.traces ?? [];
  const serializedTraces = traces.map(serializeTrace);
  return {
    ...serializeFailure(entry.failure),
    fingerprint: entry.fingerprint,
    diagnosis:
      entry.diagnosis === null ? null : serializeDiagnosis(entry.diagnosis),
    patches: entry.patches.map(serializePatch),
    replays: entry.replays.map(serializeReplay),
    traces: serializedTraces,
    llm_traces: serializedTraces,
    audit_summary: {
      total: events.length,
      latest_at: events[0]?.createdAt ?? null,
      events: events.map(serializeAuditEvent),
    },
  };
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
  if (text.trim() === "") return { ok: false };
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

function conflictResponse(
  c: Context<AppEnv>,
  outcome: Extract<FailureMutationOutcome, { ok: false; error: "conflict" }>,
) {
  return c.json(
    { error: outcome.code, from: outcome.from, to: outcome.to },
    409,
  );
}

function mutationResponse(
  c: Context<AppEnv>,
  outcome: FailureMutationOutcome,
) {
  if (outcome.ok) {
    return c.json(
      { ok: true, ...serializeFailureDetail(outcome.failure) },
      200,
    );
  }
  if (outcome.error === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (outcome.error === "invalid_request") {
    return c.json({ error: "invalid_request" }, 400);
  }
  return conflictResponse(c, outcome);
}

export function registerFailureRoutes(
  app: Hono<AppEnv>,
  failures: FailureService,
  diagnosis?: DiagnosisService,
): void {
  app.get("/api/failures", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const outcome = await failures.list(auth.tenantId, c.req.query());
    if (!outcome.ok) return c.json({ error: "invalid_request" }, 400);
    return c.json(
      { failures: outcome.failures.map(serializeFailureListEntry) },
      200,
    );
  });

  app.get("/api/failures/:id", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const outcome = await failures.detail(auth.tenantId, c.req.param("id"));
    if (!outcome.ok) return c.json({ error: "not_found" }, 404);
    return c.json(serializeFailureDetail(outcome.failure), 200);
  });

  const handleTraces = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const failureId = c.req.param("id");
    if (failureId === undefined || !isFailureId(failureId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const outcome = await failures.detail(auth.tenantId, failureId);
    if (!outcome.ok) return c.json({ error: "not_found" }, 404);
    const traces = (outcome.failure.traces ?? []).map(serializeTrace);
    return c.json({ traces, llm_traces: traces }, 200);
  };

  app.get("/api/failures/:id/traces", handleTraces);
  app.get("/api/failures/:id/llm-traces", handleTraces);

  app.post("/api/failures/:id/dismiss", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const outcome = await failures.dismiss(auth.tenantId, c.req.param("id"));
    return mutationResponse(c, outcome);
  });

  app.post("/api/failures/:id/diagnose", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const failureId = c.req.param("id");
    if (failureId === undefined || !isFailureId(failureId)) {
      return c.json({ error: "not_found" }, 404);
    }
    if (diagnosis === undefined) {
      return c.json(
        { error: "invalid_transition", from: "unknown", to: "diagnosed" },
        409,
      );
    }
    const outcome = await diagnosis.diagnose({
      tenantId: auth.tenantId,
      failureId,
    });
    if (outcome.status === "not_found") {
      return c.json({ error: "not_found" }, 404);
    }
    if (outcome.status === "invalid_status") {
      return c.json(
        {
          error: "invalid_transition",
          from: outcome.currentStatus,
          to: "diagnosed",
        },
        409,
      );
    }
    const detail = await failures.detail(auth.tenantId, failureId);
    if (!detail.ok) return c.json({ error: "not_found" }, 404);
    return c.json(
      { ok: true, ...serializeFailureDetail(detail.failure) },
      200,
    );
  });

  const handleTransition = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const failureId = c.req.param("id");
    if (failureId === undefined || !isFailureId(failureId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const body = await readJsonBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const outcome = await failures.transition(
      auth.tenantId,
      failureId,
      body.value,
    );
    return mutationResponse(c, outcome);
  };

  app.post("/api/failures/:id/transition", handleTransition);
  app.patch("/api/failures/:id", handleTransition);
  app.put("/api/failures/:id", handleTransition);
  app.post("/api/failures/:id/status", handleTransition);
}
