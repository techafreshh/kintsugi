/**
 * Eval diagnosis stage: evaluates deterministic rules first and only falls
 * back to the explicit MockLLM advisor when rules are inconclusive. Never
 * selects live providers from ambient environment.
 */
import { createHash } from "node:crypto";
import {
  createLlmDiagnosisAdvisor,
  evaluateDiagnosisRules,
  type PatchDiagnosisView,
  type RuleDiagnosisResult,
  type TimelineNode,
} from "../../apps/server/src/pipeline/index.js";
import { MockLLM } from "../../apps/server/src/llm/index.js";
import type { GoldenCase } from "./types.js";

export interface DiagnosisStageResult {
  failureClass: string | null;
  llmUsed: boolean;
  llmAccepted: boolean;
  diagnosis: PatchDiagnosisView;
  error: string | null;
}

function deterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  const variant = ((parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function rulesInput(caseDef: GoldenCase): Record<string, unknown> {
  const fixture = caseDef.fixture;
  return {
    ...(fixture.rules ?? {}),
    ...(fixture.execution !== undefined ? { execution: fixture.execution } : {}),
    ...(fixture.timeline !== undefined ? { timeline: fixture.timeline } : {}),
    ...(fixture.payload !== undefined ? { payload: fixture.payload } : {}),
    ...(fixture.errorMessage !== undefined ? { errorMessage: fixture.errorMessage } : {}),
  };
}

function timelineOf(caseDef: GoldenCase): TimelineNode[] | null {
  const timeline = caseDef.fixture.timeline;
  return Array.isArray(timeline) ? (timeline as TimelineNode[]) : null;
}

function diagnosisView(
  result: RuleDiagnosisResult,
  accepted: {
    affectedNodes?: string[];
    recommendedFix?: string | null;
    complex?: boolean;
  } | null,
): PatchDiagnosisView {
  const failureClass = result.failure_class ?? result.failureClass ?? null;
  const rootCause = result.root_cause ?? result.rootCause ?? null;
  const ruleHits = result.rule_hits ?? result.ruleHits ?? [];
  const evidence = result.evidence ?? result.evidencePointers ?? [];
  const affectedNodes =
    accepted?.affectedNodes ??
    result.affected_nodes ??
    result.affectedNodes ??
    [];
  const recommendedFix =
    accepted?.recommendedFix ??
    result.recommended_fix ??
    result.recommendedFix ??
    null;
  return {
    failureClass,
    failure_class: failureClass,
    rootCause,
    root_cause: rootCause,
    confidence: result.confidence,
    ruleHits,
    rule_hits: ruleHits,
    evidence,
    evidencePointers: evidence,
    affectedNodes,
    affected_nodes: affectedNodes,
    recommendedFix,
    recommended_fix: recommendedFix,
    ...(accepted !== null && accepted.complex !== undefined ? { complex: accepted.complex } : {}),
  };
}

export async function evaluateDiagnosis(caseDef: GoldenCase): Promise<DiagnosisStageResult> {
  const fixture = caseDef.fixture;
  let result = evaluateDiagnosisRules(rulesInput(caseDef));
  let llmUsed = false;
  let llmAccepted = false;
  let error: string | null = null;
  let accepted: {
    affectedNodes?: string[];
    recommendedFix?: string | null;
    complex?: boolean;
  } | null = null;

  if (!result.conclusive) {
    llmUsed = true;
    const scenario = caseDef.llm?.scenario ?? "valid";
    const llm = new MockLLM({
      KINTSUGI_MOCK_LLM: "1",
      MOCK_LLM_SCENARIO: scenario,
    } as NodeJS.ProcessEnv);
    const advisor = createLlmDiagnosisAdvisor({ llm });
    const tenantId = deterministicUuid(`${caseDef.id}:tenant`);
    const failureId = deterministicUuid(`${caseDef.id}:failure`);
    const timeline = timelineOf(caseDef);
    const payload = fixture.payload ?? null;
    try {
      const outcome = await advisor.advise({
        tenantId,
        failureId,
        failure: {
          id: failureId,
          tenantId,
          status: "diagnosing",
          payload,
          errorMessage: fixture.errorMessage ?? null,
          timeline,
          payloadObjectKey: null,
          executionObjectKey: null,
          workflowObjectKey: null,
        },
        payload,
        payloadDocument: null,
        timeline,
        execution: fixture.execution ?? null,
        workflow: fixture.workflow,
        result,
      });
      if (outcome.status === "accepted") {
        llmAccepted = true;
        result = outcome.result;
        accepted = {
          affectedNodes: outcome.affectedNodes,
          recommendedFix: outcome.recommendedFix,
          complex: outcome.complex,
        };
      } else if (outcome.status === "rejected") {
        error = outcome.error ?? "llm_rejected";
      } else {
        error = "llm_unavailable";
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
  }

  return {
    failureClass: result.failure_class ?? result.failureClass ?? null,
    llmUsed,
    llmAccepted,
    diagnosis: diagnosisView(result, accepted),
    error,
  };
}
