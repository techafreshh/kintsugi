/** Same-origin failure detail transport for the browser screen (no React imports). */
import { parseFailureDetail } from "@/features/failures/detail/parse";
import type { FailureDetail, FetchFailureDetailResult } from "./types.js";
import { firstString, isRecord, trimmedString } from "@/features/failures/detail/parse-values";
import {
  DISMISS_MALFORMED_MESSAGE,
  DISMISS_NETWORK_MESSAGE,
  dismissErrorMessage,
} from "@/features/failures/detail/dismiss-actions";
import {
  REPLAY_MALFORMED_MESSAGE,
  REPLAY_NETWORK_MESSAGE,
  replayQueueErrorMessage,
  type ReplayQueueStrategy,
} from "@/features/failures/detail/replay-actions";

const JSON_HEADERS = { accept: "application/json" };

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** GETs one tenant failure detail and maps HTTP/network/malformed outcomes. */
export async function fetchFailureDetail(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<FetchFailureDetailResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(`/api/failures/${encodeURIComponent(id)}`, init);
  } catch {
    return {
      ok: false,
      error: "network",
      message: "Could not reach the server. Check your connection and try again.",
    };
  }
  if (response.status === 404) return { ok: false, error: "not_found" };
  if (response.status !== 200) {
    return {
      ok: false,
      error: "server",
      message: "The server could not return this failure right now. Try again.",
    };
  }
  const detail: FailureDetail | null = parseFailureDetail(await readJson(response));
  if (detail === null) {
    return {
      ok: false,
      error: "malformed",
      message: "The server returned an unexpected failure response. Try again.",
    };
  }
  return { ok: true, detail };
}

export type ReplayQueueError =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid"
  | "server"
  | "malformed";

export type QueueReplayResult =
  | { ok: true; replayId: string; runnerType: string | null }
  | { ok: false; error: ReplayQueueError; message: string };

export type DismissFailureError = ReplayQueueError;

export type DismissFailureResult =
  | { ok: true; detail: FailureDetail }
  | { ok: false; error: DismissFailureError; message: string };

function errorKindFor(status: number): ReplayQueueError {
  if (status === 400) return "invalid";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  return "server";
}

/** POSTs the idempotent failure dismiss route and parses the updated detail. */
export async function dismissFailure(
  failureId: string,
  fetchFn: typeof fetch = fetch,
): Promise<DismissFailureResult> {
  let response: Response;
  try {
    response = await fetchFn(
      `/api/failures/${encodeURIComponent(failureId)}/dismiss`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: JSON_HEADERS,
      },
    );
  } catch {
    return { ok: false, error: "network", message: DISMISS_NETWORK_MESSAGE };
  }
  const body = await readJson(response);
  if (response.status === 200) {
    const detail: FailureDetail | null = parseFailureDetail(body);
    if (detail === null) {
      return {
        ok: false,
        error: "malformed",
        message: DISMISS_MALFORMED_MESSAGE,
      };
    }
    return { ok: true, detail };
  }
  const record = isRecord(body) ? body : {};
  const code = trimmedString(record.error);
  return {
    ok: false,
    error: errorKindFor(response.status),
    message: dismissErrorMessage(response.status, code),
  };
}

/** POSTs one replay strategy for a patch and maps 202/error responses. */
export async function queueReplay(
  patchId: string,
  strategy: ReplayQueueStrategy,
  fetchFn: typeof fetch = fetch,
): Promise<QueueReplayResult> {
  let response: Response;
  try {
    response = await fetchFn(
      `/api/patches/${encodeURIComponent(patchId)}/replay`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: { ...JSON_HEADERS, "content-type": "application/json" },
        body: JSON.stringify({ strategy }),
      },
    );
  } catch {
    return { ok: false, error: "network", message: REPLAY_NETWORK_MESSAGE };
  }
  const body = await readJson(response);
  const record = isRecord(body) ? body : {};
  const code = trimmedString(record.error);
  if (response.status === 202) {
    const nested = isRecord(record.replay) ? record.replay : null;
    const replayId =
      (nested === null
        ? null
        : firstString(nested, ["id", "replay_id", "replayId"])) ??
      firstString(record, ["id", "replay_id", "replayId"]);
    if (replayId === null) {
      return { ok: false, error: "malformed", message: REPLAY_MALFORMED_MESSAGE };
    }
    const runnerType =
      (nested === null
        ? null
        : firstString(nested, ["runner_type", "runnerType", "strategy"])) ??
      firstString(record, ["runner_type", "runnerType", "strategy"]);
    return { ok: true, replayId, runnerType };
  }
  return {
    ok: false,
    error: errorKindFor(response.status),
    message: replayQueueErrorMessage(response.status, code),
  };
}
