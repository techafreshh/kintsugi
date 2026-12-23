/**
 * Deterministic minimal patch generation (issue #96): derives allowlisted,
 * single-affected-node ops from a diagnosis failure class, workflow nodes,
 * and observed execution output. Pure: no I/O, SQL, framework, or LLM
 * imports; the input workflow is only read and never mutated.
 */
import type { PatchOp } from "@kintsugi/core";
import type { EvidencePointer } from "./evidence.js";
import { deriveExpressionFixOps } from "./patch-expression.js";
import type { TimelineNode } from "./timeline.js";

export interface PatchDiagnosisView {
  id?: string | null;
  failureClass?: string | null;
  failure_class?: string | null;
  rootCause?: string | null;
  root_cause?: string | null;
  summary?: string | null;
  confidence?: number | null;
  ruleHits?: string[];
  rule_hits?: string[];
  evidence?: EvidencePointer[];
  evidencePointers?: EvidencePointer[];
  affectedNodes?: string[];
  affected_nodes?: string[];
  recommendedFix?: string | null;
  recommended_fix?: string | null;
  complex?: boolean;
}

export interface WorkflowNodeInfo {
  name: string;
  type: string;
  entry: Record<string, unknown>;
  mapKey?: string;
  index?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Tolerantly indexes a workflow's nodes by name (array or pre-keyed map). */
export function collectWorkflowNodes(workflow: unknown): WorkflowNodeInfo[] {
  if (!isRecord(workflow)) return [];
  const nodes = workflow.nodes;
  if (Array.isArray(nodes)) {
    const result: WorkflowNodeInfo[] = [];
    nodes.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const name = typeof entry.name === "string" ? entry.name : "";
      if (name === "") return;
      result.push({
        name,
        type: typeof entry.type === "string" ? entry.type : "",
        entry,
        index,
      });
    });
    return result;
  }
  if (isRecord(nodes)) {
    const result: WorkflowNodeInfo[] = [];
    for (const [mapKey, entry] of Object.entries(nodes)) {
      if (!isRecord(entry)) continue;
      const name =
        typeof entry.name === "string" && entry.name !== "" ? entry.name : mapKey;
      result.push({
        name,
        type: typeof entry.type === "string" ? entry.type : "",
        entry,
        mapKey,
      });
    }
    return result;
  }
  return [];
}

/** Resolves a node by name/map key first, then by string id. */
export function findWorkflowNode(
  workflow: unknown,
  ref: string,
): WorkflowNodeInfo | null {
  if (ref === "") return null;
  const nodes = collectWorkflowNodes(workflow);
  for (const node of nodes) {
    if (node.name === ref || node.mapKey === ref) return node;
  }
  for (const node of nodes) {
    const id = node.entry.id;
    if (typeof id === "string" || typeof id === "number") {
      if (String(id) === ref) return node;
    }
  }
  return null;
}

/**
 * Splits `nodes.<verbatim name>.<rest>` using longest existing node-name
 * match, mirroring core patchOps resolution for names with spaces/dots.
 */
export function parseNodePath(
  workflow: unknown,
  path: string,
): { node: WorkflowNodeInfo; rest: string } | null {
  if (!path.startsWith("nodes.")) return null;
  const after = path.slice("nodes.".length);
  if (after === "") return null;
  let best: { node: WorkflowNodeInfo; rest: string; nameLength: number } | null = null;
  for (const node of collectWorkflowNodes(workflow)) {
    const names = [node.name, node.mapKey].filter(
      (value): value is string => typeof value === "string" && value !== "",
    );
    for (const name of names) {
      if (after === name || after.startsWith(`${name}.`)) {
        const rest = after === name ? "" : after.slice(name.length + 1);
        if (best === null || name.length > best.nameLength) {
          best = { node, rest, nameLength: name.length };
        }
      }
    }
  }
  return best === null ? null : { node: best.node, rest: best.rest };
}

/** Node target of one allowlisted op, or null when it cannot be resolved. */
export function resolveOpTargetNode(
  workflow: unknown,
  op: unknown,
): WorkflowNodeInfo | null {
  if (!isRecord(op)) return null;
  if (op.op === "set_parameter" || op.op === "set_expression") {
    if (typeof op.path !== "string") return null;
    return parseNodePath(workflow, op.path)?.node ?? null;
  }
  if (op.op === "set_retry" || op.op === "set_on_error") {
    if (typeof op.nodeId !== "string") return null;
    return findWorkflowNode(workflow, op.nodeId);
  }
  return null;
}

const TRIGGER_TYPE_PATTERN =
  /webhook|trigger|cron|schedule|(?:^|[.-])start(?:[.-]|$)|(?:^|[.-])interval(?:[.-]|$)/i;

/** True for trigger/webhook/start/cron/schedule nodes that must never be patched. */
export function isTriggerNode(node: WorkflowNodeInfo): boolean {
  const type = node.type.toLowerCase();
  if (type !== "") {
    return TRIGGER_TYPE_PATTERN.test(type);
  }
  const name = node.name.toLowerCase();
  return /webhook|trigger|^start$|^cron$|^schedule$/.test(name);
}

