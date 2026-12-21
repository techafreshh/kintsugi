/**
 * Public output contract for the compact, sanitized workflow view. Pure
 * interfaces only — no I/O.
 */

import type { WorkflowDiff } from "./workflowDiff.js";

/** One workflow node in the view, one entry per plain-object node entry. */
export interface WorkflowViewNode {
  /** Stable view id: non-empty string `id` when present, else the name, else "". */
  id: string;
  /** Node display name (the identity connections and diffs key on); "" when absent. */
  name: string;
  /** Node type string, e.g. "n8n-nodes-base.httpRequest"; "" when absent. */
  type: string;
  /** Sanitized and truncated copy of the node's parameters; {} when absent. */
  parameters: unknown;
}

/** One flattened connection, source-insertion order preserved. */
export interface WorkflowViewEdge {
  /** Name of the source node (key in rawWorkflow.connections). */
  from: string;
  /** Name of the target node (the connection's `node` field). */
  to: string;
  /** Connection type key, e.g. "main". */
  type: string;
  /** Index into the source node's outputs array. */
  sourceIndex: number;
  /** The target's `index` field (0 when absent or not a number). */
  targetIndex: number;
}

/** The failing node with its run-captured error and input data. */
export interface WorkflowViewFailingNode {
  /** Node name resolved from runData; "" when unresolvable (theoretical). */
  name: string;
  /** Node type looked up by exact name in the workflow; "" when absent. */
  type: string;
  /** Redacted error text (message | description | stringified), null when none. */
  error: string | null;
  /** Sanitized copy of the run-data entry's `data`; null when not captured. */
  inputData: unknown;
}

/** The compact sanitized workflow view; nulls mark "not resolvable". */
export interface WorkflowView {
  nodes: WorkflowViewNode[];
  edges: WorkflowViewEdge[];
  failingNode: WorkflowViewFailingNode | null;
  triggerPayload: unknown;
  /** Diff from lastGoodWorkflow to rawWorkflow (issue #5 direction), null when no snapshot. */
  lastKnownGoodDiff: WorkflowDiff | null;
}
