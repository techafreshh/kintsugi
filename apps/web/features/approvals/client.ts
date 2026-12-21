/**
 * Same-origin approvals transport for the browser queue screen (issue #106).
 * No publish orchestration happens here: it only calls the issue #101 routes.
 */
import {
  approvalActionPath,
  canonicalActionStatus,
} from "@/features/approvals/actions";
import {
  apiMessageFrom,
  parseApprovalItem,
  parseApprovalsPayload,
} from "@/features/approvals/parse";
import type {
  ApprovalAction,
  ApprovalMutationErrorKind,
  ApprovalMutationResult,
  ApprovalQueueItem,
  FetchApprovalsResult,
} from "./types.js";

const APPROVALS_PATH = "/api/approvals";
const JSON_HEADERS = { accept: "application/json" };

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";

function authErrorMessage(status: number): string | null {
  if (status === 401) return "Your session expired. Sign in again to continue.";
  if (status === 403) {
    return "Only workspace owners can approve, reject, roll back, send back, or dismiss patches.";
  }
  return null;
}

/** GETs the tenant approvals list and maps HTTP/network/malformed outcomes. */
export async function fetchApprovals(
  fetchFn: typeof fetch = fetch,
): Promise<FetchApprovalsResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(APPROVALS_PATH, init);
  } catch {
    return { ok: false, error: "network", message: NETWORK_MESSAGE };
  }
  if (response.status === 401) {
    return {
      ok: false,
      error: "unauthorized",
      message: authErrorMessage(401) as string,
    };
  }
  if (response.status === 403) {
    return {
      ok: false,
      error: "forbidden",
      message: authErrorMessage(403) as string,
    };
  }
  if (response.status !== 200) {
    return {
      ok: false,
      error: "server",
      message: "The server could not return approvals right now. Try again.",
    };
  }
  const items = parseApprovalsPayload(await readJson(response));
  if (items === null) {
    return {
      ok: false,
      error: "malformed",
      message: "The server returned an unexpected approvals response. Try again.",
    };
  }
  return { ok: true, items };
}

function mutationFailure(
  error: ApprovalMutationErrorKind,
  message: string,
): ApprovalMutationResult {
  return { ok: false, error, message };
}

/** POSTs one approval action to `/api/patches/:id/<action>`. */
export async function performApprovalAction(
  patchId: string,
  action: ApprovalAction,
  fetchFn: typeof fetch = fetch,
): Promise<ApprovalMutationResult> {
  let response: Response;
  try {
    response = await fetchFn(approvalActionPath(action, patchId), {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: "{}",
    });
  } catch {
    return mutationFailure("network", NETWORK_MESSAGE);
  }

  if (response.status === 200) {
    const parsed: ApprovalQueueItem | null = parseApprovalItem(
      await readJson(response),
    );
    const status =
      parsed !== null && parsed.status !== "unknown"
        ? parsed.status
        : canonicalActionStatus(action);
    return { ok: true, item: parsed, status };
  }

  const body = await readJson(response);
  const apiMessage = apiMessageFrom(body);

  if (response.status === 401) {
    return mutationFailure("unauthorized", authErrorMessage(401) as string);
  }
  if (response.status === 403) {
    return mutationFailure("forbidden", authErrorMessage(403) as string);
  }
  if (response.status === 404) {
    return mutationFailure(
      "not_found",
      "This patch no longer exists. Refresh the queue and try again.",
    );
  }
  if (response.status === 409) {
    return mutationFailure(
      "conflict",
      apiMessage ??
        "The server rejected this action with a conflict. Resolve it and try again.",
    );
  }
  return mutationFailure(
    "server",
    apiMessage ??
      "The server could not complete this action right now. Try again.",
  );
}
