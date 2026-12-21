/**
 * Failing-node resolution for server-dispatched runner jobs (issue #220):
 * derives the failed node name from explicit strategy input, failure payloads,
 * the resolved execution artifact, or the persisted failure timeline. Pure,
 * tolerant, and cycle-safe; malformed input resolves to null.
 */

type UnknownRecord = Record<string, unknown>;

export interface FailingNodeSources {
  explicit?: unknown;
  failurePayloads?: readonly unknown[];
  execution?: unknown;
  timeline?: unknown;
}

const METADATA_KEYS = [
  "failingNode",
  "failing_node",
  "lastNodeExecuted",
  "last_node_executed",
  "lastNode",
  "last_node",
  "node",
  "nodeName",
  "node_name",
] as const;

const WRAPPER_KEYS = [
  "payload",
  "body",
  "data",
  "execution",
  "resultData",
  "failure",
] as const;

const ERROR_STATUSES = new Set(["error", "failed", "failure"]);
const MAX_DEPTH = 8;
const MALFORMED = Symbol("malformed-json");

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseJsonLike(value: unknown): unknown | typeof MALFORMED {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const first = trimmed[0];
  if (first !== "{" && first !== "[" && first !== "\"") return trimmed;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return MALFORMED;
  }
}

function resolveValue(
  value: unknown,
  seen: Set<object>,
  depth: number,
): string | null {
  if (depth > MAX_DEPTH) return null;
  const parsed = parseJsonLike(value);
  if (parsed === MALFORMED || parsed === null) return null;
  if (typeof parsed === "string") return nonEmptyString(parsed);
  if (!isRecord(parsed)) return null;
  if (seen.has(parsed)) return null;
  seen.add(parsed);
  try {
    for (const key of ["failingNode", "failing_node", "name"] as const) {
      if (!Object.hasOwn(parsed, key)) continue;
      const found = resolveValue(parsed[key], seen, depth + 1);
      if (found !== null) return found;
    }
  } finally {
    seen.delete(parsed);
  }
  return null;
}

function metadataFromDocument(
  value: unknown,
  seen: Set<object>,
  depth: number,
): string | null {
  if (depth > MAX_DEPTH) return null;
  const parsed = parseJsonLike(value);
  if (parsed === MALFORMED || !isRecord(parsed)) return null;
  if (seen.has(parsed)) return null;
  seen.add(parsed);
  try {
    for (const key of METADATA_KEYS) {
      if (!Object.hasOwn(parsed, key)) continue;
      const found = resolveValue(parsed[key], seen, depth + 1);
      if (found !== null) return found;
    }
    for (const key of WRAPPER_KEYS) {
      if (!Object.hasOwn(parsed, key)) continue;
      const found = metadataFromDocument(parsed[key], seen, depth + 1);
      if (found !== null) return found;
    }
  } finally {
    seen.delete(parsed);
  }
  return null;
}

function findRunData(
  value: unknown,
  seen: Set<object>,
  depth: number,
): unknown {
  if (depth > MAX_DEPTH) return undefined;
  const parsed = parseJsonLike(value);
  if (parsed === MALFORMED || !isRecord(parsed)) return undefined;
  if (seen.has(parsed)) return undefined;
  seen.add(parsed);
  try {
    if (parsed.runData !== undefined) return parsed.runData;
    for (const key of WRAPPER_KEYS) {
      if (!Object.hasOwn(parsed, key)) continue;
      const found = findRunData(parsed[key], seen, depth + 1);
      if (found !== undefined) return found;
    }
  } finally {
    seen.delete(parsed);
  }
  return undefined;
}

function hasErrorValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

function isErrorEntry(entry: UnknownRecord): boolean {
  if (hasErrorValue(entry.error)) return true;
  if (hasErrorValue(entry.errorMessage)) return true;
  if (hasErrorValue(entry.error_message)) return true;
  for (const key of ["executionStatus", "execution_status", "status"] as const) {
    const status = nonEmptyString(entry[key]);
    if (status !== null && ERROR_STATUSES.has(status.toLowerCase())) return true;
  }
  return false;
}

