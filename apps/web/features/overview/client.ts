/**
 * Same-origin overview transport for the browser screen (issue #412): GETs
 * the server-computed dashboard aggregate, mapping auth/validation/server/
 * network/malformed failures distinctly. No aggregation happens here.
 */
import {
  apiMessageFrom,
  parseOverviewPayload,
} from "@/features/overview/parse";
import type {
  FetchOverviewResult,
  OverviewLoadErrorKind,
} from "./types.js";

export const OVERVIEW_API_PATH = "/api/overview";

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const UNAUTHORIZED_MESSAGE =
  "Your session expired. Sign in again to continue.";
const FORBIDDEN_MESSAGE =
  "You do not have permission to read this workspace overview.";
const INVALID_MESSAGE =
  "The selected instance filter is invalid. Choose another instance and try again.";
const MALFORMED_MESSAGE =
  "The server returned an unexpected overview response. Try again.";
const SERVER_MESSAGE =
  "The server could not build the overview right now. Try again.";

function failure(
  error: OverviewLoadErrorKind,
  message: string,
): { ok: false; error: OverviewLoadErrorKind; message: string } {
  return { ok: false, error, message };
}

/** Builds the overview API path, adding the selected instance when present. */
export function overviewApiPath(instanceId?: string | null): string {
  const trimmed = instanceId?.trim() ?? "";
  if (trimmed === "") return OVERVIEW_API_PATH;
  return `${OVERVIEW_API_PATH}?instance=${encodeURIComponent(trimmed)}`;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** GETs the tenant overview from `/api/overview`, optionally per instance. */
export async function fetchOverview(
  instanceId?: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<FetchOverviewResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(overviewApiPath(instanceId), init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }

  if (response.status === 401) {
    return failure("unauthorized", UNAUTHORIZED_MESSAGE);
  }
  if (response.status === 403) {
    return failure("forbidden", FORBIDDEN_MESSAGE);
  }
  if (response.status === 400) {
    return failure("invalid", INVALID_MESSAGE);
  }

  const body = await readJson(response);
  if (response.status !== 200) {
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  const overview = parseOverviewPayload(body);
  if (overview === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, overview };
}
