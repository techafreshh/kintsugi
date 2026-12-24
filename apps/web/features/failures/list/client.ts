/** Same-origin failures transport for the browser list screen (no React imports). */
import type { FailureListItem, FetchFailuresResult } from "./types.js";

const FAILURES_PATH = "/api/failures";
const JSON_HEADERS = { accept: "application/json" };

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function firstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = optionalString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function parseFailureListItem(value: unknown): FailureListItem | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = optionalString(record.id);
  if (id === null) return null;
  const status =
    optionalString(record.status)?.trim() ?? "unknown";
  const priorFailureId = firstString(record, [
    "prior_failure_id",
    "priorFailureId",
    "linked_failure_id",
    "linkedFailureId",
    "recurrence_of",
    "recurrenceOf",
    "previous_failure_id",
    "previousFailureId",
  ]);
  const rollbackFlag = record.rollback_proposed ?? record.rollbackProposed;
  const proposal = record.rollback_proposal ?? record.rollbackProposal;
  const rollbackPatchId = firstString(record, [
    "rollback_patch_id",
    "rollbackPatchId",
    "rollback_target_patch_id",
    "rollbackTargetPatchId",
  ]);
  const rollbackProposed =
    rollbackFlag === true ||
    (typeof rollbackFlag === "string" &&
      rollbackFlag.trim().toLowerCase() === "true") ||
    (typeof proposal === "object" && proposal !== null) ||
    rollbackPatchId !== null;
  const item: FailureListItem = {
    id: id.trim(),
    status,
    instanceId: firstString(record, ["instance_id", "instanceId"]),
    instanceLabel: firstString(record, [
      "instance_label",
      "instanceLabel",
      "instance_name",
      "instanceName",
    ]),
    workflowId: firstString(record, ["workflow_id", "workflowId"]),
    executionId: firstString(record, ["execution_id", "executionId"]),
    errorMessage: firstString(record, ["error_message", "errorMessage"]),
    createdAt: firstString(record, ["created_at", "createdAt"]),
    updatedAt: firstString(record, ["updated_at", "updatedAt"]),
  };
  if (priorFailureId !== null) item.priorFailureId = priorFailureId;
  if (rollbackProposed) item.rollbackProposed = true;
  return item;
}

function parseFailuresPayload(value: unknown): FailureListItem[] | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.failures)) return null;
  const failures: FailureListItem[] = [];
  for (const entry of record.failures) {
    const parsed = parseFailureListItem(entry);
    if (parsed !== null) failures.push(parsed);
  }
  return failures;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** GETs the tenant failure list and maps HTTP/network/malformed outcomes. */
export async function fetchFailures(
  fetchFn: typeof fetch = fetch,
): Promise<FetchFailuresResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(FAILURES_PATH, init);
  } catch {
    return {
      ok: false,
      error: "network",
      message: "Could not reach the server. Check your connection and try again.",
    };
  }

  if (response.status !== 200) {
    return {
      ok: false,
      error: "server",
      message: "The server could not return failures right now. Try again.",
    };
  }

  const failures = parseFailuresPayload(await readJson(response));
  if (failures === null) {
    return {
      ok: false,
      error: "malformed",
      message: "The server returned an unexpected failures response. Try again.",
    };
  }
  return { ok: true, failures };
}
