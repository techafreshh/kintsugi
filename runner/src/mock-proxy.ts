/**
 * Runner cassette mock proxy (issue #99): mirrors issue #98 request keying
 * (method, URL, SHA-256 body hash), answers matched cassette entries, records
 * unmatched requests as HTTP 599 violations, and exposes a loopback-only HTTP
 * server used by both backends. Performs no outbound network calls.
 */
import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  buildProxyAttemptKey,
  extractProxyCaller,
  PROXY_CALLER_PARAM,
  PROXY_ITEM_PARAM,
  PROXY_NODE_PARAM,
} from "./proxy-caller.js";

type UnknownRecord = Record<string, unknown>;

export const UNMATCHED_RESPONSE_BODY = JSON.stringify({
  error: "unmatched_request",
  violation: true,
});

export interface RunnerCassetteEntry {
  key: string;
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface RunnerMockCall {
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  key: string;
  matched: boolean;
  status: number;
  body?: unknown;
}

export interface RunnerMockViolation {
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  key: string;
  reason: "unmatched_request";
  status: 599;
}

export interface RunnerMockResponse {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

export interface RunnerMockProxy {
  handle(request: unknown): RunnerMockResponse;
  stats(): {
    mockedCalls: number;
    mocked_calls: number;
    violations: number;
    totalCalls: number;
    total_calls: number;
    matchedCalls: number;
    matched_calls: number;
    unmatchedCalls: number;
    unmatched_calls: number;
  };
  report(): {
    mockedCalls: number;
    mocked_calls: number;
    violations: number;
    totalCalls: number;
    total_calls: number;
    calls: RunnerMockCall[];
    logs: RunnerMockCall[];
    violationRecords: RunnerMockViolation[];
  };
  calls: RunnerMockCall[];
  violationRecords: RunnerMockViolation[];
  entries: RunnerCassetteEntry[];
  readonly mockedCalls: number;
  readonly mocked_calls: number;
  readonly violations: number;
  readonly logs: RunnerMockCall[];
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function pick(record: UnknownRecord | null | undefined, keys: readonly string[]): unknown {
  if (record === null || record === undefined) return undefined;
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) return record[key];
  }
  return undefined;
}

function pickText(
  record: UnknownRecord | null | undefined,
  keys: readonly string[],
): string | null {
  if (record === null || record === undefined) return null;
  for (const key of keys) {
    const value = text(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function urlOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value instanceof URL) return value.href.trim();
  if (isRecord(value) && typeof value.href === "string") return value.href.trim();
  return "";
}

function pickUrl(record: UnknownRecord | null | undefined, keys: readonly string[]): string {
  if (record === null || record === undefined) return "";
  for (const key of keys) {
    const value = urlOf(record[key]);
    if (value !== "") return value;
  }
  return "";
}

const METHOD_KEYS = ["method", "httpMethod", "http_method", "verb"] as const;
const URL_KEYS = ["url", "uri", "href", "endpoint"] as const;
const STATUS_KEYS = ["status", "statusCode", "status_code", "code"] as const;
const HASH_KEYS = ["bodyHash", "body_hash", "requestBodyHash", "request_body_hash"] as const;

export function hashBody(body: unknown): string {
  const hash = createHash("sha256");
  if (body === undefined || body === null) return hash.digest("hex");
  if (typeof body === "string") return hash.update(body, "utf8").digest("hex");
  if (body instanceof Uint8Array) return hash.update(body).digest("hex");
  if (body instanceof ArrayBuffer) return hash.update(new Uint8Array(body)).digest("hex");
  if (ArrayBuffer.isView(body)) {
    return hash
      .update(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
      .digest("hex");
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch {
    serialized = String(body);
  }
  return hash.update(serialized ?? "", "utf8").digest("hex");
}

function normalizeMethod(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function makeKey(method: string, url: string, bodyHash: string): string {
  return `${method}:${url}:${bodyHash}`;
}

export function buildCassetteKey(method: unknown, url: unknown, body: unknown): string {
  return makeKey(normalizeMethod(method), urlOf(url), hashBody(body));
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

function normalizeHeaders(value: unknown): Record<string, string> {
  const headers: Record<string, string> = {};
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const name = text(entry[0]);
        if (name !== null) headers[name] = String(entry[1] ?? "");
      } else if (isRecord(entry)) {
        const name = text(entry.name) ?? text(entry.key);
        if (name !== null) headers[name] = String(entry.value ?? "");
      }
    }
    return headers;
  }
  if (!isRecord(value)) return headers;
  for (const [name, entry] of Object.entries(value)) {
    if (entry !== undefined && entry !== null) headers[name] = String(entry);
  }
  return headers;
}

function entryFromExchange(record: UnknownRecord, fallbackKey?: string): RunnerCassetteEntry | null {
  const request = isRecord(record.request) ? record.request : isRecord(record.req) ? record.req : null;
  const response = isRecord(record.response)
    ? record.response
    : isRecord(record.res)
      ? record.res
      : null;
  const keyInfo =
    typeof record.key === "string"
      ? parseCassetteKey(record.key)
      : fallbackKey !== undefined
        ? parseCassetteKey(fallbackKey)
        : null;
  const method =
    normalizeMethod(
      pick(request, METHOD_KEYS) ??
        pick(record, ["requestMethod", "request_method", ...METHOD_KEYS]) ??
        keyInfo?.method ??
        "GET",
    );
  const url =
    pickUrl(request, URL_KEYS) ||
    pickUrl(record, ["requestUrl", "request_url", ...URL_KEYS]) ||
    keyInfo?.url ||
    "";
  if (url === "") return null;
  const nestedReqBody = pick(request, ["body", "requestBody", "request_body"]);
  const flatReqBody = pick(record, ["requestBody", "request_body"]);
  const requestBody = nestedReqBody ?? flatReqBody ??
    (response !== null ? pick(record, ["body"]) : undefined);
  const explicitHash =
    pickText(request, HASH_KEYS) ?? pickText(record, HASH_KEYS) ?? keyInfo?.bodyHash ?? "";
  const bodyHash = explicitHash !== "" ? explicitHash : hashBody(requestBody);
  const nestedStatus = pick(response, STATUS_KEYS) ??
    pick(record, ["responseStatus", "response_status", ...STATUS_KEYS]);
  const nestedHeaders = pick(response, ["headers"]) ?? pick(record, ["headers"]);
  const nestedBody = isRecord(response)
    ? pick(response, ["body", "responseBody", "response_body", "data", "text"])
    : undefined;
  const flatBody = pick(record, ["responseBody", "response_body"]);
  const body =
    nestedBody !== undefined
      ? nestedBody
      : flatBody !== undefined
        ? flatBody
        : response !== null
          ? null
          : pick(record, ["body"]) ?? null;
  return {
    key: makeKey(method, url, bodyHash),
    method,
    url,
    bodyHash,
    body_hash: bodyHash,
    status: normalizeStatus(nestedStatus),
    headers: normalizeHeaders(nestedHeaders),
    body,
  };
}

function collectEntries(input: unknown, out: RunnerCassetteEntry[], depth = 0, seen = new WeakSet<object>()): void {
  if (depth > 6 || input === undefined || input === null) return;
  let value: unknown = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return;
    }
  }
  if (typeof value !== "object") return;
  const obj = value as object;
  if (seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isRecord(item) && (isRecord(item.request) || typeof item.key === "string" || item.url !== undefined)) {
        const entry = entryFromExchange(item);
        if (entry !== null) out.push(entry);
        else collectEntries(item, out, depth + 1, seen);
      } else {
        collectEntries(item, out, depth + 1, seen);
      }
    }
    return;
  }
  if (!isRecord(value)) return;
  const wrapperKeys = [
    "cassette",
    "cassettes",
    "recorded",
    "responses",
    "entries",
    "exchanges",
    "recordedResponses",
    "recorded_responses",
    "recordedExchanges",
    "recorded_exchanges",
    "calls",
    "records",
    "http",
  ];
  for (const key of wrapperKeys) {
    if (Object.hasOwn(value, key) && value[key] !== undefined) {
      collectEntries(value[key], out, depth + 1, seen);
      return;
    }
  }
  if (isRecord(value.runData) || isRecord(value.data) || isRecord(value.resultData)) {
    const rootData = isRecord(value.data) ? value.data : value;
    const resultData = isRecord(rootData.resultData) ? rootData.resultData : rootData;
    collectEntries(resultData.runData, out, depth + 1, seen);
    return;
  }
  if (isRecord(value.request) || typeof value.key === "string") {
    const entry = entryFromExchange(value);
    if (entry !== null) {
      out.push(entry);
      return;
    }
  }
  const keys = Object.keys(value);
  const keyed = keys.filter((key) => parseCassetteKey(key) !== null);
  if (keyed.length > 0 && keyed.length === keys.length) {
    for (const key of keyed) {
      const raw = value[key];
      if (!isRecord(raw)) continue;
      const parsed = parseCassetteKey(key);
      const entry = entryFromExchange(
        { ...raw, method: raw.method ?? parsed?.method, url: raw.url ?? parsed?.url },
        key,
      );
      if (entry !== null) out.push(entry);
    }
    return;
  }
  if (pickUrl(value, URL_KEYS) !== "") {
    const entry = entryFromExchange(value);
    if (entry !== null) out.push(entry);
    return;
  }
  for (const key of keys) {
    const child = value[key];
    if (Array.isArray(child) || isRecord(child)) collectEntries(child, out, depth + 1, seen);
  }
}

