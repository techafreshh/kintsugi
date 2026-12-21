/**
 * Public patch-op contract: validated path-level operation shapes plus the
 * labeled validation error. Pure types and constants only — no I/O.
 */

/**
 * Labeled error for every patch-ops violation, mirroring `N8nNotFoundError`
 * in `src/n8n/client.ts` (name set in the constructor, contextual message).
 */
export class PatchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatchValidationError";
  }
}

/** Whitelist for `set_on_error` modes; anything else is rejected. */
export const ON_ERROR_MODES = [
  "continueRegularOutput",
  "continueErrorOutput",
  "stopWorkflow",
] as const;

export type OnErrorMode = (typeof ON_ERROR_MODES)[number];

export interface SetParameterOp {
  op: "set_parameter";
  /** Dotted path, e.g. "nodes.Set1.parameters.value"; must already exist. */
  path: string;
  value: unknown;
}

/** Runtime validation requires `value` or its `expression` alias. */
export type SetExpressionOp = {
  op: "set_expression";
  /** Dotted path to an existing expression leaf, e.g. "nodes.Set1.parameters.value". */
  path: string;
} & (
  | { value: unknown; expression?: unknown }
  | { value?: unknown; expression: unknown }
);

export interface SetRetryOp {
  op: "set_retry";
  /** Node `name`, falling back to string `id` when present. */
  nodeId: string;
  retries: number;
  retryOnFail: boolean;
}

export interface SetOnErrorOp {
  op: "set_on_error";
  /** Node `name`, falling back to string `id` when present. */
  nodeId: string;
  mode: string;
}

export interface AddNodeOp {
  op: "add_node";
  node: Record<string, unknown>;
  connectFrom?: string;
  connectTo?: string;
}

export interface RemoveNodeOp {
  op: "remove_node";
  /** Node `name`, falling back to string `id` when present. */
  nodeId: string;
}

export type PatchOp =
  | SetParameterOp
  | SetExpressionOp
  | SetRetryOp
  | SetOnErrorOp
  | AddNodeOp
  | RemoveNodeOp;
