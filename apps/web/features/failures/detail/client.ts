/** Same-origin failure detail transport for the browser screen (no React imports). */
import { parseFailureDetail } from "@/features/failures/detail/parse";
import type { FailureDetail, FetchFailureDetailResult } from "./types.js";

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
