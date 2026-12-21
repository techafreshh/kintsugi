/**
 * Golden case orchestration: composes diagnosis → patch → replay, compares
 * every expected field, and turns per-case failures into recorded reasons
 * instead of aborting the harness.
 */
import { evaluateDiagnosis, type DiagnosisStageResult } from "./diagnosis.js";
import { evaluatePatch, type PatchStageResult } from "./patch.js";
import { evaluateReplay, type ReplayStageResult } from "./replay.js";
import type { GoldenCase, GoldenCaseResult } from "./types.js";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function evaluateCase(caseDef: GoldenCase): Promise<GoldenCaseResult> {
  const reasons: string[] = [];
  let error: string | null = null;
  let diagnosis: DiagnosisStageResult | null = null;
  let patch: PatchStageResult | null = null;
  let replay: ReplayStageResult | null = null;

  try {
    diagnosis = await evaluateDiagnosis(caseDef);
    if (diagnosis.error !== null) reasons.push(`diagnosis: ${diagnosis.error}`);
  } catch (caught) {
    error = `diagnosis failed: ${errorMessage(caught)}`;
  }

  if (error === null && diagnosis !== null) {
    try {
      patch = evaluatePatch(caseDef, diagnosis.diagnosis);
    } catch (caught) {
      error = `patch failed: ${errorMessage(caught)}`;
    }
  }

  if (error === null && patch !== null) {
    try {
      replay = await evaluateReplay(caseDef, patch.patchedWorkflow);
    } catch (caught) {
      error = `replay failed: ${errorMessage(caught)}`;
    }
  }

  const failureClass = diagnosis?.failureClass ?? null;
  const patchValid = patch?.valid ?? false;
  const patchOps = patch?.opNames ?? [];
  const replayOutcome = replay?.outcome ?? "error";
  const assertionsPassed = replay?.assertionsPassed ?? false;
  const expected = caseDef.expected;

  if (failureClass !== expected.failure_class) {
    reasons.push(
      `failure_class: expected ${JSON.stringify(expected.failure_class)}, got ${JSON.stringify(failureClass)}`,
    );
  }
  if (patchValid !== expected.patch_valid) {
    reasons.push(
      `patch_valid: expected ${String(expected.patch_valid)}, got ${String(patchValid)}`,
    );
  }
  if (expected.patch_valid && patchValid) {
    if (patchOps.length === 0) {
      reasons.push("allowed_patch_ops: no ops were generated");
    } else {
      const disallowed = patchOps.filter(
        (name) => !expected.allowed_patch_ops.includes(name),
      );
      if (disallowed.length > 0) {
        reasons.push(
          `allowed_patch_ops: disallowed ${disallowed.join(", ")} (allowed: ${expected.allowed_patch_ops.join(", ")})`,
        );
      }
    }
  }
  if (replayOutcome !== expected.replay_outcome) {
    reasons.push(
      `replay_outcome: expected ${expected.replay_outcome}, got ${replayOutcome}`,
    );
  }
  if (assertionsPassed !== expected.assertions_passed) {
    reasons.push(
      `assertions_passed: expected ${String(expected.assertions_passed)}, got ${String(assertionsPassed)}` +
        (replay !== null && replay.failedAssertions.length > 0
          ? ` (failed: ${replay.failedAssertions.join(", ")})`
          : ""),
    );
  }

  return {
    type: "case",
    id: caseDef.id,
    passed: error === null && reasons.length === 0,
    failure_class: failureClass,
    patch_valid: patchValid,
    patch_ops: patchOps,
    replay_outcome: replayOutcome,
    assertions_passed: assertionsPassed,
    assertions_passed_count: replay?.assertionsPassedCount ?? 0,
    assertions_total: replay?.assertionsTotal ?? 0,
    llm_used: diagnosis?.llmUsed ?? false,
    llm_accepted: diagnosis?.llmAccepted ?? false,
    mocked_calls: replay?.mockedCalls ?? 0,
    violations: replay?.violations ?? 0,
    reasons,
    error,
  };
}
