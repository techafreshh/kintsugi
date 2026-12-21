/**
 * Node addressing and existing-leaf traversal helpers for patch ops. Handles
 * both n8n node shapes (array or pre-keyed object map) and longest-match
 * `nodes.<name>...` resolution; never creates new keys or nodes.
 */

import { PatchValidationError } from "./patchTypes.js";

export interface FoundNode {
  entry: Record<string, unknown>;
  /** Array position when `nodes` is an array. */
  index?: number;
  /** Map key when `nodes` is a pre-keyed object map. */
  mapKey?: string;
}

/**
 * Dual-shape node lookup (array or pre-keyed object map, like `nodeEntries`
 * in `src/llm/workflowView.ts` and `nodesToMap` in
 * `src/diff/workflowDiff.ts`): matches `name` first, then a string `id`.
 */
export function findNode(nodes: unknown, nodeId: string): FoundNode | null {
  if (Array.isArray(nodes)) {
    let fallback: FoundNode | null = null;
    for (let index = 0; index < nodes.length; index += 1) {
      const candidate = nodes[index];
      if (!isPlainObject(candidate)) continue;
      if (candidate.name === nodeId) return { entry: candidate, index };
      if (fallback === null && matchesId(candidate.id, nodeId)) {
        fallback = { entry: candidate, index };
      }
    }
    return fallback;
  }
  if (isPlainObject(nodes)) {
    let fallback: FoundNode | null = null;
    for (const [mapKey, candidate] of Object.entries(nodes)) {
      if (!isPlainObject(candidate)) continue;
      const name =
        typeof candidate.name === "string" && candidate.name !== "" ? candidate.name : mapKey;
      if (name === nodeId) return { entry: candidate, mapKey };
      if (fallback === null && matchesId(candidate.id, nodeId)) {
        fallback = { entry: candidate, mapKey };
      }
    }
    return fallback;
  }
  return null;
}

function matchesId(id: unknown, nodeId: string): boolean {
  return (typeof id === "string" || typeof id === "number") && String(id) === nodeId;
}

/**
 * Strip the `nodes.` prefix and longest-match an existing node name followed
 * by `.`, so verbatim names with spaces or dots (exactly as `diffWorkflows`
 * leaf paths emit them) resolve correctly. Non-`nodes.`-prefixed or
 * empty-remainder paths are an invalid path format; a prefix matching no
 * existing node is an unknown path.
 */
export function resolveNodePath(
  nodes: unknown,
  path: string,
): { entry: Record<string, unknown>; rest: string } {
  if (!path.startsWith("nodes.")) {
    throw new PatchValidationError(`invalid path format: ${path}`);
  }
  const after = path.slice("nodes.".length);
  if (after === "") {
    throw new PatchValidationError(`invalid path format: ${path}`);
  }
  let best: { entry: Record<string, unknown>; rest: string; nameLength: number } | null = null;
  for (const candidate of nodeEntries(nodes)) {
    const name =
      typeof candidate.entry.name === "string" && candidate.entry.name !== ""
        ? candidate.entry.name
        : candidate.mapKey;
    if (typeof name !== "string" || name === "") continue;
    if (after === name || after.startsWith(`${name}.`)) {
      const rest = after === name ? "" : after.slice(name.length + 1);
      if (best === null || name.length > best.nameLength) {
        best = { entry: candidate.entry, rest, nameLength: name.length };
      }
    }
  }
  if (best === null) {
    throw new PatchValidationError(`unknown path: ${path}`);
  }
  if (best.rest === "") {
    throw new PatchValidationError(`invalid path format: ${path}`);
  }
  return best;
}

interface NodeEntry {
  entry: Record<string, unknown>;
  mapKey?: string;
}

/** One entry per plain-object node; array or pre-keyed object map, like the diff. */
function nodeEntries(nodes: unknown): NodeEntry[] {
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

/** Step one level down; undefined when the segment does not already exist. */
export function childAt(current: unknown, segment: string): unknown {
  if (Array.isArray(current)) {
    const index = arrayIndex(segment);
    return index !== null && index < current.length ? current[index] : undefined;
  }
  if (isPlainObject(current)) {
    return Object.hasOwn(current, segment) ? current[segment] : undefined;
  }
  return undefined;
}

/** Whether the final leaf already exists (no new keys are ever created). */
export function hasChild(parent: unknown, leaf: string): boolean {
  if (Array.isArray(parent)) {
    const index = arrayIndex(leaf);
    return index !== null && index < parent.length;
  }
  return isPlainObject(parent) && Object.hasOwn(parent, leaf);
}

export function setChild(parent: unknown, leaf: string, value: unknown): void {
  if (Array.isArray(parent)) {
    parent[arrayIndex(leaf) as number] = value;
    return;
  }
  (parent as Record<string, unknown>)[leaf] = value;
}

/** Canonical numeric array index; leading-zero or non-numeric segments are not indices. */
function arrayIndex(segment: string): number | null {
  if (!/^(0|[1-9][0-9]*)$/.test(segment)) return null;
  const index = Number(segment);
  return Number.isSafeInteger(index) ? index : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
