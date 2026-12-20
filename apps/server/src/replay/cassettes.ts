/**
 * Recorded HTTP cassettes (issue #98): deterministic request keying by
 * method, URL, and SHA-256 body hash, tolerant extraction of recorded
 * exchanges (flat, nested, wrappers, n8n runData), and an indexed lookup.
 * Pure domain module: no framework, SQL, or network imports.
 */
import { createHash } from "node:crypto";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
};
const pick = (r: Rec | null | undefined, keys: readonly string[]): unknown => {
  if (!r) return undefined;
  for (const k of keys) if (Object.hasOwn(r, k) && r[k] !== undefined) return r[k];
  return undefined;
};
const pickText = (r: Rec | null | undefined, keys: readonly string[]): string | null => {
  if (!r) return null;
  for (const k of keys) {
    const t = nonEmpty(r[k]);
    if (t !== null) return t;
  }
  return null;
};
const urlOf = (v: unknown): string => {
  if (typeof v === "string") return v.trim();
  if (v instanceof URL) return v.href.trim();
  if (isRec(v) && typeof v.href === "string") return v.href.trim();
  return "";
};
const pickUrl = (r: Rec | null | undefined, keys: readonly string[]): string => {
  if (!r) return "";
  for (const k of keys) {
    const u = urlOf(r[k]);
    if (u !== "") return u;
  }
  return "";
};

const METHOD_KEYS = ["method", "httpMethod", "http_method", "verb"] as const;
const REQ_METHOD_KEYS = ["requestMethod", "request_method", ...METHOD_KEYS] as const;
const URL_KEYS = ["url", "uri", "href", "endpoint"] as const;
const REQ_URL_KEYS = ["requestUrl", "request_url", ...URL_KEYS] as const;
const HASH_KEYS = [
  "bodyHash",
  "body_hash",
  "requestBodyHash",
  "request_body_hash",
  "bodySha256",
  "body_sha256",
] as const;
const REQ_BODY_KEYS = ["requestBody", "request_body"] as const;
const STATUS_KEYS = ["status", "statusCode", "status_code", "code"] as const;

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

const makeKey = (method: string, url: string, bodyHash: string): string =>
  `${method}:${url}:${bodyHash}`;
const normalizeMethod = (v: unknown): string =>
  typeof v === "string" ? v.trim().toUpperCase() : "";

function explicitHash(...sources: Array<Rec | null>): string {
  for (const source of sources) {
    const t = pickText(source, HASH_KEYS);
    if (t !== null) return t;
  }
  return "";
}

