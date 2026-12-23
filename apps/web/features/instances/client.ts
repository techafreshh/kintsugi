/**
 * Same-origin instances transport for the browser screen (issue #107). No
 * encryption, probing, or credential persistence happens here: it only calls
 * the issue #89 instance routes plus the #107 test-failure route.
 */
import {
  errorWorkflowEndpoint,
  instanceEndpoint,
  INSTANCES_API_PATH,
  rotateKeyEndpoint,
  testFailureEndpoint,
} from "@/features/instances/actions";
import {
  apiMessageFrom,
  parseCreatePayload,
  parseDisconnectPayload,
  parseInstancesPayload,
  parseLastEventEntries,
  parseRotatePayload,
  parseTestFailurePayload,
} from "@/features/instances/parse";
import { latestFailureByInstance } from "@/features/instances/state";
import type {
  CreateInstanceResult,
  DisconnectResult,
  FetchErrorWorkflowResult,
  FetchInstancesResult,
  FetchLastEventsResult,
  InstanceTransportErrorKind,
  OnboardingInput,
  RotateKeyResult,
  SendTestFailureResult,
} from "./types.js";

const JSON_HEADERS = { accept: "application/json" };
const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const UNAUTHORIZED_MESSAGE =
  "Your session expired. Sign in again to continue.";
const FORBIDDEN_MESSAGE = "You do not have permission to manage instances.";
const MALFORMED_MESSAGE =
  "The server returned an unexpected instances response. Try again.";
const SERVER_MESSAGE =
  "The server could not complete this request right now. Try again.";
const ERROR_WORKFLOW_INVALID_MESSAGE =
  "The server returned an invalid Error Workflow. Try again.";

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function failure(
  error: InstanceTransportErrorKind,
  message: string,
): { ok: false; error: InstanceTransportErrorKind; message: string } {
  return { ok: false, error, message };
}

function authFailure(status: number) {
  if (status === 401) return failure("unauthorized", UNAUTHORIZED_MESSAGE);
  if (status === 403) return failure("forbidden", FORBIDDEN_MESSAGE);
  return null;
}

/** GETs the tenant instance list and maps HTTP/network/malformed outcomes. */
export async function fetchInstances(
  fetchFn: typeof fetch = fetch,
): Promise<FetchInstancesResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(INSTANCES_API_PATH, init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  if (response.status !== 200) return failure("server", SERVER_MESSAGE);
  const instances = parseInstancesPayload(await readJson(response));
  if (instances === null) return failure("malformed", MALFORMED_MESSAGE);
  return { ok: true, instances };
}

/** POSTs a new instance and returns its row plus one-time hook credentials. */
export async function createInstance(
  input: OnboardingInput,
  fetchFn: typeof fetch = fetch,
): Promise<CreateInstanceResult> {
  let response: Response;
  try {
    response = await fetchFn(INSTANCES_API_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: JSON.stringify({
        label: input.label,
        base_url: input.baseUrl,
        api_key: input.apiKey,
      }),
    });
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status === 201) {
    const parsed = parseCreatePayload(body);
    if (parsed === null) return failure("malformed", MALFORMED_MESSAGE);
    return { ok: true, item: parsed.item, credentials: parsed.credentials };
  }
  const apiMessage = apiMessageFrom(body);
  if (response.status === 400) {
    return failure(
      "bad_request",
      apiMessage !== null && apiMessage !== "invalid_request"
        ? apiMessage
        : "Check the label, base URL, and API key, then try again.",
    );
  }
  return failure("server", apiMessage ?? SERVER_MESSAGE);
}

