/**
 * Same-origin workspace settings transport for the browser screen (issue
 * #351). It only calls `GET /api/settings`; limits and identity stay
 * server-derived and no secret values are read or persisted here.
 */
import { apiMessageFrom, parseSettingsPayload } from "@/features/settings/parse";
import type {
  FetchSettingsResult,
  SettingsLoadErrorKind,
} from "./types.js";

export const SETTINGS_API_PATH = "/api/settings";

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const UNAUTHORIZED_MESSAGE =
  "Your session expired. Sign in again to continue.";
const FORBIDDEN_MESSAGE =
  "You do not have permission to read these workspace settings.";
const MALFORMED_MESSAGE =
  "The server returned an unexpected settings response. Try again.";
const SERVER_MESSAGE =
  "The server could not return workspace settings right now. Try again.";

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function failure(
  error: SettingsLoadErrorKind,
  message: string,
): { ok: false; error: SettingsLoadErrorKind; message: string } {
  return { ok: false, error, message };
}

function authFailure(
  status: number,
): { ok: false; error: SettingsLoadErrorKind; message: string } | null {
  if (status === 401) return failure("unauthorized", UNAUTHORIZED_MESSAGE);
  if (status === 403) return failure("forbidden", FORBIDDEN_MESSAGE);
  return null;
}

/** GETs the read-only workspace settings snapshot from `/api/settings`. */
export async function fetchSettings(
  fetchFn: typeof fetch = fetch,
): Promise<FetchSettingsResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(SETTINGS_API_PATH, init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status !== 200) {
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  const settings = parseSettingsPayload(body);
  if (settings === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, settings };
}
