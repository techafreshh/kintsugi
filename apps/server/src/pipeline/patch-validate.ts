/**
 * Patch plan validation (issue #96): exact-diff checks over core
 * `diffWorkflows`, allowlisted op application on a clone, affected-node scope,
 * and risk classification. Pure validation domain (no I/O).
 */
import {
  PatchValidationError,
  applyPatchOps,
  diffWorkflows,
  type WorkflowDiff,
  type WorkflowDiffEntry,
} from "@kintsugi/core";
import { findWorkflowNode, isLogicNode, parseNodePath } from "./patch-generate.js";
import {
  isRecord,
  planOpsFrom,
  stringArray,
  validateAllowlistedOps,
  type PatchDiagnosisView,
  type PatchRiskLevel,
} from "./patch-rules.js";

export interface ExactDiffValidation {
  valid: boolean;
  reason: string | null;
  error: string | null;
  diff: WorkflowDiff;
  changedNodes: string[];
  changedLineCount: number;
}

export interface ValidateExactDiffOptions {
  ops?: unknown;
  affectedNodes?: readonly string[];
}

function normalizeDiffOptions(
  third: unknown,
  fourth: unknown,
): ValidateExactDiffOptions {
  if (Array.isArray(third)) {
    return {
      ops: third,
      affectedNodes: Array.isArray(fourth) ? stringArray(fourth) : undefined,
    };
  }
  if (isRecord(third) && (Object.hasOwn(third, "ops") || Object.hasOwn(third, "affectedNodes"))) {
    return {
      ops: third.ops,
      affectedNodes: Array.isArray(third.affectedNodes)
        ? stringArray(third.affectedNodes)
        : undefined,
    };
  }
  return { ops: third, affectedNodes: undefined };
}

function canonicalPathForOp(workflow: unknown, op: Record<string, unknown>): string | null {
  if (op.op !== "set_parameter" && op.op !== "set_expression") return null;
  if (typeof op.path !== "string") return null;
  const parsed = parseNodePath(workflow, op.path);
  if (parsed !== null && parsed.rest !== "") {
    return `nodes.${parsed.node.name}.${parsed.rest}`;
  }
  return op.path;
}

function opExplainsEntry(
  workflow: unknown,
  op: Record<string, unknown>,
  entry: WorkflowDiffEntry,
): boolean {
  if (op.op === "set_parameter" || op.op === "set_expression") {
    if (typeof op.path !== "string") return false;
    const canonical = canonicalPathForOp(workflow, op) ?? op.path;
    return [op.path, canonical].some(
      (path) =>
        entry.leafPath === path ||
        entry.leafPath.startsWith(`${path}.`) ||
        path.startsWith(`${entry.leafPath}.`),
    );
  }
  if (op.op === "set_retry") {
    if (typeof op.nodeId !== "string") return false;
    const node = findWorkflowNode(workflow, op.nodeId);
    const name = node?.name ?? op.nodeId;
    return [
      `nodes.${name}.retryOnFail`,
      `nodes.${name}.retries`,
      `nodes.${name}.maxTries`,
    ].includes(entry.leafPath);
  }
  if (op.op === "set_on_error") {
    if (typeof op.nodeId !== "string") return false;
    const node = findWorkflowNode(workflow, op.nodeId);
    const name = node?.name ?? op.nodeId;
    return entry.leafPath === `nodes.${name}.onError`;
  }
  return false;
}

/**
 * Exact-diff authority: rejects added/removed nodes, top-level changes,
 * empty diffs, unexplained leaves, out-of-scope changed nodes, and diffs
 * touching multiple nodes without an affected-node scope.
 */
