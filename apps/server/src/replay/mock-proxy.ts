/**
 * Pure cassette-backed mock HTTP proxy (issue #98): answers recorded requests
 * without live egress, logs every call, and records unmatched requests as
 * violations with status 599. Framework-, SQL-, network-, and filesystem-free.
 */
import {
  Cassette,
  buildCassette,
  hashBody,
  normalizeMockRequest,
  type CassetteEntry,
  type NormalizedMockRequest,
} from "./cassettes.js";

export const UNMATCHED_RESPONSE_BODY = JSON.stringify({
  error: "unmatched_request",
  violation: true,
});

export interface MockProxyResponse {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

export interface MockProxyCall {
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  key: string;
  matched: boolean;
  status: number;
  body?: unknown;
}

export interface MockProxyViolation {
  method: string;
  url: string;
  bodyHash: string;
  body_hash: string;
  key: string;
  reason: "unmatched_request";
  status: 599;
}

export interface MockProxyStats {
  mockedCalls: number;
  mocked_calls: number;
  violations: number;
  totalCalls: number;
  total_calls: number;
  matchedCalls: number;
  matched_calls: number;
  unmatchedCalls: number;
  unmatched_calls: number;
}

export interface MockProxyReportInput {
  mockedCalls: number;
  mocked_calls: number;
  violations: number;
  logs: MockProxyCall[];
}

export interface MockProxyOptions {
  cassette?: unknown;
  cassettes?: unknown;
  recorded?: unknown;
  responses?: unknown;
  entries?: unknown;
  exchanges?: unknown;
  recordedResponses?: unknown;
  recorded_responses?: unknown;
  [key: string]: unknown;
}

export interface MockProxy {
  handle(request: unknown): MockProxyResponse;
  handleRequest(request: unknown): MockProxyResponse;
  handler(request: unknown): MockProxyResponse;
  readonly cassette: Cassette;
  readonly calls: MockProxyCall[];
  readonly requestLog: MockProxyCall[];
  readonly violationRecords: MockProxyViolation[];
  readonly mockedCalls: number;
  readonly mocked_calls: number;
  readonly violations: number;
  readonly logs: MockProxyCall[];
  stats(): MockProxyStats;
  toReportInput(): MockProxyReportInput;
  reset(): void;
}

const OPTION_KEYS = [
  "cassette",
  "cassettes",
  "recorded",
  "responses",
  "entries",
  "exchanges",
  "recordedResponses",
  "recorded_responses",
] as const;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveCassette(input: unknown): Cassette {
  if (input === undefined || input === null) return new Cassette();
  if (input instanceof Cassette) return input;
  if (isRecord(input)) {
    if (
      typeof input.match === "function" ||
      typeof input.lookup === "function" ||
      typeof input.get === "function"
    ) {
      return input as unknown as Cassette;
    }
    const sources = OPTION_KEYS.filter(
      (key) => Object.hasOwn(input, key) && input[key] !== undefined,
    ).map((key) => input[key]);
    if (sources.length === 1) return buildCassette(sources[0]);
    if (sources.length > 1) return buildCassette(sources);
  }
  return buildCassette(input);
}

function asEntry(value: unknown): CassetteEntry | null {
  return isRecord(value) ? (value as unknown as CassetteEntry) : null;
}

function lookupEntry(
  cassette: Cassette,
  normalized: NormalizedMockRequest,
): CassetteEntry | null {
  const candidate = cassette as unknown as {
    lookup?: (request: unknown) => unknown;
    match?: (request: unknown) => unknown;
    get?: (key: string) => unknown;
  };
  if (typeof candidate.lookup === "function") return asEntry(candidate.lookup(normalized));
  if (typeof candidate.match === "function") return asEntry(candidate.match(normalized));
  if (typeof candidate.get === "function") return asEntry(candidate.get(normalized.key));
  return null;
}

function responseStatus(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 200;
  const status = Math.trunc(numeric);
  return status >= 100 && status <= 599 ? status : 200;
}

function copyHeaders(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const headers: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") headers[key] = entry;
    else if (entry !== undefined && entry !== null) headers[key] = String(entry);
  }
  return headers;
}

