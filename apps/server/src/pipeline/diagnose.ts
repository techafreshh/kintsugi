/**
 * Deterministic diagnosis use case (issue #94) with an optional generic
 * second-opinion advisor seam (issue #95): loads a tenant-scoped failure,
 * reads captured execution/workflow artifacts (falling back to the payload
 * artifact and embedded data), evaluates deterministic rules, and records
 * the diagnosis. Framework-, SQL-, filesystem-, and model-free: persistence,
 * artifact reads, and any advisor arrive through ports.
 */
import {
  evaluateDiagnosisRules,
  type RuleDiagnosisResult,
} from "./diagnose-rules.js";
import { collectSecretValues } from "../security/secrets.js";
import { scrubEvidencePointers } from "./evidence.js";
import type { TimelineNode } from "./timeline.js";

type UnknownRecord = Record<string, unknown>;

export interface DiagnosisFailureContext {
  id: string;
  tenantId: string;
  status: string;
  payload: unknown;
  errorMessage: string | null;
  timeline: TimelineNode[] | null;
  payloadObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
}

export interface DiagnosisPersistenceInput {
  tenantId: string;
  failureId: string;
  result: RuleDiagnosisResult;
  model?: string | null;
  mode?: string | null;
  affectedNodes?: string[];
  recommendedFix?: string | null;
  complex?: boolean;
}

export type DiagnosisRecordOutcome =
  | {
      status: "recorded";
      diagnosisId: string;
      conclusive: boolean;
      failureStatus: "diagnosing" | "diagnosed";
    }
  | { status: "already_diagnosed" }
  | { status: "not_found" }
  | { status: "invalid_status"; currentStatus: string };

export interface DiagnosisRepository {
  findFailure(
    tenantId: string,
    failureId: string,
  ): Promise<DiagnosisFailureContext | null>;
  recordRuleDiagnosis(
    input: DiagnosisPersistenceInput,
  ): Promise<DiagnosisRecordOutcome>;
}

export interface DiagnosisArtifactReader {
  read(key: string): Promise<unknown | null> | unknown | null;
}

export interface JsonArtifactSource {
  read(key: string): Uint8Array | string | null | undefined;
}

/** Adapts a tenant-keyed JSON artifact source (e.g. ArtifactStore) to the port. */
export function createJsonArtifactReader(
  source: JsonArtifactSource,
): DiagnosisArtifactReader {
  return {
    read(key: string): unknown | null {
      try {
        const data = source.read(key);
        if (data === null || data === undefined) return null;
        const text =
          typeof data === "string" ? data : new TextDecoder().decode(data);
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return null;
        }
      } catch {
        return null;
      }
    },
  };
}

export interface DiagnosisAdvisorInput {
  tenantId: string;
  failureId: string;
  failure: DiagnosisFailureContext;
  payload: unknown;
  payloadDocument: unknown;
  timeline: TimelineNode[] | null;
  execution: unknown;
  workflow: unknown;
  result: RuleDiagnosisResult;
}

export interface DiagnosisAdvisorAccepted {
  status: "accepted";
  result: RuleDiagnosisResult;
  model?: string | null;
  mode?: string | null;
  affectedNodes?: string[];
  recommendedFix?: string | null;
  complex?: boolean;
}

export type DiagnosisAdvisorOutcome =
  | DiagnosisAdvisorAccepted
  | { status: "rejected"; error?: string }
  | { status: "unavailable" };

export interface DiagnosisAdvisor {
  advise(input: DiagnosisAdvisorInput): Promise<DiagnosisAdvisorOutcome>;
}

export interface DiagnosisInput {
  tenantId: string;
  failureId: string;
}

export type DiagnosisOutcome =
  | {
      status: "diagnosed";
      failureId: string;
      diagnosisId: string;
      result: RuleDiagnosisResult;
    }
  | {
      status: "inconclusive";
      failureId: string;
      diagnosisId: string | null;
      result: RuleDiagnosisResult;
    }
  | { status: "already_diagnosed"; failureId: string }
  | { status: "not_found" }
  | { status: "invalid_status"; failureId: string; currentStatus: string };

