/**
 * Same-origin snapshot transport for the public WorkflowBench v0 screen
 * (issue #117): GET-only read of the committed `/bench-v0.json` export with
 * distinct network, HTTP, and malformed error mapping.
 */
import { parseBenchReportPayload } from "@/features/bench/parse";
import type { FetchBenchReportResult } from "./types.js";

export const BENCH_SNAPSHOT_PATH = "/bench-v0.json";

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the benchmark snapshot. Check your connection and try again.";
const SERVER_MESSAGE =
  "The benchmark snapshot could not be loaded right now. Try again.";
const NOT_FOUND_MESSAGE =
  "No benchmark snapshot has been published yet. Run npm run bench and rebuild the web export.";
const MALFORMED_MESSAGE =
  "The benchmark snapshot is unreadable. Re-run npm run bench to regenerate it.";

/** GETs and normalizes the checked-in WorkflowBench snapshot. */
export async function fetchBenchReport(
  fetchFn: typeof fetch = fetch,
): Promise<FetchBenchReportResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(BENCH_SNAPSHOT_PATH, init);
  } catch {
    return { ok: false, error: "network", message: NETWORK_MESSAGE };
  }
  if (response.status === 404) {
    return { ok: false, error: "server", message: NOT_FOUND_MESSAGE };
  }
  if (response.status !== 200) {
    return { ok: false, error: "server", message: SERVER_MESSAGE };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const report = parseBenchReportPayload(body);
  if (report === null) {
    return { ok: false, error: "malformed", message: MALFORMED_MESSAGE };
  }
  return { ok: true, report };
}