/** POSTs `/api/instances/:id/rotate-key` and surfaces the new secret once. */
export async function rotateInstanceKey(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<RotateKeyResult> {
  let response: Response;
  try {
    response = await fetchFn(rotateKeyEndpoint(id), {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: "{}",
    });
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status === 200) {
    const parsed = parseRotatePayload(body);
    if (parsed === null) return failure("malformed", MALFORMED_MESSAGE);
    return { ok: true, item: parsed.item, webhookSecret: parsed.webhookSecret };
  }
  if (response.status === 404) {
    return failure(
      "not_found",
      "This instance is no longer active or does not exist. Refresh the list and try again.",
    );
  }
  if (response.status === 409) {
    return failure(
      "conflict",
      apiMessageFrom(body) ??
        "This instance is disconnected and its key cannot be rotated.",
    );
  }
  return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
}

/** DELETEs `/api/instances/:id`, soft-disconnecting and revoking the hook. */
export async function disconnectInstance(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<DisconnectResult> {
  let response: Response;
  try {
    response = await fetchFn(instanceEndpoint(id), {
      method: "DELETE",
      credentials: "same-origin",
      headers: JSON_HEADERS,
    });
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status === 200) {
    const parsed = parseDisconnectPayload(body);
    if (parsed === null) return failure("malformed", MALFORMED_MESSAGE);
    return { ok: true, id: parsed.id, status: parsed.status };
  }
  if (response.status === 404) {
    return failure(
      "not_found",
      "This instance no longer exists. Refresh the list and try again.",
    );
  }
  return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
}

/** POSTs the test-failure route; works after the one-time secret is gone. */
export async function sendTestFailure(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<SendTestFailureResult> {
  let response: Response;
  try {
    response = await fetchFn(testFailureEndpoint(id), {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: "{}",
    });
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status === 200) {
    const parsed = parseTestFailurePayload(body);
    if (parsed === null) return failure("malformed", MALFORMED_MESSAGE);
    return {
      ok: true,
      failureId: parsed.failureId,
      created: parsed.created,
    };
  }
  if (response.status === 404) {
    return failure(
      "not_found",
      "This instance no longer exists. Refresh the list and try again.",
    );
  }
  if (response.status === 409) {
    return failure(
      "conflict",
      "This instance is disconnected. Reconnect it before sending a test failure.",
    );
  }
  return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
}

function isErrorWorkflowRecord(
  value: unknown,
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.nodes) &&
    typeof record.connections === "object" &&
    record.connections !== null &&
    !Array.isArray(record.connections)
  );
}

/**
 * Fetches the canonical Error Workflow JSON. Without a known secret it GETs
 * placeholder credentials; a freshly rotated secret is POSTed so the server
 * substitutes it without persisting it in the browser.
 */
export async function fetchErrorWorkflow(
  id: string,
  options: { webhookSecret?: string | null } = {},
  fetchFn: typeof fetch = fetch,
): Promise<FetchErrorWorkflowResult> {
  const secret = (options.webhookSecret ?? "").trim();
  const useSecret = secret !== "";
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: useSecret ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: useSecret
        ? { ...JSON_HEADERS, "content-type": "application/json" }
        : JSON_HEADERS,
      ...(useSecret ? { body: JSON.stringify({ secret }) } : {}),
    };
    response = await fetchFn(errorWorkflowEndpoint(id), init);
  } catch {
    return failure("network", NETWORK_MESSAGE);
  }
  const auth = authFailure(response.status);
  if (auth !== null) return auth;
  const body = await readJson(response);
  if (response.status === 200) {
    if (!isErrorWorkflowRecord(body)) {
      return failure("malformed", ERROR_WORKFLOW_INVALID_MESSAGE);
    }
    return { ok: true, workflowJson: `${JSON.stringify(body, null, 2)}\n` };
  }
  if (response.status === 404) {
    return failure(
      "not_found",
      "This instance is no longer active or does not exist. Refresh the list and try again.",
    );
  }
  if (response.status === 400) {
    const apiMessage = apiMessageFrom(body);
    return failure(
      "bad_request",
      apiMessage !== null && apiMessage !== "invalid_request"
        ? apiMessage
        : "The Error Workflow request was invalid. Refresh the instance and try again.",
    );
  }
  return failure("server", apiMessageFrom(body) ?? SERVER_MESSAGE);
}

/**
 * Best-effort `GET /api/failures` fetch used for each row's Last event cell;
 * failure never blocks rendering the instance list.
 */
export async function fetchLastEvents(
  fetchFn: typeof fetch = fetch,
): Promise<FetchLastEventsResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn("/api/failures", init);
  } catch {
    return { ok: false, message: NETWORK_MESSAGE };
  }
  if (response.status !== 200) {
    return { ok: false, message: "Recent failures are unavailable." };
  }
  const entries = parseLastEventEntries(await readJson(response));
  if (entries === null) {
    return { ok: false, message: "Recent failures are unavailable." };
  }
  return { ok: true, events: latestFailureByInstance(entries) };
}
