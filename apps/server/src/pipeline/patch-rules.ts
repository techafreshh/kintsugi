/**
 * Patch planning rules (issue #96): allowlist/schema checks, explicit
 * no-patch refusal classes, affected-node derivation, and minimal diagnosis
 * synthesis when no diagnosis row exists. Pure domain rules.
 */
import { ON_ERROR_MODES } from "@kintsugi/core";
import {
  findWorkflowNode,
  isDataTableNode,
  isDestructiveExternalNode,
  isTriggerNode,
  resolveOpTargetNode,
  type PatchDiagnosisView,
} from "./patch-generate.js";
import type { TimelineNode } from "./timeline.js";

export type { PatchDiagnosisView } from "./patch-generate.js";

export const ALLOWED_PATCH_OPS = [
  "set_parameter",
  "set_expression",
  "set_retry",
  "set_on_error",
] as const;

export type AllowedPatchOpName = (typeof ALLOWED_PATCH_OPS)[number];

export type PatchRefusalReason =
  | "credentials"
  | "data_table"
  | "trigger_node"
  | "destructive_external"
  | "workflow_rewiring";

export type PatchRiskLevel = "low" | "medium" | "high";

export function isAllowedPatchOp(op: unknown): op is AllowedPatchOpName {
  return (
    typeof op === "string" &&
    (ALLOWED_PATCH_OPS as readonly string[]).includes(op)
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const CREDENTIAL_TEXT_PATTERN =
  /credential|authenticat|authoriz|unauthori|forbidden|permission|oauth|authn|authz|(?:^|[^a-z])auth(?:[^a-z]|$)|api[\s_-]*key|(?:^|[^a-z])secret(?:[^a-z]|$)|(?:^|[^0-9])40[13](?:[^0-9]|$)/i;

const WORKFLOW_REWIRING_TEXT_PATTERN = /rewir|workflow[\s_-]*wide/i;

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    const text = nonEmptyString(entry);
    if (text !== null && !result.includes(text)) result.push(text);
  }
  return result;
}

export type AllowlistValidation =
  | { ok: true; ops: Array<Record<string, unknown>> }
  | { ok: false; reason: string; error: string };

/** Schema check restricted to the four v2 allowlisted patch ops. */
export function validateAllowlistedOps(ops: unknown): AllowlistValidation {
  if (!Array.isArray(ops)) {
    return { ok: false, reason: "invalid_ops", error: "ops must be an array" };
  }
  if (ops.length === 0) {
    return { ok: false, reason: "empty_patch", error: "ops must not be empty" };
  }
  const validated: Array<Record<string, unknown>> = [];
  for (let index = 0; index < ops.length; index += 1) {
    const raw = ops[index];
    if (!isRecord(raw) || typeof raw.op !== "string") {
      return {
        ok: false,
        reason: "invalid_op",
        error: `invalid op at index ${index}`,
      };
    }
    if (!isAllowedPatchOp(raw.op)) {
      return {
        ok: false,
        reason: "op_not_allowlisted",
        error: `op "${raw.op}" is not allowlisted at index ${index}`,
      };
    }
    const schemaError = opSchemaError(raw);
    if (schemaError !== null) {
      return { ok: false, reason: "invalid_schema", error: schemaError };
    }
    validated.push(raw);
  }
  return { ok: true, ops: validated };
}

