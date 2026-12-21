/**
 * Workflow-view derivation: failing-node detection, trigger payload
 * preference, and last-known-good diff shaping over normalized inputs.
 */

import { diffWorkflows, type WorkflowDiff } from "./workflowDiff.js";
import type { WorkflowViewEdge, WorkflowViewFailingNode, WorkflowViewNode } from "./workflowViewTypes.js";
import {
  extractErrorText,
  sanitizeDeep,
  sanitizeText,
} from "./workflowViewSanitize.js";
import { firstTaskField, nodeEntries, type NodeEntry } from "./workflowViewInputs.js";

/** Failing-node detection, three channels in order: first error-tagged
 * run-data entry, then the Error-Trigger execution shape, then the last
 * run-data entry (n8n fails at the last executed node). */
export function findFailingNode(
  runDataRoot: Record<string, unknown>,
  runDataMap: Map<string, Record<string, unknown>[]> | null,
  workflow: Record<string, unknown>,
): WorkflowViewFailingNode | null {
  // Channel 1: first map entry (insertion order) with an error-tagged task.
  if (runDataMap !== null) {
    for (const [name, tasks] of runDataMap) {
      const hit = tasks.find((task) => Object.hasOwn(task, "error"));
      if (hit !== undefined) {
        return failingNodeView(name, hit.error, hit.data, workflow);
      }
    }
  }

  // Channel 2: Error-Trigger shape — execution.lastNodeExecuted plus an error
  // on that execution object or at the top level.
  const execution = isPlainObject(runDataRoot.execution) ? runDataRoot.execution : null;
  const execCandidates = execution !== null ? [execution, runDataRoot] : [runDataRoot];
  for (const exec of execCandidates) {
    const name = exec.lastNodeExecuted;
    if (typeof name === "string" && name !== "" && (Object.hasOwn(exec, "error") || Object.hasOwn(runDataRoot, "error"))) {
      const errorValue = pickDefined(
        firstTaskField(runDataMap, name, "error"),
        exec.error,
        runDataRoot.error,
      );
      const dataValue = firstTaskField(runDataMap, name, "data");
      return failingNodeView(name, errorValue, dataValue, workflow);
    }
  }

  // Channel 3: no error marker anywhere — the last usable run-data entry is
  // presumed failing, walking back so trailing unusable entries cannot hide it.
  if (runDataMap !== null) {
    const entries = [...runDataMap.entries()];
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const [name, tasks] = entries[i];
      const task = tasks[tasks.length - 1];
      if (task !== undefined) {
        return failingNodeView(name, task.error, task.data, workflow);
      }
    }
  }
  return null;
}

/** Shared shaping of a detected failure into the view's failingNode shape. */
function failingNodeView(
  name: unknown,
  errorValue: unknown,
  dataValue: unknown,
  workflow: Record<string, unknown>,
): WorkflowViewFailingNode {
  const nodeName = sanitizeText(name);
  return {
    name: nodeName,
    type: nodeTypeByName(workflow.nodes, nodeName),
    error: extractErrorText(errorValue),
    inputData: dataValue === undefined ? null : sanitizeDeep(dataValue),
  };
}

function nodeTypeByName(nodes: unknown, name: string): string {
  for (const node of nodeEntries(nodes)) {
    if (sanitizeText(node.entry.name) === name) {
      return sanitizeText(node.entry.type);
    }
  }
  return "";
}

/**
 * Trigger payload preference chain: input data of the first trigger-typed
 * node, else of the first node with no inbound edge, else the execution-level
 * `startData` object; null when none of the three resolve.
 */
export function buildTriggerPayload(
  runDataRoot: Record<string, unknown>,
  runDataMap: Map<string, Record<string, unknown>[]> | null,
  nodes: WorkflowViewNode[],
  entries: NodeEntry[],
  edges: WorkflowViewEdge[],
): unknown {
  // `nodes[i]` and `entries[i]` come from the same guarded iteration in
  // buildWorkflowView; the raw (redacted, unsanitized) name is what the
  // run-data map is keyed on, so map lookups prefer it over the sanitized
  // view name (which can differ for names containing stripped characters).
  const rawNameOf = (i: number): string | undefined => {
    const node = entries[i]?.entry;
    const name = node?.name;
    return typeof name === "string" && name !== "" ? name : entries[i]?.mapKey;
  };
  const inputOf = (viewName: string, i: number): unknown => {
    const rawName = rawNameOf(i);
    for (const key of rawName !== undefined ? [rawName, viewName] : [viewName]) {
      const value = firstTaskField(runDataMap, key, "data");
      if (value !== undefined) return sanitizeDeep(value);
    }
    return undefined;
  };
  const triggerIndex = nodes.findIndex((node) => node.type.toLowerCase().includes("trigger"));
  if (triggerIndex !== -1) {
    const payload = inputOf(nodes[triggerIndex].name, triggerIndex);
    if (payload !== undefined) return payload;
  }
  const inbound = new Set(edges.map((edge) => edge.to));
  const headlessIndex = nodes.findIndex((node) => !inbound.has(node.name));
  if (headlessIndex !== -1) {
    const payload = inputOf(nodes[headlessIndex].name, headlessIndex);
    if (payload !== undefined) return payload;
  }
  for (const container of [asRecord(asRecord(runDataRoot.data).resultData), asRecord(runDataRoot.resultData), runDataRoot]) {
    if (isPlainObject(container.startData)) return sanitizeDeep(container.startData);
  }
  return null;
}

/**
 * Diff from the last-good snapshot to the current workflow (old→new, issue #5
 * direction). Node names and leaf paths stay verbatim so the later patch-ops
 * module can address them; diff values go through sanitizeDeep (undefined
 * preserved for keys absent on one side).
 */
export function buildDiff(
  lastGoodWorkflow: Record<string, unknown>,
  workflow: Record<string, unknown>,
): WorkflowDiff {
  const diff = diffWorkflows(lastGoodWorkflow, workflow);
  return {
    added: diff.added,
    removed: diff.removed,
    changed: diff.changed.map((entry) => ({
      name: entry.name,
      leafPath: entry.leafPath,
      before: sanitizeDeep(entry.before),
      after: sanitizeDeep(entry.after),
    })),
    changedLineCount: diff.changedLineCount,
  };
}

function pickDefined(...values: unknown[]): unknown {
  for (const value of values) {
    if (value !== undefined) return value;
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
