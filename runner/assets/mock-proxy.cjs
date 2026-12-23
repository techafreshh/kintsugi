"use strict";
/**
 * Dependency-free loopback cassette mock proxy copied into the ephemeral n8n
 * container (issue #99). Answers recorded requests, returns HTTP 599 for
 * unmatched URLs, logs calls, and never performs outbound network calls.
 */
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");

const PORT = Number(process.env.KINTSUGI_PROXY_PORT || 18080);
const HOST = process.env.KINTSUGI_HOST || "127.0.0.1";
const CASSETTE_PATH = process.env.KINTSUGI_CASSETTE || "";
const UNMATCHED_BODY = JSON.stringify({ error: "unmatched_request", violation: true });

function isRec(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function pick(record, keys) {
  if (!isRec(record)) return undefined;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}
function pickText(record, keys) {
  if (!isRec(record)) return null;
  for (const key of keys) {
    const value = text(record[key]);
    if (value !== null) return value;
  }
  return null;
}
function urlOf(value) {
  if (typeof value === "string") return value.trim();
  if (isRec(value) && typeof value.href === "string") return value.href.trim();
  return "";
}
function pickUrl(record, keys) {
  if (!isRec(record)) return "";
  for (const key of keys) {
    const value = urlOf(record[key]);
    if (value !== "") return value;
  }
  return "";
}
const METHOD_KEYS = ["method", "httpMethod", "http_method", "verb"];
const URL_KEYS = ["url", "uri", "href", "endpoint"];
const STATUS_KEYS = ["status", "statusCode", "status_code", "code"];
const HASH_KEYS = ["bodyHash", "body_hash", "requestBodyHash", "request_body_hash"];

function hashBody(body) {
  const hash = createHash("sha256");
  if (body === undefined || body === null) return hash.digest("hex");
  if (typeof body === "string") return hash.update(body, "utf8").digest("hex");
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return hash.update(body).digest("hex");
  let serialized;
  try {
    serialized = JSON.stringify(body);
  } catch {
    serialized = String(body);
  }
  return hash.update(serialized || "", "utf8").digest("hex");
}
function normalizeMethod(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}
function makeKey(method, url, bodyHash) {
  return `${method}:${url}:${bodyHash}`;
}
const PROXY_NODE_PARAM = "node";
const PROXY_ITEM_PARAM = "item";
const PROXY_CALLER_PARAM = "caller";
const PROXY_NODE_HEADER = "x-kintsugi-node";
const PROXY_ITEM_HEADER = "x-kintsugi-item";
const PROXY_CALLER_HEADER = "x-kintsugi-caller";
const CALLER_KEYS = ["caller", "callerId", "caller_id"];
const NODE_KEYS = ["node", "nodeName", "node_name"];
const ITEM_KEYS = ["item", "itemIndex", "item_index"];
function proxyCallerText(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? "" : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
function buildProxyCallerKey(parts) {
  const caller = proxyCallerText(parts.caller);
  if (caller !== "") return `caller:${caller}`;
  const node = proxyCallerText(parts.node);
  const item = proxyCallerText(parts.item);
  if (node === "" && item === "") return "";
  return `node:${node}\u0000item:${item}`;
}
function buildProxyAttemptKey(requestKey, parts) {
  const callerKey = buildProxyCallerKey(parts);
  return callerKey === "" ? requestKey : `${requestKey}|${callerKey}`;
}
function headerText(headers, name) {
  if (!isRec(headers)) return "";
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const raw = Array.isArray(value) ? value[0] : value;
    const parsed = proxyCallerText(raw);
    if (parsed !== "") return parsed;
  }
  return "";
}
function pickCallerField(record, keys, headers, headerName) {
  for (const key of keys) {
    const value = proxyCallerText(record[key]);
    if (value !== "") return value;
  }
  return headerText(headers, headerName);
}
function extractProxyCaller(request) {
  if (!isRec(request)) return { caller: "", node: "", item: "" };
  const headers = request.headers;
  return {
    caller: pickCallerField(request, CALLER_KEYS, headers, PROXY_CALLER_HEADER),
    node: pickCallerField(request, NODE_KEYS, headers, PROXY_NODE_HEADER),
    item: pickCallerField(request, ITEM_KEYS, headers, PROXY_ITEM_HEADER),
  };
}
function parseKey(key) {
  const trimmed = String(key || "").trim();
  const first = trimmed.indexOf(":");
  const last = trimmed.lastIndexOf(":");
  if (first <= 0 || last <= first) return null;
  const method = trimmed.slice(0, first).trim().toUpperCase();
  const url = trimmed.slice(first + 1, last).trim();
  const bodyHash = trimmed.slice(last + 1).trim();
  if (!method || !url || !bodyHash || !url.includes("://")) return null;
  return { method, url, bodyHash };
}
function normalizeStatus(value, fallback = 200) {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const status = Math.trunc(numeric);
  return status >= 100 && status <= 599 ? status : fallback;
}
function normalizeHeaders(value) {
  const headers = {};
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (Array.isArray(entry) && entry.length >= 2 && text(entry[0])) {
        headers[text(entry[0])] = String(entry[1] ?? "");
      } else if (isRec(entry)) {
        const name = text(entry.name) || text(entry.key);
        if (name) headers[name] = String(entry.value ?? "");
      }
    }
    return headers;
  }
  if (!isRec(value)) return headers;
  for (const [name, entry] of Object.entries(value)) {
    if (entry !== undefined && entry !== null) headers[name] = String(entry);
  }
  return headers;
}
function entryFromRecord(record, fallbackKey) {
  const request = isRec(record.request) ? record.request : isRec(record.req) ? record.req : null;
  const response = isRec(record.response)
    ? record.response
    : isRec(record.res)
      ? record.res
      : null;
  const keyInfo =
    typeof record.key === "string"
      ? parseKey(record.key)
      : fallbackKey
        ? parseKey(fallbackKey)
        : null;
  const method = normalizeMethod(
    pick(request, METHOD_KEYS) ||
      pick(record, ["requestMethod", "request_method"].concat(METHOD_KEYS)) ||
      (keyInfo && keyInfo.method) ||
      "GET",
  );
  const url =
    pickUrl(request, URL_KEYS) ||
    pickUrl(record, ["requestUrl", "request_url"].concat(URL_KEYS)) ||
    (keyInfo && keyInfo.url) ||
    "";
  if (!url) return null;
  const requestBody =
    pick(request, ["body", "requestBody", "request_body"]) !== undefined
      ? pick(request, ["body", "requestBody", "request_body"])
      : pick(record, ["requestBody", "request_body"]) !== undefined
        ? pick(record, ["requestBody", "request_body"])
        : response !== null
          ? pick(record, ["body"])
          : undefined;
  const explicit =
    pickText(request, HASH_KEYS) || pickText(record, HASH_KEYS) || (keyInfo && keyInfo.bodyHash) || "";
  const bodyHash = explicit || hashBody(requestBody);
  const statusRaw =
    pick(response, STATUS_KEYS) !== undefined
      ? pick(response, STATUS_KEYS)
      : pick(record, ["responseStatus", "response_status"].concat(STATUS_KEYS));
  let body;
  if (isRec(response)) {
    const nested = pick(response, ["body", "responseBody", "response_body", "data", "text"]);
    body = nested !== undefined ? nested : null;
  } else if (pick(record, ["responseBody", "response_body"]) !== undefined) {
    body = pick(record, ["responseBody", "response_body"]);
  } else {
    body = pick(record, ["body"]);
    if (body === undefined) body = null;
  }
  return {
    key: makeKey(method, url, bodyHash),
    method,
    url,
    bodyHash,
    status: normalizeStatus(statusRaw),
    headers: normalizeHeaders(pick(response, ["headers"]) || pick(record, ["headers"])),
    body,
  };
}
function collect(input, out, depth, seen) {
  if (!input || depth > 6) return;
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return;
    }
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isRec(item) && (isRec(item.request) || typeof item.key === "string" || item.url !== undefined)) {
        const entry = entryFromRecord(item);
        if (entry) out.push(entry);
        else collect(item, out, depth + 1, seen);
      } else {
        collect(item, out, depth + 1, seen);
      }
    }
    return;
  }
  if (!isRec(value)) return;
  const wrappers = [
    "cassette", "cassettes", "recorded", "responses", "entries", "exchanges",
    "recordedResponses", "recorded_responses", "recordedExchanges", "recorded_exchanges",
    "calls", "records", "http",
  ];
  for (const key of wrappers) {
    if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined) {
      collect(value[key], out, depth + 1, seen);
      return;
    }
  }
  if (isRec(value.runData) || isRec(value.data) || isRec(value.resultData)) {
    const root = isRec(value.data) ? value.data : value;
    const resultData = isRec(root.resultData) ? root.resultData : root;
    collect(resultData.runData, out, depth + 1, seen);
    return;
  }
  if (isRec(value.request) || typeof value.key === "string") {
    const entry = entryFromRecord(value);
    if (entry) {
      out.push(entry);
      return;
    }
  }
  const keys = Object.keys(value);
  const keyed = keys.filter((key) => parseKey(key) !== null);
  if (keyed.length > 0 && keyed.length === keys.length) {
    for (const key of keyed) {
      if (!isRec(value[key])) continue;
      const parsed = parseKey(key);
      const entry = entryFromRecord(
        Object.assign({}, value[key], {
          method: value[key].method || (parsed && parsed.method),
          url: value[key].url || (parsed && parsed.url),
        }),
        key,
      );
      if (entry) out.push(entry);
    }
    return;
  }
  if (pickUrl(value, URL_KEYS)) {
    const entry = entryFromRecord(value);
    if (entry) out.push(entry);
    return;
  }
  for (const key of keys) {
    const child = value[key];
    if (Array.isArray(child) || isRec(child)) collect(child, out, depth + 1, seen);
  }
}