function opSchemaError(op: Record<string, unknown>): string | null {
  const name = op.op;
  if (name === "set_parameter" || name === "set_expression") {
    if (typeof op.path !== "string" || op.path === "") {
      return `${String(name)} requires a non-empty string path`;
    }
    if (name === "set_parameter" && !Object.hasOwn(op, "value")) {
      return "set_parameter requires value";
    }
    if (
      name === "set_expression" &&
      !Object.hasOwn(op, "value") &&
      !Object.hasOwn(op, "expression")
    ) {
      return "set_expression requires value or expression";
    }
    return null;
  }
  if (name === "set_retry") {
    if (typeof op.nodeId !== "string" || op.nodeId === "") {
      return "set_retry requires a non-empty nodeId";
    }
    if (
      typeof op.retries !== "number" ||
      !Number.isInteger(op.retries) ||
      op.retries < 0
    ) {
      return "set_retry retries must be a non-negative integer";
    }
    if (typeof op.retryOnFail !== "boolean") {
      return "set_retry retryOnFail must be a boolean";
    }
    return null;
  }
  if (name === "set_on_error") {
    if (typeof op.nodeId !== "string" || op.nodeId === "") {
      return "set_on_error requires a non-empty nodeId";
    }
    if (
      typeof op.mode !== "string" ||
      !(ON_ERROR_MODES as readonly string[]).includes(op.mode)
    ) {
      return `set_on_error mode must be one of ${ON_ERROR_MODES.join(", ")}`;
    }
    return null;
  }
  return `unsupported op "${String(name)}"`;
}

export function planOpsFrom(ops: unknown, plan: unknown): unknown {
  if (ops !== undefined) return ops;
  if (Array.isArray(plan)) return plan;
  if (isRecord(plan)) return plan.ops;
  return plan;
}

function diagnosisTextField(diagnosis: PatchDiagnosisView | null | undefined): string {
  if (diagnosis === null || diagnosis === undefined) return "";
  const parts: string[] = [];
  parts.push(diagnosis.failureClass ?? "");
  parts.push(diagnosis.failure_class ?? "");
  parts.push(diagnosis.rootCause ?? "");
  parts.push(diagnosis.root_cause ?? "");
  parts.push(diagnosis.summary ?? "");
  parts.push(diagnosis.recommendedFix ?? "");
  parts.push(diagnosis.recommended_fix ?? "");
  parts.push(...(diagnosis.ruleHits ?? []));
  parts.push(...(diagnosis.rule_hits ?? []));
  const evidence = diagnosis.evidence ?? diagnosis.evidencePointers ?? [];
  for (const pointer of evidence) {
    parts.push(pointer.kind, pointer.path, pointer.quote);
  }
  return parts.join(" ");
}

function opsTouchCredentials(ops: unknown[]): boolean {
  for (const op of ops) {
    if (!isRecord(op)) continue;
    const path = typeof op.path === "string" ? op.path.toLowerCase() : "";
    const segments = path.split(".");
    if (
      segments.some((segment) =>
        ["credentials", "credential", "apikey", "api_key", "password", "secret"].includes(
          segment,
        ),
      )
    ) {
      return true;
    }
  }
  return false;
}

export interface PatchRefusalInput {
  diagnosis?: PatchDiagnosisView | null;
  failureClass?: string | null;
  rootCause?: string | null;
  summary?: string | null;
  recommendedFix?: string | null;
  failure?: unknown;
  payload?: unknown;
  workflow?: unknown;
  affectedNodes?: readonly string[];
  ops?: unknown;
  plan?: unknown;
}

function hasWorkflowRewiringFlag(plan: unknown): boolean {
  if (!isRecord(plan)) return false;
  for (const key of ["rewire", "rewiring", "workflowWide", "workflow_wide", "fullWorkflow"]) {
    if (plan[key] === true) return true;
  }
  if (typeof plan.scope === "string" && /workflow|global|all/i.test(plan.scope)) {
    return true;
  }
  return false;
}

function opsRewireWorkflow(ops: unknown): boolean {
  if (!Array.isArray(ops)) return false;
  for (const op of ops) {
    if (!isRecord(op)) continue;
    const name = typeof op.op === "string" ? op.op : "";
    if (
      ["add_node", "remove_node", "rewire", "set_connections", "connect_nodes", "disconnect_nodes"].includes(
        name,
      ) ||
      /rewir|connection|workflow/i.test(name)
    ) {
      return true;
    }
    if (name === "set_parameter" || name === "set_expression") {
      const path = typeof op.path === "string" ? op.path : "";
      if (path === "nodes" || path.startsWith("connections") || path.includes(".connections")) {
        return true;
      }
      if (!path.startsWith("nodes.")) return true;
    }
    if (op.connections !== undefined || op.rewire === true) return true;
  }
  return false;
}

