/**
 * Deterministic workflow preparation shared by both runner backends (issue
 * #99): strips real credentials and neutralizes node authentication, replaces
 * trigger entry points with a synthetic captured-payload node, and rewrites
 * HTTP request URLs to the loopback mock proxy.
 */
import { PROXY_ITEM_PARAM, PROXY_NODE_PARAM } from "./proxy-caller.js";

type UnknownRecord = Record<string, unknown>;

export const KINTSUGI_TRIGGER_NODE = "Kintsugi Trigger";
export const KINTSUGI_PAYLOAD_NODE = "Kintsugi Payload";

export interface TransformWorkflowOptions {
  payload?: unknown;
  proxyBase?: string;
  rewriteHttpUrls?: boolean;
  workflowId?: string;
}

export interface TransformedWorkflow {
  workflow: UnknownRecord;
  workflowId: string;
  triggerNodeName: string;
  payloadNodeName: string;
  originalNodeNames: string[];
  httpNodeNames: string[];
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTriggerNode(node: UnknownRecord): boolean {
  const type = String(node.type ?? "").toLowerCase();
  const name = String(node.name ?? "").toLowerCase();
  if (/trigger|webhook|start|cron|schedule/.test(type)) return true;
  return /webhook|trigger|^start$|^cron$|^schedule$/.test(name);
}

function isHttpNode(node: UnknownRecord): boolean {
  const type = String(node.type ?? "").toLowerCase();
  const name = String(node.name ?? "").toLowerCase();
  return /httprequest|http-request|http_request|httprequest|graphql|request/.test(type) ||
    /http|request|fetch|api/.test(name) && /http|request/.test(type);
}

const AUTH_TYPE_PARAMETER_KEYS = new Set([
  "genericauthtype",
  "nodecredentialtype",
  "credentialtype",
  "credentialid",
]);

function neutralizeAuthParameters(parameters: unknown): unknown {
  if (Array.isArray(parameters)) return parameters.map(neutralizeAuthParameters);
  if (!isRecord(parameters)) return parameters;
  const copy: UnknownRecord = {};
  for (const [key, entry] of Object.entries(parameters)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (normalized === "credentials") continue;
    if (normalized === "authentication") {
      copy[key] =
        typeof entry === "string" && entry.trim() !== "" && entry.trim().toLowerCase() !== "none"
          ? "none"
          : entry;
      continue;
    }
    if (AUTH_TYPE_PARAMETER_KEYS.has(normalized)) continue;
    copy[key] = neutralizeAuthParameters(entry);
  }
  return copy;
}

function stripValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripValue);
  if (!isRecord(value)) return value;
  const nodeLike = typeof value.name === "string" && typeof value.type === "string";
  const copy: UnknownRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (normalized === "credentials") continue;
    if (nodeLike && normalized === "parameters") {
      copy[key] = neutralizeAuthParameters(entry);
      continue;
    }
    copy[key] = stripValue(entry);
  }
  return copy;
}

/**
 * Drops every credential reference and neutralizes node authentication
 * parameters so the ephemeral n8n instance never resolves real or dangling
 * credentials during replay.
 */
export function stripWorkflowCredentials(workflow: unknown): UnknownRecord {
  const stripped = stripValue(workflow);
  return isRecord(stripped) ? stripped : { nodes: [], connections: {} };
}

export function buildCapturedPayloadCode(payload: unknown): string {
  const serialized = JSON.stringify(payload === undefined ? {} : payload)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return [
    `const data = ${serialized};`,
    "return [{ json: data && typeof data === \"object\" && !Array.isArray(data) ? data : { payload: data } }];",
  ].join("\n");
}

