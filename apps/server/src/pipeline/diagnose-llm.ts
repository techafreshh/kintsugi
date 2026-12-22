/**
 * LLM diagnosis stage (issue #95): advisor over the generic diagnosis seam.
 * Builds the hardened `<data>` prompt from redacted artifacts, calls an
 * injected LLMPort only when deterministic rules are inconclusive, validates
 * the raw completion against the strict verdict schema, resolves every
 * evidence pointer against collected evidence, and persists a trace row for
 * accepted, rejected, and failed runs. Never throws to the API handler.
 */
import {
  buildLlmDiagnosisPromptResult,
  parseDiagnosisVerdict,
  scrubSecretsInText,
  type DiagnosisVerdict,
  type LLMPort,
  type LlmCompletionResult,
} from "../llm/index.js";
import type { LlmTraceInput, LlmTraceWriter } from "../llm/trace.js";
import { redactJson, redactText } from "../security/redact.js";
import {
  createDiagnosisService,
  type DiagnosisAdvisor,
  type DiagnosisAdvisorInput,
  type DiagnosisAdvisorOutcome,
  type DiagnosisArtifactReader,
  type DiagnosisRepository,
  type DiagnosisService,
} from "./diagnose.js";
import type { RuleDiagnosisResult } from "./diagnose-rules.js";
import {
  normalizeEvidenceQuote,
  scrubEvidencePointer,
  type EvidencePointer,
} from "./evidence.js";

export interface LlmDiagnosisAdvisorOptions {
  llm: LLMPort;
  traces?: LlmTraceWriter | null;
}

export interface LlmDiagnosisServiceOptions {
  repository: DiagnosisRepository;
  artifactReader?: DiagnosisArtifactReader;
  artifacts?: DiagnosisArtifactReader;
  llm: LLMPort;
  traces?: LlmTraceWriter | null;
}

function safeError(error: unknown, secrets: readonly string[]): string {
  const raw = error instanceof Error ? error.message : String(error);
  const cleaned = scrubSecretsInText(redactText(raw), secrets);
  return cleaned.length > 1000 ? `${cleaned.slice(0, 1000)}…` : cleaned;
}

function normalizePointer(pointer: EvidencePointer): EvidencePointer {
  return {
    kind: pointer.kind,
    node: pointer.node ?? null,
    path: pointer.path === "" ? "fixture" : pointer.path,
    quote: normalizeEvidenceQuote(pointer.quote),
  };
}

function pointerKey(pointer: EvidencePointer): string {
  return `${pointer.kind}|${pointer.node ?? ""}|${pointer.path}|${pointer.quote}`;
}

function resolutionMap(
  candidates: ReadonlyArray<{
    prompt: EvidencePointer;
    collected: EvidencePointer;
  }>,
  secrets: readonly string[],
): Map<string, EvidencePointer> {
  const map = new Map<string, EvidencePointer>();
  for (const candidate of candidates) {
    const rawCollected = normalizePointer(candidate.collected);
    const collected = normalizePointer(
      scrubEvidencePointer(rawCollected, secrets),
    );
    map.set(pointerKey(rawCollected), collected);
    map.set(pointerKey(collected), collected);
    map.set(pointerKey(normalizePointer(candidate.prompt)), collected);
    const redacted = redactJson(collected);
    if (typeof redacted === "object" && redacted !== null) {
      map.set(pointerKey(normalizePointer(redacted as EvidencePointer)), collected);
    }
  }
  return map;
}

async function safeRecordTrace(
  writer: LlmTraceWriter | null | undefined,
  input: LlmTraceInput,
): Promise<void> {
  if (writer === undefined || writer === null) return;
  try {
    await writer.insert(input);
  } catch {
    // Trace persistence is best-effort and must never break diagnosis.
  }
}

function traceBase(
  input: DiagnosisAdvisorInput,
  llm: LLMPort,
  prompt: string,
  durationMs: number,
  completion: LlmCompletionResult | null,
): LlmTraceInput {
  return {
    tenantId: input.tenantId,
    failureId: input.failureId,
    diagnosisId: null,
    stage: "diagnose",
    model: completion?.model ?? llm.name,
    mode: completion?.mode ?? llm.mode,
    durationMs,
    tokensIn: completion?.tokensIn ?? 0,
    tokensOut: completion?.tokensOut ?? 0,
    cost: completion?.cost ?? 0,
    prompt,
    response: completion?.text ?? null,
    parsedVerdict: null,
    error: null,
  };
}