/**
 * Evaluates explicit no-patch refusal classes in safety precedence:
 * credentials → data_table → trigger_node → destructive_external →
 * workflow_rewiring. Returns null when nothing refuses the plan.
 */
export function evaluatePatchRefusal(
  input: PatchRefusalInput,
): PatchRefusalReason | null {
  const workflow = input.workflow;
  const diagnosis = input.diagnosis ?? null;
  const diagnosticText = [
    diagnosisTextField(diagnosis),
    input.failureClass ?? "",
    input.rootCause ?? "",
    input.summary ?? "",
    input.recommendedFix ?? "",
  ].join(" ");
  const combined = `${diagnosticText} ${collectPayloadText(input.failure, input.payload)}`;
  const affected = input.affectedNodes ?? [];
  const rawOps = planOpsFrom(input.ops, input.plan);
  const opsArray = Array.isArray(rawOps) ? rawOps : [];

  const affectedNodes = affected.map((name) => {
    const resolved = findWorkflowNode(workflow, name);
    if (resolved !== null) return resolved;
    return { name, type: "", entry: {} };
  });
  const targetNodes = opsArray
    .map((op) => resolveOpTargetNode(workflow, op))
    .filter((node): node is NonNullable<typeof node> => node !== null);
  const touchedNodes = [...affectedNodes, ...targetNodes];

  if (CREDENTIAL_TEXT_PATTERN.test(combined) || opsTouchCredentials(opsArray)) {
    return "credentials";
  }
  if (
    /data[\s_-]*table|datatable/i.test(combined) ||
    touchedNodes.some(isDataTableNode) ||
    opsArray.some((op) => {
      const path = isRecord(op) && typeof op.path === "string" ? op.path : "";
      return /data[\s_-]*table|datatable/i.test(path);
    })
  ) {
    return "data_table";
  }
  if (touchedNodes.some(isTriggerNode)) return "trigger_node";
  if (
    /destructive|irreversible|data[\s_-]*loss|drop[\s_-]*table|truncate|purge/i.test(
      combined,
    ) ||
    touchedNodes.some(isDestructiveExternalNode)
  ) {
    return "destructive_external";
  }
  if (
    hasWorkflowRewiringFlag(input.plan) ||
    opsRewireWorkflow(opsArray) ||
    WORKFLOW_REWIRING_TEXT_PATTERN.test(combined)
  ) {
    return "workflow_rewiring";
  }
  return null;
}

function collectPayloadText(failure: unknown, payload: unknown): string {
  const parts: string[] = [];
  const scan = (value: unknown): void => {
    if (value === null || value === undefined) return;
    if (typeof value === "string") {
      parts.push(value);
      return;
    }
    if (isRecord(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (/workflow|nodes|password|secret|credential/i.test(key)) continue;
        scan(child);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, 50)) scan(entry);
    }
  };
  scan(failure);
  scan(payload);
  return parts.join(" ").slice(0, 8000);
}

export interface DeriveAffectedNodesInput {
  diagnosis?: PatchDiagnosisView | null;
  failure?: unknown;
  payload?: unknown;
  timeline?: readonly TimelineNode[] | null;
}

/** Derives the affected-node scope from diagnosis, evidence, timeline, and payload. */
export function deriveAffectedNodes(input: DeriveAffectedNodesInput): string[] {
  const result: string[] = [];
  const add = (value: unknown): void => {
    const text = nonEmptyString(value);
    if (text !== null && !result.includes(text)) result.push(text);
  };
  const diagnosis = input.diagnosis ?? null;
  for (const name of stringArray(
    diagnosis?.affectedNodes ?? diagnosis?.affected_nodes,
  )) {
    add(name);
  }
  const evidence = diagnosis?.evidence ?? diagnosis?.evidencePointers ?? [];
  for (const pointer of evidence) add(pointer.node);
  if (Array.isArray(input.timeline)) {
    for (const node of input.timeline) {
      if (node.status === "error" || node.status === "failed" || node.error_message !== null) {
        add(node.name);
      }
    }
  }
  const sources = [input.payload, input.failure];
  for (const source of sources) {
    if (!isRecord(source)) continue;
    for (const key of [
      "node",
      "nodeName",
      "node_name",
      "lastNodeExecuted",
      "last_node_executed",
      "lastNode",
      "last_node",
      "failingNode",
      "failing_node",
    ]) {
      const value = source[key];
      if (typeof value === "string") add(value);
      else if (isRecord(value) && typeof value.name === "string") add(value.name);
    }
  }
  return result;
}

