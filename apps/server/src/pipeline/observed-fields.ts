/**
 * Workflow- and runData-scoped observed-field collection for expression repair
 * (issue #483): harvests incoming item `json` keys only from the affected
 * node's captured runs, or from the output slots of its connected upstream
 * nodes when it captured no items. Pure: no I/O or framework imports, and the
 * workflow/execution inputs are only read.
 */
import { listEdges, type ConnectionEdge } from "@kintsugi/core";

const MAX_DEPTH = 12;
const MAX_ARRAY_ENTRIES = 200;
const OWN_CONTAINERS = ["data", "output", "outputData", "inputData", "input"] as const;
const OUTPUT_CONTAINERS = ["data", "output", "outputData"] as const;

interface CollectionState {
  found: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Locates the run-data map in accepted execution envelopes. Returns null when
 * the value carries no recognizable run-data map, so legacy fixture payloads
 * keep their tolerant global fallback.
 */
function runDataMapFrom(execution: unknown): Record<string, unknown> | null {
  if (!isRecord(execution)) return null;
  const data = isRecord(execution.data) ? execution.data : null;
  const resultData = data !== null && isRecord(data.resultData) ? data.resultData : null;
  const candidates: unknown[] = [
    resultData?.runData,
    data?.runData,
    isRecord(execution.resultData) ? execution.resultData.runData : undefined,
    execution.runData,
  ];
  let empty: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    if (Object.keys(candidate).length > 0) return candidate;
    if (empty === null) empty = candidate;
  }
  if (empty !== null) return empty;
  if (
    Object.keys(execution).length > 0 &&
    Object.values(execution).every((value) => Array.isArray(value))
  ) {
    return execution;
  }
  return null;
}

/** Tolerant task entries for one node name (array, nested arrays, or object). */
function taskRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    const tasks: Record<string, unknown>[] = [];
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      if (Array.isArray(entry)) tasks.push(...taskRecords(entry));
      else if (isRecord(entry)) tasks.push(entry);
    }
    return tasks;
  }
  return isRecord(value) ? [value] : [];
}

/** Item `json` keys anywhere below `value`, flagging even an empty json item. */
function collectItemFields(
  value: unknown,
  out: Set<string>,
  state: CollectionState,
  depth: number,
): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      collectItemFields(entry, out, state, depth + 1);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  if (isRecord(record.json)) {
    state.found = true;
    for (const field of Object.keys(record.json)) out.add(field);
    return;
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === "json") continue;
    collectItemFields(child, out, state, depth + 1);
  }
}

function collectOwnTaskFields(
  task: Record<string, unknown>,
  out: Set<string>,
  state: CollectionState,
): void {
  for (const key of OWN_CONTAINERS) {
    if (!Object.hasOwn(task, key)) continue;
    collectItemFields(task[key], out, state, 0);
  }
}

/**
 * Collects one connected source node's output at the edge's `type` and
 * `sourceIndex` only, so sibling IF/Switch branches never leak fields.
 */
function collectSlotFields(
  task: Record<string, unknown>,
  edge: ConnectionEdge,
  out: Set<string>,
  state: CollectionState,
): void {
  for (const key of OUTPUT_CONTAINERS) {
    if (!Object.hasOwn(task, key)) continue;
    const container = task[key];
    if (!isRecord(container) || !Object.hasOwn(container, edge.type)) {
      collectItemFields(container, out, state, 0);
      continue;
    }
    const branches = container[edge.type];
    if (Array.isArray(branches)) {
      collectItemFields(branches[edge.sourceIndex], out, state, 0);
    } else {
      collectItemFields(branches, out, state, 0);
    }
  }
}

function resolveEdges(workflow: unknown, execution: unknown): ConnectionEdge[] {
  const workflowEdges = listEdges(isRecord(workflow) ? workflow.connections : undefined);
  if (workflowEdges.length > 0) return workflowEdges;
  if (!isRecord(execution)) return [];
  for (const candidate of [execution.workflowData, execution.workflow]) {
    if (!isRecord(candidate)) continue;
    const edges = listEdges(candidate.connections);
    if (edges.length > 0) return edges;
  }
  return [];
}

