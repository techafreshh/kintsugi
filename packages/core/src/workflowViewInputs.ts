/**
 * Tolerant input normalization for the workflow view: collect view nodes,
 * flatten connections into edges, locate the run-data map, and read task
 * fields across array/object node shapes.
 */

import type { WorkflowViewEdge, WorkflowViewNode } from "./workflowViewTypes.js";
import { sanitizeDeep, sanitizeText } from "./workflowViewSanitize.js";

/** First task's field for a node name; undefined when map/name/tasks absent. */
export function firstTaskField(
  runDataMap: Map<string, Record<string, unknown>[]> | null,
  name: string,
  field: string,
): unknown {
  const tasks = runDataMap?.get(name);
  const task = tasks?.[0];
  return task?.[field];
}

/**
 * Locate the run-data map {nodeName: [task, ...]} in any of the accepted
 * shapes: full execution JSON (data.resultData.runData), bare resultData,
 * a top-level `runData` key, or the root itself being the map. Returns null
 * when none of the shapes yields a non-empty map.
 */
export function findRunDataMap(
  root: Record<string, unknown>,
): Map<string, Record<string, unknown>[]> | null {
  const candidates = [
    asRecord(asRecord(root.data).resultData).runData,
    asRecord(root.resultData).runData,
    root.runData,
  ];
  for (const candidate of candidates) {
    if (isPlainObject(candidate) && Object.keys(candidate).length > 0) {
      return tasksMap(candidate);
    }
  }
  if (Object.keys(root).length > 0 && isTaskMap(root)) return tasksMap(root);
  return null;
}

/** Root is the map itself only when every value is an array (the non-empty
 * check happens at the call site); per-name content checks live in tasksMap. */
function isTaskMap(root: Record<string, unknown>): boolean {
  return Object.values(root).every((value) => Array.isArray(value));
}

/** Name → usable tasks array; unusable names get an empty list, order preserved. */
function tasksMap(map: Record<string, unknown>): Map<string, Record<string, unknown>[]> {
  const result = new Map<string, Record<string, unknown>[]>();
  for (const [name, value] of Object.entries(map)) {
    const list = Array.isArray(value) ? value : isPlainObject(value) ? [value] : [];
    result.set(name, list.filter(isPlainObject));
  }
  return result;
}

/** One entry per plain-object node; array or pre-keyed object map, like the diff. */
export function collectNodes(nodes: unknown): WorkflowViewNode[] {
  return nodeEntries(nodes).map((entry) => {
    const name = sanitizeText(entry.entry.name) || (entry.mapKey ? sanitizeText(entry.mapKey) : "");
    return {
      id: idOf(entry.entry, name),
      name,
      type: sanitizeText(entry.entry.type),
      parameters: entry.entry.parameters === undefined ? {} : sanitizeDeep(entry.entry.parameters),
    };
  });
}

export interface NodeEntry {
  entry: Record<string, unknown>;
  /** Map key when nodes arrived as a pre-keyed object map, else undefined. */
  mapKey?: string;
}

export function nodeEntries(nodes: unknown): NodeEntry[] {
  if (Array.isArray(nodes)) {
    return nodes.filter(isPlainObject).map((entry) => ({ entry }));
  }
  if (isPlainObject(nodes)) {
    return Object.entries(nodes).flatMap(([key, node]) =>
      isPlainObject(node) ? [{ mapKey: key, entry: node }] : [],
    );
  }
  return [];
}

/** View id: non-empty string `id` else the node name else "" (n8n has no stable
 * node id; connections and diff paths key on the name). */
function idOf(node: Record<string, unknown>, name: string): string {
  if (typeof node.id === "string" && node.id !== "") return sanitizeText(node.id);
  return name;
}

/** Flatten rawWorkflow.connections: connections[source][type][sourceIndex] = [{node, index}]. */
export function flattenEdges(connections: unknown): WorkflowViewEdge[] {
  if (!isPlainObject(connections)) return [];
  const edges: WorkflowViewEdge[] = [];
  for (const [sourceName, byType] of Object.entries(connections)) {
    if (!isPlainObject(byType)) continue;
    for (const [type, outputs] of Object.entries(byType)) {
      if (!Array.isArray(outputs)) continue;
      outputs.forEach((targets, sourceIndex) => {
        if (!Array.isArray(targets)) return;
        for (const target of targets) {
          if (!isPlainObject(target) || typeof target.node !== "string" || target.node === "") continue;
          edges.push({
            from: sanitizeText(sourceName),
            to: sanitizeText(target.node),
            type: sanitizeText(type),
            sourceIndex,
            targetIndex: typeof target.index === "number" ? target.index : 0,
          });
        }
      });
    }
  }
  return edges;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
