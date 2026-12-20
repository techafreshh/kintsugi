/**
 * Cassette entry model (issue #98): canonical request/response records,
 * deterministic body hashing, key parsing, and recorded-exchange
 * normalization. Pure domain module: no framework, SQL, or network imports.
 */
import { createHash } from "node:crypto";

export type Rec = Record<string, unknown>;
export const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const nonEmpty = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
};
export const pick = (r: Rec | null | undefined, keys: readonly string[]): unknown => {
  if (!r) return undefined;
  for (const k of keys) if (Object.hasOwn(r, k) && r[k] !== undefined) return r[k];
  return undefined;
};
export const pickText = (r: Rec | null | undefined, keys: readonly string[]): string | null => {
  if (!r) return null;
  for (const k of keys) {
    const t = nonEmpty(r[k]);
    if (t !== null) return t;
  }
  return null;
};
export const urlOf = (v: unknown): string => {
  if (typeof v === "string") return v.trim();
  if (v instanceof URL) return v.href.trim();
  if (isRec(v) && typeof v.href === "string") return v.href.trim();
  return "";
};
export const pickUrl = (r: Rec | null | undefined, keys: readonly string[]): string => {
  if (!r) return "";
  for (const k of keys) {
    const u = urlOf(r[k]);
    if (u !== "") return u;
  }
  return "";
};

export const METHOD_KEYS = ["method", "httpMethod", "http_method", "verb"] as const;
const REQ_METHOD_KEYS = ["requestMethod", "request_method", ...METHOD_KEYS] as const;
export const URL_KEYS = ["url", "uri", "href", "endpoint"] as const;
const REQ_URL_KEYS = ["requestUrl", "request_url", ...URL_KEYS] as const;
const HASH_KEYS = [
  "bodyHash",
  "body_hash",
  "requestBodyHash",
  "request_body_hash",
  "bodySha256",
  "body_sha256",
] as const;
export const REQ_BODY_KEYS = ["requestBody", "request_body"] as const;
export const STATUS_KEYS = ["status", "statusCode", "status_code", "code"] as const;

export interface MockHttpRequest {
  method?: string;
  url?: string | URL;
  body?: unknown;
  bodyHash?: string;
  body_hash?: string;
  headers?: unknown;
  [key: string]: unknown;
}
export interface RecordedHttpExchange {
  request?: Record<string, unknown>;
  response?: Record<string, unknown>;
  [key: string]: unknown;
}
export interface CassetteEntry {
  key: string;
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  status: number;
  headers: Record<string, string>;
  body: unknown;
}
export interface NormalizedMockRequest {
  key: string;
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  body: unknown;
}

/** Lowercase SHA-256 hex over raw UTF-8 text/bytes or JSON-stringified values. */
export function hashBody(body: unknown): string {
  const hash = createHash("sha256");
  if (body === undefined || body === null) return hash.digest("hex");
  if (typeof body === "string") return hash.update(body, "utf8").digest("hex");
  if (body instanceof Uint8Array) return hash.update(body).digest("hex");
  if (body instanceof ArrayBuffer) return hash.update(new Uint8Array(body)).digest("hex");
  if (ArrayBuffer.isView(body)) {
    return hash.update(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)).digest("hex");
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch {
    serialized = String(body);
  }
  return hash.update(serialized ?? "", "utf8").digest("hex");
}
export const hashRequestBody = hashBody;

export const makeKey = (method: string, url: string, bodyHash: string): string =>
  `${method}:${url}:${bodyHash}`;
export const normalizeMethod = (v: unknown): string =>
  typeof v === "string" ? v.trim().toUpperCase() : "";

export function explicitHash(...sources: Array<Rec | null>): string {
  for (const source of sources) {
    const t = pickText(source, HASH_KEYS);
    if (t !== null) return t;
  }
  return "";
}

export function parseCassetteKey(
  key: string,
): { method: string; url: string; bodyHash: string } | null {
  const trimmed = key.trim();
  const first = trimmed.indexOf(":");
  const last = trimmed.lastIndexOf(":");
  if (first <= 0 || last <= first) return null;
  const method = trimmed.slice(0, first).trim().toUpperCase();
  const url = trimmed.slice(first + 1, last).trim();
  const bodyHash = trimmed.slice(last + 1).trim();
  if (method === "" || url === "" || bodyHash === "" || !url.includes("://")) return null;
  return { method, url, bodyHash };
}

function normalizeStatus(value: unknown, fallback = 200): number {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric)) return fallback;
  const status = Math.trunc(numeric);
  return status >= 100 && status <= 599 ? status : fallback;
}

function headerValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function normalizeHeaders(value: unknown): Record<string, string> {
  const headers: Record<string, string> = {};
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const name = nonEmpty(entry[0]);
        if (name !== null) headers[name] = headerValue(entry[1]);
      } else if (isRec(entry)) {
        const name = nonEmpty(entry.name) ?? nonEmpty(entry.key);
        if (name !== null) headers[name] = headerValue(entry.value);
      }
    }
    return headers;
  }
  if (!isRec(value)) return headers;
  for (const [name, entry] of Object.entries(value)) {
    if (entry !== undefined && entry !== null) headers[name] = headerValue(entry);
  }
  return headers;
}

