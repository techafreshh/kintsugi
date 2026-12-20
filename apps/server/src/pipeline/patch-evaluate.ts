/**
 * Pure patch planning pipeline (issue #96): refusal → allowlist/scope/apply/
 * exact-diff validation → risk label. Returns a discriminated result and
 * never mutates the input workflow.
 */
import type { WorkflowDiff } from "@kintsugi/core";
import { generatePatchOps, type PatchDiagnosisView } from "./patch-generate.js";
import {
  deriveAffectedNodes,
  evaluatePatchRefusal,
  planOpsFrom,
  stringArray,
  synthesizeDiagnosis,
  type PatchRefusalInput,
  type PatchRefusalReason,
  type PatchRiskLevel,
} from "./patch-rules.js";
import { validatePatchPlan } from "./patch-validate.js";
import type { TimelineNode } from "./timeline.js";

export interface PlanPatchInput {
  workflow: unknown;
  ops?: unknown;
  plan?: unknown;
  affectedNodes?: readonly string[];
  diagnosis?: PatchDiagnosisView | null;
  payload?: unknown;
  execution?: unknown;
  timeline?: readonly TimelineNode[] | null;
  failure?: unknown;
}

export interface PatchReadyPlan {
  status: "patch_ready";
  valid: true;
  ready: true;
  reason: null;
  refusalReason: null;
  refusal_reason: null;
  error: null;
  riskLevel: PatchRiskLevel;
  risk: PatchRiskLevel;
  risk_level: PatchRiskLevel;
  ops: Array<Record<string, unknown>>;
  appliedOps: Array<Record<string, unknown>>;
  patchedWorkflow: Record<string, unknown>;
  diff: WorkflowDiff;
  changedNodes: string[];
  changed_nodes: string[];
  affectedNodes: string[];
  changedLineCount: number;
  generated: boolean;
}

export interface PatchRefusedPlan {
  status: "refused";
  valid: false;
  ready: false;
  reason: PatchRefusalReason;
  refusalReason: PatchRefusalReason;
  refusal_reason: PatchRefusalReason;
  error: null;
  riskLevel: "high";
  risk: "high";
  risk_level: "high";
  ops: unknown[];
  diff: null;
  changedNodes: string[];
  changed_nodes: string[];
  affectedNodes: string[];
  changedLineCount: 0;
}

export interface PatchRejectedPlan {
  status: "rejected";
  valid: false;
  ready: false;
  reason: string;
  refusalReason: null;
  refusal_reason: null;
  error: string;
  riskLevel: null;
  risk: null;
  risk_level: null;
  ops: unknown[];
  diff: WorkflowDiff | null;
  changedNodes: string[];
  changed_nodes: string[];
  affectedNodes: string[];
  changedLineCount: number;
}

export type PatchPlanResult =
  | PatchReadyPlan
  | PatchRefusedPlan
  | PatchRejectedPlan;

/**
 * Runs the full pure planning pipeline: refusal → allowlist/scope/apply/
 * exact-diff validation → risk label. Never mutates the input workflow.
 */
export function planPatch(input: PlanPatchInput): PatchPlanResult {
  const diagnosis =
    input.diagnosis !== undefined && input.diagnosis !== null
      ? input.diagnosis
      : synthesizeDiagnosis({ payload: input.payload, errorMessage: null });
  const affectedNodes =
    input.affectedNodes !== undefined
      ? stringArray(input.affectedNodes)
      : deriveAffectedNodes({
          diagnosis,
          failure: input.failure,
          payload: input.payload,
          timeline: input.timeline,
        });
  const opsSupplied =
    input.ops !== undefined ||
    input.plan !== undefined;
  const suppliedOps = opsSupplied
    ? planOpsFrom(input.ops, input.plan)
    : undefined;
  const refusalBase: PatchRefusalInput = {
    diagnosis,
    failure: input.failure,
    payload: input.payload,
    workflow: input.workflow,
    affectedNodes,
    plan: input.plan,
  };
  let reason = evaluatePatchRefusal({
    ...refusalBase,
    ops: opsSupplied ? suppliedOps : undefined,
  });
  if (reason !== null) {
    return refusedPlan(reason, suppliedOps, affectedNodes);
  }
  let ops: unknown = suppliedOps;
  if (!opsSupplied) {
    ops = generatePatchOps({
      workflow: input.workflow,
      diagnosis,
      affectedNodes,
      payload: input.payload,
      execution: input.execution,
      timeline: input.timeline ?? null,
    });
    reason = evaluatePatchRefusal({ ...refusalBase, ops });
    if (reason !== null) return refusedPlan(reason, ops, affectedNodes);
  }
  if (ops === undefined || (Array.isArray(ops) && ops.length === 0)) {
    return rejectedPlan(
      affectedNodes.length === 0 ? "no_affected_nodes" : "empty_patch",
      affectedNodes.length === 0
        ? "no affected nodes to patch"
        : "no patch operations were generated",
      ops,
      affectedNodes,
      null,
    );
  }
  const validation = validatePatchPlan({
    workflow: input.workflow,
    ops,
    affectedNodes,
    diagnosis,
  });
  if (!validation.valid) {
    return rejectedPlan(
      validation.reason,
      validation.error,
      ops,
      affectedNodes,
      validation.diff,
      validation.changedNodes,
      validation.changedLineCount,
    );
  }
  return {
    status: "patch_ready",
    valid: true,
    ready: true,
    reason: null,
    refusalReason: null,
    refusal_reason: null,
    error: null,
    riskLevel: validation.riskLevel,
    risk: validation.risk,
    risk_level: validation.risk_level,
    ops: validation.ops,
    appliedOps: validation.ops,
    patchedWorkflow: validation.patchedWorkflow,
    diff: validation.diff,
    changedNodes: validation.changedNodes,
    changed_nodes: validation.changedNodes,
    affectedNodes,
    changedLineCount: validation.changedLineCount,
    generated: !opsSupplied,
  };
}

function refusedPlan(
  reason: PatchRefusalReason,
  ops: unknown,
  affectedNodes: string[],
): PatchRefusedPlan {
  return {
    status: "refused",
    valid: false,
    ready: false,
    reason,
    refusalReason: reason,
    refusal_reason: reason,
    error: null,
    riskLevel: "high",
    risk: "high",
    risk_level: "high",
    ops: Array.isArray(ops) ? ops : [],
    diff: null,
    changedNodes: [],
    changed_nodes: [],
    affectedNodes,
    changedLineCount: 0,
  };
}

function rejectedPlan(
  reason: string,
  error: string,
  ops: unknown,
  affectedNodes: string[],
  diff: WorkflowDiff | null,
  changedNodes: string[] = [],
  changedLineCount = 0,
): PatchRejectedPlan {
  return {
    status: "rejected",
    valid: false,
    ready: false,
    reason,
    refusalReason: null,
    refusal_reason: null,
    error,
    riskLevel: null,
    risk: null,
    risk_level: null,
    ops: Array.isArray(ops) ? ops : [],
    diff,
    changedNodes,
    changed_nodes: changedNodes,
    affectedNodes,
    changedLineCount,
  };
}
