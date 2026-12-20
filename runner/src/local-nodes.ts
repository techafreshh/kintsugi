/**
 * Deterministic local workflow node emulator (issue #99): executes the
 * common n8n node types (triggers, Code, Set/Edit Fields, IF, NoOp/Merge,
 * HTTP Request through the loopback cassette proxy) without host network
 * egress or external program execution.
 */
import http from "node:http";
import { evaluateCode, evaluateExpression } from "./expression-eval.js";
import { MAX_STRING_LENGTH } from "./expression-runtime.js";
import { KINTSUGI_PAYLOAD_NODE } from "./workflow-transform.js";

type UnknownRecord = Record<string, unknown>;

export interface LocalItem {
  json: unknown;
}

export interface LocalNodeContext {
  payload: unknown;
  proxy: { host: string; port: number };
  deadlineAt: number;
  nodeState: Map<string, unknown>;
  signal?: AbortSignal;
}

export interface LocalNodeOutcome {
  status: "success" | "error";
  items: LocalItem[];
  branches: LocalItem[][];
  output: unknown;
  error?: string;
}

export interface LocalNodeDefinition {
  name: string;
  type: string;
  parameters?: UnknownRecord;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  if (value === undefined) return value;
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function itemJson(item: LocalItem): unknown {
  return isRecord(item) && Object.hasOwn(item, "json") ? item.json : item;
}

function toItem(value: unknown): LocalItem {
  if (isRecord(value) && Object.hasOwn(value, "json")) {
    return { json: value.json };
  }
  return { json: value };
}

function buildNodeState(ctx: LocalNodeContext, currentItems: LocalItem[]): UnknownRecord {
  const state: UnknownRecord = {};
  for (const [name, json] of ctx.nodeState.entries()) {
    state[name] = { json };
  }
  state.current = { json: itemJson(currentItems[0] ?? { json: {} }) };
  return state;
}

function expressionScope(
  ctx: LocalNodeContext,
  items: LocalItem[],
  extra: UnknownRecord = {},
): UnknownRecord {
  const first = itemJson(items[0] ?? { json: {} });
  return {
    $json: first,
    $node: buildNodeState(ctx, items),
    $now: new Date(),
    ...extra,
  };
}

function evaluateExpressionInScope(
  expression: string,
  ctx: LocalNodeContext,
  items: LocalItem[],
  extra: UnknownRecord = {},
): unknown {
  return evaluateExpression(expression, {
    scope: expressionScope(ctx, items, extra),
    items,
    deadlineAt: ctx.deadlineAt,
    ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
  });
}

function interpolateTemplate(template: string, ctx: LocalNodeContext, items: LocalItem[]): string {
  if (template.length > MAX_STRING_LENGTH) throw new Error("string length limit exceeded");
  let projected = template.length;
  return template.replace(/\{\{([\s\S]*?)\}\}/g, (match, expr: string) => {
    const evaluated = evaluateExpressionInScope(expr.trim(), ctx, items);
    const text = typeof evaluated === "string" ? evaluated : JSON.stringify(evaluated) ?? "undefined";
    projected += text.length - match.length;
    if (projected > MAX_STRING_LENGTH) throw new Error("string length limit exceeded");
    return text;
  });
}

export function evaluateValue(
  value: unknown,
  ctx: LocalNodeContext,
  items: LocalItem[],
): unknown {
  if (typeof value === "string") {
    if (value.startsWith("=")) {
      const inner = value.slice(1);
      const full = /^\s*\{\{([\s\S]+)\}\}\s*$/.exec(inner);
      if (full !== null) {
        return evaluateExpressionInScope((full[1] ?? "").trim(), ctx, items);
      }
      if (inner.includes("{{") && inner.includes("}}")) {
        return interpolateTemplate(inner, ctx, items);
      }
      return evaluateExpressionInScope(inner, ctx, items);
    }
    if (value.includes("{{") && value.includes("}}")) {
      return interpolateTemplate(value, ctx, items);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => evaluateValue(entry, ctx, items));
  }
  if (isRecord(value)) {
    const evaluated: UnknownRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      evaluated[key] = evaluateValue(entry, ctx, items);
    }
    return evaluated;
  }
  return value;
}