function acceptedResult(
  verdict: DiagnosisVerdict,
  input: DiagnosisAdvisorInput,
  evidence: EvidencePointer[],
): RuleDiagnosisResult {
  const ruleHits = input.result.rule_hits ?? input.result.ruleHits ?? [];
  return {
    failure_class: verdict.failure_class,
    root_cause: verdict.root_cause,
    confidence: verdict.confidence,
    rule_hits: ruleHits,
    evidence,
    conclusive: true,
    affected_nodes: verdict.affected_nodes,
    recommended_fix: verdict.recommended_fix,
    failureClass: verdict.failure_class,
    rootCause: verdict.root_cause,
    ruleHits,
    evidencePointers: evidence,
    affectedNodes: verdict.affected_nodes,
    recommendedFix: verdict.recommended_fix,
  };
}

export function createLlmDiagnosisAdvisor(
  options: LlmDiagnosisAdvisorOptions,
): DiagnosisAdvisor {
  const { llm, traces } = options;

  return {
    async advise(input: DiagnosisAdvisorInput): Promise<DiagnosisAdvisorOutcome> {
      if (llm.mode === "off") return { status: "unavailable" };
      const collected =
        input.result.evidence ?? input.result.evidencePointers ?? [];
      const built = buildLlmDiagnosisPromptResult({
        failure: input.failure,
        execution: input.execution,
        workflow: input.workflow,
        payloadDocument: input.payloadDocument,
        timeline: input.timeline,
        evidence: collected,
      });
      const prompt = built.prompt;
      const secrets = built.secrets;

      const startedAt = Date.now();
      let completion: LlmCompletionResult;
      try {
        completion = await llm.complete(prompt);
      } catch (error) {
        const durationMs = Math.max(1, Date.now() - startedAt);
        const message = safeError(error, secrets);
        await safeRecordTrace(traces, {
          ...traceBase(input, llm, prompt, durationMs, null),
          error: message,
        });
        return { status: "rejected", error: message };
      }
      const durationMs = Math.max(1, Date.now() - startedAt);
      const base = traceBase(input, llm, prompt, durationMs, completion);

      const parsed = parseDiagnosisVerdict(completion.text);
      if (!parsed.ok) {
        await safeRecordTrace(traces, {
          ...base,
          parsedVerdict: null,
          error: parsed.error,
        });
        return { status: "rejected", error: parsed.error };
      }
      const verdict = parsed.verdict;

      const resolution = resolutionMap(built.evidence, built.secrets);
      const unresolved: EvidencePointer[] = [];
      const resolvedEvidence: EvidencePointer[] = [];
      for (const candidate of verdict.evidence) {
        const normalized = normalizePointer(candidate);
        const resolved = resolution.get(pointerKey(normalized));
        if (resolved === undefined) {
          unresolved.push(normalized);
        } else {
          resolvedEvidence.push(resolved);
        }
      }
      if (unresolved.length > 0) {
        const message = `unresolved_evidence: ${unresolved
          .map((pointer) => `${pointer.kind}:${pointer.path}`)
          .join(", ")}`;
        await safeRecordTrace(traces, {
          ...base,
          parsedVerdict: verdict,
          error: message,
        });
        return { status: "rejected", error: message };
      }

      const evidence =
        resolvedEvidence.length > 0
          ? resolvedEvidence
          : collected.map((pointer) =>
              scrubEvidencePointer(normalizePointer(pointer), built.secrets),
            );
      await safeRecordTrace(traces, {
        ...base,
        parsedVerdict: verdict,
        error: null,
      });
      return {
        status: "accepted",
        result: acceptedResult(verdict, input, evidence),
        model: llm.name,
        mode: llm.mode,
        affectedNodes: verdict.affected_nodes,
        recommendedFix: verdict.recommended_fix,
        complex: verdict.complex,
      };
    },
  };
}

export function createLlmDiagnosisService(
  options: LlmDiagnosisServiceOptions,
): DiagnosisService {
  return createDiagnosisService({
    repository: options.repository,
    artifactReader: options.artifactReader,
    artifacts: options.artifacts,
    advisor: createLlmDiagnosisAdvisor({
      llm: options.llm,
      traces: options.traces,
    }),
  });
}
