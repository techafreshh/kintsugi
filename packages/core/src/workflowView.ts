/**
 * Pinned contract (issue #7): buildWorkflowView(rawWorkflow, runData,
 * lastGoodWorkflow?) translates raw n8n JSON into one compact, sanitized
 * object for LLM prompt binding — node list, edge list, failing-node detail,
 * trigger payload, and the last-known-good diff. `redactWorkflow` (issue #4)
 * runs on every input first so credential blocks are dropped before the view
 * is built; every string leaving this module goes through
 * truncate(redact(sanitize(text).text)), which closes the string-redaction
 * gap redactWorkflow deliberately leaves open. The function is pure over
 * untrusted data: never throws, never mutates its inputs, no HTTP surface.
 */

import { redactWorkflow } from "./redact.js";
import {
  collectNodes,
  findRunDataMap,
  flattenEdges,
  nodeEntries,
} from "./workflowViewInputs.js";
import { buildDiff, buildTriggerPayload, findFailingNode } from "./workflowViewAnalysis.js";
import type { WorkflowView } from "./workflowViewTypes.js";

export type {
  WorkflowView,
  WorkflowViewEdge,
  WorkflowViewFailingNode,
  WorkflowViewNode,
} from "./workflowViewTypes.js";

/**
 * Build the compact sanitized workflow view. Tolerant of arbitrary untrusted
 * shapes: malformed workflows yield empty lists, missing run data yields
 * nulls — the function never throws.
 */
export function buildWorkflowView(
  rawWorkflow: unknown,
  runData: unknown,
  lastGoodWorkflow?: unknown,
): WorkflowView {
  // Credential blocks are dropped before anything else reads the inputs.
  const workflow = asRecord(redactWorkflow(rawWorkflow));
  const runDataRoot = asRecord(redactWorkflow(runData));
  const runDataMap = findRunDataMap(runDataRoot);

  const nodes = collectNodes(workflow.nodes);
  const entries = nodeEntries(workflow.nodes);
  const edges = flattenEdges(workflow.connections);
  // `lastGoodWorkflow === undefined` (including an explicit undefined third
  // argument) means "no last-good snapshot"; anything else is diffed as-is.
  const lastKnownGoodDiff =
    lastGoodWorkflow !== undefined ? buildDiff(asRecord(lastGoodWorkflow), workflow) : null;
  const failingNode = findFailingNode(runDataRoot, runDataMap, workflow);
  const triggerPayload = buildTriggerPayload(runDataRoot, runDataMap, nodes, entries, edges);

  return { nodes, edges, failingNode, triggerPayload, lastKnownGoodDiff };
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