export function validateExactDiff(
  before: unknown,
  after: unknown,
  optionsOrOps?: unknown,
  maybeAffectedNodes?: readonly string[],
): ExactDiffValidation {
  const options = normalizeDiffOptions(optionsOrOps, maybeAffectedNodes);
  const diff = diffWorkflows(before, after);
  const changedNodes = [
    ...new Set(diff.changed.map((entry) => entry.name).filter((name) => name !== "")),
  ];
  const invalid = (reason: string, error: string): ExactDiffValidation => ({
    valid: false,
    reason,
    error,
    diff,
    changedNodes,
    changedLineCount: diff.changedLineCount,
  });
  if (diff.added.length > 0 || diff.removed.length > 0) {
    return invalid(
      "node_set_changed",
      "exact-diff invalid: nodes were added or removed",
    );
  }
  if (diff.changed.some((entry) => entry.name === "" || !entry.leafPath.startsWith("nodes."))) {
    return invalid(
      "top_level_change",
      "exact-diff invalid: workflow-level fields changed",
    );
  }
  if (diff.changed.length === 0) {
    return invalid("empty_diff", "exact-diff invalid: no changes were produced");
  }
  const affected = options.affectedNodes;
  if (affected !== undefined) {
    if (affected.length === 0) {
      return invalid("no_affected_nodes", "exact-diff invalid: no affected nodes");
    }
    const outOfScope = changedNodes.filter((name) => !affected.includes(name));
    if (outOfScope.length > 0) {
      return invalid(
        "out_of_scope_diff",
        `exact-diff invalid: unrelated node(s) changed: ${outOfScope.join(", ")}`,
      );
    }
  } else if (changedNodes.length > 1) {
    return invalid(
      "multiple_nodes_changed",
      `exact-diff invalid: multiple unrelated nodes changed: ${changedNodes.join(", ")}`,
    );
  }
  if (options.ops !== undefined) {
    if (!Array.isArray(options.ops)) {
      return invalid("invalid_ops", "exact-diff invalid: ops must be an array");
    }
    const ops = options.ops.filter(isRecord);
    for (const entry of diff.changed) {
      if (!ops.some((op) => opExplainsEntry(before, op, entry))) {
        return invalid(
          "unexplained_change",
          `exact-diff invalid: change ${entry.leafPath} is not explained by an op`,
        );
      }
    }
    for (const op of ops) {
      if (!diff.changed.some((entry) => opExplainsEntry(before, op, entry))) {
        return invalid(
          "unapplied_op",
          `exact-diff invalid: op ${String(op.op)} produced no exact change`,
        );
      }
    }
  }
  return {
    valid: true,
    reason: null,
    error: null,
    diff,
    changedNodes,
    changedLineCount: diff.changedLineCount,
  };
}

export interface ClassifyPatchRiskInput {
  ops?: unknown;
  workflow?: unknown;
  before?: unknown;
  diff?: WorkflowDiff | null;
  changedNodes?: readonly string[];
  refused?: boolean;
}

/** Risk labels: low for value/expression/retry/continue onError, medium for logic or large diffs, high for stop/refusal. */
export function classifyPatchRisk(input: ClassifyPatchRiskInput): PatchRiskLevel {
  if (input.refused === true) return "high";
  const ops = Array.isArray(input.ops) ? input.ops.filter(isRecord) : [];
  if (
    ops.some(
      (op) =>
        op.op === "set_on_error" &&
        typeof op.mode === "string" &&
        op.mode === "stopWorkflow",
    )
  ) {
    return "high";
  }
  const workflow = input.workflow ?? input.before;
  const changedNodes =
    input.changedNodes !== undefined
      ? [...input.changedNodes]
      : (input.diff?.changed ?? []).map((entry) => entry.name).filter((name) => name !== "");
  if (workflow !== undefined) {
    for (const name of new Set(changedNodes)) {
      const node = findWorkflowNode(workflow, name);
      if (node !== null && isLogicNode(node)) return "medium";
    }
  }
  const lineCount = input.diff?.changedLineCount ?? 0;
  if (lineCount >= 5) return "medium";
  return "low";
}

export interface PatchValidationInput {
  workflow: unknown;
  ops?: unknown;
  affectedNodes?: readonly string[];
  diagnosis?: PatchDiagnosisView | null;
  plan?: unknown;
}

export interface PatchValidationSuccess {
  valid: true;
  status: "valid";
  ops: Array<Record<string, unknown>>;
  patchedWorkflow: Record<string, unknown>;
  diff: WorkflowDiff;
  changedNodes: string[];
  changedLineCount: number;
  riskLevel: PatchRiskLevel;
  risk: PatchRiskLevel;
  risk_level: PatchRiskLevel;
}

export interface PatchValidationFailure {
  valid: false;
  status: "invalid";
  reason: string;
  error: string;
  diff: WorkflowDiff | null;
  changedNodes: string[];
  changedLineCount: number;
}

export type PatchValidationResult =
  | PatchValidationSuccess
  | PatchValidationFailure;

