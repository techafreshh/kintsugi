import type {
  AuthContext,
  LoginInput,
  LoginResult,
  LogoutResult,
  MeResult,
  RegisterInput,
  RegisterResult,
} from "./types.js";
import { clearSessionHint } from "@/features/auth/session-hint";

/** Same-origin auth transport for the browser shell (no React imports). */

const LOGIN_PATH = "/api/auth/login";
const REGISTER_PATH = "/api/auth/register";
const ME_PATH = "/api/auth/me";
const LOGOUT_PATH = "/api/auth/logout";
const JSON_HEADERS = { accept: "application/json" };

function parseAuthContext(value: unknown): AuthContext | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.tenant_id !== "string" || record.tenant_id === "") return null;
  if (typeof record.user_id !== "string" || record.user_id === "") return null;
  if (typeof record.role !== "string" || record.role === "") return null;
  return {
    tenant_id: record.tenant_id,
    user_id: record.user_id,
    role: record.role,
    ...(record.preview === true ? { preview: true } : {}),
  };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const parsed = Number.parseInt(header, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function networkLoginFailure(): LoginResult {
  return {
    ok: false,
    error: "network",
    message:
      "Could not reach the server. Check your connection and try again.",
  };
}

export async function postLogin(
  input: LoginInput,
  fetchFn: typeof fetch = fetch,
): Promise<LoginResult> {
  const payload: Record<string, unknown> = {
    email: input.email,
    password: input.password,
  };
  if (input.tenant_slug !== undefined && input.tenant_slug.trim() !== "") {
    payload.tenant_slug = input.tenant_slug.trim();
  }

  let response: Response;
  try {
    response = await fetchFn(LOGIN_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return networkLoginFailure();
  }

  if (response.status === 200) {
    const auth = parseAuthContext(await readJson(response));
    if (auth !== null) return { ok: true, auth };
    return {
      ok: false,
      error: "server",
      message:
        "The server returned an unexpected sign-in response. Try again.",
    };
  }
  if (response.status === 401) {
    return {
      ok: false,
      error: "invalid_credentials",
      message:
        "Email or password is incorrect. Check your credentials and try again.",
    };
  }
  if (response.status === 429) {
    const wait = retryAfterSeconds(response);
    const message =
      wait !== undefined
        ? `Too many sign-in attempts. Try again in ${wait} seconds.`
        : "Too many sign-in attempts. Wait a moment and try again.";
    return {
      ok: false,
      error: "rate_limited",
      message,
      ...(wait !== undefined ? { retryAfterSeconds: wait } : {}),
    };
  }
  if (response.status === 400) {
    return {
      ok: false,
      error: "invalid_request",
      message: "Enter a valid email address and password, then try again.",
    };
  }
  return {
    ok: false,
    error: "server",
    message: "Sign-in failed on the server. Try again.",
  };
}

export async function postRegister(
  input: RegisterInput,
  fetchFn: typeof fetch = fetch,
): Promise<RegisterResult> {
  const payload: Record<string, unknown> = {
    email: input.email,
    password: input.password,
  };
  const optionalFields: Array<[string, string | undefined]> = [
    ["name", input.name],
    ["tenant_name", input.tenant_name],
    ["tenant_slug", input.tenant_slug],
  ];
  for (const [key, value] of optionalFields) {
    if (value !== undefined && value.trim() !== "") {
      payload[key] = value.trim();
    }
  }

  let response: Response;
  try {
    response = await fetchFn(REGISTER_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      error: "network",
      message:
        "Could not reach the server. Check your connection and try again.",
    };
  }

  if (response.status === 201) {
    const auth = parseAuthContext(await readJson(response));
    if (auth !== null) return { ok: true, auth };
    return {
      ok: false,
      error: "server",
      message:
        "The server returned an unexpected registration response. Try again.",
    };
  }
  if (response.status === 400) {
    return {
      ok: false,
      error: "invalid_request",
      message: "Check the workspace name, slug, email, and password, then try again.",
    };
  }
  if (response.status === 409) {
    return {
      ok: false,
      error: "tenant_exists",
      message:
        "That workspace slug is already taken. Choose another slug and try again.",
    };
  }
  if (response.status === 429) {
    const wait = retryAfterSeconds(response);
    const message =
      wait !== undefined
        ? `Too many registration attempts. Try again in ${wait} seconds.`
        : "Too many registration attempts. Wait a moment and try again.";
    return {
      ok: false,
      error: "rate_limited",
      message,
      ...(wait !== undefined ? { retryAfterSeconds: wait } : {}),
    };
  }
  return {
    ok: false,
    error: "server",
    message: "Account creation failed on the server. Try again.",
  };
}

export async function fetchMe(
  fetchFn: typeof fetch = fetch,
): Promise<MeResult> {
  let response: Response;
  try {
    const init: RequestInit & { cache?: "no-store" } = {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: JSON_HEADERS,
    };
    response = await fetchFn(ME_PATH, init);
  } catch {
    return {
      ok: false,
      reason: "error",
      message:
        "Could not reach the server to verify your session. Check your connection and try again.",
    };
  }

  if (response.status === 200) {
    const auth = parseAuthContext(await readJson(response));
    if (auth !== null) return { ok: true, auth };
    return {
      ok: false,
      reason: "error",
      message: "The server returned an unexpected session response. Try again.",
    };
  }
  if (response.status === 401) {
    return {
      ok: false,
      reason: "expired",
      message: "Your session is no longer valid. Sign in again to continue.",
    };
  }
  return {
    ok: false,
    reason: "error",
    message: "Unable to verify your session right now. Try again.",
  };
}

export async function postLogout(
  fetchFn: typeof fetch = fetch,
): Promise<LogoutResult> {
  try {
    const response = await fetchFn(LOGOUT_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: JSON_HEADERS,
    });
    if (response.status === 200) {
      clearSessionHint();
      return { ok: true };
    }
    return { ok: false, message: "Sign-out failed. Try again." };
  } catch {
    return {
      ok: false,
      message: "Could not reach the server to sign out. Try again.",
    };
  }
}