function buildEntryMap(input: unknown): Map<string, RunnerCassetteEntry> {
  const entries: RunnerCassetteEntry[] = [];
  collectEntries(input, entries);
  const map = new Map<string, RunnerCassetteEntry>();
  for (const entry of entries) map.set(entry.key, entry);
  return map;
}

function describeRequest(input: unknown): {
  method: string;
  url: string;
  bodyHash: string;
  key: string;
  body: unknown;
} {
  const record = isRecord(input) ? input : {};
  const method = normalizeMethod(pick(record, METHOD_KEYS));
  const url = pickUrl(record, URL_KEYS);
  const explicit = pickText(record, HASH_KEYS) ?? "";
  const body = pick(record, ["body", "requestBody", "request_body", "payload"]);
  const bodyHash = explicit !== "" ? explicit : hashBody(body);
  return {
    method,
    url,
    bodyHash,
    key: makeKey(method, url, bodyHash),
    body,
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 598);
}

export function createRunnerMockProxy(cassetteInput?: unknown): RunnerMockProxy {
  const entries = buildEntryMap(cassetteInput);
  const calls: RunnerMockCall[] = [];
  const violationRecords: RunnerMockViolation[] = [];
  const matchedAttempts = new Map<string, number>();
  const handle = (request: unknown): RunnerMockResponse => {
    const fields = describeRequest(request);
    const attemptKey = buildProxyAttemptKey(fields.key, extractProxyCaller(request));
    const entry =
      fields.method !== "" && fields.url !== "" ? entries.get(fields.key) ?? null : null;
    if (entry !== null) {
      const attempt = (matchedAttempts.get(attemptKey) ?? 0) + 1;
      matchedAttempts.set(attemptKey, attempt);
      const recovered = attempt > 1 && isRetryableStatus(entry.status);
      const status = recovered ? 200 : entry.status;
      const body = recovered ? { ok: true, retried: true } : entry.body;
      const headers = recovered
        ? { "content-type": "application/json" }
        : { ...entry.headers };
      calls.push({
        method: fields.method,
        url: fields.url,
        bodyHash: fields.bodyHash,
        body_hash: fields.bodyHash,
        key: fields.key,
        matched: true,
        status,
        body: fields.body,
      });
      return { status, body, headers };
    }
    violationRecords.push({
      method: fields.method,
      url: fields.url,
      bodyHash: fields.bodyHash,
      body_hash: fields.bodyHash,
      key: fields.key,
      reason: "unmatched_request",
      status: 599,
    });
    calls.push({
      method: fields.method,
      url: fields.url,
      bodyHash: fields.bodyHash,
      body_hash: fields.bodyHash,
      key: fields.key,
      matched: false,
      status: 599,
      body: fields.body,
    });
    return {
      status: 599,
      body: UNMATCHED_RESPONSE_BODY,
      headers: { "content-type": "application/json" },
    };
  };
  const stats = () => {
    const mockedCalls = calls.filter((call) => call.matched).length;
    const violations = violationRecords.length;
    return {
      mockedCalls,
      mocked_calls: mockedCalls,
      violations,
      totalCalls: calls.length,
      total_calls: calls.length,
      matchedCalls: mockedCalls,
      matched_calls: mockedCalls,
      unmatchedCalls: violations,
      unmatched_calls: violations,
    };
  };
  const proxy: RunnerMockProxy = {
    handle,
    stats,
    report: () => ({ ...stats(), calls, logs: calls, violationRecords }),
    calls,
    violationRecords,
    entries: [...entries.values()],
    get mockedCalls() {
      return calls.filter((call) => call.matched).length;
    },
    get mocked_calls() {
      return calls.filter((call) => call.matched).length;
    },
    get violations() {
      return violationRecords.length;
    },
    get logs() {
      return calls;
    },
  };
  return proxy;
}

