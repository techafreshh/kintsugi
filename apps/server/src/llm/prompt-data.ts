/**
 * Diagnosis prompt data extraction (issue #95): tolerant assembly of the
 * compact workflow view, failing node input/output/error, timeline, redacted
 * payload, and collected evidence candidates from arbitrary execution and
 * failure shapes.
 */
import { buildWorkflowView, type WorkflowView } from "@kintsugi/core";
import { redactText } from "../security/redact.js";
import type { EvidencePointer } from "../pipeline/evidence.js";
import type { TimelineNode } from "../pipeline/timeline.js";

type UnknownRecord = Record<string, unknown>;

export interface PromptFailureContext {
  id?: string;
  errorMessage?: string | null;
  payload?: unknown;
  timeline?: TimelineNode[] | null;
}

export interface LlmDiagnosisPromptInput {
  failure: PromptFailureContext;
  execution?: unknown;
  workflow?: unknown;
  payloadDocument?: unknown;
  timeline?: TimelineNode[] | null;
  evidence?: readonly EvidencePointer[];
}

const MAX_STRING_CHARS = 4000;
const MAX_ARRAY_ITEMS = 40;
const MAX_OBJECT_KEYS = 80;
const MAX_DEPTH = 8;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function extractErrorMessage(value: unknown): string | null {
  if (typeof value === "string") return nonEmptyString(value);
  if (isRecord(value)) {
    return (
      nonEmptyString(value.message) ??
      nonEmptyString(value.errorMessage) ??
      nonEmptyString(value.error_message) ??
      nonEmptyString(value.error) ??
      nonEmptyString(value.description) ??
      extractErrorMessage(value.error)
    );
  }
  return null;
}

function embeddedWorkflow(execution: unknown): unknown {
  if (!isRecord(execution)) return null;
  if (isRecord(execution.workflowData)) return execution.workflowData;
  if (isRecord(execution.workflow)) return execution.workflow;
  return null;
}

function runDataMapFrom(execution: unknown): Record<string, unknown> | null {
  if (!isRecord(execution)) return null;
  const data = isRecord(execution.data) ? execution.data : null;
  const resultData = data !== null && isRecord(data.resultData) ? data.resultData : null;
  const candidates = [
    resultData?.runData,
    data?.runData,
    isRecord(execution.resultData) ? execution.resultData.runData : undefined,
    execution.runData,
  ];
  for (const candidate of candidates) {
    if (isRecord(candidate) && Object.keys(candidate).length > 0) return candidate;
  }
  if (
    Object.keys(execution).length > 0 &&
    Object.values(execution).every((value) => Array.isArray(value))
  ) {
    return execution;
  }
  return null;
}

function nodeTasks(runData: Record<string, unknown> | null, name: string | null): UnknownRecord[] {
  if (runData === null || name === null) return [];
  const raw = runData[name];
  if (!Array.isArray(raw)) return isRecord(raw) ? [raw] : [];
  return raw.filter(isRecord);
}

function failingTask(tasks: UnknownRecord[]): UnknownRecord | null {
  if (tasks.length === 0) return null;
  const errored = tasks.find(
    (task) =>
      task.error !== undefined ||
      task.errorMessage !== undefined ||
      task.error_message !== undefined ||
      /error|crashed|failed/i.test(String(task.executionStatus ?? task.status ?? "")),
  );
  return errored ?? tasks[tasks.length - 1] ?? null;
}

function nodeNameFromPayload(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  for (const key of ["node", "nodeName", "node_name", "lastNodeExecuted"]) {
    const value = nonEmptyString(payload[key]);
    if (value !== null) return value;
  }
  return null;
}

function errorNodeName(timeline: TimelineNode[]): string | null {
  for (const node of timeline) {
    if (node.error_message !== null || /error|failed|crashed/i.test(node.status)) {
      if (node.name.trim() !== "") return node.name;
    }
  }
  return null;
}

function errorTaskName(execution: unknown): string | null {
  const map = runDataMapFrom(execution);
  if (map === null) return null;
  for (const [name, raw] of Object.entries(map)) {
    const tasks = Array.isArray(raw) ? raw.filter(isRecord) : isRecord(raw) ? [raw] : [];
    if (tasks.some((task) => task.error !== undefined || task.errorMessage !== undefined)) {
      return name;
    }
  }
  return null;
}

function previousNodeOutput(
  runData: Record<string, unknown> | null,
  name: string | null,
): unknown {
  if (runData === null || name === null) return null;
  const names = Object.keys(runData);
  const index = names.indexOf(name);
  if (index <= 0) return null;
  const previousName = names[index - 1];
  if (previousName === undefined) return null;
  const task = failingTask(nodeTasks(runData, previousName));
  if (task === null) return null;
  return task.data ?? task.output ?? null;
}

function workflowType(workflow: unknown, name: string | null): string | null {
  if (!isRecord(workflow) || name === null) return null;
  const nodes = workflow.nodes;
  if (Array.isArray(nodes)) {
    for (const entry of nodes) {
      if (isRecord(entry) && entry.name === name) return nonEmptyString(entry.type);
    }
  }
  return null;
}

