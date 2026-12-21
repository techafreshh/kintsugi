/**
 * Eval patch stage: runs deterministic patch planning over the fixture
 * workflow and eval diagnosis, exposing validity, op names, and the patched
 * workflow for replay.
 */
import {
  planPatch,
  type PatchDiagnosisView,
  type TimelineNode,
} from "../../apps/server/src/pipeline/index.js";
import type { GoldenCase } from "./types.js";

export interface PatchStageResult {
  valid: boolean;
  status: string;
  opNames: string[];
  ops: Array<Record<string, unknown>>;
  patchedWorkflow: Record<string, unknown> | null;
  reason: string | null;
  error: string | null;
}

export function evaluatePatch(
  caseDef: GoldenCase,
  diagnosis: PatchDiagnosisView,
): PatchStageResult {
  const fixture = caseDef.fixture;
  const plan = planPatch({
    workflow: fixture.workflow,
    diagnosis,
    timeline: Array.isArray(fixture.timeline)
      ? (fixture.timeline as TimelineNode[])
      : null,
    payload: fixture.payload ?? null,
    execution: fixture.execution ?? null,
    failure:
      typeof fixture.errorMessage === "string" && fixture.errorMessage !== ""
        ? { errorMessage: fixture.errorMessage }
        : undefined,
  });
  const valid = plan.status === "patch_ready" && plan.valid === true;
  const ops: Array<Record<string, unknown>> = [];
  for (const entry of Array.isArray(plan.ops) ? plan.ops : []) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      ops.push(entry as Record<string, unknown>);
    }
  }
  const opNames: string[] = [];
  for (const entry of ops) {
    if (typeof entry.op === "string") opNames.push(entry.op);
  }
  return {
    valid,
    status: plan.status,
    opNames,
    ops,
    patchedWorkflow: valid ? plan.patchedWorkflow : null,
    reason: plan.reason ?? null,
    error: plan.error ?? null,
  };
}
