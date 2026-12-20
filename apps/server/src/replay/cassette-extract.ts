/**
 * Tolerant recorded-exchange traversal (issue #98): walks flat/nested records,
 * wrapper collections, keyed maps, and n8n execution runData into cassette
 * entries. Pure domain module: no framework, SQL, or network imports.
 */
import {
  extractExchangeEntry,
  extractKeyedEntries,
  isExchangeRecord,
  isRec,
  nonEmpty,
  pick,
  pickText,
  pickUrl,
  urlOf,
  METHOD_KEYS,
  REQ_BODY_KEYS,
  STATUS_KEYS,
  URL_KEYS,
  type CassetteEntry,
  type Rec,
} from "./cassette-core.js";

function runDataLocation(value: Rec): unknown {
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

function extractRunData(
  runData: unknown,
  root: unknown,
  workflow: unknown,
  out: CassetteEntry[],
): void {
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

function isCassetteLike(value: object): value is { entries: CassetteEntry[] } {
  const record = value as Rec;
  return (
    typeof record.match === "function" &&
    typeof record.lookup === "function" &&
    Array.isArray(record.entries)
  );
}

function collectInto(
  value: unknown,
  out: CassetteEntry[],
  seen: WeakSet<object>,
  workflow: unknown,
  depth: number,
): void {
  if (depth > 8 || value === undefined || value === null) return;
  if (typeof value !== "object") return;
  if (isCassetteLike(value)) {
    out.push(...value.entries);
    return;
  }
  if (seen.has(value)) return;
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

/** Collects cassette entries from recorded exchanges, wrappers, or execution runData. */
export function collectRecordedEntries(input?: unknown, workflow?: unknown): CassetteEntry[] {
  const entries: CassetteEntry[] = [];
  collectInto(input, entries, new WeakSet<object>(), workflow, 0);
  return entries;
}