let cassetteData = [];
if (CASSETTE_PATH) {
  try {
    cassetteData = JSON.parse(readFileSync(CASSETTE_PATH, "utf8"));
  } catch {
    cassetteData = [];
  }
}
const entries = new Map();
const collected = [];
collect(cassetteData, collected, 0, new WeakSet());
for (const entry of collected) entries.set(entry.key, entry);

const calls = [];
const violations = [];
const matchedAttempts = new Map();

function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 598);
}

function handleRequest(request) {
  const method = normalizeMethod(pick(request, METHOD_KEYS));
  const url = pickUrl(request, URL_KEYS);
  const explicit = pickText(request, HASH_KEYS) || "";
  const body = pick(request, ["body", "requestBody", "request_body", "payload"]);
  const bodyHash = explicit || hashBody(body);
  const key = makeKey(method, url, bodyHash);
  const attemptKey = buildProxyAttemptKey(key, extractProxyCaller(request));
  const entry = entries.get(key) || null;
  if (entry) {
    const attempt = (matchedAttempts.get(attemptKey) || 0) + 1;
    matchedAttempts.set(attemptKey, attempt);
    const recovered = attempt > 1 && isRetryableStatus(entry.status);
    const status = recovered ? 200 : entry.status;
    const responseBody = recovered ? { ok: true, retried: true } : entry.body;
    const headers = recovered
      ? { "content-type": "application/json" }
      : Object.assign({}, entry.headers);
    calls.push({
      method, url, bodyHash, body_hash: bodyHash, key,
      matched: true, status, body,
    });
    return { status, body: responseBody, headers };
  }
  violations.push({ method, url, bodyHash, body_hash: bodyHash, key, reason: "unmatched_request", status: 599 });
  calls.push({
    method, url, bodyHash, body_hash: bodyHash, key,
    matched: false, status: 599, body,
  });
  return { status: 599, body: UNMATCHED_BODY, headers: { "content-type": "application/json" } };
}