function parseCassetteKey(key: string): { method: string; url: string; bodyHash: string } | null {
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

export function normalizeMockRequest(input: unknown): NormalizedMockRequest | null {
  let source: Rec | null = isRec(input) ? input : null;
  if (
    source !== null &&
    isRec(source.request) &&
    pickText(source, METHOD_KEYS) === null &&
    pickUrl(source, URL_KEYS) === ""
  ) {
    source = source.request;
  }
  if (source === null) return null;
  const method = normalizeMethod(pick(source, METHOD_KEYS));
  const url = pickUrl(source, URL_KEYS);
  if (method === "" || url === "") return null;
  const explicit = explicitHash(source);
  const body = pick(source, ["body", ...REQ_BODY_KEYS, "payload"]);
  const bodyHash = explicit !== "" ? explicit : hashBody(body);
  return { key: makeKey(method, url, bodyHash), method, url, bodyHash, body_hash: bodyHash, body };
}

export function cassetteKey(request: unknown): string;
export function cassetteKey(method: unknown, url: unknown, bodyOrHash?: unknown, bodyHash?: unknown): string;
export function cassetteKey(first: unknown, second?: unknown, third?: unknown, fourth?: unknown): string {
  if (typeof first === "string" || second !== undefined) {
    const method = normalizeMethod(first);
    const url = urlOf(second);
    let hash: string;
    if (typeof fourth === "string" && fourth.trim() !== "") hash = fourth.trim();
    else if (typeof third === "string" && /^[a-f0-9]{64}$/i.test(third.trim())) hash = third.trim();
    else if (isRec(third) && explicitHash(third) !== "") hash = explicitHash(third);
    else hash = hashBody(third);
    return makeKey(method, url, hash);
  }
  const normalized = normalizeMockRequest(first);
  if (normalized !== null) return normalized.key;
  const record = isRec(first) ? first : null;
  const method = normalizeMethod(pick(record, METHOD_KEYS));
  const url = pickUrl(record, URL_KEYS);
  const explicit = explicitHash(record);
  const hash = explicit !== "" ? explicit : hashBody(pick(record, ["body", ...REQ_BODY_KEYS]));
  return makeKey(method, url, hash);
}
export const buildCassetteKey = cassetteKey;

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

interface EntryParts {
  method: unknown;
  url: unknown;
  body?: unknown;
  bodyHash?: string;
  status?: unknown;
  headers?: unknown;
  responseBody?: unknown;
}

function createEntry(parts: EntryParts): CassetteEntry | null {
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
  return isRec(record.response) ? record.response : isRec(record.res) ? record.res : isRec(record.reply) ? record.reply : null;
}

function isExchangeRecord(record: Rec): boolean {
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

function extractExchangeEntry(record: Rec): CassetteEntry | null {
  const request = requestNested(record);
  const response = responseNested(record);
  const keyInfo = typeof record.key === "string" ? parseCassetteKey(record.key) : null;
  const methodRaw = pickText(request, METHOD_KEYS) ?? pickText(record, REQ_METHOD_KEYS) ?? keyInfo?.method ?? "GET";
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

function extractKeyedEntries(record: Rec): CassetteEntry[] {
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
      headers: pick(responseSource, ["headers", "responseHeaders", "response_headers"]) ?? pick(value, ["headers"]),
      responseBody: pick(responseSource, ["body", "responseBody", "response_body", "data"]),
    });
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

export class Cassette {
  private readonly map = new Map<string, CassetteEntry>();

  constructor(entries: Iterable<CassetteEntry> = []) {
    for (const entry of entries) this.add(entry);
  }
  get entries(): CassetteEntry[] {
    return [...this.map.values()];
  }
  get size(): number {
    return this.map.size;
  }
  get length(): number {
    return this.map.size;
  }
  add(entry: CassetteEntry): void {
    if (!entry || typeof entry.key !== "string" || entry.key === "") return;
    this.map.set(entry.key, entry);
  }
  get(key: unknown): CassetteEntry | null {
    if (typeof key !== "string") return null;
    const trimmed = key.trim();
    const direct = this.map.get(trimmed);
    if (direct !== undefined) return direct;
    const parsed = parseCassetteKey(trimmed);
    return parsed === null ? null : this.map.get(makeKey(parsed.method, parsed.url, parsed.bodyHash)) ?? null;
  }
  has(key: unknown): boolean {
    return this.get(key) !== null;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
  match(request: unknown): CassetteEntry | null {
    const normalized = normalizeMockRequest(request);
    return normalized === null ? null : this.get(normalized.key);
  }
  lookup(requestOrMethod: unknown, url?: unknown, body?: unknown): CassetteEntry | null {
    if (typeof requestOrMethod === "string") {
      return this.get(cassetteKey(requestOrMethod, url, body));
    }
    return this.match(requestOrMethod);
  }
  toJSON(): CassetteEntry[] {
    return this.entries;
  }
  [Symbol.iterator](): Iterator<CassetteEntry> {
    return this.map.values();
  }
}

function runDataLocation(value: unknown): unknown {
  if (!isRec(value)) return undefined;
  if (isRec(value.data)) {
    if (isRec(value.data.resultData) && value.data.resultData.runData !== undefined) {
      return value.data.resultData.runData;
    }
    if (value.data.runData !== undefined) return value.data.runData;
  }
  if (isRec(value.resultData) && value.resultData.runData !== undefined) return value.resultData.runData;
  return value.runData;
}

function mergeNodeMaps(...sources: unknown[]): Map<string, Rec> {
  const map = new Map<string, Rec>();
  for (const source of sources) {
    if (!isRec(source)) continue;
    const candidates = [
      source.nodes,
      isRec(source.workflow) ? source.workflow.nodes : undefined,
      isRec(source.workflowData) ? source.workflowData.nodes : undefined,
    ];
    for (const nodes of candidates) {
      if (!Array.isArray(nodes)) continue;
      for (const node of nodes) {
        if (!isRec(node)) continue;
        const name = nonEmpty(node.name) ?? nonEmpty(node.id);
        if (name !== null) map.set(name, node);
      }
    }
  }
  return map;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

function parametersToRecord(list: unknown[]): Rec {
  const record: Rec = {};
  for (const item of list) {
    if (!isRec(item)) continue;
    const name = nonEmpty(item.name) ?? nonEmpty(item.key);
    if (name !== null) record[name] = item.value;
  }
  return record;
}

function nodeRequestBody(params: Rec): unknown {
  if (params.sendBody === false || params.send_body === false) return undefined;
  for (const key of ["jsonBody", "json_body"]) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== "") return parseMaybeJson(value);
  }
  for (const key of ["body", ...REQ_BODY_KEYS]) {
    const value = params[key];
    if (value !== undefined && value !== null) return parseMaybeJson(value);
  }
  for (const key of ["bodyParameters", "body_parameters"]) {
    const raw = params[key];
    if (Array.isArray(raw)) {
      const record = parametersToRecord(raw);
      if (Object.keys(record).length > 0) return record;
    } else if (isRec(raw)) {
      if (Array.isArray(raw.parameters)) {
        const record = parametersToRecord(raw.parameters);
        if (Object.keys(record).length > 0) return record;
      } else if (Object.keys(raw).length > 0) {
        return raw;
      }
    }
  }
  return undefined;
}

function nodeRequestContext(nodeDef: Rec | undefined): Rec | null {
  if (nodeDef === undefined || !isRec(nodeDef.parameters)) return null;
  const params = nodeDef.parameters;
  const url = urlOf(pick(params, URL_KEYS));
  if (url === "" || url.includes("{{") || url.startsWith("=")) return null;
  const methodRaw = pickText(params, METHOD_KEYS) ?? "GET";
  if (methodRaw.includes("{{") || methodRaw.startsWith("=")) return null;
  const request: Rec = { method: methodRaw.toUpperCase(), url };
  const body = nodeRequestBody(params);
  if (body !== undefined) request.body = body;
  return request;
}

function outputItems(data: unknown, depth = 0): unknown[] {
  if (depth > 6 || data === undefined || data === null) return [];
  if (Array.isArray(data)) return data.flatMap((entry) => outputItems(entry, depth + 1));
  if (!isRec(data)) return [];
  if (Object.hasOwn(data, "json")) return [data];
  const items: unknown[] = [];
  for (const branch of Object.values(data)) {
    if (Array.isArray(branch)) items.push(...outputItems(branch, depth + 1));
    else if (isRec(branch)) items.push(branch);
  }
  return items;
}

function entryFromRunItem(item: unknown): CassetteEntry | null {
  if (!isRec(item)) return null;
  if (isExchangeRecord(item)) return extractExchangeEntry(item);
  const json = isRec(item.json) ? item.json : item;
  if (json !== item && isExchangeRecord(json)) return extractExchangeEntry(json);
  if (isRec(json.request) && (isRec(json.response) || pick(json, STATUS_KEYS) !== undefined)) {
    const entry = extractExchangeEntry(json);
    if (entry !== null) return entry;
  }
  return null;
}

function processRun(run: unknown, nodeDef: Rec | undefined, out: CassetteEntry[]): void {
  if (!isRec(run)) return;
  const direct = entryFromRunItem(run);
  if (direct !== null) {
    out.push(direct);
    return;
  }
  const context = nodeRequestContext(nodeDef);
  const outputs = outputItems(run.data ?? run.output);
  if (context === null) {
    for (const item of outputs) {
      const entry = entryFromRunItem(item);
      if (entry !== null) out.push(entry);
    }
    return;
  }
  if (run.response !== undefined) {
    const entry = extractExchangeEntry({ request: context, response: run.response });
    if (entry !== null) out.push(entry);
  }
  for (const item of outputs) {
    const directItem = entryFromRunItem(item);
    if (directItem !== null) {
      out.push(directItem);
      continue;
    }
    if (!isRec(item)) continue;
    const json = isRec(item.json) ? item.json : item;
    const statusCode = pick(json, ["statusCode", "status_code"]);
    const hasStatus = statusCode !== undefined || typeof pick(json, ["status"]) === "number";
    const status = hasStatus ? pick(json, ["statusCode", "status_code", "status", "code"]) : 200;
    const headers = pick(json, ["headers"]) ?? (item !== json ? pick(item, ["headers"]) : undefined);
    let body: unknown;
    if (Object.hasOwn(json, "body")) body = json.body;
    else if (Object.hasOwn(json, "responseBody")) body = json.responseBody;
    else if (Object.hasOwn(json, "response_body")) body = json.response_body;
    else if (hasStatus) body = Object.hasOwn(json, "data") ? json.data : null;
    else body = json;
    const entry = extractExchangeEntry({ request: context, response: { status, headers, body } });
    if (entry !== null) out.push(entry);
  }
}

function extractRunData(runData: unknown, root: unknown, workflow: unknown, out: CassetteEntry[]): void {
  const nodes = mergeNodeMaps(workflow, root);
  if (Array.isArray(runData)) {
    for (const entry of runData) {
      if (!isRec(entry)) continue;
      const nodeName = nonEmpty(entry.nodeName) ?? nonEmpty(entry.name) ?? nonEmpty(entry.node);
      const nodeDef = nodeName !== null ? nodes.get(nodeName) : undefined;
      for (const run of Array.isArray(entry.runs) ? entry.runs : [entry]) processRun(run, nodeDef, out);
    }
    return;
  }
  if (!isRec(runData)) return;
  for (const [nodeName, runsValue] of Object.entries(runData)) {
    const nodeDef = nodes.get(nodeName);
    for (const run of Array.isArray(runsValue) ? runsValue : [runsValue]) processRun(run, nodeDef, out);
  }
}

const COLLECTION_KEYS = [
  "responses",
  "exchanges",
  "recorded",
  "entries",
  "cassettes",
  "calls",
  "records",
  "recordedResponses",
  "recorded_responses",
  "recordedExchanges",
  "recorded_exchanges",
  "http",
  "httpRequests",
  "http_requests",
  "exchange",
  "entry",
] as const;

function collectInto(
  value: unknown,
  out: CassetteEntry[],
  seen: WeakSet<object>,
  workflow: unknown,
  depth: number,
): void {
  if (depth > 8 || value === undefined || value === null) return;
  if (value instanceof Cassette) {
    out.push(...value.entries);
    return;
  }
  if (typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectInto(item, out, seen, workflow, depth + 1);
    return;
  }
  if (!isRec(value)) return;
  if (isRec(value.execution)) {
    const nestedRunData = runDataLocation(value.execution);
    if (nestedRunData !== undefined) {
      extractRunData(
        nestedRunData,
        value.execution,
        value.workflow ?? value.workflowData ?? workflow,
        out,
      );
      return;
    }
  }
  const runData = runDataLocation(value);
  if (runData !== undefined) {
    extractRunData(runData, value, value.workflow ?? workflow, out);
    return;
  }
  if (isExchangeRecord(value)) {
    const entry = extractExchangeEntry(value);
    if (entry !== null) out.push(entry);
    return;
  }
  let wrapperFound = false;
  for (const key of COLLECTION_KEYS) {
    if (!Object.hasOwn(value, key)) continue;
    const child = value[key];
    if (Array.isArray(child) || isRec(child)) {
      wrapperFound = true;
      collectInto(child, out, seen, workflow, depth + 1);
    }
  }
  if (wrapperFound) return;
  out.push(...extractKeyedEntries(value));
}

/** Builds a Cassette from recorded exchanges, wrappers, or execution runData. */
export function buildCassette(input?: unknown, workflow?: unknown): Cassette {
  const entries: CassetteEntry[] = [];
  collectInto(input, entries, new WeakSet<object>(), workflow, 0);
  return new Cassette(entries);
}
export const createCassette = buildCassette;
export const buildCassetteFromRecorded = buildCassette;

/** Builds a Cassette from an n8n execution's recorded runData responses. */
export function buildCassetteFromExecution(execution: unknown, workflow?: unknown): Cassette {
  return buildCassette(execution, workflow);
}
export const createCassetteFromExecution = buildCassetteFromExecution;

function looksLikeCassetteSource(value: unknown): boolean {
  if (value instanceof Cassette || Array.isArray(value)) return true;
  if (!isRec(value)) return false;
  if (
    typeof value.match === "function" ||
    typeof value.lookup === "function" ||
    typeof value.get === "function"
  ) {
    return true;
  }
  if (isExchangeRecord(value)) return true;
  for (const key of ["cassette", "cassettes", "recorded", "responses", "entries", "exchanges"]) {
    if (Object.hasOwn(value, key)) return true;
  }
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => parseCassetteKey(key) !== null);
}

/** Looks up a request against a Cassette or raw recorded exchange list. */
export function matchCassette(
  cassetteInput: unknown,
  requestInput: unknown,
  url?: unknown,
  body?: unknown,
): CassetteEntry | null {
  let cassetteSource = cassetteInput;
  let requestSource = requestInput;
  if (!looksLikeCassetteSource(cassetteSource) && looksLikeCassetteSource(requestSource)) {
    cassetteSource = requestInput;
    requestSource = cassetteInput;
  }
  const cassette = cassetteSource instanceof Cassette ? cassetteSource : buildCassette(cassetteSource);
  if (typeof requestSource === "string") {
    return cassette.get(cassetteKey(requestSource, url, body));
  }
  return cassette.match(requestSource);
}
export const lookupCassette = matchCassette;

export default buildCassette;
