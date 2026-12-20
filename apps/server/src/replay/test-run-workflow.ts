/**
 * Test-run workflow resolution (issue #100): tolerant evaluation-trigger
 * detection plus workflow/id/instance resolution from the patch context and
 * injected artifact reader. Pure domain helpers with no I/O beyond the
 * injected reader; errors are swallowed so callers can return explicit 409s.
 */
import type { ReplayArtifactReader } from "./types.js";

type UnknownRecord = Record<string, unknown>;

export interface TestRunWorkflowInput {
  patch?: unknown;
  patchContext?: unknown;
  workflow?: unknown;
  workflowObjectKey?: string | null;
  payloadObjectKey?: string | null;
  failurePayload?: unknown;
  workflowId?: unknown;
  instanceId?: unknown;
  artifactReader?: ReplayArtifactReader;
  [key: string]: unknown;
}

export interface ResolvedTestRunWorkflow {
  workflow: unknown | null;
  workflowId: string | null;
  instanceId: string | null;
}

export type TestRunPreflight =
  | { resolved: false }
  | { resolved: true; ok: true }
  | {
      resolved: true;
      ok: false;
      reason: "evaluation_trigger_missing";
    };

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "" || !/^[{[]/.test(trimmed)) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function firstString(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = nonEmptyString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function looksLikeWorkflow(value: UnknownRecord): boolean {
  return Array.isArray(value.nodes) || isRecord(value.nodes);
}

const WORKFLOW_KEYS = [
  "patchedWorkflow",
  "patched_workflow",
  "workflow",
  "workflowJson",
  "workflow_json",
  "workflowData",
  "workflow_data",
] as const;

function extractWorkflow(value: unknown, depth = 0): UnknownRecord | null {
  if (depth > 5) return null;
  const parsed = parseMaybeJson(value);
  if (!isRecord(parsed)) return null;
  if (looksLikeWorkflow(parsed)) return parsed;
  for (const key of WORKFLOW_KEYS) {
    if (!Object.hasOwn(parsed, key)) continue;
    const inner = extractWorkflow(parsed[key], depth + 1);
    if (inner !== null) return inner;
  }
  if (isRecord(parsed.execution)) {
    const inner = extractWorkflow(parsed.execution, depth + 1);
    if (inner !== null) return inner;
  }
  return null;
}

/**
 * Walks `nodes` as an array or keyed record and returns true when any node
 * type names an evaluation trigger (`n8n-nodes-base.evaluationTrigger` and
 * punctuation/case aliases).
 */
export function hasEvaluationTrigger(workflow: unknown): boolean {
  const resolved = extractWorkflow(workflow) ?? (isRecord(parseMaybeJson(workflow)) ? parseMaybeJson(workflow) as UnknownRecord : null);
  if (resolved === null) return false;
  const rawNodes = resolved.nodes;
  const nodes: unknown[] = Array.isArray(rawNodes)
    ? rawNodes
    : isRecord(rawNodes)
      ? Object.values(rawNodes)
      : [];
  return nodes.some((node) => {
    if (!isRecord(node) || typeof node.type !== "string") return false;
    const normalized = node.type.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return normalized.includes("evaluationtrigger");
  });
}

async function readArtifact(
  reader: ReplayArtifactReader | undefined,
  key: unknown,
): Promise<unknown | null> {
  const artifactKey = nonEmptyString(key);
  if (reader === undefined || artifactKey === null) return null;
  try {
    const value = await Promise.resolve(reader.read(artifactKey));
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

function patchRecord(value: unknown): UnknownRecord {
  const parsed = parseMaybeJson(value);
  return isRecord(parsed) ? parsed : {};
}

/** Resolves workflow, workflow id, and instance id from the available sources. */
export async function resolveTestRunWorkflow(
  input: TestRunWorkflowInput,
  reader?: ReplayArtifactReader,
  fallback?: TestRunWorkflowInput,
): Promise<ResolvedTestRunWorkflow> {
  const sources: UnknownRecord[] = [
    input,
    ...(fallback !== undefined ? [fallback] : []),
  ];
  const context =
    sources.map((source) => source.patchContext).find(isRecord) ?? {};
  const patches = [
    ...sources.map((source) => patchRecord(source.patch)),
    ...(context.patch !== undefined ? [patchRecord(context.patch)] : []),
  ];
  const patch = patches.find((record) => Object.keys(record).length > 0) ?? {};
  const artifactReader = reader ?? input.artifactReader ?? fallback?.artifactReader;

  let workflow: unknown = null;
  for (const candidate of patches) {
    workflow = extractWorkflow(candidate);
    if (workflow !== null) break;
  }
  if (workflow === null) {
    for (const source of sources) {
      workflow = extractWorkflow(source.workflow);
      if (workflow !== null) break;
    }
  }
  if (workflow === null) {
    workflow = extractWorkflow(context.workflow);
  }
  if (workflow === null) {
    const workflowKey =
      sources.map((source) => nonEmptyString(source.workflowObjectKey)).find((value) => value !== null) ??
      nonEmptyString(context.workflowObjectKey);
    workflow = extractWorkflow(await readArtifact(artifactReader, workflowKey));
  }
  if (workflow === null) {
    const payloadKey =
      sources.map((source) => nonEmptyString(source.payloadObjectKey)).find((value) => value !== null) ??
      nonEmptyString(context.payloadObjectKey);
    const payloadDocument = await readArtifact(artifactReader, payloadKey);
    workflow = extractWorkflow(payloadDocument);
    if (workflow === null) {
      const failurePayload =
        sources.map((source) => source.failurePayload).find((value) => value !== undefined) ??
        context.failurePayload;
      workflow = extractWorkflow(failurePayload);
    }
  }

  const workflowId =
    sources.map((source) => nonEmptyString(source.workflowId)).find((value) => value !== null) ??
    nonEmptyString(context.workflowId) ??
    firstString(patch, ["workflowId", "workflow_id"]) ??
    (isRecord(workflow)
      ? firstString(workflow, ["id", "workflowId", "workflow_id"])
      : null);
  const instanceId =
    sources.map((source) => nonEmptyString(source.instanceId)).find((value) => value !== null) ??
    nonEmptyString(context.instanceId) ??
    null;

  return { workflow, workflowId, instanceId };
}

/**
 * Enqueue/execution preflight: unresolved workflows pass through (execution
 * reports a clear 409 later), while resolved workflows must carry an
 * evaluation trigger.
 */
export async function checkTestRunPreflight(
  input: TestRunWorkflowInput,
  reader?: ReplayArtifactReader,
): Promise<TestRunPreflight> {
  const resolved = await resolveTestRunWorkflow(input, reader);
  if (resolved.workflow === null) return { resolved: false };
  if (!hasEvaluationTrigger(resolved.workflow)) {
    return { resolved: true, ok: false, reason: "evaluation_trigger_missing" };
  }
  return { resolved: true, ok: true };
}
