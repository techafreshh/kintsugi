/**
 * Low-level n8n wire helpers: URL/id/header validation, Retry-After header
 * extraction, and tolerant JSON reading for real or injected fetch responses.
 * Nothing here logs or retains request credentials.
 */

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_IDEMPOTENCY_HEADER = "Idempotency-Key";
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,128}$/;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/;

export type ZodSchema<T> = {
  safeParse(input: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: {
          issues: Array<{ path: PropertyKey[]; message: string }>;
        };
      };
};

export type AttemptOutcome =
  | {
      kind: "http";
      status: number;
      ok: boolean;
      retryAfter: string | null;
      bodyText: string | null;
    }
  | { kind: "invalid-json"; status: number }
  | { kind: "json"; status: number; value: unknown };

export function encodeId(value: string | number, label: string): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return encodeURIComponent(String(value));
  }
  if (typeof value === "string" && value.trim() !== "") {
    return encodeURIComponent(value);
  }
  throw new TypeError(`${label} must be a non-empty string or finite number`);
}

export function normalizeBaseUrl(baseUrl: string): string {
  if (typeof baseUrl !== "string" || baseUrl.trim() === "") {
    throw new TypeError("baseUrl must be a non-empty http(s) URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new TypeError("baseUrl must be a non-empty http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("baseUrl must use http or https");
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${basePath}`;
}

export function validateTimeout(value: number | undefined): number {
  const timeoutMs = value ?? DEFAULT_TIMEOUT_MS;
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new TypeError("timeoutMs must be a positive finite number");
  }
  return timeoutMs;
}

export function normalizeIdempotencyKey(
  value: unknown,
  label: string,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new TypeError(`${label} must be 1-128 visible ASCII characters`);
  }
  return trimmed;
}

export function normalizeHeaderName(value: string | undefined): string {
  const name = value ?? DEFAULT_IDEMPOTENCY_HEADER;
  if (
    typeof name !== "string" ||
    !HEADER_NAME_PATTERN.test(name.trim()) ||
    name.trim() === ""
  ) {
    throw new TypeError("idempotencyHeader must be a valid header name");
  }
  return name.trim();
}

export function buildRelativePath(
  path: string,
  query?: Array<[string, string]>,
): string {
  if (query === undefined || query.length === 0) return path;
  const params = new URLSearchParams();
  for (const [key, value] of query) params.append(key, value);
  return `${path}?${params.toString()}`;
}

export function readHeader(headers: unknown, name: string): string | null {
  if (typeof headers !== "object" || headers === null) return null;
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === "function") {
    try {
      const value = (getter as (key: string) => unknown).call(headers, name);
      return typeof value === "string" ? value : null;
    } catch {
      return null;
    }
  }
  for (const [key, value] of Object.entries(
    headers as Record<string, unknown>,
  )) {
    if (key.toLowerCase() === name && typeof value === "string") return value;
  }
  return null;
}

export async function readResponseText(
  response: Response,
): Promise<string | null> {
  try {
    if (typeof response.text === "function") {
      const text = await response.text();
      return typeof text === "string" && text.trim() !== "" ? text : null;
    }
    if (typeof response.json === "function") {
      const value: unknown = await response.json();
      return JSON.stringify(value);
    }
    return null;
  } catch {
    return null;
  }
}

export async function readResponseJson(
  response: Response,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    if (typeof response.text === "function") {
      const text = await response.text();
      if (typeof text !== "string" || text.trim() === "") return { ok: false };
      return { ok: true, value: JSON.parse(text) as unknown };
    }
    if (typeof response.json === "function") {
      const value: unknown = await response.json();
      return { ok: true, value };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}
