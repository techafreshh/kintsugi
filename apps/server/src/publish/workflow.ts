/**
 * Workflow payload helpers for publish (issue #101): tolerant extraction of
 * stored patched workflows and versions, deterministic op application over
 * the live workflow, and writable n8n update payload shaping.
 */
import { applyPatchOps } from "@kintsugi/core";

type UnknownRecord = Record<string, unknown>;

const WRITABLE_KEYS = [
  "name",
  "nodes",
  "connections",
  "settings",
  "staticData",
] as const;

const WORKFLOW_KEYS = [
  "patched_workflow",
  "patchedWorkflow",
  "workflow",
  "workflowJson",
  "workflow_json",
  "workflowData",
  "workflow_data",
  "patched",
  "snapshot",
] as const;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseMaybeJson(value: unknown): unknown {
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

export function looksLikeWorkflow(value: unknown): boolean {
  const record = parseMaybeJson(value);
  if (!isRecord(record)) return false;
  return (
    Array.isArray(record.nodes) ||
    isRecord(record.nodes) ||
    isRecord(record.connections) ||
    Array.isArray(record.connections)
  );
}

export function extractWorkflowVersionId(value: unknown): string | null {
  const record = parseMaybeJson(value);
  if (!isRecord(record)) return null;
  for (const key of [
    "versionId",
    "version_id",
    "activeVersionId",
    "active_version_id",
  ]) {
    const found = nonEmptyString(record[key]);
    if (found !== null) return found;
  }
  for (const nestedKey of ["activeVersion", "active_version", "version"]) {
    const nested = record[nestedKey];
    if (!isRecord(nested)) continue;
    for (const key of ["versionId", "version_id", "id"]) {
      const found = nonEmptyString(nested[key]);
      if (found !== null) return found;
    }
  }
  if (isRecord(record.data)) {
    return extractWorkflowVersionId(record.data);
  }
  return null;
}

export function extractWorkflowFromDocument(value: unknown, depth = 0): UnknownRecord | null {
  if (depth > 6) return null;
  const parsed = parseMaybeJson(value);
  if (!isRecord(parsed)) return null;
  if (looksLikeWorkflow(parsed)) return parsed;
  for (const key of WORKFLOW_KEYS) {
    if (!Object.hasOwn(parsed, key)) continue;
    const inner = extractWorkflowFromDocument(parsed[key], depth + 1);
    if (inner !== null) return inner;
  }
  for (const key of ["document", "workflowSnapshot", "snapshot_workflow"]) {
    if (!Object.hasOwn(parsed, key)) continue;
    const inner = extractWorkflowFromDocument(parsed[key], depth + 1);
    if (inner !== null) return inner;
  }
  if (isRecord(parsed.execution)) {
    const inner = extractWorkflowFromDocument(parsed.execution, depth + 1);
    if (inner !== null) return inner;
  }
  return null;
}

export function extractSnapshotVersionId(document: unknown): string | null {
  const parsed = parseMaybeJson(document);
  if (!isRecord(parsed)) return null;
  for (const key of [
    "version_id",
    "versionId",
    "snapshot_version_id",
    "snapshotVersionId",
    "workflow_version_id",
    "workflowVersionId",
  ]) {
    const found = nonEmptyString(parsed[key]);
    if (found !== null) return found;
  }
  if (isRecord(parsed.snapshot)) {
    const nested = extractSnapshotVersionId(parsed.snapshot);
    if (nested !== null) return nested;
  }
  return null;
}

export function extractPatchedWorkflow(
  patch: unknown,
  liveWorkflow: unknown,
): UnknownRecord | null {
  const parsed = parseMaybeJson(patch);
  if (isRecord(parsed)) {
    const ops = parsed.ops ?? parsed.applied_ops ?? parsed.appliedOps;
    // Prefer applying stored ops over the fresh live workflow so credentials
    // and secret parameters stripped from stored patch JSON survive the PUT.
    if (
      Array.isArray(ops) &&
      ops.length > 0 &&
      isRecord(liveWorkflow) &&
      looksLikeWorkflow(liveWorkflow)
    ) {
      try {
        const applied = applyPatchOps(liveWorkflow, ops);
        if (isRecord(applied)) return applied;
      } catch {
        // Fall through to stored patch workflow; credentials still merge later.
      }
    }
    const fromPatch = extractWorkflowFromDocument(parsed);
    if (fromPatch !== null) return fromPatch;
  }
  if (isRecord(liveWorkflow) && looksLikeWorkflow(liveWorkflow)) return liveWorkflow;
  return null;
}

function hasCredentials(node: UnknownRecord): boolean {
  const credentials = node.credentials;
  if (credentials === undefined || credentials === null) return false;
  return !(isRecord(credentials) && Object.keys(credentials).length === 0);
}

/**
 * Merges live node credential bindings into patched/snapshot nodes by node id
 * or name. Redacted stored workflow data drops `credentials`; without this the
 * PUT would strip credential bindings from the live workflow in n8n.
 */
function mergeLiveCredentials(
  nodes: unknown,
  liveNodes: unknown,
): unknown {
  if (!Array.isArray(nodes) || !Array.isArray(liveNodes)) return nodes;
  const byId = new Map<string, UnknownRecord>();
  const byName = new Map<string, UnknownRecord>();
  for (const entry of liveNodes) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    if (id !== null) byId.set(id, entry);
    const name = nonEmptyString(entry.name);
    if (name !== null) byName.set(name, entry);
  }
  return nodes.map((entry) => {
    if (!isRecord(entry) || hasCredentials(entry)) return entry;
    const id = nonEmptyString(entry.id);
    const name = nonEmptyString(entry.name);
    const live =
      (id === null ? undefined : byId.get(id)) ??
      (name === null ? undefined : byName.get(name));
    if (live === undefined || !hasCredentials(live)) return entry;
    return { ...entry, credentials: live.credentials };
  });
}

export function buildWritableWorkflowPayload(
  patchedWorkflow: unknown,
  liveWorkflow?: unknown,
): Record<string, unknown> {
  const patched = isRecord(patchedWorkflow)
    ? patchedWorkflow
    : (extractWorkflowFromDocument(patchedWorkflow) ?? {});
  const live = isRecord(liveWorkflow)
    ? liveWorkflow
    : (extractWorkflowFromDocument(liveWorkflow) ?? {});
  const payload: UnknownRecord = {};
  for (const key of WRITABLE_KEYS) {
    if (patched[key] !== undefined) {
      payload[key] = patched[key];
    } else if (live[key] !== undefined) {
      payload[key] = live[key];
    }
  }
  if (payload.nodes === undefined) {
    payload.nodes = Array.isArray(patched.nodes)
      ? patched.nodes
      : Array.isArray(live.nodes)
        ? live.nodes
        : [];
  }
  payload.nodes = mergeLiveCredentials(payload.nodes, live.nodes);
  if (payload.connections === undefined) {
    payload.connections = isRecord(patched.connections)
      ? patched.connections
      : isRecord(live.connections)
        ? live.connections
        : {};
  }
  if (payload.name === undefined) {
    const name = nonEmptyString(live.name) ?? nonEmptyString(patched.name);
    if (name !== null) payload.name = name;
  }
  return payload;
}
