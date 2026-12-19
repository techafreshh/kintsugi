/**
 * Durable capture pipeline use case (issue #92): consumes a queued capture
 * job, loads the tenant-scoped failure, fetches execution/workflow data via
 * the injected n8n client, redacts everything, writes deterministic
 * tenant-prefixed artifacts, and completes the failure into `diagnosing`.
 * Framework-, SQL-, and filesystem-free: persistence, artifacts, and client
 * resolution arrive through ports.
 */
import { buildArtifactKey, parseArtifactKey } from "../artifacts/keys.js";
import { redactJson, redactText } from "../security/redact.js";
import { extractNodeTimeline, type TimelineNode } from "./timeline.js";

type UnknownRecord = Record<string, unknown>;

export interface CaptureFailureRecord {
  id: string;
  tenantId: string;
  instanceId: string | null;
  workflowId: string | null;
  executionId: string | null;
  status: string;
  payload: unknown;
  errorMessage: string | null;
  artifactKey: string | null;
  payloadObjectKey: string | null;
  timeline: TimelineNode[] | null;
  timelineObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
  captureCompletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CaptureCompletionInput {
  tenantId: string;
  failureId: string;
  payload: unknown;
  errorMessage: string | null;
  payloadObjectKey: string;
  timeline: TimelineNode[];
  timelineObjectKey: string;
  executionObjectKey: string;
  workflowObjectKey: string | null;
  workflowId?: string | null;
}

export interface CapturePipelineRepository {
  findFailure(
    tenantId: string,
    failureId: string,
  ): Promise<CaptureFailureRecord | null>;
  completeCapture(input: CaptureCompletionInput): Promise<boolean>;
}

export interface CaptureN8nClient {
  getExecution(executionId: string): Promise<unknown>;
  getWorkflow(workflowId: string): Promise<unknown>;
}

export type CaptureClientResolver = (input: {
  tenantId: string;
  instanceId: string;
}) => Promise<CaptureN8nClient | null> | CaptureN8nClient | null;

export interface CaptureArtifactInput {
  tenantId: string;
  id: string;
  data: string;
  contentType: string;
}

export interface CaptureArtifactWriter {
  store(input: CaptureArtifactInput): unknown;
}

export interface CaptureJobInput {
  failureId: string;
  tenantId: string;
  instanceId: string;
  executionId: string;
  artifactId: string;
  artifactKey: string;
  workflowId?: string;
}

export type CaptureOutcome =
  | { status: "captured" }
  | { status: "already_captured" }
  | { status: "skipped"; reason: "not_found" };

export interface CaptureService {
  capture(job: CaptureJobInput): Promise<CaptureOutcome>;
}

export interface CaptureServiceOptions {
  repository: CapturePipelineRepository;
  artifacts: CaptureArtifactWriter;
  resolveClient: CaptureClientResolver;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function optionalString(data: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = nonEmptyString(data[key]);
    if (value !== null) return value;
  }
  return null;
}

function requiredString(
  data: UnknownRecord,
  keys: readonly string[],
  label: string,
): string {
  const value = optionalString(data, keys);
  if (value === null) {
    throw new Error(`capture job missing ${label}`);
  }
  return value;
}

/**
 * Normalizes queue job data (camelCase or snake_case aliases) into a capture
 * job; fails fast on missing ids so pg-boss can retry or dead-letter.
 */
export function parseCaptureJobData(data: unknown): CaptureJobInput {
  if (!isRecord(data)) {
    throw new Error("capture job data must be an object");
  }
  const failureId = requiredString(data, ["failureId", "failure_id"], "failureId");
  const tenantId = requiredString(data, ["tenantId", "tenant_id"], "tenantId");
  const instanceId = requiredString(
    data,
    ["instanceId", "instance_id"],
    "instanceId",
  );
  const executionId = requiredString(
    data,
    ["executionId", "execution_id"],
    "executionId",
  );
  const workflowId = optionalString(data, ["workflowId", "workflow_id"]);

  const providedKey = optionalString(data, ["artifactKey", "artifact_key"]);
  let artifactId = optionalString(data, ["artifactId", "artifact_id"]);
  if (artifactId === null && providedKey !== null) {
    artifactId = parseArtifactKey(providedKey)?.artifactId ?? null;
  }
  artifactId ??= failureId;
  const artifactKey =
    providedKey ?? buildArtifactKey(tenantId, artifactId);

  return {
    failureId,
    tenantId,
    instanceId,
    executionId,
    artifactId,
    artifactKey,
    ...(workflowId === null ? {} : { workflowId }),
  };
}

function workflowIdFromExecution(execution: unknown): string | null {
  if (!isRecord(execution)) return null;
  const direct =
    nonEmptyString(execution.workflowId) ??
    nonEmptyString(execution.workflow_id);
  if (direct !== null) return direct;
  if (isRecord(execution.workflow)) {
    const id = nonEmptyString(execution.workflow.id);
    if (id !== null) return id;
  }
  if (isRecord(execution.workflowData)) {
    const id = nonEmptyString(execution.workflowData.id);
    if (id !== null) return id;
  }
  return null;
}

function embeddedWorkflow(execution: unknown): unknown | null {
  if (!isRecord(execution)) return null;
  if (isRecord(execution.workflowData)) return execution.workflowData;
  if (isRecord(execution.workflow)) return execution.workflow;
  return null;
}

function extractErrorMessage(value: unknown): string | null {
  if (typeof value === "string") return nonEmptyString(value);
  if (isRecord(value)) {
    return (
      nonEmptyString(value.message) ??
      nonEmptyString(value.error) ??
      extractErrorMessage(value.error)
    );
  }
  return null;
}

function executionErrorMessage(execution: unknown): string | null {
  if (!isRecord(execution)) return null;
  const direct = extractErrorMessage(execution.error);
  if (direct !== null) return direct;
  if (isRecord(execution.data)) {
    const resultData = execution.data.resultData;
    if (isRecord(resultData)) {
      const resultError = extractErrorMessage(resultData.error);
      if (resultError !== null) return resultError;
    }
    const dataError = extractErrorMessage(execution.data.error);
    if (dataError !== null) return dataError;
  }
  return null;
}

function serialize(value: unknown): string {
  const text = JSON.stringify(value);
  return text === undefined ? "null" : text;
}

async function writeArtifact(
  artifacts: CaptureArtifactWriter,
  tenantId: string,
  id: string,
  value: unknown,
): Promise<void> {
  await Promise.resolve(
    artifacts.store({
      tenantId,
      id,
      data: serialize(value),
      contentType: "application/json",
    }),
  );
}

function isAlreadyCaptured(failure: CaptureFailureRecord): boolean {
  return (
    failure.captureCompletedAt !== null ||
    (failure.status === "diagnosing" && failure.payloadObjectKey !== null)
  );
}

function sanitizeTimeline(value: unknown): TimelineNode[] {
  return Array.isArray(value) ? (value as TimelineNode[]) : [];
}

export function createCaptureService(
  options: CaptureServiceOptions,
): CaptureService {
  const { repository, artifacts, resolveClient } = options;

  return {
    async capture(job: CaptureJobInput): Promise<CaptureOutcome> {
      const failure = await repository.findFailure(job.tenantId, job.failureId);
      if (failure === null) {
        return { status: "skipped", reason: "not_found" };
      }
      if (isAlreadyCaptured(failure)) {
        return { status: "already_captured" };
      }

      const instanceId = failure.instanceId ?? job.instanceId;
      const client = await resolveClient({
        tenantId: job.tenantId,
        instanceId,
      });
      if (client === null) {
        throw new Error("capture instance client unavailable");
      }

      const execution = await client.getExecution(job.executionId);
      const workflowId =
        job.workflowId ?? workflowIdFromExecution(execution);
      let workflow: unknown | null = null;
      if (workflowId !== null) {
        try {
          workflow = await client.getWorkflow(workflowId);
        } catch {
          workflow = embeddedWorkflow(execution);
        }
      } else {
        workflow = embeddedWorkflow(execution);
      }

      const timeline = extractNodeTimeline(execution, workflow ?? undefined);
      const redactedPayload = redactJson(failure.payload ?? {});
      const redactedExecution = redactJson(execution);
      const redactedWorkflow =
        workflow === null ? null : redactJson(workflow);
      const redactedTimeline = sanitizeTimeline(redactJson(timeline));

      const errorSource =
        nonEmptyString(failure.errorMessage) ??
        executionErrorMessage(execution) ??
        timeline.find((node) => node.error_message !== null)?.error_message ??
        null;
      const redactedError =
        errorSource === null ? null : redactText(errorSource);

      const rawKey =
        failure.artifactKey ??
        job.artifactKey ??
        buildArtifactKey(job.tenantId, job.artifactId);
      const rawId =
        parseArtifactKey(rawKey)?.artifactId ?? job.artifactId;
      await writeArtifact(artifacts, job.tenantId, rawId, redactedPayload);

      const payloadId = `${job.failureId}-payload`;
      const executionId = `${job.failureId}-execution`;
      const workflowArtifactId = `${job.failureId}-workflow`;
      const timelineId = `${job.failureId}-timeline`;
      const payloadKey = buildArtifactKey(job.tenantId, payloadId);
      const executionKey = buildArtifactKey(job.tenantId, executionId);
      const timelineKey = buildArtifactKey(job.tenantId, timelineId);
      const workflowKey =
        workflow === null
          ? null
          : buildArtifactKey(job.tenantId, workflowArtifactId);

      await writeArtifact(artifacts, job.tenantId, payloadId, {
        failure_id: failure.id,
        payload: redactedPayload,
        execution: redactedExecution,
        workflow: redactedWorkflow,
        timeline: redactedTimeline,
      });
      await writeArtifact(
        artifacts,
        job.tenantId,
        executionId,
        redactedExecution,
      );
      if (workflowKey !== null) {
        await writeArtifact(
          artifacts,
          job.tenantId,
          workflowArtifactId,
          redactedWorkflow,
        );
      }
      await writeArtifact(
        artifacts,
        job.tenantId,
        timelineId,
        redactedTimeline,
      );

      const completed = await repository.completeCapture({
        tenantId: job.tenantId,
        failureId: job.failureId,
        payload: redactedPayload,
        errorMessage: redactedError,
        payloadObjectKey: payloadKey,
        timeline: redactedTimeline,
        timelineObjectKey: timelineKey,
        executionObjectKey: executionKey,
        workflowObjectKey: workflowKey,
        workflowId,
      });
      return completed
        ? { status: "captured" }
        : { status: "already_captured" };
    },
  };
}