export function proxyCallerExpressionTail(nodeName?: unknown): string {
  if (typeof nodeName !== "string") return "";
  const trimmed = nodeName.trim();
  if (trimmed === "") return "";
  const encoded = encodeURIComponent(trimmed).replace(/'/g, "%27");
  return ` + '&${PROXY_NODE_PARAM}=${encoded}&${PROXY_ITEM_PARAM}=' + ($itemIndex || 0)`;
}

export function rewriteHttpUrl(
  value: unknown,
  proxyBase: string,
  nodeName?: string,
): unknown {
  if (typeof value !== "string" || value.trim() === "") return value;
  const base = `${proxyBase.replace(/\/+$/, "")}/__proxy?url=`;
  const tail = proxyCallerExpressionTail(nodeName);
  const wrapStatic = (plain: string): string =>
    tail === "" ? plain : `={{ '${plain.replace(/'/g, "%27")}'${tail} }}`;
  if (value.startsWith("=")) {
    const inner = value.slice(1);
    const fullExpression = /^\s*\{\{([\s\S]+)\}\}\s*$/.exec(inner);
    if (fullExpression !== null) {
      const expression = (fullExpression[1] ?? "").trim();
      return `={{ '${base}' + encodeURIComponent(${expression})${tail} }}`;
    }
    if (inner.includes("{{")) {
      const template = inner.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr: string) => `\${${expr}}`);
      return `={{ '${base}' + encodeURIComponent(\`${template}\`)${tail} }}`;
    }
    return wrapStatic(`${base}${encodeURIComponent(inner)}`);
  }
  if (/^\s*\{\{/.test(value) && value.includes("}}")) {
    const template = value.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr: string) => `\${${expr}}`);
    return `={{ '${base}' + encodeURIComponent(\`${template}\`)${tail} }}`;
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    return wrapStatic(`${base}${encodeURIComponent(value)}`);
  }
  return value;
}

const REQUEST_URL_PARAMETER_KEYS = new Set(["url", "requesturl", "uri", "endpoint"]);

function rewriteRequestUrlParameters(
  parameters: UnknownRecord,
  proxyBase: string,
  nodeName?: string,
): UnknownRecord {
  const copy: UnknownRecord = {};
  for (const [key, entry] of Object.entries(parameters)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    copy[key] =
      REQUEST_URL_PARAMETER_KEYS.has(normalized) && typeof entry === "string"
        ? rewriteHttpUrl(entry, proxyBase, nodeName)
        : entry;
  }
  return copy;
}

export function rewriteWorkflowHttpUrls(
  workflow: UnknownRecord,
  proxyBase: string,
): UnknownRecord {
  const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  return {
    ...workflow,
    nodes: nodes.map((node) => {
      if (!isRecord(node) || !isHttpNode(node)) return node;
      const rewritten: UnknownRecord = { ...node };
      if (isRecord(node.parameters)) {
        rewritten.parameters = rewriteRequestUrlParameters(
          node.parameters,
          proxyBase,
          typeof node.name === "string" ? node.name : undefined,
        );
      }
      return rewritten;
    }),
  };
}

function outgoingTargets(connections: UnknownRecord, from: string): string[] {
  const entry = connections[from];
  if (!isRecord(entry) || !Array.isArray(entry.main)) return [];
  const targets: string[] = [];
  for (const branch of entry.main) {
    if (!Array.isArray(branch)) continue;
    for (const target of branch) {
      if (isRecord(target) && typeof target.node === "string" && target.node !== "") {
        targets.push(target.node);
      }
    }
  }
  return targets;
}

function incomingSources(connections: UnknownRecord): Set<string> {
  const targets = new Set<string>();
  for (const from of Object.keys(connections)) {
    for (const target of outgoingTargets(connections, from)) targets.add(target);
  }
  return targets;
}

function link(from: string, to: string): UnknownRecord {
  return {
    [from]: {
      main: [[{ node: to, type: "main", index: 0 }]],
    },
  };
}

/**
 * Produces the sandbox workflow: synthetic manual trigger -> captured payload
 * code node -> original downstream roots, with triggers removed/rewired.
 */