function entriesOf(value: unknown, depth = 0): UnknownRecord[] {
  if (depth > 4) return [];
  if (Array.isArray(value)) {
    const entries: UnknownRecord[] = [];
    for (const item of value) {
      if (Array.isArray(item)) {
        entries.push(...entriesOf(item, depth + 1));
      } else if (isRecord(item)) {
        entries.push(item);
      }
    }
    return entries;
  }
  return isRecord(value) ? [value] : [];
}

function nodeNameOfEntries(
  entries: readonly UnknownRecord[],
  fallback: unknown,
): string | null {
  const first = entries[0];
  return (
    nonEmptyString(first?.nodeName) ??
    nonEmptyString(first?.node_name) ??
    nonEmptyString(first?.name) ??
    nonEmptyString(first?.node) ??
    nonEmptyString(fallback)
  );
}

function failingNodeFromRunData(runData: unknown): string | null {
  const parsed = parseJsonLike(runData);
  if (parsed === MALFORMED || parsed === null || parsed === undefined) return null;
  if (isRecord(parsed)) {
    let firstError: string | null = null;
    let lastNode: string | null = null;
    for (const [key, value] of Object.entries(parsed)) {
      const entries = entriesOf(value);
      const name = nodeNameOfEntries(entries, key);
      if (name === null) continue;
      lastNode = name;
      if (firstError === null && entries.some(isErrorEntry)) firstError = name;
    }
    return firstError ?? lastNode;
  }
  if (Array.isArray(parsed)) {
    let firstError: string | null = null;
    let lastNode: string | null = null;
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      const entries = Array.isArray(item.runs)
        ? entriesOf(item.runs)
        : [item];
      const name = nodeNameOfEntries(entries, undefined);
      if (name === null) continue;
      lastNode = name;
      if (firstError === null && entries.some(isErrorEntry)) firstError = name;
    }
    return firstError ?? lastNode;
  }
  return null;
}

function executionFailingNode(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const metadata = metadataFromDocument(value, new Set(), 0);
  if (metadata !== null) return metadata;
  const runData = findRunData(value, new Set(), 0);
  if (runData === undefined) return null;
  return failingNodeFromRunData(runData);
}

function timelineNodes(value: unknown): UnknownRecord[] | null {
  const parsed = parseJsonLike(value);
  if (parsed === MALFORMED || parsed === null || parsed === undefined) return null;
  let candidate: unknown = parsed;
  if (isRecord(parsed)) {
    candidate = parsed.timeline ?? parsed.nodes;
  }
  if (!Array.isArray(candidate)) return null;
  const nodes: UnknownRecord[] = [];
  for (const entry of candidate) {
    if (isRecord(entry)) nodes.push(entry);
  }
  return nodes;
}

function isErrorTimelineNode(node: UnknownRecord): boolean {
  const status = nonEmptyString(node.status);
  if (status !== null && ERROR_STATUSES.has(status.toLowerCase())) return true;
  return (
    hasErrorValue(node.error_message) || hasErrorValue(node.errorMessage)
  );
}

function timelineFailingNode(value: unknown): string | null {
  const nodes = timelineNodes(value);
  if (nodes === null) return null;
  for (const node of nodes) {
    if (!isErrorTimelineNode(node)) continue;
    const name = nonEmptyString(node.name);
    if (name !== null) return name;
  }
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node === undefined) continue;
    const status = nonEmptyString(node.status)?.toLowerCase() ?? "";
    if (status === "not_run") continue;
    const name = nonEmptyString(node.name);
    if (name !== null) return name;
  }
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node === undefined) continue;
    const name = nonEmptyString(node.name);
    if (name !== null) return name;
  }
  return null;
}

/** Resolves the failing node in explicit -> payload -> execution -> timeline order. */
export function resolveFailingNode(
  sources: FailingNodeSources = {},
): string | null {
  const explicit = resolveValue(sources.explicit, new Set(), 0);
  if (explicit !== null) return explicit;
  for (const payload of sources.failurePayloads ?? []) {
    const found = metadataFromDocument(payload, new Set(), 0);
    if (found !== null) return found;
  }
  const fromExecution = executionFailingNode(sources.execution);
  if (fromExecution !== null) return fromExecution;
  return timelineFailingNode(sources.timeline);
}
