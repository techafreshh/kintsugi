/**
 * Capture execution/workflow source resolution (issue #92/#415): synthetic
 * test failures resolve embedded fixture data without touching n8n, while real
 * hook failures keep fetching execution/workflow via the instance client.
 */
import { resolveSyntheticTestFailure } from "../capture/test-failure-payload.js";

type UnknownRecord = Record<string, unknown>;

export interface CaptureN8nClient {
  getExecution(executionId: string): Promise<unknown>;
  getWorkflow(workflowId: string): Promise<unknown>;
}

export type CaptureClientResolver = (input: {
  tenantId: string;
  instanceId: string;
}) => Promise<CaptureN8nClient | null> | CaptureN8nClient | null;

export interface CaptureSourceRequest {
  tenantId: string;
  instanceId: string;
  executionId: string;
  workflowId?: string | null;
  failurePayload: unknown;
  failureExecutionId?: string | null;
}

export interface CaptureSource {
  execution: unknown;
  workflow: unknown;
  workflowId: string | null;
}

export interface LoadCaptureSourceOptions {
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

export function executionErrorMessage(execution: unknown): string | null {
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

/**
 * Resolves the execution and workflow for one capture job. Synthetic test
 * failures use their embedded fixture first; all other failures fetch through
 * the resolved n8n client with the embedded-workflow fallback.
 */
export async function loadCaptureSource(
  options: LoadCaptureSourceOptions,
  request: CaptureSourceRequest,
): Promise<CaptureSource> {
  const synthetic = resolveSyntheticTestFailure(
    request.failurePayload,
    request.failureExecutionId ?? request.executionId,
  );
  if (synthetic !== null) {
    return {
      execution: synthetic.execution,
      workflow: synthetic.workflow,
      workflowId: request.workflowId ?? synthetic.workflowId,
    };
  }

  const client = await options.resolveClient({
    tenantId: request.tenantId,
    instanceId: request.instanceId,
  });
  if (client === null) {
    throw new Error("capture instance client unavailable");
  }

  const execution = await client.getExecution(request.executionId);
  const workflowId = request.workflowId ?? workflowIdFromExecution(execution);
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
  return { execution, workflow, workflowId };
}