/**
 * Breadth-first upstream walk: at each depth union the fields from every
 * connected edge at that depth and stop as soon as one item record is found.
 */
function collectUpstreamFields(
  runData: Record<string, unknown>,
  nodeName: string,
  edges: readonly ConnectionEdge[],
): string[] {
  if (edges.length === 0) return [];
  const visited = new Set<string>([nodeName]);
  let frontier = [nodeName];
  for (let depth = 0; depth <= MAX_DEPTH && frontier.length > 0; depth += 1) {
    const fields = new Set<string>();
    const state: CollectionState = { found: false };
    const next = new Set<string>();
    for (const target of frontier) {
      for (const edge of edges) {
        if (edge.to !== target || visited.has(edge.from)) continue;
        for (const task of taskRecords(runData[edge.from])) {
          collectSlotFields(task, edge, fields, state);
        }
        next.add(edge.from);
      }
    }
    if (state.found) return [...fields];
    frontier = [...next].filter((name) => !visited.has(name));
    for (const name of frontier) visited.add(name);
  }
  return [];
}

function collectJsonRecordFields(
  value: unknown,
  out: Set<string>,
  depth: number,
): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      collectJsonRecordFields(entry, out, depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "json" && isRecord(child)) {
      for (const field of Object.keys(child)) out.add(field);
    }
    collectJsonRecordFields(child, out, depth + 1);
  }
}

function collectInputRecordFields(input: unknown, out: Set<string>): void {
  if (Array.isArray(input)) {
    for (const entry of input.slice(0, MAX_ARRAY_ENTRIES)) {
      collectInputRecordFields(entry, out);
    }
    return;
  }
  if (!isRecord(input)) return;
  if (isRecord(input.json)) {
    for (const field of Object.keys(input.json)) out.add(field);
    return;
  }
  for (const field of Object.keys(input)) out.add(field);
}

function collectNamedInputFields(
  value: unknown,
  out: Set<string>,
  depth: number,
): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      collectNamedInputFields(entry, out, depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "input") collectInputRecordFields(child, out);
    collectNamedInputFields(child, out, depth + 1);
  }
}

function looksLikeExecutionEnvelope(record: Record<string, unknown>): boolean {
  if (
    isRecord(record.data) &&
    (record.data.resultData !== undefined || record.data.runData !== undefined)
  ) {
    return true;
  }
  return ["resultData", "runData", "workflowData", "workflow", "credentials", "executionStatus"].some(
    (key) => Object.hasOwn(record, key),
  );
}

function collectBareItemFields(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      if (isRecord(entry) && !looksLikeExecutionEnvelope(entry)) {
        for (const field of Object.keys(entry)) out.add(field);
      }
    }
    return;
  }
  if (!isRecord(value) || looksLikeExecutionEnvelope(value)) return;
  for (const field of Object.keys(value)) out.add(field);
}

/**
 * Legacy no-runData fixture fallback: tolerant global `json` scan, then named
 * `input` records, then bare payload items. The Error Trigger payload envelope
 * is never consulted.
 */
function fallbackObservedFields(execution: unknown): string[] {
  const fields = new Set<string>();
  collectJsonRecordFields(execution, fields, 0);
  if (fields.size === 0) collectNamedInputFields(execution, fields, 0);
  if (fields.size === 0) collectBareItemFields(execution, fields);
  return [...fields];
}

/**
 * Incoming item fields visible to `nodeName`: its own captured item records
 * first (an empty json item still counts as observed), otherwise the nearest
 * connected upstream output slots. Falls back to the legacy global scan only
 * when the execution carries no recognizable run-data map.
 */
export function collectObservedFields(
  workflow: unknown,
  nodeName: string,
  execution: unknown,
): string[] {
  const runData = runDataMapFrom(execution);
  if (runData === null) return fallbackObservedFields(execution);
  const own = new Set<string>();
  const ownState: CollectionState = { found: false };
  for (const task of taskRecords(runData[nodeName])) {
    collectOwnTaskFields(task, own, ownState);
  }
  if (ownState.found) return [...own];
  return collectUpstreamFields(runData, nodeName, resolveEdges(workflow, execution));
}