function evaluateParameters(
  node: LocalNodeDefinition,
  ctx: LocalNodeContext,
  items: LocalItem[],
): UnknownRecord {
  const parameters = isRecord(node.parameters) ? node.parameters : {};
  return evaluateValue(parameters, ctx, items) as UnknownRecord;
}

function cloneItems(items: LocalItem[]): LocalItem[] {
  return items.map((item) => ({ json: cloneJson(itemJson(item)) }));
}

const SET_CONFIG_KEYS = new Set([
  "options",
  "keepOnlySet",
  "include",
  "mode",
  "values",
  "assignments",
  "parameters",
]);

function extractionAssignments(parameters: UnknownRecord): Array<{ name: string; value: unknown }> {
  const assignments: Array<{ name: string; value: unknown }> = [];
  const addEntry = (entry: unknown): void => {
    if (isRecord(entry)) {
      const name = typeof entry.name === "string" ? entry.name : null;
      if (name !== null) assignments.push({ name, value: entry.value });
    }
  };
  const addCollection = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) addEntry(entry);
      return;
    }
    if (!isRecord(value)) return;
    if (Array.isArray(value.assignments)) {
      for (const entry of value.assignments) addEntry(entry);
      return;
    }
    const typed = ["string", "number", "boolean", "object", "array"];
    const hasTyped = typed.some((key) => Array.isArray(value[key]));
    if (hasTyped) {
      for (const key of typed) {
        if (!Array.isArray(value[key])) continue;
        for (const entry of value[key] as unknown[]) addEntry(entry);
      }
      return;
    }
    for (const [name, entry] of Object.entries(value)) {
      if (isRecord(entry) && Object.hasOwn(entry, "value")) {
        assignments.push({ name, value: entry.value });
      } else {
        assignments.push({ name, value: entry });
      }
    }
  };
  addCollection(parameters.assignments);
  addCollection(parameters.values);
  if (assignments.length === 0) {
    for (const [key, value] of Object.entries(parameters)) {
      if (!SET_CONFIG_KEYS.has(key) && !key.startsWith("_")) {
        assignments.push({ name: key, value });
      }
    }
  }
  return assignments;
}

function executeSet(
  node: LocalNodeDefinition,
  items: LocalItem[],
  ctx: LocalNodeContext,
): LocalItem[] {
  const parameters = isRecord(node.parameters) ? node.parameters : {};
  const assignments = extractionAssignments(parameters);
  if (assignments.length === 0) return cloneItems(items);
  const options = isRecord(parameters.options) ? parameters.options : {};
  const keepOnly =
    parameters.keepOnlySet === true ||
    options.keepOnlySet === true ||
    options.onlyKeepSet === true;
  return items.map((item) => {
    const source = itemJson(item);
    const next: UnknownRecord = keepOnly
      ? {}
      : isRecord(source)
        ? { ...(cloneJson(source) as UnknownRecord) }
        : {};
    for (const assignment of assignments) {
      next[assignment.name] = evaluateValue(assignment.value, ctx, [item]);
    }
    return { json: next };
  });
}

function codeItems(result: unknown, inputs: LocalItem[]): LocalItem[] {
  if (result === undefined || result === null) return inputs;
  if (Array.isArray(result)) return result.map(toItem);
  if (isRecord(result) && Object.hasOwn(result, "json")) {
    return [{ json: result.json }];
  }
  return [{ json: result }];
}

async function executeCode(
  node: LocalNodeDefinition,
  items: LocalItem[],
  ctx: LocalNodeContext,
): Promise<LocalItem[]> {
  const parameters = isRecord(node.parameters) ? node.parameters : {};
  const code =
    parameters.jsCode ?? parameters.functionCode ?? parameters.code ?? parameters.value;
  if (typeof code !== "string" || code.trim() === "") return items;
  const result = evaluateCode(code, {
    scope: expressionScope(ctx, items, { items }),
    items,
    deadlineAt: ctx.deadlineAt,
    ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
  });
  return codeItems(result, items);
}