function stats() {
  const mockedCalls = calls.filter((call) => call.matched).length;
  return {
    mockedCalls,
    mocked_calls: mockedCalls,
    violations: violations.length,
    totalCalls: calls.length,
    total_calls: calls.length,
    calls,
    logs: calls,
    violationRecords: violations,
  };
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request_body_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function respond(res, status, body) {
  const textBody = typeof body === "string" ? body : JSON.stringify(body === undefined ? null : body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(textBody);
}

const server = createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url || "/", `http://${HOST}`);
    if (parsed.pathname === "/__health") {
      respond(res, 200, { ok: true });
      return;
    }
    if (parsed.pathname === "/__report" || parsed.pathname === "/__stats") {
      respond(res, 200, stats());
      return;
    }
    if (parsed.pathname === "/__proxy" || parsed.pathname.startsWith("/__proxy/")) {
      let originalUrl = parsed.searchParams.get("url") || "";
      if (!originalUrl && parsed.pathname.startsWith("/__proxy/")) {
        originalUrl = decodeURIComponent(parsed.pathname.slice("/__proxy/".length));
      }
      const headerUrl = req.headers["x-kintsugi-original-url"];
      if (!originalUrl && typeof headerUrl === "string") originalUrl = headerUrl;
      const method = (req.method || "GET").toUpperCase();
      let body;
      if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
        const raw = await readBody(req, 4 * 1024 * 1024);
        body = raw === "" ? undefined : raw;
      }
      const result = handleRequest({
        method: parsed.searchParams.get("method") || method,
        url: originalUrl,
        body,
        headers: req.headers,
        node: parsed.searchParams.get(PROXY_NODE_PARAM) || undefined,
        item: parsed.searchParams.get(PROXY_ITEM_PARAM) || undefined,
        caller: parsed.searchParams.get(PROXY_CALLER_PARAM) || undefined,
      });
      const textBody = typeof result.body === "string"
        ? result.body
        : JSON.stringify(result.body === undefined ? null : result.body);
      const headers = Object.assign({}, result.headers);
      if (!headers["content-type"]) headers["content-type"] = "application/json";
      res.writeHead(result.status, headers);
      res.end(textBody);
      return;
    }
    respond(res, 404, { error: "not_found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "proxy_error";
    respond(res, message === "request_body_too_large" ? 413 : 500, { error: message });
  }
});

server.listen(PORT, HOST);
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