export interface EntryParts {
  method: unknown;
  url: unknown;
  body?: unknown;
  bodyHash?: string;
  status?: unknown;
  headers?: unknown;
  responseBody?: unknown;
}

export function createEntry(parts: EntryParts): CassetteEntry | null {
  const method = normalizeMethod(parts.method);
  const url = urlOf(parts.url);
  if (method === "" || url === "") return null;
  const explicit = typeof parts.bodyHash === "string" ? parts.bodyHash.trim() : "";
  const bodyHash = explicit !== "" ? explicit : hashBody(parts.body);
  return {
    key: makeKey(method, url, bodyHash),
    method,
    url,
    bodyHash,
    body_hash: bodyHash,
    status: normalizeStatus(parts.status),
    headers: normalizeHeaders(parts.headers),
    body: parts.responseBody ?? null,
  };
}

function requestNested(record: Rec): Rec | null {
  return isRec(record.request) ? record.request : isRec(record.req) ? record.req : null;
}
function responseNested(record: Rec): Rec | null {
  return isRec(record.response)
    ? record.response
    : isRec(record.res)
      ? record.res
      : isRec(record.reply)
        ? record.reply
        : null;
}

export function isExchangeRecord(record: Rec): boolean {
  const request = requestNested(record);
  const response = responseNested(record);
  if (request !== null && response !== null) return true;
  const method = pickText(request, METHOD_KEYS) ?? pickText(record, REQ_METHOD_KEYS);
  const url = pickUrl(request, URL_KEYS) || pickUrl(record, REQ_URL_KEYS);
  if (method !== null && url !== "") {
    const hasStatus = pick(record, ["responseStatus", "response_status", ...STATUS_KEYS]) !== undefined;
    const hasBody = pick(record, ["responseBody", "response_body"]) !== undefined;
    if (hasStatus || hasBody || response !== null) return true;
  }
  return typeof record.key === "string" && parseCassetteKey(record.key) !== null;
}

export function extractExchangeEntry(record: Rec): CassetteEntry | null {
  const request = requestNested(record);
  const response = responseNested(record);
  const keyInfo = typeof record.key === "string" ? parseCassetteKey(record.key) : null;
  const methodRaw =
    pickText(request, METHOD_KEYS) ??
    pickText(record, REQ_METHOD_KEYS) ??
    keyInfo?.method ??
    "GET";
  const url = pickUrl(request, URL_KEYS) || pickUrl(record, REQ_URL_KEYS) || keyInfo?.url || "";
  if (url === "") return null;

  const nestedReqBody = pick(request, ["body", ...REQ_BODY_KEYS]);
  const flatReqBody = pick(record, REQ_BODY_KEYS);
  const nestedResBody = pick(response, ["body", "responseBody", "response_body", "data", "text"]);
  const flatResBody = pick(record, ["responseBody", "response_body"]);
  const topBody = pick(record, ["body"]);
  let requestBody = nestedReqBody ?? flatReqBody;
  let responseBody: unknown;
  if (response !== null) {
    responseBody = nestedResBody ?? flatResBody;
    if ((nestedResBody !== undefined || flatResBody !== undefined) && requestBody === undefined) {
      requestBody = topBody;
    } else if (nestedResBody === undefined && flatResBody === undefined) {
      responseBody = topBody ?? nestedResBody;
    }
  } else {
    responseBody = flatResBody ?? topBody ?? pick(record, ["data"]);
    if (requestBody === undefined && flatResBody !== undefined) requestBody = topBody;
  }
  const statusRaw =
    pick(response, STATUS_KEYS) ??
    pick(record, ["responseStatus", "response_status", "status", "statusCode", "status_code"]);
  const headersRaw =
    pick(response, ["headers", "responseHeaders", "response_headers"]) ??
    pick(record, ["responseHeaders", "response_headers", "headers"]);
  const explicit = explicitHash(request, record) || keyInfo?.bodyHash || "";
  return createEntry({
    method: methodRaw,
    url,
    body: requestBody,
    bodyHash: explicit,
    status: statusRaw,
    headers: headersRaw,
    responseBody,
  });
}

export function extractKeyedEntries(record: Rec): CassetteEntry[] {
  const keys = Object.keys(record);
  if (keys.length === 0) return [];
  for (const key of keys) if (parseCassetteKey(key) === null) return [];
  const entries: CassetteEntry[] = [];
  for (const key of keys) {
    const parsed = parseCassetteKey(key);
    const value = record[key];
    if (parsed === null || !isRec(value)) continue;
    const responseSource = isRec(value.response) ? value.response : value;
    const entry = createEntry({
      method: parsed.method,
      url: parsed.url,
      bodyHash: parsed.bodyHash,
      status: pick(responseSource, STATUS_KEYS),
      headers:
        pick(responseSource, ["headers", "responseHeaders", "response_headers"]) ??
        pick(value, ["headers"]),
      responseBody: pick(responseSource, ["body", "responseBody", "response_body", "data"]),
    });
    if (entry !== null) entries.push(entry);
  }
  return entries;
}
