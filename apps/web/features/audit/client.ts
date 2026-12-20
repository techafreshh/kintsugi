/**
 * Same-origin audit transport for the browser screen (issue #108). It only
 * calls the issue #102 audit routes; chain verification stays on the server.
 */
import {
  apiMessageFrom,
  parseAuditEventsPayload,
  parseAuditVerifyPayload,
} from "@/features/audit/parse";
import type {
  AuditLoadErrorKind,
  FetchAuditEventsResult,
  VerifyAuditChainResult,
} from "./types.js";

export const AUDIT_API_PATH = "/api/audit";
export const AUDIT_VERIFY_API_PATH = "/api/audit/verify";

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const UNAUTHORIZED_MESSAGE =
  "Your session expired. Sign in again to continue.";
const FORBIDDEN_MESSAGE =
  "You do not have permission to read this workspace audit log.";
const MALFORMED_MESSAGE =
  "The server returned an unexpected audit response. Try again.";
const SERVER_MESSAGE =
  "The server could not return the audit log right now. Try again.";

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function failure(
  error: AuditLoadErrorKind,
  message: string,
): { ok: false; error: AuditLoadErrorKind; message: string } {
  return { ok: false, error, message };
}

function authFailure(status: number): {
  ok: false;
  error: AuditLoadErrorKind;
  message: string;
} | null {
  if (status === 401) return failure("unauthorized", UNAUTHORIZED_MESSAGE);
  if (status === 403) return failure("forbidden", FORBIDDEN_MESSAGE);
  return null;
}

async function getAuditJson(
  path: string,
  fetchFn: typeof fetch,
): Promise<Response | { ok: false; error: AuditLoadErrorKind; message: string }> {
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    return await fetchFn(path, init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
}

/** GETs the tenant audit list (newest-first) from `/api/audit`. */
export async function fetchAuditEvents(
  fetchFn: typeof fetch = fetch,
): Promise<FetchAuditEventsResult> {
  const response = await getAuditJson(AUDIT_API_PATH, fetchFn);
  if (!(response instanceof Response)) return response;
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status !== 200) {
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  const events = parseAuditEventsPayload(body);
  if (events === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, events };
}

/** GETs the server recomputation of the tenant audit hash chain. */
export async function verifyAuditChain(
  fetchFn: typeof fetch = fetch,
): Promise<VerifyAuditChainResult> {
  const response = await getAuditJson(AUDIT_VERIFY_API_PATH, fetchFn);
  if (!(response instanceof Response)) return response;
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status !== 200) {
    return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
  }
  const result = parseAuditVerifyPayload(body);
  if (result === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, result };
}
