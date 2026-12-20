/**
 * Same-origin demo transport (issue #109): GET-only reads of `/api/demo` and
 * `/api/demo/failures/:id`. There are no mutation calls in this feature.
 */
import {
  parseDemoDetailPayload,
  parseDemoOverviewPayload,
} from "@/features/demo/parse";
import type {
  FetchDemoDetailResult,
  FetchDemoOverviewResult,
} from "./types.js";

export const DEMO_API_PATH = "/api/demo";

export function demoDetailApiPath(id: string): string {
  return `${DEMO_API_PATH}/failures/${encodeURIComponent(id)}`;
}

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const SERVER_MESSAGE =
  "The server could not return the demo workspace right now. Try again.";
const DETAIL_SERVER_MESSAGE =
  "The server could not return this demo failure right now. Try again.";
const OVERVIEW_MALFORMED_MESSAGE =
  "The server returned an unexpected demo response. Try again.";
const DETAIL_MALFORMED_MESSAGE =
  "The server returned an unexpected demo failure response. Try again.";

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function getDemoJson(
  path: string,
  fetchFn: typeof fetch,
): Promise<Response | { ok: false; error: "network"; message: string }> {
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    return await fetchFn(path, init);
  } catch {
    return { ok: false, error: "network", message: NETWORK_MESSAGE };
  }
}

/** GETs the public demo overview (tenant summary + failure list). */
export async function fetchDemoOverview(
  fetchFn: typeof fetch = fetch,
): Promise<FetchDemoOverviewResult> {
  const response = await getDemoJson(DEMO_API_PATH, fetchFn);
  if (!(response instanceof Response)) return response;
  if (response.status === 404) return { ok: false, error: "not_found" };
  if (response.status !== 200) {
    return { ok: false, error: "server", message: SERVER_MESSAGE };
  }
  const overview = parseDemoOverviewPayload(await readJson(response));
  if (overview === null) {
    return { ok: false, error: "malformed", message: OVERVIEW_MALFORMED_MESSAGE };
  }
  return { ok: true, overview };
}

/** GETs one public demo failure detail preview by id. */
export async function fetchDemoDetail(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<FetchDemoDetailResult> {
  const response = await getDemoJson(demoDetailApiPath(id), fetchFn);
  if (!(response instanceof Response)) return response;
  if (response.status === 404) return { ok: false, error: "not_found" };
  if (response.status !== 200) {
    return { ok: false, error: "server", message: DETAIL_SERVER_MESSAGE };
  }
  const detail = parseDemoDetailPayload(await readJson(response));
  if (detail === null) {
    return { ok: false, error: "malformed", message: DETAIL_MALFORMED_MESSAGE };
  }
  return { ok: true, detail };
}
