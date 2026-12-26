/**
 * Patch planning HTTP routes (issue #96): authenticated `POST
 * /api/failures/:id/patch` plus planner aliases. Handlers parse the optional
 * injected plan body and shape business outcomes; planning rules and SQL live
 * in pipeline/patch-plan.ts and db/patch-plan-repository.ts.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type { FailureService } from "../failures/index.js";
import { isFailureId } from "../failures/index.js";
import type {
  PatchPlanService,
  PatchPlanServiceInput,
  PatchPlanServiceOutcome,
  StoredPatchRecord,
} from "../pipeline/patch-plan.js";
import {
  buildPatchValidationFailure,
  buildPatchValidationResult,
  resolvePatchValidationResult,
  type PatchValidationRecord,
} from "../pipeline/patch-validation-result.js";
import type { AppEnv } from "./types.js";
import {
  serializeFailureDetail,
  serializePatch,
} from "./failures.js";
import { readJsonObjectBody } from "./json-body.js";

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

type OptionalBody =
  | { ok: true; supplied: false }
  | { ok: true; supplied: true; ops?: unknown; plan?: unknown }
  | { ok: false };

function extractPlanBody(value: Record<string, unknown>): OptionalBody {
  if (Object.hasOwn(value, "ops")) {
    return { ok: true, supplied: true, ops: value.ops };
  }
  if (Object.hasOwn(value, "plan")) {
    const plan = value.plan;
    if (Array.isArray(plan)) {
      return { ok: true, supplied: true, plan: { ops: plan } };
    }
    if (typeof plan === "object" && plan !== null) {
      return { ok: true, supplied: true, plan };
    }
    // Malformed plan shapes flow into validation as a rejected business outcome.
    return { ok: true, supplied: true, ops: plan };
  }
  return { ok: true, supplied: false };
}

function validationForOutcome(
  outcome: Exclude<PatchPlanServiceOutcome, { status: "not_found" | "invalid_status" }>,
  patchRecord: StoredPatchRecord | null,
): PatchValidationRecord {
  if (outcome.status === "patch_ready") {
    if (patchRecord !== null) return resolvePatchValidationResult(patchRecord.patch);
    if (outcome.result !== null) return buildPatchValidationResult(outcome.result);
    return resolvePatchValidationResult({
      ops: outcome.ops,
      diff: outcome.diff,
      changed_nodes: outcome.changedNodes,
      affected_nodes: outcome.affectedNodes,
      risk_level: outcome.riskLevel,
    });
  }
  if (outcome.status === "refused") {
    return buildPatchValidationFailure({
      reason: outcome.refusalReason,
      riskLevel: outcome.riskLevel,
      affectedNodes: outcome.affectedNodes,
      changedNodes: outcome.changedNodes,
      opCount: outcome.ops.length,
    });
  }
  return buildPatchValidationFailure({
    reason: outcome.reason,
    error: outcome.error,
    riskLevel: outcome.riskLevel,
    affectedNodes: outcome.affectedNodes,
    changedNodes: outcome.changedNodes,
    changedLineCount: outcome.result.changedLineCount,
    opCount: outcome.ops.length,
  });
}

function readyResult(
  outcome: Extract<PatchPlanServiceOutcome, { status: "patch_ready" }>,
  validation: PatchValidationRecord,
): unknown {
  if (outcome.result !== null) {
    return { ...outcome.result, validation, validation_result: validation };
  }
  return {
    status: "patch_ready",
    valid: true,
    ready: true,
    reason: null,
    refusalReason: null,
    refusal_reason: null,
    error: null,
    riskLevel: outcome.riskLevel,
    risk: outcome.riskLevel,
    risk_level: outcome.riskLevel,
    ops: outcome.ops,
    diff: outcome.diff,
    changedNodes: outcome.changedNodes,
    changed_nodes: outcome.changedNodes,
    affectedNodes: outcome.affectedNodes,
    alreadyPatched: true,
    validation,
    validation_result: validation,
  };
}

function mergePatches(
  existing: unknown,
  patch: StoredPatchRecord | null,
): unknown[] {
  const list = Array.isArray(existing) ? [...existing] : [];
  if (patch === null) return list;
  const serialized = serializePatch(patch);
  const id = serialized.id;
  if (!list.some((entry) => typeof entry === "object" && entry !== null && (entry as Record<string, unknown>).id === id)) {
    list.push(serialized);
  }
  return list;
}

export function registerPatchRoutes(
  app: Hono<AppEnv>,
  patchPlanning: PatchPlanService,
  failures: FailureService,
): void {
  const handlePatch = async (c: Context<AppEnv>) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const failureId = c.req.param("id");
    if (failureId === undefined || !isFailureId(failureId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const body = await readJsonObjectBody(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);
    const input: PatchPlanServiceInput = {
      tenantId: auth.tenantId,
      failureId,
    };
    if (body.supplied) {
      const extracted = extractPlanBody(body.value);
      if (extracted.ok && extracted.supplied) {
        if (extracted.ops !== undefined) input.ops = extracted.ops;
        if (extracted.plan !== undefined) input.plan = extracted.plan;
      }
    }
    const outcome = await patchPlanning.plan(input);
    if (outcome.status === "not_found") {
      return c.json({ error: "not_found" }, 404);
    }
    if (outcome.status === "invalid_status") {
      return c.json(
        {
          error: "invalid_transition",
          from: outcome.currentStatus,
          to: "patched",
        },
        409,
      );
    }
    const detail = await failures.detail(auth.tenantId, failureId);
    if (!detail.ok) return c.json({ error: "not_found" }, 404);
    const serialized = serializeFailureDetail(detail.failure);
    const failureStatus =
      typeof serialized.status === "string" ? serialized.status : outcome.failureStatus;
    const patchRecord = outcome.status === "patch_ready" ? outcome.patch : null;
    const patch = patchRecord === null ? null : serializePatch(patchRecord);
    const validation = validationForOutcome(outcome, patchRecord);
    const patches = mergePatches(serialized.patches, patchRecord);
    const reason =
      outcome.status === "refused"
        ? outcome.refusalReason
        : outcome.status === "rejected"
          ? outcome.reason
          : null;
    return c.json(
      {
        ok: true,
        ...serialized,
        status: outcome.status,
        failure_status: failureStatus,
        valid: outcome.status === "patch_ready",
        reason,
        refusal_reason:
          outcome.status === "refused" ? outcome.refusalReason : null,
        risk_level: outcome.riskLevel,
        risk: outcome.riskLevel,
        validation,
        validation_result: validation,
        already_patched:
          outcome.status === "patch_ready" ? outcome.alreadyPatched : false,
        patch,
        patches,
        ops: outcome.ops,
        diff: outcome.diff,
        changed_nodes: outcome.changedNodes,
        affected_nodes: outcome.affectedNodes,
        error: outcome.status === "rejected" ? outcome.error : null,
        result:
          outcome.status === "patch_ready"
            ? readyResult(outcome, validation)
            : outcome.result,
      },
      200,
    );
  };

  for (const path of [
    "/api/failures/:id/patch",
    "/api/failures/:id/patch-plan",
    "/api/failures/:id/plan-patch",
    "/api/failures/:id/patches",
  ]) {
    app.post(path, handlePatch);
  }
}