export interface DiagnosisService {
  diagnose(input: DiagnosisInput): Promise<DiagnosisOutcome>;
}

export interface DiagnosisServiceOptions {
  repository: DiagnosisRepository;
  artifactReader?: DiagnosisArtifactReader;
  artifacts?: DiagnosisArtifactReader;
  advisor?: DiagnosisAdvisor;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalStatus(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function embeddedWorkflow(execution: unknown): unknown | null {
  if (!isRecord(execution)) return null;
  if (isRecord(execution.workflowData)) return execution.workflowData;
  if (isRecord(execution.workflow)) return execution.workflow;
  return null;
}

interface LoadedArtifacts {
  loadPayloadDocument: () => Promise<unknown>;
  execution: unknown;
  workflow: unknown;
  timeline: TimelineNode[] | null;
}

async function loadArtifacts(
  failure: DiagnosisFailureContext,
  readArtifact: (key: string | null) => Promise<unknown | null>,
): Promise<LoadedArtifacts> {
  let payloadDocument: unknown = null;
  let payloadLoaded = false;
  const loadPayloadDocument = async (): Promise<unknown> => {
    if (!payloadLoaded) {
      payloadLoaded = true;
      payloadDocument = await readArtifact(failure.payloadObjectKey);
    }
    return payloadDocument;
  };

  let execution = await readArtifact(failure.executionObjectKey);
  if (execution === null) {
    const payloadDoc = await loadPayloadDocument();
    if (isRecord(payloadDoc)) execution = payloadDoc.execution ?? null;
  }

  let workflow = await readArtifact(failure.workflowObjectKey);
  if (workflow === null) {
    const payloadDoc = await loadPayloadDocument();
    if (isRecord(payloadDoc)) workflow = payloadDoc.workflow ?? null;
  }
  if (workflow === null) workflow = embeddedWorkflow(execution);

  let timeline: TimelineNode[] | null = Array.isArray(failure.timeline)
    ? failure.timeline
    : null;
  if (timeline === null) {
    const payloadDoc = await loadPayloadDocument();
    if (isRecord(payloadDoc) && Array.isArray(payloadDoc.timeline)) {
      timeline = payloadDoc.timeline as TimelineNode[];
    }
  }
  return { loadPayloadDocument, execution, workflow, timeline };
}

function normalizeAcceptedResult(result: RuleDiagnosisResult, fallback: RuleDiagnosisResult): RuleDiagnosisResult {
  const failureClass = result.failure_class ?? result.failureClass ?? null;
  const rootCause = result.root_cause ?? result.rootCause ?? null;
  const ruleHits = result.rule_hits ?? result.ruleHits ?? [];
  const evidence = result.evidence ?? result.evidencePointers ?? [];
  const affectedNodes =
    result.affected_nodes ?? result.affectedNodes ??
    fallback.affected_nodes ?? fallback.affectedNodes ?? [];
  const recommendedFix =
    result.recommended_fix ?? result.recommendedFix ??
    fallback.recommended_fix ?? fallback.recommendedFix ?? null;
  return {
    ...result,
    failure_class: failureClass,
    root_cause: rootCause,
    rule_hits: ruleHits,
    evidence,
    conclusive: true,
    affected_nodes: affectedNodes,
    recommended_fix: recommendedFix,
    failureClass,
    rootCause,
    ruleHits,
    evidencePointers: evidence,
    affectedNodes,
    recommendedFix,
  };
}

function scrubResultEvidence(result: RuleDiagnosisResult, secrets: readonly string[]): RuleDiagnosisResult {
  const evidence = scrubEvidencePointers(result.evidence ?? result.evidencePointers ?? [], secrets);
  return { ...result, evidence, evidencePointers: evidence };
}

function collectResultSecrets(failure: DiagnosisFailureContext, payloadDocument: unknown, artifacts: LoadedArtifacts, result: RuleDiagnosisResult): string[] {
  return collectSecretValues({
    payload: failure.payload,
    errorMessage: failure.errorMessage,
    timeline: failure.timeline,
    payloadDocument,
    execution: artifacts.execution,
    workflow: artifacts.workflow,
    result,
  });
}

export function createDiagnosisService(
  options: DiagnosisServiceOptions,
): DiagnosisService {
  const { repository, advisor } = options;
  const reader: DiagnosisArtifactReader =
    options.artifactReader ??
    options.artifacts ?? { read: () => null };

  async function readArtifact(key: string | null): Promise<unknown | null> {
    if (key === null || key.trim() === "") return null;
    try {
      const value = await Promise.resolve(reader.read(key));
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  }

  return {
    async diagnose(input: DiagnosisInput): Promise<DiagnosisOutcome> {
      if (!UUID_PATTERN.test(input.failureId)) return { status: "not_found" };
      const failure = await repository.findFailure(
        input.tenantId,
        input.failureId,
      );
      if (failure === null) return { status: "not_found" };

      const status = canonicalStatus(failure.status);
      if (status === "diagnosed") {
        return { status: "already_diagnosed", failureId: input.failureId };
      }
      if (status !== "diagnosing") {
        return {
          status: "invalid_status",
          failureId: input.failureId,
          currentStatus: failure.status,
        };
      }

      const artifacts = await loadArtifacts(failure, readArtifact);
      const result = evaluateDiagnosisRules({
        failureId: input.failureId,
        payload: failure.payload,
        errorMessage: failure.errorMessage,
        timeline: artifacts.timeline,
        execution: artifacts.execution,
        workflow: artifacts.workflow,
      });
      const payloadDocument = await artifacts.loadPayloadDocument();

      let persistenceInput: DiagnosisPersistenceInput = {
        tenantId: input.tenantId,
        failureId: input.failureId,
        result,
        affectedNodes: result.affected_nodes ?? result.affectedNodes ?? [],
        recommendedFix: result.recommended_fix ?? result.recommendedFix ?? null,
      };

      if (!result.conclusive && advisor !== undefined) {
        let advice: DiagnosisAdvisorOutcome;
        try {
          advice = await advisor.advise({
            tenantId: input.tenantId,
            failureId: input.failureId,
            failure,
            payload: failure.payload,
            payloadDocument,
            timeline: artifacts.timeline,
            execution: artifacts.execution,
            workflow: artifacts.workflow,
            result,
          });
        } catch {
          advice = { status: "unavailable" };
        }
        if (advice.status === "rejected") {
          const secrets = collectResultSecrets(failure, payloadDocument, artifacts, result);
          return {
            status: "inconclusive",
            failureId: input.failureId,
            diagnosisId: null,
            result: scrubResultEvidence(result, secrets),
          };
        }
        if (advice.status === "accepted") {
          const acceptedResult = normalizeAcceptedResult(advice.result, result);
          persistenceInput = {
            tenantId: input.tenantId,
            failureId: input.failureId,
            result: acceptedResult,
            model: advice.model ?? null,
            mode: advice.mode ?? null,
            affectedNodes: advice.affectedNodes ?? acceptedResult.affectedNodes ?? [],
            recommendedFix: advice.recommendedFix ?? acceptedResult.recommendedFix ?? null,
            complex: advice.complex ?? false,
          };
        }
      }

      const secrets = collectResultSecrets(failure, payloadDocument, artifacts, persistenceInput.result);
      persistenceInput = {
        ...persistenceInput,
        result: scrubResultEvidence(persistenceInput.result, secrets),
      };
      const recorded = await repository.recordRuleDiagnosis(persistenceInput);
      if (recorded.status === "not_found") return { status: "not_found" };
      if (recorded.status === "already_diagnosed") {
        return { status: "already_diagnosed", failureId: input.failureId };
      }
      if (recorded.status === "invalid_status") {
        return {
          status: "invalid_status",
          failureId: input.failureId,
          currentStatus: recorded.currentStatus,
        };
      }
      if (recorded.conclusive) {
        return {
          status: "diagnosed",
          failureId: input.failureId,
          diagnosisId: recorded.diagnosisId,
          result: persistenceInput.result,
        };
      }
      return {
        status: "inconclusive",
        failureId: input.failureId,
        diagnosisId: recorded.diagnosisId,
        result: persistenceInput.result,
      };
    },
  };
}
