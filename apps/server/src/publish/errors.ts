/**
 * Publish error classification (issue #101): extracts HTTP status, n8n
 * message/detail, and conflict reason from N8nHttpError or fake client
 * errors, and builds first-class human-readable conflict messages.
 */
import type {
  PublishClient,
  PublishConflictOutcome,
  PublishOperation,
  PublishUpstreamOutcome,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function statusNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string" && /^\d{3}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

export function publishErrorStatus(error: unknown): number | null {
  if (!isRecord(error)) return null;
  for (const key of [
    "status",
    "statusCode",
    "status_code",
    "httpStatus",
    "http_status",
  ]) {
    const status = statusNumber(error[key]);
    if (status !== null) return status;
  }
  for (const nestedKey of ["response", "body", "data"]) {
    const nested = error[nestedKey];
    if (isRecord(nested)) {
      const status = statusNumber(
        nested.status ?? nested.statusCode ?? nested.status_code,
      );
      if (status !== null) return status;
    }
  }
  if (error.cause !== undefined) {
    const nested = publishErrorStatus(error.cause);
    if (nested !== null) return nested;
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error.message === "string"
        ? error.message
        : "";
  const match = message.match(/(?:HTTP|\bstatus(?:Code)?[\s:=]+)\s*(\d{3})/i);
  return match === null ? null : Number(match[1]);
}

function nestedString(error: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const direct = nonEmpty(error[key]);
    if (direct !== null) return direct;
  }
  for (const nestedKey of ["body", "responseBody", "response_body", "data", "response"]) {
    const nested = error[nestedKey];
    if (!isRecord(nested)) continue;
    for (const key of keys) {
      const value = nonEmpty(nested[key]);
      if (value !== null) return value;
    }
    if (isRecord(nested.body)) {
      for (const key of keys) {
        const value = nonEmpty(nested.body[key]);
        if (value !== null) return value;
      }
    }
  }
  if (isRecord(error.cause)) return nestedString(error.cause, keys);
  return null;
}

export function publishErrorReason(error: unknown): string | null {
  if (!isRecord(error)) return null;
  const reason = nestedString(error, ["reason", "errorReason", "error_reason", "code"]);
  return reason;
}

export function publishErrorDetail(error: unknown): string | null {
  if (!isRecord(error)) {
    return typeof error === "string" && error.trim() !== "" ? error.trim() : null;
  }
  const detail = nestedString(error, [
    "detail",
    "message",
    "errorMessage",
    "error_message",
    "error",
  ]);
  if (detail !== null) return detail;
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message.trim();
  }
  return null;
}

export function buildConflictMessage(
  error: unknown,
  operation: PublishOperation,
  fallback?: string,
): { message: string; detail: string | null; reason: string | null } {
  const detail = publishErrorDetail(error);
  const reason = publishErrorReason(error);
  const base =
    detail ??
    fallback ??
    (error instanceof Error && error.message.trim() !== ""
      ? error.message.trim()
      : `n8n ${operation} conflict`);
  let message = base;
  if (reason !== null && !base.toLowerCase().includes(reason.toLowerCase())) {
    message = `${base} (reason: ${reason})`;
  }
  if (!message.toLowerCase().includes("conflict") && reason === null) {
    message = `n8n ${operation} conflict: ${message}`;
  }
  return { message, detail, reason };
}

export function toPublishConflict(
  error: unknown,
  operation: PublishOperation,
): PublishConflictOutcome {
  const built = buildConflictMessage(error, operation);
  return {
    status: "conflict",
    httpStatus: 409,
    operation,
    message: built.message,
    reason: built.reason,
    detail: built.detail,
    n8nStatus: publishErrorStatus(error),
  };
}

export function toPublishUpstreamError(
  error: unknown,
  operation: PublishOperation,
): PublishUpstreamOutcome {
  const detail = publishErrorDetail(error);
  const reason = publishErrorReason(error);
  const message =
    detail ??
    (error instanceof Error && error.message.trim() !== ""
      ? error.message.trim()
      : `n8n ${operation} failed`);
  return {
    status: "upstream_error",
    httpStatus: publishErrorStatus(error),
    operation,
    message,
    reason,
    detail,
  };
}

export function isVersionNotFoundError(error: unknown): boolean {
  const status = publishErrorStatus(error);
  if (status !== null && ![400, 404, 409, 422].includes(status)) return false;
  const detail = (publishErrorDetail(error) ?? "").toLowerCase();
  const reason = (publishErrorReason(error) ?? "").toLowerCase();
  const combined = `${detail} ${reason}`;
  if (
    reason.includes("version_not_found") ||
    reason.includes("versionnotfound") ||
    reason.includes("unknown_version") ||
    reason.includes("invalid_version")
  ) {
    return true;
  }
  const mentionsVersion = combined.includes("version");
  const mentionsMissing =
    combined.includes("not found") ||
    combined.includes("not_found") ||
    combined.includes("does not exist") ||
    combined.includes("unknown") ||
    combined.includes("invalid") ||
    combined.includes("missing");
  return mentionsVersion && mentionsMissing;
}

export function publicationStatusConflict(
  statusValue: string,
  statusRecord: UnknownRecord,
): PublishConflictOutcome {
  const errorMessage = nonEmpty(statusRecord.errorMessage);
  const triggerErrors = Array.isArray(statusRecord.triggers)
    ? statusRecord.triggers
        .filter((trigger): trigger is UnknownRecord => isRecord(trigger))
        .map((trigger) => {
          const nodeId = nonEmpty(trigger.nodeId) ?? "trigger";
          const reason = nonEmpty(trigger.errorMessage);
          return reason === null ? nodeId : `${nodeId}: ${reason}`;
        })
    : [];
  const parts = [`n8n publication ${statusValue}`];
  if (errorMessage !== null) parts.push(errorMessage);
  if (triggerErrors.length > 0) parts.push(triggerErrors.join("; "));
  return {
    status: "conflict",
    httpStatus: 409,
    operation: "publication_status",
    message: parts.join(": "),
    reason: `publication_${statusValue}`,
    detail: errorMessage ?? (triggerErrors.length > 0 ? triggerErrors.join("; ") : null),
    n8nStatus: 409,
  };
}

export function isConflictStatus(error: unknown): boolean {
  const status = publishErrorStatus(error);
  if (status === 409) return true;
  const reason = publishErrorReason(error);
  if (reason === null) return false;
  return /review|conflict|changes_requested|approval/i.test(reason);
}

export function asPublishClient(value: unknown): PublishClient | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.getWorkflow !== "function" ||
    typeof value.updateWorkflow !== "function" ||
    typeof value.publishWorkflow !== "function"
  ) {
    return null;
  }
  return value as unknown as PublishClient;
}