function fallbackFields(request: unknown): NormalizedMockRequest {
  let source: UnknownRecord | null = isRecord(request) ? request : null;
  if (
    source !== null &&
    isRecord(source.request) &&
    typeof source.method !== "string" &&
    source.url === undefined
  ) {
    source = source.request;
  }
  const rawMethod = source?.method ?? source?.httpMethod ?? source?.http_method;
  const method = typeof rawMethod === "string" ? rawMethod.trim().toUpperCase() : "";
  const rawUrl = source?.url ?? source?.uri ?? source?.href;
  const url =
    typeof rawUrl === "string"
      ? rawUrl.trim()
      : rawUrl instanceof URL
        ? rawUrl.href.trim()
        : isRecord(rawUrl) && typeof rawUrl.href === "string"
          ? rawUrl.href.trim()
          : "";
  const rawHash = source?.bodyHash ?? source?.body_hash;
  const body = source?.body ?? source?.requestBody ?? source?.request_body;
  const bodyHash =
    typeof rawHash === "string" && rawHash.trim() !== ""
      ? rawHash.trim()
      : hashBody(body);
  return {
    method,
    url,
    bodyHash,
    body_hash: bodyHash,
    key: `${method}:${url}:${bodyHash}`,
    body,
  };
}

export function createMockProxy(input?: unknown): MockProxy {
  const cassette = resolveCassette(input);
  const calls: MockProxyCall[] = [];
  const violationRecords: MockProxyViolation[] = [];

  function handle(request: unknown): MockProxyResponse {
    const normalized = normalizeMockRequest(request);
    const fields = normalized ?? fallbackFields(request);
    const entry = normalized === null ? null : lookupEntry(cassette, normalized);
    if (entry !== null) {
      const status = responseStatus(entry.status);
      calls.push({
        method: fields.method,
        url: fields.url,
        bodyHash: fields.bodyHash,
        body_hash: fields.bodyHash,
        key: entry.key ?? fields.key,
        matched: true,
        status,
        body: fields.body,
      });
      return {
        status,
        body: entry.body,
        headers: copyHeaders(entry.headers),
      };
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
  }

  function stats(): MockProxyStats {
    const mockedCalls = calls.reduce((count, call) => count + (call.matched ? 1 : 0), 0);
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
  }

  function toReportInput(): MockProxyReportInput {
    const current = stats();
    return {
      mockedCalls: current.mockedCalls,
      mocked_calls: current.mocked_calls,
      violations: current.violations,
      logs: calls,
    };
  }

  function reset(): void {
    calls.length = 0;
    violationRecords.length = 0;
  }

  const proxy: Record<string, unknown> = {
    handle,
    handleRequest: handle,
    stats,
    toReportInput,
    reset,
    calls,
    violationRecords,
  };
  Object.defineProperties(proxy, {
    cassette: { enumerable: false, get: () => cassette },
    handler: { enumerable: false, value: handle },
    requestLog: { enumerable: false, get: () => calls },
    mockedCalls: {
      enumerable: true,
      get: () => calls.reduce((count, call) => count + (call.matched ? 1 : 0), 0),
    },
    mocked_calls: {
      enumerable: true,
      get: () => calls.reduce((count, call) => count + (call.matched ? 1 : 0), 0),
    },
    violations: { enumerable: true, get: () => violationRecords.length },
    logs: { enumerable: true, get: () => calls },
  });
  return proxy as unknown as MockProxy;
}

export const createMockHttpProxy = createMockProxy;

export type MockProxyHandler = {
  (request: unknown): MockProxyResponse;
  proxy: MockProxy;
  handle: (request: unknown) => MockProxyResponse;
  handleRequest: (request: unknown) => MockProxyResponse;
  handler: (request: unknown) => MockProxyResponse;
  readonly mockedCalls: number;
  readonly mocked_calls: number;
  readonly violations: number;
  readonly logs: MockProxyCall[];
  readonly calls: MockProxyCall[];
  readonly violationRecords: MockProxyViolation[];
};

export function createMockProxyHandler(input?: unknown): MockProxyHandler {
  const proxy = createMockProxy(input);
  const handler = ((request: unknown) => proxy.handle(request)) as MockProxyHandler;
  handler.proxy = proxy;
  handler.handle = proxy.handle;
  handler.handleRequest = proxy.handleRequest;
  handler.handler = handler;
  Object.defineProperties(handler, {
    mockedCalls: { enumerable: true, get: () => proxy.mockedCalls },
    mocked_calls: { enumerable: true, get: () => proxy.mocked_calls },
    violations: { enumerable: true, get: () => proxy.violations },
    logs: { enumerable: true, get: () => proxy.logs },
    calls: { enumerable: true, get: () => proxy.calls },
    violationRecords: { enumerable: true, get: () => proxy.violationRecords },
  });
  return handler;
}

export const createMockHttpProxyHandler = createMockProxyHandler;

export default createMockProxy;
