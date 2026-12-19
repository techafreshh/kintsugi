/**
 * Pure, tolerant n8n node-timeline extraction (issue #92): reads standard
 * execution runData (`data.resultData.runData` or `data.runData`) and workflow
 * node metadata, returning one ordered array of `{name, type, status,
 * items_in, items_out, error_message}` entries. Never throws.
 */

export interface TimelineNode {
  name: string;
  type: string;
  status: string;
  items_in: number;
  items_out: number;
  error_message: string | null;
}

type UnknownRecord = Record<string, unknown>;

interface WorkflowNodeMeta {
  name: string;
  type: string;
  id: string | null;
}

interface NodeRuns {
  name: string;
  entries: UnknownRecord[];
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function numberFrom(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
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

function entryErrorMessage(entry: UnknownRecord): string | null {
  return (
    extractErrorMessage(entry.error) ??
    extractErrorMessage(entry.errorMessage) ??
    extractErrorMessage(entry.error_message)
  );
}

function countItems(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  let total = 0;
  for (const entry of value) {
    if (Array.isArray(entry)) total += countItems(entry);
    else total += 1;
  }
  return total;
}

function itemsOutFromEntry(entry: UnknownRecord): number {
  const explicit = numberFrom(entry.items_out ?? entry.itemsOut);
  if (explicit !== null) return explicit;
  const data = entry.data;
  if (Array.isArray(data)) return countItems(data);
  if (isRecord(data)) {
    let total = 0;
    for (const branch of Object.values(data)) {
      if (Array.isArray(branch)) total += countItems(branch);
    }
    return total;
  }
  return 0;
}

function itemsInFromEntry(entry: UnknownRecord): number | null {
  return numberFrom(entry.items_in ?? entry.itemsIn);
}

function findRunData(execution: unknown): unknown {
  if (!isRecord(execution)) return undefined;
  const data = execution.data;
  if (isRecord(data)) {
    const resultData = data.resultData;
    if (isRecord(resultData) && resultData.runData !== undefined) {
      return resultData.runData;
    }
    if (data.runData !== undefined) return data.runData;
  }
  if (isRecord(execution.resultData) && execution.resultData.runData !== undefined) {
    return execution.resultData.runData;
  }
  return execution.runData;
}

function runEntriesOf(value: unknown): UnknownRecord[] {
  if (Array.isArray(value)) {
    if (value.every((entry) => Array.isArray(entry))) {
      return value.flatMap((entry) => runEntriesOf(entry));
    }
    return value.filter(isRecord);
  }
  if (isRecord(value)) {
    if (Array.isArray(value.runs)) return runEntriesOf(value.runs);
    return [value];
  }
  return [];
}

function collectRunData(runData: unknown): NodeRuns[] {
  const ordered: NodeRuns[] = [];
  const byName = new Map<string, NodeRuns>();
  const add = (name: string, entries: UnknownRecord[]): void => {
    if (name === "") return;
    const existing = byName.get(name);
    if (existing !== undefined) {
      existing.entries.push(...entries);
      return;
    }
    const node: NodeRuns = { name, entries };
    byName.set(name, node);
    ordered.push(node);
  };

  if (isRecord(runData)) {
    for (const [name, value] of Object.entries(runData)) {
      const entries = runEntriesOf(value);
      const explicitName =
        nonEmptyString(entries[0]?.nodeName) ?? nonEmptyString(entries[0]?.name);
      add(explicitName ?? name, entries);
    }
    return ordered;
  }

  if (Array.isArray(runData)) {
    for (const item of runData) {
      if (!isRecord(item)) continue;
      const name =
        nonEmptyString(item.nodeName) ??
        nonEmptyString(item.name) ??
        nonEmptyString(item.node);
      if (name === null) continue;
      const entries = Array.isArray(item.runs)
        ? runEntriesOf(item.runs)
        : [item];
      add(name, entries);
    }
  }
  return ordered;
}

function collectWorkflowNodes(
  workflow: unknown,
  execution: unknown,
): WorkflowNodeMeta[] {
  const candidates: unknown[] = [];
  if (isRecord(workflow) && workflow.nodes !== undefined) {
    candidates.push(workflow.nodes);
  }
  if (isRecord(execution)) {
    const workflowData = execution.workflowData;
    if (isRecord(workflowData) && workflowData.nodes !== undefined) {
      candidates.push(workflowData.nodes);
    }
  }
  for (const nodes of candidates) {
    const list: WorkflowNodeMeta[] = [];
    if (Array.isArray(nodes)) {
      for (const node of nodes) {
        if (!isRecord(node)) continue;
        const name = nonEmptyString(node.name) ?? nonEmptyString(node.id);
        if (name === null) continue;
        list.push({
          name,
          type: nonEmptyString(node.type) ?? "unknown",
          id: nonEmptyString(node.id),
        });
      }
    } else if (isRecord(nodes)) {
      for (const [key, node] of Object.entries(nodes)) {
        if (!isRecord(node)) continue;
        const name = nonEmptyString(node.name) ?? key;
        list.push({
          name,
          type: nonEmptyString(node.type) ?? "unknown",
          id: nonEmptyString(node.id) ?? key,
        });
      }
    }
    if (list.length > 0) return list;
  }
  return [];
}

function executionError(execution: unknown): string | null {
  if (!isRecord(execution)) return null;
  const direct = extractErrorMessage(execution.error);
  if (direct !== null) return direct;
  const data = execution.data;
  if (isRecord(data)) {
    const resultData = data.resultData;
    if (isRecord(resultData)) {
      const resultError = extractErrorMessage(resultData.error);
      if (resultError !== null) return resultError;
    }
    const dataError = extractErrorMessage(data.error);
    if (dataError !== null) return dataError;
  }
  return null;
}

interface DerivedNode extends TimelineNode {
  workflowIndex: number | null;
  runIndex: number | null;
  hasExplicitItemsIn: boolean;
}

function deriveNode(
  node: NodeRuns,
  meta: WorkflowNodeMeta | undefined,
  executionErrorMessage: string | null,
  workflowIndex: number | null,
  runIndex: number | null,
): DerivedNode {
  const entries = node.entries;
  let status: string | null = null;
  let hasError = false;
  let errorMessage: string | null = null;
  let itemsOut = 0;
  let explicitItemsIn: number | null = null;
  let entryType: string | null = null;

  for (const entry of entries) {
    const entryError = entryErrorMessage(entry);
    if (entryError !== null) {
      hasError = true;
      if (errorMessage === null) errorMessage = entryError;
    }
    const entryStatus =
      nonEmptyString(entry.executionStatus) ?? nonEmptyString(entry.status);
    if (entryStatus !== null) {
      status = entryStatus;
      if (entryStatus === "error" || entryStatus === "crashed" || entryStatus === "failed") {
        hasError = true;
      }
    }
    entryType = entryType ?? nonEmptyString(entry.type) ?? nonEmptyString(entry.nodeType);
    itemsOut += itemsOutFromEntry(entry);
    const entryItemsIn = itemsInFromEntry(entry);
    if (entryItemsIn !== null) {
      explicitItemsIn = (explicitItemsIn ?? 0) + entryItemsIn;
    }
  }

  if (entries.length === 0) {
    status = "not_run";
  } else if (hasError) {
    status = "error";
  } else if (status === null) {
    status = "success";
  }
  if (
    executionErrorMessage !== null &&
    errorMessage === null &&
    status === "error"
  ) {
    errorMessage = executionErrorMessage;
  }

  return {
    name: node.name,
    type: meta?.type ?? entryType ?? "unknown",
    status,
    items_in: explicitItemsIn ?? 0,
    items_out: itemsOut,
    error_message: errorMessage,
    workflowIndex,
    runIndex,
    hasExplicitItemsIn: explicitItemsIn !== null,
  };
}

function extractUnsafe(execution: unknown, workflow?: unknown): TimelineNode[] {
  const runNodes = collectRunData(findRunData(execution));
  const workflowNodes = collectWorkflowNodes(workflow, execution);
  const runByName = new Map(runNodes.map((node) => [node.name, node]));

  const metaByName = new Map<string, WorkflowNodeMeta>();
  for (const meta of workflowNodes) {
    metaByName.set(meta.name, meta);
    if (meta.id !== null && !metaByName.has(meta.id)) metaByName.set(meta.id, meta);
  }

  const derived: DerivedNode[] = [];
  const seen = new Set<string>();
  workflowNodes.forEach((meta, index) => {
    const runs = runByName.get(meta.name) ?? runByName.get(meta.id ?? "");
    seen.add(runs?.name ?? meta.name);
    derived.push(
      deriveNode(
        runs ?? { name: meta.name, entries: [] },
        meta,
        executionError(execution),
        index,
        runs === undefined ? null : runNodes.indexOf(runs),
      ),
    );
  });
  runNodes.forEach((node, index) => {
    if (seen.has(node.name)) return;
    derived.push(
      deriveNode(
        node,
        metaByName.get(node.name),
        executionError(execution),
        null,
        index,
      ),
    );
  });

  derived.sort((left, right) => {
    const leftIndex = left.workflowIndex ?? Number.MAX_SAFE_INTEGER;
    const rightIndex = right.workflowIndex ?? Number.MAX_SAFE_INTEGER;
    if (leftIndex !== rightIndex) return leftIndex - rightIndex;
    return (left.runIndex ?? 0) - (right.runIndex ?? 0);
  });

  const execError = executionError(execution);
  let previousItemsOut = 0;
  const timeline: TimelineNode[] = derived.map((node) => {
    const itemsIn = node.hasExplicitItemsIn ? node.items_in : previousItemsOut;
    previousItemsOut = node.items_out;
    return {
      name: node.name,
      type: node.type,
      status: node.status,
      items_in: itemsIn,
      items_out: node.items_out,
      error_message: node.error_message,
    };
  });

  if (execError !== null && timeline.length > 0) {
    const failing = timeline.find((node) => node.status === "error");
    if (failing !== undefined) {
      if (failing.error_message === null) failing.error_message = execError;
    } else if (timeline.every((node) => node.error_message === null)) {
      const last = timeline[timeline.length - 1];
      if (last !== undefined) {
        if (last.status === "success" || last.status === "not_run") {
          last.status = "error";
        }
        last.error_message = execError;
      }
    }
  }
  return timeline;
}

/**
 * Extracts an ordered node timeline from an n8n execution and optional
 * workflow. Malformed or empty inputs yield an empty timeline.
 */
export function extractNodeTimeline(
  execution: unknown,
  workflow?: unknown,
): TimelineNode[] {
  try {
    return extractUnsafe(execution, workflow);
  } catch {
    return [];
  }
}
