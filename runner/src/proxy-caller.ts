/**
 * Caller identity contract for the runner cassette mock proxy (issue #481):
 * scopes retry-recovery attempt counts to the node/item (or explicit caller)
 * that issued a request without changing cassette lookup keys or call logs.
 */
type UnknownRecord = Record<string, unknown>;

export const PROXY_NODE_PARAM = "node";
export const PROXY_ITEM_PARAM = "item";
export const PROXY_CALLER_PARAM = "caller";

export const PROXY_NODE_HEADER = "x-kintsugi-node";
export const PROXY_ITEM_HEADER = "x-kintsugi-item";
export const PROXY_CALLER_HEADER = "x-kintsugi-caller";

export interface ProxyCallerParts {
  caller?: unknown;
  node?: unknown;
  item?: unknown;
}

export interface ProxyCallerIdentity {
  caller: string;
  node: string;
  item: string;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function proxyCallerText(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? "" : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

export function buildProxyCallerKey(parts: ProxyCallerParts): string {
  const caller = proxyCallerText(parts.caller);
  if (caller !== "") return `caller:${caller}`;
  const node = proxyCallerText(parts.node);
  const item = proxyCallerText(parts.item);
  if (node === "" && item === "") return "";
  return `node:${node}\u0000item:${item}`;
}

export function buildProxyAttemptKey(
  requestKey: string,
  parts: ProxyCallerParts,
): string {
  const callerKey = buildProxyCallerKey(parts);
  return callerKey === "" ? requestKey : `${requestKey}|${callerKey}`;
}

const CALLER_KEYS = ["caller", "callerId", "caller_id"] as const;
const NODE_KEYS = ["node", "nodeName", "node_name"] as const;
const ITEM_KEYS = ["item", "itemIndex", "item_index"] as const;

function headerText(headers: unknown, name: string): string {
  if (!isRecord(headers)) return "";
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const raw = Array.isArray(value) ? value[0] : value;
    const parsed = proxyCallerText(raw);
    if (parsed !== "") return parsed;
  }
  return "";
}

function pickField(
  record: UnknownRecord,
  keys: readonly string[],
  headers: unknown,
  headerName: string,
): string {
  for (const key of keys) {
    const value = proxyCallerText(record[key]);
    if (value !== "") return value;
  }
  return headerText(headers, headerName);
}

export function extractProxyCaller(request: unknown): ProxyCallerIdentity {
  if (!isRecord(request)) return { caller: "", node: "", item: "" };
  const headers = request.headers;
  return {
    caller: pickField(request, CALLER_KEYS, headers, PROXY_CALLER_HEADER),
    node: pickField(request, NODE_KEYS, headers, PROXY_NODE_HEADER),
    item: pickField(request, ITEM_KEYS, headers, PROXY_ITEM_HEADER),
  };
}

export function appendProxyCallerQuery(
  target: string,
  parts: ProxyCallerParts,
): string {
  const params: Array<[string, string]> = [];
  const caller = proxyCallerText(parts.caller);
  const node = proxyCallerText(parts.node);
  const item = proxyCallerText(parts.item);
  if (caller !== "") params.push([PROXY_CALLER_PARAM, caller]);
  if (node !== "") params.push([PROXY_NODE_PARAM, node]);
  if (item !== "") params.push([PROXY_ITEM_PARAM, item]);
  if (params.length === 0) return target;
  const separator = target.includes("?") ? "&" : "?";
  const query = params
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${target}${separator}${query}`;
}
