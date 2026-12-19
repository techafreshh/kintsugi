/**
 * Tolerant diagnosis-signal primitives (issue #94): pure helpers that read
 * status codes, node names/types, error text, item counts, and paths from
 * arbitrary n8n execution, workflow, payload, or flat fixture shapes.
 * Never throws; no I/O, framework, SQL, or LLM imports.
 */
export interface NodeEvidence {
  name: string;
  type: string | null;
  status: string | null;
  itemsIn: number | null;
  itemsOut: number | null;
  errorMessage: string | null;
  isError: boolean;
  isEmptyOutput: boolean;
  path: string;
}

export interface TextEvidence {
  text: string;
  path: string;
  node: string | null;
  key: string;
  errorContext: boolean;
}

export type UnknownRecord = Record<string, unknown>;

export const MAX_DEPTH = 14;
export const MAX_TEXTS = 200;

const STATUS_KEYS = new Set([
  "status",
  "statuscode",
  "status_code",
  "httpstatus",
  "http_status",
  "httpcode",
  "http_code",
  "responsecode",
  "response_code",
  "statusnumber",
  "status_number",
  "code",
]);
const BODY_KEYS = new Set([
  "body",
  "responsebody",
  "response_body",
  "bodytext",
  "body_text",
  "output",
  "outputs",
  "response",
  "result",
  "json",
]);
const ERROR_KEYS = new Set([
  "error",
  "errormessage",
  "error_message",
  "message",
  "detail",
  "details",
  "reason",
  "cause",
  "description",
  "stack",
  "stderr",
]);
const ERROR_BRANCH_KEYS = new Set([
  "error",
  "errormessage",
  "error_message",
  "stack",
  "stderr",
]);
const BODY_BRANCH_KEYS = new Set([
  "body",
  "responsebody",
  "response_body",
  "bodytext",
  "body_text",
  "response",
]);
const SKIP_TEXT_KEYS = new Set([
  "id",
  "executionid",
  "execution_id",
  "workflowid",
  "workflow_id",
  "instanceid",
  "instance_id",
  "tenantid",
  "tenant_id",
  "failureid",
  "failure_id",
  "name",
  "nodename",
  "node_name",
  "node",
  "type",
  "nodetype",
  "node_type",
  "url",
  "uri",
  "baseurl",
  "base_url",
  "key",
  "token",
  "secret",
  "password",
]);
const STATUS_TEXT_PATTERNS = [
  /(?:http(?:\s+status)?(?:\s+code)?|status(?:\s+code)?|response(?:\s+code)?|returned|responded|failed with)\D{0,12}([45]\d{2})\b/i,
  /\b([45]\d{2})\s+(?:unauthorized|forbidden|too many requests|unprocessable(?: entity| content)?|bad request|not found|conflict|payload too large|internal server error|bad gateway|service unavailable|gateway timeout)\b/i,
];
const BARE_STATUS_PATTERN = /\b(400|401|403|404|409|413|422|429|500|502|503|504)\b/g;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function joinPath(base: string, key: string): string {
  if (key === "") return base;
  if (!base) return key;
  return key.startsWith("[") ? `${base}${key}` : `${base}.${key}`;
}

