/** Presentation helpers for the failure detail screen (no React imports). */
import {
  statusBadgeVariant,
  type StatusBadgeVariant,
} from "@/features/failures/list/status";
import type {
  FailureDetailPatchOp,
  FailureDetailPatchValidation,
} from "./types.js";

/** Risk token shown next to the semantic badge; blank degrades to `unknown`. */
export function riskLabel(riskLevel: string | null): string {
  const text = riskLevel?.trim().toLowerCase() ?? "";
  return text === "" ? "unknown" : text;
}

export function riskBadgeVariant(riskLevel: string | null): StatusBadgeVariant {
  switch (riskLabel(riskLevel)) {
    case "low":
      return "success";
    case "medium":
      return "warning";
    case "high":
      return "error";
    default:
      return "outline";
  }
}

/** Replay outcome text stays lowercase to match the API contract tokens. */
export function outcomeLabel(outcome: string): string {
  const text = outcome.trim().toLowerCase();
  return text === "" ? "unknown" : text;
}

export function outcomeBadgeVariant(outcome: string): StatusBadgeVariant {
  switch (outcomeLabel(outcome)) {
    case "passed":
      return "success";
    case "failed":
    case "error":
      return "error";
    case "queued":
    case "pending":
    case "running":
      return "info";
    default:
      return "outline";
  }
}

export function assertionBadgeVariant(passed: boolean): StatusBadgeVariant {
  return passed ? "success" : "error";
}

export function assertionResultLabel(passed: boolean): string {
  return passed ? "passed" : "failed";
}

/** Count badge label for the replay card; singular only for exactly one. */
export function replayCountLabel(count: number): string {
  return `${count} ${count === 1 ? "replay" : "replays"}`;
}

/** Only terminal replay outcomes have evaluated assertion results. */
export function isTerminalReplayOutcome(outcome: string): boolean {
  const label = outcomeLabel(outcome);
  return label === "passed" || label === "failed" || label === "error";
}

/** Terminal replays store `status === outcome`; suppress the duplicate badge. */
export function showReplayStatusBadge(
  status: string,
  outcome: string,
): boolean {
  return outcomeLabel(status) !== outcomeLabel(outcome);
}

/** Timeline node states map onto the shared semantic status palette. */
export function timelineStatusBadgeVariant(status: string): StatusBadgeVariant {
  const key = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["success", "succeeded", "ok", "completed", "passed"].includes(key)) {
    return "success";
  }
  if (["error", "failed", "failure", "crashed"].includes(key)) return "error";
  if (["running", "in_progress", "waiting", "new", "not_run"].includes(key)) {
    return "info";
  }
  if (["canceled", "cancelled", "skipped"].includes(key)) return "secondary";
  return statusBadgeVariant(status);
}

/** Deterministic JSON-ish rendering for side-by-side diff cells. */
export function formatJsonValue(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

export function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return "—";
  if (durationMs < 1000) return `${durationMs} ms`;
  return `${(durationMs / 1000).toFixed(2)} s`;
}

export function formatConfidence(confidence: number | null): string {
  if (confidence === null) return "—";
  if (confidence >= 0 && confidence <= 1) {
    return `${Math.round(confidence * 100)}%`;
  }
  return String(confidence);
}

export function formatPatchOpTarget(op: FailureDetailPatchOp): string {
  if (op.nodeId !== null && op.nodeId !== "") return op.nodeId;
  if (op.path !== null && op.path !== "") return op.path;
  return "—";
}

export function formatPatchOpDetail(op: FailureDetailPatchOp): string {
  switch (op.op) {
    case "set_parameter":
      return `value: ${formatJsonValue(op.value)}`;
    case "set_expression":
      return `expression: ${formatJsonValue(op.value)}`;
    case "set_retry":
      return `retries: ${op.retries === null ? "—" : String(op.retries)}, retryOnFail: ${
        op.retryOnFail === null ? "—" : String(op.retryOnFail)
      }`;
    case "set_on_error":
      return `mode: ${op.mode ?? "—"}`;
    default:
      return op.value === undefined ? "—" : formatJsonValue(op.value);
  }
}

const VALIDATION_CHECK_LABELS: Record<string, string> = {
  allowlisted_ops: "Allowlisted ops",
  affected_node_scope: "Affected-node scope",
  path_resolution: "Path resolution",
  exact_diff: "Exact diff",
};

export function validationStatusLabel(valid: boolean): string {
  return valid ? "Valid" : "Invalid";
}

export function validationBadgeVariant(valid: boolean): StatusBadgeVariant {
  return valid ? "success" : "error";
}

export function validationCheckLabel(name: string): string {
  const key = name.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const known = VALIDATION_CHECK_LABELS[key];
  if (known !== undefined) return known;
  const text = name.trim().replace(/_/g, " ");
  return text === "" ? "Check" : text;
}

/** Tabular check-pass summary, e.g. `4/4 checks passed`. */
export function validationChecksSummary(
  validation: FailureDetailPatchValidation,
): string {
  const total = validation.checks.length;
  const passed = validation.checks.filter((check) => check.passed).length;
  return `${passed}/${total} checks passed`;
}