function statusCodesIn(value: unknown, depth = 0, out: Set<number> = new Set()): Set<number> {
  if (depth > 6 || value === null || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 80)) statusCodesIn(entry, depth + 1, out);
    return out;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/status|code/i.test(key) && typeof child === "number" && child >= 100 && child <= 599) {
      out.add(child);
    } else if (typeof child === "string" && /status|code/i.test(key)) {
      const match = /^\s*(\d{3})\s*$/.exec(child);
      if (match) out.add(Number(match[1]));
    } else {
      statusCodesIn(child, depth + 1, out);
    }
  }
  return out;
}

/** Synthesizes a minimal diagnosis view when a failure has no persisted row. */
export function synthesizeDiagnosis(input: {
  diagnosis?: PatchDiagnosisView | null;
  payload?: unknown;
  errorMessage?: string | null;
}): PatchDiagnosisView {
  const existing = input.diagnosis ?? null;
  const existingClass =
    nonEmptyString(existing?.failureClass) ??
    nonEmptyString(existing?.failure_class);
  const payload = isRecord(input.payload) ? input.payload : {};
  const directClass = nonEmptyString(
    payload.failure_class ??
      payload.failureClass ??
      payload.error_class ??
      payload.errorClass,
  );
  const codes = statusCodesIn(payload);
  const text = [
    input.errorMessage ?? "",
    typeof payload.error === "string" ? payload.error : "",
    typeof payload.message === "string" ? payload.message : "",
    typeof payload.detail === "string" ? payload.detail : "",
    isRecord(payload.body)
      ? [payload.body.error, payload.body.message, payload.body.detail]
          .filter((entry): entry is string => typeof entry === "string")
          .join(" ")
      : "",
  ].join(" ");
  let inferred: string | null = null;
  if (codes.has(401) || codes.has(403) || CREDENTIAL_TEXT_PATTERN.test(text)) {
    inferred = "credential_or_permission";
  } else if (codes.has(422) || /unprocessable|field mapping|schema/i.test(text)) {
    inferred = "field_mapping_or_schema";
  } else if (codes.has(429) || /rate limit|too many requests/i.test(text)) {
    inferred = "rate_limit";
  } else if (/data[\s_-]*table/i.test(text)) {
    inferred = "data_table";
  } else if (/destructive/i.test(text)) {
    inferred = "destructive_external";
  } else if (/expression|property|undefined|null/i.test(text)) {
    inferred = "expression_error";
  } else if (/missing|required|empty/i.test(text)) {
    inferred = "missing_data";
  }
  const failureClass = existingClass ?? directClass ?? inferred;
  if (existing !== null && (existingClass !== null || failureClass === null)) {
    return {
      ...existing,
      failureClass,
      failure_class: failureClass,
    };
  }
  return {
    ...(existing ?? {}),
    failureClass,
    failure_class: failureClass,
    rootCause: existing?.rootCause ?? existing?.root_cause ?? (text.trim() || null),
    root_cause: existing?.root_cause ?? existing?.rootCause ?? (text.trim() || null),
    summary: existing?.summary ?? (text.trim() || null),
    affectedNodes: existing?.affectedNodes ?? existing?.affected_nodes ?? [],
    affected_nodes: existing?.affected_nodes ?? existing?.affectedNodes ?? [],
    evidence: existing?.evidence ?? existing?.evidencePointers ?? [],
    evidencePointers: existing?.evidencePointers ?? existing?.evidence ?? [],
  };
}