function conditionOperation(condition: UnknownRecord): {
  operation: string;
  left: unknown;
  right: unknown;
} {
  const operatorValue = condition.operator;
  const nestedOperator = isRecord(operatorValue)
    ? operatorValue.operation ?? operatorValue.type
    : operatorValue;
  const operator = String(
    nestedOperator ??
      condition.operation ??
      condition.condition ??
      condition.type ??
      "equals",
  )
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  const leftRaw =
    condition.leftValue ??
    condition.value1 ??
    condition.value ??
    condition.left;
  return {
    operation: operator,
    left: leftRaw,
    right: condition.rightValue ?? condition.value2 ?? condition.right,
  };
}

function evaluateCondition(
  condition: UnknownRecord,
  ctx: LocalNodeContext,
  items: LocalItem[],
): boolean {
  const { operation, left, right } = conditionOperation(condition);
  if (["regex", "matches", "notregex", "notmatches"].includes(operation)) {
    throw new Error("regex conditions are not supported in local runner backend");
  }
  const leftValue = evaluateValue(left, ctx, items);
  const rightValue = evaluateValue(right, ctx, items);
  const leftText = leftValue === null || leftValue === undefined ? "" : String(leftValue);
  const rightText = rightValue === null || rightValue === undefined ? "" : String(rightValue);
  if (["equals", "equal", "eq", "is"].includes(operation)) {
    if (typeof leftValue === "number" || typeof rightValue === "number") {
      return Number(leftValue) === Number(rightValue);
    }
    if (typeof leftValue === "boolean" || typeof rightValue === "boolean") {
      return leftText.toLowerCase() === rightText.toLowerCase();
    }
    return leftValue === rightValue || leftText === rightText;
  }
  if (["notequals", "notequal", "neq", "isnot"].includes(operation)) {
    return !evaluateCondition({ ...condition, operator: "equals" }, ctx, items);
  }
  if (["contains", "includes"].includes(operation)) return leftText.includes(rightText);
  if (["notcontains", "excludes"].includes(operation)) return !leftText.includes(rightText);
  if (operation === "startswith") return leftText.startsWith(rightText);
  if (operation === "endswith") return leftText.endsWith(rightText);
  if (["empty", "isempty"].includes(operation)) {
    return leftValue === "" || leftValue === null || leftValue === undefined ||
      (Array.isArray(leftValue) && leftValue.length === 0);
  }
  if (["notempty", "isnotempty", "exists"].includes(operation)) {
    return !evaluateCondition({ ...condition, operator: "empty" }, ctx, items);
  }
  if (["true", "istrue"].includes(operation)) return leftValue === true || leftText === "true";
  if (["false", "isfalse"].includes(operation)) return leftValue === false || leftText === "false";
  if (["larger", "greaterthan", "gt"].includes(operation)) {
    return Number(leftValue) > Number(rightValue);
  }
  if (["smaller", "lessthan", "lt"].includes(operation)) {
    return Number(leftValue) < Number(rightValue);
  }
  if (["largerequal", "greaterthanequal", "gte"].includes(operation)) {
    return Number(leftValue) >= Number(rightValue);
  }
  if (["smallerequal", "lessthanequal", "lte"].includes(operation)) {
    return Number(leftValue) <= Number(rightValue);
  }
  return Boolean(leftValue);
}

function executeIf(
  node: LocalNodeDefinition,
  items: LocalItem[],
  ctx: LocalNodeContext,
): LocalItem[][] {
  const parameters = isRecord(node.parameters) ? node.parameters : {};
  const conditionsRoot = isRecord(parameters.conditions) ? parameters.conditions : parameters;
  const rawConditions: unknown[] = [];
  if (Array.isArray(conditionsRoot.conditions)) {
    rawConditions.push(...conditionsRoot.conditions);
  }
  for (const key of ["boolean", "string", "number", "dateTime", "array", "object"]) {
    if (Array.isArray(conditionsRoot[key])) rawConditions.push(...conditionsRoot[key]);
  }
  const combinator = String(
    parameters.combinator ?? conditionsRoot.combinator ?? "and",
  )
    .trim()
    .toLowerCase();
  const trueItems: LocalItem[] = [];
  const falseItems: LocalItem[] = [];
  for (const item of items) {
    const match =
      rawConditions.length === 0
        ? true
        : combinator === "or"
          ? rawConditions.some((condition) =>
              isRecord(condition) ? evaluateCondition(condition, ctx, [item]) : false,
            )
          : rawConditions.every((condition) =>
              isRecord(condition) ? evaluateCondition(condition, ctx, [item]) : true,
            );
    if (match) trueItems.push(item);
    else falseItems.push(item);
  }
  return [trueItems, falseItems];
}