export function stringifyValue(value: unknown): string | null {
  if (typeof value === "string") return nonEmptyString(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return null;
  try {
    const seen = new WeakSet<object>();
    const json = JSON.stringify(value, (_key, entry: unknown) => {
      if (typeof entry === "object" && entry !== null) {
        if (seen.has(entry)) return "[Circular]";
        seen.add(entry);
      }
      return entry;
    });
    return typeof json === "string" && json.trim() !== "" ? json : null;
  } catch {
    return null;
  }
}

export function extractErrorText(value: unknown, depth = 0): string | null {
  if (depth > 4) return null;
  const direct = nonEmptyString(value);
  if (direct !== null) return direct;
  if (!isRecord(value)) return null;
  return (
    nonEmptyString(value.message) ??
    nonEmptyString(value.error) ??
    nonEmptyString(value.description) ??
    nonEmptyString(value.details) ??
    extractErrorText(value.error, depth + 1)
  );
}

export function countItems(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  let total = 0;
  for (const entry of value) {
    if (Array.isArray(entry)) total += countItems(entry);
    else total += 1;
  }
  return total;
}

export function countDataItems(data: unknown): number | null {
  if (!isRecord(data)) return null;
  let found = false;
  let total = 0;
  for (const branch of Object.values(data)) {
    if (Array.isArray(branch)) {
      found = true;
      total += countItems(branch);
    }
  }
  return found ? total : null;
}

export function numericStatus(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const leading = /^([1-5]\d{2})\b/.exec(trimmed);
  if (leading !== null) {
    const code = Number(leading[1]);
    if (code >= 100 && code <= 599) return code;
  }
  for (const pattern of STATUS_TEXT_PATTERNS) {
    const match = new RegExp(pattern.source, "i").exec(trimmed);
    if (match !== null) return Number(match[1]);
  }
  return null;
}

export function codesFromText(text: string, allowBare: boolean): number[] {
  const codes = new Set<number>();
  for (const pattern of STATUS_TEXT_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, "gi"))) {
      const code = Number(match[1]);
      if (code >= 400 && code <= 599) codes.add(code);
    }
  }
  if (allowBare) {
    for (const match of text.matchAll(BARE_STATUS_PATTERN)) {
      codes.add(Number(match[1]));
    }
  }
  return [...codes];
}

export function isStatusKey(key: string): boolean {
  return STATUS_KEYS.has(key);
}

export function isBodyKey(key: string): boolean {
  return BODY_KEYS.has(key);
}

export function isErrorKey(key: string): boolean {
  return ERROR_KEYS.has(key);
}

export function isErrorBranchKey(key: string): boolean {
  return ERROR_BRANCH_KEYS.has(key);
}

export function isBodyBranchKey(key: string): boolean {
  return BODY_BRANCH_KEYS.has(key);
}

export function isSkipTextKey(key: string): boolean {
  return SKIP_TEXT_KEYS.has(key);
}

export function explicitNodeName(record: UnknownRecord): string | null {
  return (
    nonEmptyString(record.node) ??
    nonEmptyString(record.nodeName) ??
    nonEmptyString(record.node_name) ??
    nonEmptyString(record.lastNodeExecuted) ??
    nonEmptyString(record.last_node_executed) ??
    nonEmptyString(record.lastNode) ??
    nonEmptyString(record.last_node)
  );
}

export function findInitialNode(value: unknown): { name: string; path: string } | null {
  if (!isRecord(value)) return null;
  const direct = explicitNodeName(value);
  if (direct !== null) {
    const key = [
      "node",
      "nodeName",
      "node_name",
      "lastNodeExecuted",
      "last_node_executed",
      "lastNode",
      "last_node",
    ].find((candidate) => nonEmptyString(value[candidate]) === direct);
    return { name: direct, path: key ?? "node" };
  }
  const nested: Array<[string, unknown]> = [
    ["payload", value.payload],
    ["failure.payload", isRecord(value.failure) ? value.failure.payload : undefined],
    ["execution", value.execution],
    [
      "execution.data.resultData",
      isRecord(value.execution) && isRecord(value.execution.data)
        ? value.execution.data.resultData
        : undefined,
    ],
  ];
  for (const [prefix, candidate] of nested) {
    if (!isRecord(candidate)) continue;
    const found = findInitialNode(candidate);
    if (found !== null) return { name: found.name, path: joinPath(prefix, found.path) };
  }
  return null;
}

export function indexWorkflowNodes(value: unknown, typeByName: Map<string, string>): void {
  if (!isRecord(value)) return;
  for (const key of ["workflow", "workflowData"]) {
    const nested = value[key];
    if (isRecord(nested)) indexWorkflowNodes(nested, typeByName);
  }
  const nodes = value.nodes;
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      if (!isRecord(node)) continue;
      const name = nonEmptyString(node.name) ?? nonEmptyString(node.id);
      const type = nonEmptyString(node.type);
      if (name !== null && type !== null) typeByName.set(name, type);
    }
  } else if (isRecord(nodes)) {
    for (const [key, node] of Object.entries(nodes)) {
      if (!isRecord(node)) continue;
      const name = nonEmptyString(node.name) ?? key;
      const type = nonEmptyString(node.type);
      if (type !== null) typeByName.set(name, type);
    }
  }
}