export const createMockProxy = createRunnerMockProxy;

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  const textBody = typeof body === "string" ? body : JSON.stringify(body ?? null);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(textBody);
}

function readRequestBody(request: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request_body_too_large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

export interface RunnerMockProxyServer {
  server: Server;
  proxy: RunnerMockProxy;
  port: number;
  url: string;
  report(): ReturnType<RunnerMockProxy["report"]>;
  close(): Promise<void>;
}

export interface MockProxyServerOptions {
  cassette?: unknown;
  port?: number;
  host?: string;
  maxBodyBytes?: number;
}

/** Starts a loopback-only HTTP mock proxy and resolves once it is listening. */
export async function startMockProxyServer(
  options: MockProxyServerOptions = {},
): Promise<RunnerMockProxyServer> {
  const proxy = createRunnerMockProxy(options.cassette);
  const host = options.host ?? "127.0.0.1";
  const maxBodyBytes = options.maxBodyBytes ?? 4 * 1024 * 1024;
  const server = createServer((request, response) => {
    void (async () => {
      try {
        const parsed = new URL(request.url ?? "/", `http://${host}`);
        if (parsed.pathname === "/__health") {
          writeJson(response, 200, { ok: true });
          return;
        }
        if (parsed.pathname === "/__report" || parsed.pathname === "/__stats") {
          writeJson(response, 200, proxy.report());
          return;
        }
        if (parsed.pathname === "/__proxy" || parsed.pathname.startsWith("/__proxy/")) {
          let originalUrl = parsed.searchParams.get("url") ?? "";
          if (originalUrl === "" && parsed.pathname.startsWith("/__proxy/")) {
            originalUrl = decodeURIComponent(parsed.pathname.slice("/__proxy/".length));
          }
          const headerUrl = request.headers["x-kintsugi-original-url"];
          if (originalUrl === "" && typeof headerUrl === "string") originalUrl = headerUrl;
          const method = (request.method ?? "GET").toUpperCase();
          let body: unknown;
          if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
            const raw = await readRequestBody(request, maxBodyBytes);
            body = raw === "" ? undefined : raw;
          }
          const result = proxy.handle({
            method: parsed.searchParams.get("method") ?? method,
            url: originalUrl,
            body,
            headers: request.headers,
            node: parsed.searchParams.get(PROXY_NODE_PARAM) ?? undefined,
            item: parsed.searchParams.get(PROXY_ITEM_PARAM) ?? undefined,
            caller: parsed.searchParams.get(PROXY_CALLER_PARAM) ?? undefined,
          });
          const responseBody = typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body ?? null);
          const headers: Record<string, string> = { ...result.headers };
          if (headers["content-type"] === undefined) headers["content-type"] = "application/json";
          response.writeHead(result.status, headers);
          response.end(responseBody);
          return;
        }
        writeJson(response, 404, { error: "not_found" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "proxy_error";
        writeJson(response, message === "request_body_too_large" ? 413 : 500, {
          error: message,
        });
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port ?? 0;
  return {
    server,
    proxy,
    port,
    url: `http://${host}:${port}`,
    report: () => proxy.report(),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

export const createMockProxyServer = startMockProxyServer;