function proxyHeaders(parameters: UnknownRecord, ctx: LocalNodeContext, items: LocalItem[]): Record<string, string> {
  const headers: Record<string, string> = {};
  const raw = parameters.headerParameters ?? parameters.headers ?? parameters.header;
  const entries = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.parameters)
      ? raw.parameters
      : isRecord(raw)
        ? Object.entries(raw).map(([name, value]) => ({ name, value }))
        : [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const name = evaluateValue(entry.name ?? entry.key, ctx, items);
    if (typeof name !== "string" || name.trim() === "") continue;
    const value = evaluateValue(entry.value, ctx, items);
    if (value !== undefined && value !== null) headers[name] = String(value);
  }
  return headers;
}

function proxyRequestBody(parameters: UnknownRecord, ctx: LocalNodeContext, items: LocalItem[]): string | undefined {
  if (parameters.sendBody === false || parameters.send_body === false) return undefined;
  for (const key of ["jsonBody", "json_body", "body", "requestBody", "request_body"]) {
    if (Object.hasOwn(parameters, key) && parameters[key] !== undefined) {
      const evaluated = evaluateValue(parameters[key], ctx, items);
      if (typeof evaluated === "string") return evaluated;
      return JSON.stringify(evaluated);
    }
  }
  const bodyParameters = parameters.bodyParameters ?? parameters.body_parameters;
  if (isRecord(bodyParameters)) {
    const list = Array.isArray(bodyParameters.parameters)
      ? bodyParameters.parameters
      : null;
    if (list !== null) {
      const record: UnknownRecord = {};
      for (const entry of list) {
        if (!isRecord(entry)) continue;
        const name = evaluateValue(entry.name ?? entry.key, ctx, items);
        if (typeof name === "string") {
          record[name] = evaluateValue(entry.value, ctx, items);
        }
      }
      return Object.keys(record).length > 0 ? JSON.stringify(record) : undefined;
    }
    return JSON.stringify(evaluateValue(bodyParameters, ctx, items));
  }
  return undefined;
}

function parseResponseBody(text: string): unknown {
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function loopbackRequest(
  proxy: { host: string; port: number },
  method: string,
  originalUrl: string,
  body: string | undefined,
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new Error("execution aborted"));
      return;
    }
    const path = `/__proxy?url=${encodeURIComponent(originalUrl)}`;
    const requestHeaders: Record<string, string> = { ...headers };
    if (body !== undefined) {
      requestHeaders["content-length"] = String(Buffer.byteLength(body));
      if (!Object.keys(requestHeaders).some((key) => key.toLowerCase() === "content-type")) {
        requestHeaders["content-type"] = "application/json";
      }
    }
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const finishError = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const request = http.request(
      {
        host: proxy.host,
        port: proxy.port,
        path,
        method,
        headers: requestHeaders,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            status: response.statusCode ?? 500,
            headers: response.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        response.on("error", (error) => finishError(error));
      },
    );
    const onAbort = (): void => {
      request.destroy(new Error("execution aborted"));
    };
    timer = setTimeout(() => {
      request.destroy(new Error("proxy request timed out"));
    }, Math.max(1, timeoutMs));
    request.on("timeout", () => {
      request.destroy(new Error("proxy request timed out"));
    });
    request.on("error", (error) => finishError(error));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (body !== undefined) request.write(body);
    request.end();
  });
}