export function transformWorkflow(
  inputWorkflow: unknown,
  options: TransformWorkflowOptions = {},
): TransformedWorkflow {
  const cleanWorkflow = stripWorkflowCredentials(inputWorkflow);
  const originalNodes = (Array.isArray(cleanWorkflow.nodes) ? cleanWorkflow.nodes : [])
    .filter(isRecord)
    .map((node) => ({ ...node }));
  const originalConnections = isRecord(cleanWorkflow.connections)
    ? { ...cleanWorkflow.connections }
    : {};
  const triggerNodes = originalNodes.filter(isTriggerNode);
  const triggerNames = new Set(triggerNodes.map((node) => String(node.name)));
  const nonTriggerNodes = originalNodes.filter((node) => !isTriggerNode(node));
  const nonTriggerNames = new Set(nonTriggerNodes.map((node) => String(node.name)));

  const roots: string[] = [];
  for (const trigger of triggerNodes) {
    for (const target of outgoingTargets(originalConnections, String(trigger.name))) {
      if (nonTriggerNames.has(target) && !roots.includes(target)) roots.push(target);
    }
  }
  if (roots.length === 0) {
    const incoming = incomingSources(originalConnections);
    for (const node of nonTriggerNodes) {
      const name = String(node.name);
      const hasNonTriggerSource = Object.keys(originalConnections).some(
        (from) => !triggerNames.has(from) && outgoingTargets(originalConnections, from).includes(name),
      );
      if (!incoming.has(name) || !hasNonTriggerSource) {
        if (!roots.includes(name)) roots.push(name);
      }
    }
  }
  if (roots.length === 0 && nonTriggerNodes.length > 0) {
    roots.push(String(nonTriggerNodes[0]?.name));
  }

  const triggerNode: UnknownRecord = {
    name: KINTSUGI_TRIGGER_NODE,
    type: "n8n-nodes-base.manualTrigger",
    typeVersion: 1,
    position: [-600, 0],
    parameters: {},
  };
  const payloadNode: UnknownRecord = {
    name: KINTSUGI_PAYLOAD_NODE,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position: [-400, 0],
    parameters: {
      jsCode: buildCapturedPayloadCode(options.payload ?? {}),
      kintsugiInjectedPayload: true,
    },
  };

  const connections: UnknownRecord = {};
  for (const [from, value] of Object.entries(originalConnections)) {
    if (triggerNames.has(from)) continue;
    if (!isRecord(value)) continue;
    const main = Array.isArray(value.main)
      ? value.main.map((branch) =>
          Array.isArray(branch)
            ? branch.filter(
                (target) =>
                  isRecord(target) &&
                  typeof target.node === "string" &&
                  !triggerNames.has(target.node),
              )
            : branch,
        )
      : value.main;
    connections[from] = { ...value, ...(main !== undefined ? { main } : {}) };
  }
  Object.assign(connections, link(KINTSUGI_TRIGGER_NODE, KINTSUGI_PAYLOAD_NODE));
  if (roots.length > 0) {
    connections[KINTSUGI_PAYLOAD_NODE] = {
      main: [[...roots.map((node) => ({ node, type: "main", index: 0 }))]],
    };
  }

  const workflowId =
    options.workflowId ??
    (typeof cleanWorkflow.id === "string" && cleanWorkflow.id.trim() !== ""
      ? cleanWorkflow.id.trim()
      : "kintsugi-replay");
  let workflow: UnknownRecord = {
    ...cleanWorkflow,
    id: workflowId,
    name: typeof cleanWorkflow.name === "string" && cleanWorkflow.name.trim() !== ""
      ? cleanWorkflow.name
      : "Kintsugi Replay",
    nodes: [triggerNode, payloadNode, ...nonTriggerNodes],
    connections,
    settings: isRecord(cleanWorkflow.settings) ? cleanWorkflow.settings : {},
  };
  if (options.rewriteHttpUrls !== false && typeof options.proxyBase === "string" && options.proxyBase !== "") {
    workflow = rewriteWorkflowHttpUrls(workflow, options.proxyBase);
  }
  const httpNodeNames = nonTriggerNodes
    .filter(isHttpNode)
    .map((node) => String(node.name));
  return {
    workflow,
    workflowId,
    triggerNodeName: KINTSUGI_TRIGGER_NODE,
    payloadNodeName: KINTSUGI_PAYLOAD_NODE,
    originalNodeNames: nonTriggerNodes.map((node) => String(node.name)),
    httpNodeNames,
  };
}

export const prepareWorkflow = transformWorkflow;
export { isTriggerNode, isHttpNode };
