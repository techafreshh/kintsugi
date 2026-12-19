/**
 * Deterministic diagnosis use case (issue #94): loads a tenant-scoped
 * failure, reads captured execution/workflow artifacts (falling back to the
 * payload artifact and embedded data), evaluates the deterministic rules,
 * and records the diagnosis. Framework-, SQL-, filesystem-, and LLM-free:
 * persistence and artifact reads arrive through ports.
 */
import {
  evaluateDiagnosisRules,
  type RuleDiagnosisResult,
} from "./diagnose-rules.js";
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
      diagnosisId: string;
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

export function createDiagnosisService(
  options: DiagnosisServiceOptions,
): DiagnosisService {
  const { repository } = options;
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

      const result = evaluateDiagnosisRules({
        failureId: input.failureId,
        payload: failure.payload,
        errorMessage: failure.errorMessage,
        timeline,
        execution,
        workflow,
      });

      const recorded = await repository.recordRuleDiagnosis({
        tenantId: input.tenantId,
        failureId: input.failureId,
        result,
      });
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
          result,
        };
      }
      return {
        status: "inconclusive",
        failureId: input.failureId,
        diagnosisId: recorded.diagnosisId,
        result,
      };
    },
  };
}