async function executeHttp(
  node: LocalNodeDefinition,
  items: LocalItem[],
  ctx: LocalNodeContext,
): Promise<LocalItem[]> {
  const outputs: LocalItem[] = [];
  for (const item of items) {
    const parameters = evaluateParameters(node, ctx, [item]);
    const rawMethod = parameters.method ?? parameters.requestMethod ?? parameters.httpMethod ?? "GET";
    const method = String(rawMethod || "GET").toUpperCase();
    const rawUrl = parameters.url ?? parameters.requestUrl ?? parameters.uri ?? "";
    const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
    if (url === "") throw new Error("HTTP Request node has no URL");
    const headers = proxyHeaders(parameters, ctx, [item]);
    const body = proxyRequestBody(parameters, ctx, [item]);
    const remaining = Math.max(1, ctx.deadlineAt - Date.now());
    const response = await loopbackRequest(
      ctx.proxy,
      method,
      url,
      body,
      headers,
      remaining,
      ctx.signal,
    );
    const parsed = parseResponseBody(response.text);
    const neverError =
      parameters.neverError === true ||
      parameters.continueOnFail === true ||
      (isRecord(parameters.options) &&
        isRecord(parameters.options.response) &&
        (parameters.options.response.neverError === true ||
          (isRecord(parameters.options.response.response) &&
            parameters.options.response.response.neverError === true)));
    if (response.status >= 400 && !neverError) {
      throw new Error(`Request failed with status code ${response.status}`);
    }
    outputs.push({
      json: isRecord(parsed) || Array.isArray(parsed) ? parsed : { body: parsed },
    });
  }
  return outputs;
}

export async function executeLocalNode(
  node: LocalNodeDefinition,
  inputItems: LocalItem[],
  ctx: LocalNodeContext,
): Promise<LocalNodeOutcome> {
  const type = String(node.type ?? "").toLowerCase();
  const parameters = isRecord(node.parameters) ? node.parameters : {};
  try {
    if (ctx.signal?.aborted === true) throw new Error("execution aborted");
    if (parameters.kintsugiInjectedPayload === true || node.name === KINTSUGI_PAYLOAD_NODE) {
      const data = ctx.payload;
      const item = {
        json:
          data !== null && typeof data === "object" && !Array.isArray(data)
            ? data
            : { payload: data },
      };
      return { status: "success", items: [item], branches: [[item]], output: [item.json] };
    }
    if (
      /trigger|webhook|start|cron|schedule/.test(type) ||
      /trigger|webhook/.test(String(node.name ?? "").toLowerCase())
    ) {
      const output = cloneItems(inputItems.length > 0 ? inputItems : [{ json: ctx.payload }]);
      return {
        status: "success",
        items: output,
        branches: [output],
        output: output.map((item) => itemJson(item)),
      };
    }
    if (/code|function/.test(type)) {
      const output = await executeCode(node, inputItems, ctx);
      ctx.nodeState.set(node.name, itemJson(output[0] ?? { json: {} }));
      return {
        status: "success",
        items: output,
        branches: [output],
        output: output.map((item) => itemJson(item)),
      };
    }
    if (/set|editfields/.test(type)) {
      const output = executeSet(node, inputItems, ctx);
      ctx.nodeState.set(node.name, itemJson(output[0] ?? { json: {} }));
      return {
        status: "success",
        items: output,
        branches: [output],
        output: output.map((item) => itemJson(item)),
      };
    }
    if (/httprequest|http-request|http_request/.test(type) || /\bhttp\b/.test(type)) {
      const output = await executeHttp(node, inputItems, ctx);
      ctx.nodeState.set(node.name, itemJson(output[0] ?? { json: {} }));
      return {
        status: "success",
        items: output,
        branches: [output],
        output: output.map((item) => itemJson(item)),
      };
    }
    if (/^.*\bif\b$/.test(type) || type.endsWith(".if") || type === "if") {
      const branches = executeIf(node, inputItems, ctx);
      const flattened = branches.flat();
      return {
        status: "success",
        items: flattened,
        branches,
        output: flattened.map((item) => itemJson(item)),
      };
    }
    if (/merge/.test(type)) {
      const output = cloneItems(inputItems);
      ctx.nodeState.set(node.name, itemJson(output[0] ?? { json: {} }));
      return {
        status: "success",
        items: output,
        branches: [output],
        output: output.map((item) => itemJson(item)),
      };
    }
    const passthrough = cloneItems(inputItems);
    ctx.nodeState.set(node.name, itemJson(passthrough[0] ?? { json: {} }));
    return {
      status: "success",
      items: passthrough,
      branches: [passthrough],
      output: passthrough.map((item) => itemJson(item)),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      status: "error",
      items: [],
      branches: [[]],
      output: null,
      error: message,
    };
  }
}