function collectErrorTexts(input: {
  failure: PromptFailureContext;
  payload: unknown;
  payloadDocument: unknown;
  view: WorkflowView;
  timeline: TimelineNode[];
  tasks: UnknownRecord[];
  execution: unknown;
}): string[] {
  const values: Array<string | null> = [];
  values.push(nonEmptyString(input.failure.errorMessage));
  values.push(extractErrorMessage(input.payload));
  if (isRecord(input.payloadDocument)) {
    values.push(extractErrorMessage(input.payloadDocument.error_message));
    values.push(extractErrorMessage(input.payloadDocument.errorMessage));
    values.push(extractErrorMessage(input.payloadDocument.error));
    values.push(extractErrorMessage(input.payloadDocument.payload));
  }
  values.push(extractErrorMessage(input.view.failingNode?.error));
  for (const node of input.timeline) {
    values.push(nonEmptyString(node.error_message));
  }
  for (const task of input.tasks) {
    values.push(extractErrorMessage(task.error));
    values.push(extractErrorMessage(task.errorMessage));
    values.push(extractErrorMessage(task.error_message));
  }
  if (isRecord(input.execution)) {
    values.push(extractErrorMessage(input.execution.error));
    values.push(extractErrorMessage(input.execution.errorMessage));
  }
  const result: string[] = [];
  for (const value of values) {
    if (value === null) continue;
    const cleaned = redactText(value);
    if (cleaned !== "" && !result.includes(cleaned)) result.push(cleaned);
  }
  return result;
}

export function compactValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length <= MAX_STRING_CHARS
      ? value
      : `${value.slice(0, MAX_STRING_CHARS)}…`;
  }
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((entry) => compactValue(entry, depth + 1));
  }
  if (isRecord(value)) {
    const copy: UnknownRecord = {};
    for (const [key, entry] of Object.entries(value).slice(0, MAX_OBJECT_KEYS)) {
      copy[key] = compactValue(entry, depth + 1);
    }
    return copy;
  }
  return value;
}

function effectivePayload(failure: PromptFailureContext, payloadDocument: unknown): unknown {
  if (isRecord(payloadDocument) && payloadDocument.payload !== undefined) {
    return payloadDocument.payload;
  }
  if (isRecord(failure.payload) && Object.keys(failure.payload).length > 0) {
    return failure.payload;
  }
  return failure.payload ?? null;
}

export function buildPromptData(input: LlmDiagnosisPromptInput): UnknownRecord {
  const payload = effectivePayload(input.failure, input.payloadDocument);
  const embedded = embeddedWorkflow(input.execution);
  const workflowSource = isRecord(input.workflow)
    ? input.workflow
    : embedded !== null
      ? embedded
      : isRecord(input.payloadDocument) && isRecord(input.payloadDocument.workflow)
        ? input.payloadDocument.workflow
        : isRecord(payload) && isRecord(payload.workflow)
          ? payload.workflow
          : {};
  const runDataSource =
    input.execution ??
    (isRecord(input.payloadDocument) ? input.payloadDocument.execution : null) ??
    {};
  const view = buildWorkflowView(workflowSource, runDataSource);
  const runData = runDataMapFrom(runDataSource);
  const timeline = Array.isArray(input.timeline)
    ? input.timeline
    : Array.isArray(input.failure.timeline)
      ? input.failure.timeline
      : Array.isArray(isRecord(input.payloadDocument) ? input.payloadDocument.timeline : null)
        ? (input.payloadDocument as UnknownRecord).timeline as TimelineNode[]
        : [];
  const payloadNodeName =
    isRecord(payload) && isRecord(payload.failing_node)
      ? nonEmptyString(payload.failing_node.name)
      : null;
  const failingName =
    nonEmptyString(view.failingNode?.name) ??
    errorNodeName(timeline) ??
    payloadNodeName ??
    nodeNameFromPayload(payload) ??
    errorTaskName(runDataSource) ??
    null;
  const tasks = nodeTasks(runData, failingName);
  const task = failingTask(tasks);
  const errors = collectErrorTexts({
    failure: input.failure,
    payload,
    payloadDocument: input.payloadDocument,
    view,
    timeline,
    tasks,
    execution: runDataSource,
  });
  const nodeError =
    extractErrorMessage(task?.error) ??
    extractErrorMessage(task?.errorMessage) ??
    extractErrorMessage(task?.error_message) ??
    nonEmptyString(view.failingNode?.error) ??
    null;
  const payloadRecord = isRecord(payload) ? payload : null;
  const payloadNode = payloadRecord !== null && isRecord(payloadRecord.failing_node)
    ? payloadRecord.failing_node
    : null;
  const inputData =
    task?.inputData ??
    task?.input ??
    task?.input_data ??
    payloadNode?.input ??
    payloadNode?.inputData ??
    payloadRecord?.input ??
    payloadRecord?.inputData ??
    payloadRecord?.input_data ??
    previousNodeOutput(runData, failingName);
  const outputData =
    task?.data ??
    task?.output ??
    task?.outputData ??
    view.failingNode?.inputData ??
    payloadNode?.output ??
    payloadNode?.outputData ??
    payloadRecord?.output ??
    payloadRecord?.outputData ??
    payloadRecord?.output_data ??
    null;
  const nodeType =
    nonEmptyString(view.failingNode?.type) ??
    workflowType(workflowSource, failingName) ??
    null;
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  return {
    workflow: view,
    failing_node: {
      name: failingName,
      type: nodeType,
      error: nodeError,
      input: inputData ?? null,
      output: outputData ?? null,
    },
    timeline,
    error_text: errors.length > 0 ? errors.join("\n") : null,
    payload,
    evidence_candidates: evidence,
  };
}