function normalizeValidationInput(
  inputOrWorkflow: unknown,
  opsArg: unknown,
  affectedArg: unknown,
  diagnosisArg: unknown,
): PatchValidationInput {
  if (isRecord(inputOrWorkflow) && Object.hasOwn(inputOrWorkflow, "workflow")) {
    return inputOrWorkflow as unknown as PatchValidationInput;
  }
  return {
    workflow: inputOrWorkflow,
    ops: opsArg,
    affectedNodes: Array.isArray(affectedArg) ? stringArray(affectedArg) : undefined,
    diagnosis: (diagnosisArg as PatchDiagnosisView | null | undefined) ?? null,
  };
}

/** Validates allowlist/schema, scope, code application, exact diff, and risk. */
export function validatePatchPlan(
  inputOrWorkflow: PatchValidationInput | unknown,
  opsArg?: unknown,
  affectedArg?: readonly string[],
  diagnosisArg?: PatchDiagnosisView | null,
): PatchValidationResult {
  const input = normalizeValidationInput(
    inputOrWorkflow,
    opsArg,
    affectedArg,
    diagnosisArg,
  );
  const failure = (reason: string, error: string): PatchValidationFailure => ({
    valid: false,
    status: "invalid",
    reason,
    error,
    diff: null,
    changedNodes: [],
    changedLineCount: 0,
  });
  if (!isRecord(input.workflow)) {
    return failure("invalid_workflow", "workflow must be an object");
  }
  const ops = planOpsFrom(input.ops, input.plan);
  const allowlist = validateAllowlistedOps(ops);
  if (!allowlist.ok) return failure(allowlist.reason, allowlist.error);
  const affected = stringArray(input.affectedNodes);
  for (const op of allowlist.ops) {
    const isPathOp = op.op === "set_parameter" || op.op === "set_expression";
    const parsed =
      isPathOp && typeof op.path === "string"
        ? parseNodePath(input.workflow, op.path)
        : null;
    const target =
      isPathOp
        ? parsed?.node ?? null
        : typeof op.nodeId === "string"
          ? findWorkflowNode(input.workflow, op.nodeId)
          : null;
    if (isPathOp && (parsed === null || parsed.rest === "")) {
      return failure(
        "unknown_path",
        `unknown path: ${typeof op.path === "string" ? op.path : "(missing)"}`,
      );
    }
    if (target === null) {
      return failure(
        "unknown_path",
        `unknown path: node "${String(op.nodeId ?? op.path ?? "")}" not found`,
      );
    }
    if (affected.length === 0) {
      return failure("no_affected_nodes", "no affected nodes available for scope validation");
    }
    if (!affected.includes(target.name)) {
      return failure(
        "out_of_scope",
        `node "${target.name}" is outside the affected-node scope`,
      );
    }
  }
  let patchedWorkflow: Record<string, unknown>;
  try {
    patchedWorkflow = applyPatchOps(input.workflow, allowlist.ops);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof PatchValidationError) {
      const reason = /rename/i.test(message)
        ? "rename_disallowed"
        : /unknown path/i.test(message)
          ? "unknown_path"
          : /duplicate/i.test(message)
            ? "duplicate_node"
            : "apply_error";
      return failure(reason, message);
    }
    return failure("apply_error", message);
  }
  const exact = validateExactDiff(input.workflow, patchedWorkflow, {
    ops: allowlist.ops,
    affectedNodes: affected,
  });
  if (!exact.valid) {
    return {
      valid: false,
      status: "invalid",
      reason: exact.reason ?? "exact_diff_mismatch",
      error: exact.error ?? "exact-diff validation failed",
      diff: exact.diff,
      changedNodes: exact.changedNodes,
      changedLineCount: exact.changedLineCount,
    };
  }
  const riskLevel = classifyPatchRisk({
    ops: allowlist.ops,
    workflow: input.workflow,
    diff: exact.diff,
    changedNodes: exact.changedNodes,
  });
  return {
    valid: true,
    status: "valid",
    ops: allowlist.ops,
    patchedWorkflow,
    diff: exact.diff,
    changedNodes: exact.changedNodes,
    changedLineCount: exact.changedLineCount,
    riskLevel,
    risk: riskLevel,
    risk_level: riskLevel,
  };
}