const LOGIC_TOKENS = new Set([
  "if",
  "switch",
  "code",
  "function",
  "functionitem",
  "filter",
  "merge",
  "logic",
]);

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== "");
}

/** True for logic/IF/Switch/Code/Function/Filter/Merge nodes (medium risk). */
export function isLogicNode(node: WorkflowNodeInfo): boolean {
  if (tokenize(node.type).some((token) => LOGIC_TOKENS.has(token))) {
    return true;
  }
  return tokenize(node.name).some((token) => LOGIC_TOKENS.has(token));
}

export function isDataTableNode(node: WorkflowNodeInfo): boolean {
  const combined = `${node.type} ${node.name}`.toLowerCase();
  return /data[\s_-]*table|datatable/.test(combined);
}

function hasDestructiveParameter(value: unknown, external: boolean): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => hasDestructiveParameter(entry, external));
  }
  if (!isRecord(value)) return false;
  for (const [key, child] of Object.entries(value)) {
    const lowerKey = key.toLowerCase();
    if (typeof child === "string") {
      const trimmed = child.trim().toLowerCase();
      if (
        (lowerKey === "method" || lowerKey === "requestmethod") &&
        trimmed === "delete"
      ) {
        return true;
      }
      if (
        external &&
        ["operation", "action", "command", "resource"].includes(lowerKey) &&
        ["delete", "remove", "drop", "truncate", "purge", "destroy", "wipe", "clear"].includes(
          trimmed,
        )
      ) {
        return true;
      }
    }
    if (hasDestructiveParameter(child, external)) return true;
  }
  return false;
}

const EXTERNAL_NODE_PATTERN =
  /http|request|graphql|postgres|mysql|mongo|sql|google|slack|discord|telegram|email|webhook|api/i;

/** Conservative heuristic for a node configured to make a destructive external call. */
export function isDestructiveExternalNode(node: WorkflowNodeInfo): boolean {
  const external = EXTERNAL_NODE_PATTERN.test(node.type) || EXTERNAL_NODE_PATTERN.test(node.name);
  if (!external) return false;
  return hasDestructiveParameter(node.entry.parameters, true);
}

function retryOpFor(node: WorkflowNodeInfo): PatchOp {
  const alreadyRetrying = node.entry.retryOnFail === true;
  const existingRetries =
    typeof node.entry.retries === "number" && Number.isFinite(node.entry.retries)
      ? node.entry.retries
      : null;
  const retries =
    alreadyRetrying && existingRetries !== null
      ? Math.max(1, Math.floor(existingRetries) + 1)
      : 3;
  return { op: "set_retry", nodeId: node.name, retries, retryOnFail: true };
}

export interface GeneratePatchOpsInput {
  workflow: unknown;
  diagnosis?: PatchDiagnosisView | null;
  affectedNodes?: readonly string[];
  payload?: unknown;
  execution?: unknown;
  timeline?: readonly TimelineNode[] | null;
}

function diagnosisClass(diagnosis: PatchDiagnosisView | null | undefined): string {
  return (
    diagnosis?.failureClass ??
    diagnosis?.failure_class ??
    ""
  ).toLowerCase();
}

function pickTarget(
  workflow: unknown,
  affectedNodes: readonly string[],
): WorkflowNodeInfo | null {
  for (const nodeName of affectedNodes) {
    const node = findWorkflowNode(workflow, nodeName);
    if (node !== null) return node;
  }
  return null;
}

/**
 * Deterministic minimal ops for one existing affected node: observed field
 * rewrites for 422/schema failures, expression repairs or optional-chain
 * guards for expression/property failures, otherwise a low-risk retry op.
 * Returns `[]` when no affected node exists or a refusal class applies.
 */
export function generatePatchOps(input: GeneratePatchOpsInput): PatchOp[] {
  const workflow = input.workflow;
  const affectedNodes = input.affectedNodes ?? [];
  const target = pickTarget(workflow, affectedNodes);
  if (target === null) return [];
  const failureClass = diagnosisClass(input.diagnosis);
  if (
    /credential|auth|permission|data[\s_-]*table|destructive|rewir|(?:^|[^0-9])40[13](?:[^0-9]|$)/.test(
      failureClass,
    )
  ) {
    return [];
  }
  if (isTriggerNode(target)) return [];

  if (/field_mapping|field[\s_-]*map|schema|node_set/.test(failureClass)) {
    const mappingOps = deriveExpressionFixOps(target, workflow, input.execution, false);
    if (mappingOps.length > 0) return mappingOps;
  }
  if (/expression|property/.test(failureClass)) {
    const expressionOps = deriveExpressionFixOps(target, workflow, input.execution, true);
    if (expressionOps.length > 0) return expressionOps;
  }
  return [retryOpFor(target)];
}
