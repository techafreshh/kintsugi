/**
 * Same-origin reports transport (issue #111): GETs the server-computed
 * weekly report JSON and CSV export, mapping auth/server/network/malformed
 * failures distinctly. No report calculations happen here or in components.
 */
import { apiMessageFrom, parseWeeklyReportPayload } from "@/features/reports/parse";
import type {
  FetchWeeklyCsvResult,
  FetchWeeklyReportResult,
  ReportsLoadErrorKind,
} from "./types.js";

export const WEEKLY_REPORT_API_PATH = "/api/reports/weekly";
export const WEEKLY_CSV_API_PATH = "/api/reports/weekly.csv";
export const WEEKLY_CSV_FILENAME = "kintsugi-weekly-report.csv";

const JSON_HEADERS = { accept: "application/json" };
const CSV_HEADERS = { accept: "text/csv" };

const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const UNAUTHORIZED_MESSAGE =
  "Your session expired. Sign in again to continue.";
const FORBIDDEN_MESSAGE =
  "You do not have permission to read this workspace report.";
const MALFORMED_MESSAGE =
  "The server returned an unexpected report response. Try again.";
const SERVER_MESSAGE =
  "The server could not build the report right now. Try again.";

type Failure = {
  ok: false;
  error: ReportsLoadErrorKind;
  message: string;
};

function failure(
  error: ReportsLoadErrorKind,
  message: string,
): { ok: false; error: ReportsLoadErrorKind; message: string } {
  return { ok: false, error, message };
}

function authFailure(status: number): Failure | null {
  if (status === 401) return failure("unauthorized", UNAUTHORIZED_MESSAGE);
  if (status === 403) return failure("forbidden", FORBIDDEN_MESSAGE);
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function getReport(
  path: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch,
): Promise<Response | Failure> {
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers,
    };
    return await fetchFn(path, init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
}

/** GETs the tenant weekly report JSON from `/api/reports/weekly`. */
export async function fetchWeeklyReport(
  fetchFn: typeof fetch = fetch,
): Promise<FetchWeeklyReportResult> {
  const response = await getReport(
    WEEKLY_REPORT_API_PATH,
    JSON_HEADERS,
    fetchFn,
  );
  if (!(response instanceof Response)) return response;
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status !== 200) {
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  const report = parseWeeklyReportPayload(body);
  if (report === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, report };
}

/** GETs the tenant weekly CSV export from `/api/reports/weekly.csv`. */
export async function fetchWeeklyCsv(
  fetchFn: typeof fetch = fetch,
): Promise<FetchWeeklyCsvResult> {
  const response = await getReport(
    WEEKLY_CSV_API_PATH,
    CSV_HEADERS,
    fetchFn,
  );
  if (!(response instanceof Response)) return response;
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  if (response.status !== 200) {
    const body = await readJson(response);
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  let csv: string;
  try {
    csv = await response.text();
  } catch {
    return failure("malformed", MALFORMED_MESSAGE);
  }
  if (csv.trim() === "") return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, csv };
}
