/**
 * Tolerant fixture traversal (issue #94): walks arbitrary failure records,
 * artifact documents, n8n executions, workflows, and flat fixtures to collect
 * normalized HTTP, node, and text signals. Never throws; produces raw signal
 * records that `evidence.ts` turns into exact evidence pointers.
 */
import {
  MAX_DEPTH,
  MAX_TEXTS,
  codesFromText,
  countDataItems,
  explicitNodeName,
  extractErrorText,
  findInitialNode,
  indexWorkflowNodes,
  isBodyBranchKey,
  isBodyKey,
  isErrorBranchKey,
  isErrorKey,
  isRecord,
  isSkipTextKey,
  isStatusKey,
  joinPath,
  nonEmptyString,
  numberValue,
  numericStatus,
  stringifyValue,
  type NodeEvidence,
  type TextEvidence,
  type UnknownRecord,
} from "./evidence-signals.js";

export interface RawHttpSignal {
  code: number;
  node: string | null;
  path: string;
  rawQuote: string;
  fromBody: boolean;
}

export interface CollectedSignals {
  http: RawHttpSignal[];
  nodes: NodeEvidence[];
  textEntries: TextEvidence[];
}

interface NodeBuilder {
  name: string;
  type: string | null;
  status: string | null;
  itemsIn: number | null;
  itemsOut: number | null;
  errorMessage: string | null;
  isError: boolean;
  path: string;
}

interface StatusObservation {
  code: number;
  path: string;
  node: string | null;
  quote: string;
  key: string;
}

interface BodyCandidate {
  path: string;
  node: string | null;
  text: string;
  key: string;
}

function scoreObservation(observation: StatusObservation): number {
  return (
    (observation.quote.length > 8 ? 3 : 0) +
    (isErrorKey(observation.key) || isBodyKey(observation.key) ? 2 : 0) +
    (observation.key === "status" || observation.key === "code" ? -1 : 0)
  );
}

function collectUnsafe(input: unknown): CollectedSignals {
  const typeByName = new Map<string, string>();
  const nodeMap = new Map<string, NodeBuilder>();
  const textEntries: TextEvidence[] = [];
  const statusObservations: StatusObservation[] = [];
  const bodyCandidates: BodyCandidate[] = [];
  const seen = new WeakSet<object>();
  const initial = findInitialNode(input);
  const initialName = initial?.name ?? null;
  let observedFailingNode: string | null = null;
  let sawErrorSignal = false;

  indexWorkflowNodes(input, typeByName);

  function upsertNode(name: string, path: string): NodeBuilder {
    const existing = nodeMap.get(name);
    if (existing !== undefined) {
      if (!existing.path && path) existing.path = path;
      return existing;
    }
    const created: NodeBuilder = {
      name,
      type: typeByName.get(name) ?? null,
      status: null,
      itemsIn: null,
      itemsOut: null,
      errorMessage: null,
      isError: false,
      path,
    };
    nodeMap.set(name, created);
    return created;
  }

  function recordNode(name: string, record: UnknownRecord, path: string): void {
    const node = upsertNode(name, path);
    const type =
      nonEmptyString(record.nodeType) ??
      nonEmptyString(record.node_type) ??
      nonEmptyString(record.type);
    if (type !== null) node.type ??= type;
    const status =
      nonEmptyString(record.executionStatus) ??
      nonEmptyString(record.execution_status) ??
      nonEmptyString(record.status);
    if (status !== null) {
      node.status = status;
      if (/error|crashed|failed/i.test(status)) {
        node.isError = true;
        observedFailingNode ??= name;
      }
    }
    const errorText =
      extractErrorText(record.error) ??
      nonEmptyString(record.errorMessage) ??
      nonEmptyString(record.error_message);
    if (errorText !== null) {
      node.errorMessage ??= errorText;
      node.isError = true;
      node.status = "error";
      observedFailingNode ??= name;
      sawErrorSignal = true;
    }
    const itemsIn = numberValue(record.items_in ?? record.itemsIn);
    if (itemsIn !== null) node.itemsIn = node.itemsIn ?? itemsIn;
    const itemsOut =
      numberValue(record.items_out ?? record.itemsOut) ??
      countDataItems(record.data);
    if (itemsOut !== null) node.itemsOut = node.itemsOut ?? itemsOut;
  }

  function childErrorContext(
    parent: boolean,
    key: string,
    successNode: boolean,
  ): boolean {
    if (successNode) return false;
    return parent || isErrorBranchKey(key) || isBodyBranchKey(key);
  }

  function executionState(record: UnknownRecord): "success" | "failing" | "unknown" {
    const errorText =
      extractErrorText(record.error) ??
      nonEmptyString(record.errorMessage) ??
      nonEmptyString(record.error_message);
    if (errorText !== null) return "failing";
    const status =
      nonEmptyString(record.executionStatus) ??
      nonEmptyString(record.execution_status) ??
      nonEmptyString(record.status);
    if (status === null) return "unknown";
    if (/error|crashed|failed/i.test(status)) return "failing";
    if (/^(?:success|succeeded|ok)$/i.test(status)) return "success";
    return "unknown";
  }

  function entrySuccess(record: UnknownRecord, inherited: boolean): boolean {
    const state = executionState(record);
    if (state === "success") return true;
    if (state === "failing") return false;
    return inherited;
  }

  function pushText(
    path: string,
    node: string | null,
    key: string,
    text: string,
    errorContext: boolean,
    successNode: boolean,
  ): void {
    if (isSkipTextKey(key)) return;
    const contextual = errorContext && !successNode;
    if (contextual && (isErrorKey(key) || isBodyKey(key))) {
      sawErrorSignal = true;
    }
    if (textEntries.length < MAX_TEXTS) {
      textEntries.push({
        text: text.length > 4000 ? text.slice(0, 4000) : text,
        path,
        node: node ?? initialName,
        key,
        errorContext: contextual,
      });
    }
    if (!successNode && isBodyKey(key)) {
      bodyCandidates.push({ path, node: node ?? initialName, text, key });
    }
  }

  function walkRunData(
    value: unknown,
    path: string,
    nodeCtx: string | null,
    depth: number,
    errorContext: boolean,
    successNode: boolean,
  ): void {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        const entryPath = `${path}[${index}]`;
        if (!isRecord(entry)) {
          walk(entry, entryPath, nodeCtx, "", depth + 1, errorContext, successNode);
          return;
        }
        const name =
          nonEmptyString(entry.nodeName) ??
          nonEmptyString(entry.node_name) ??
          nonEmptyString(entry.name) ??
          nonEmptyString(entry.node) ??
          nodeCtx;
        if (name !== null) recordNode(name, entry, entryPath);
        const nextSuccess = entrySuccess(entry, successNode);
        for (const [key, child] of Object.entries(entry)) {
          const lower = key.toLowerCase();
          walk(
            child,
            joinPath(entryPath, key),
            name ?? nodeCtx,
            lower,
            depth + 1,
            childErrorContext(errorContext, lower, nextSuccess),
            nextSuccess,
          );
        }
      });
      return;
    }
    if (!isRecord(value)) return;
    for (const [nodeName, rawEntries] of Object.entries(value)) {
      const entries = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
      entries.forEach((entry, index) => {
        const entryPath = Array.isArray(rawEntries)
          ? `${joinPath(path, nodeName)}[${index}]`
          : joinPath(path, nodeName);
        if (!isRecord(entry)) {
          walk(entry, entryPath, nodeName, "", depth + 1, errorContext, successNode);
          return;
        }
        recordNode(nodeName, entry, entryPath);
        const nextSuccess = entrySuccess(entry, successNode);
        for (const [key, child] of Object.entries(entry)) {
          const lower = key.toLowerCase();
          walk(
            child,
            joinPath(entryPath, key),
            nodeName,
            lower,
            depth + 1,
            childErrorContext(errorContext, lower, nextSuccess),
            nextSuccess,
          );
        }
      });
    }
  }

  function walkNodeDefinitions(
    value: unknown,
    path: string,
    depth: number,
    errorContext: boolean,
    successNode: boolean,
  ): void {
    if (depth > MAX_DEPTH) return;
    const entries: Array<[string, unknown]> = Array.isArray(value)
      ? value.map((entry, index) => [String(index), entry])
      : isRecord(value)
        ? Object.entries(value)
        : [];
    for (const [key, raw] of entries) {
      if (!isRecord(raw)) continue;
      const name = nonEmptyString(raw.name) ?? nonEmptyString(raw.id) ?? key;
      const type = nonEmptyString(raw.type);
      if (type !== null) {
        typeByName.set(name, type);
        upsertNode(name, joinPath(path, key)).type ??= type;
      }
      const hasExecutionSignal =
        raw.error !== undefined ||
        raw.errorMessage !== undefined ||
        raw.error_message !== undefined ||
        raw.executionStatus !== undefined ||
        raw.items_out !== undefined ||
        raw.itemsOut !== undefined ||
        raw.status !== undefined;
      if (!hasExecutionSignal) continue;
      const nodePath = joinPath(path, key);
      recordNode(name, raw, nodePath);
      const nextSuccess = entrySuccess(raw, successNode);
      for (const [field, child] of Object.entries(raw)) {
        const lower = field.toLowerCase();
        walk(
          child,
          joinPath(nodePath, field),
          name,
          lower,
          depth + 1,
          childErrorContext(errorContext, lower, nextSuccess),
          nextSuccess,
        );
      }
    }
  }

  function walk(
    value: unknown,
    path: string,
    nodeCtx: string | null,
    keyName: string,
    depth: number,
    errorContext: boolean,
    successNode: boolean,
  ): void {
    if (depth > MAX_DEPTH) return;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed === "") return;
      pushText(path, nodeCtx, keyName, trimmed, errorContext, successNode);
      if (!successNode) {
        for (const code of codesFromText(
          trimmed,
          errorContext && (isErrorKey(keyName) || isBodyKey(keyName)),
        )) {
          statusObservations.push({
            code,
            path,
            node: nodeCtx ?? initialName,
            quote: trimmed,
            key: keyName,
          });
        }
      }
      return;
    }
    if (typeof value === "number") {
      if (!successNode && isStatusKey(keyName)) {
        const code = numericStatus(value);
        if (code !== null && code >= 400 && code <= 599) {
          statusObservations.push({
            code,
            path,
            node: nodeCtx ?? initialName,
            quote: `HTTP ${code}`,
            key: keyName,
          });
        }
      }
      return;
    }
    if (value === null || value === undefined || typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);

    if (Array.isArray(value)) {
      if (keyName === "timeline") {
        value.forEach((entry, index) => {
          const entryPath = `${path}[${index}]`;
          if (!isRecord(entry)) {
            walk(entry, entryPath, nodeCtx, "", depth + 1, errorContext, successNode);
            return;
          }
          const name =
            nonEmptyString(entry.name) ??
            nonEmptyString(entry.nodeName) ??
            nonEmptyString(entry.node_name) ??
            nodeCtx;
          if (name !== null) recordNode(name, entry, entryPath);
          const nextSuccess = entrySuccess(entry, successNode);
          for (const [field, child] of Object.entries(entry)) {
            const lower = field.toLowerCase();
            walk(
              child,
              joinPath(entryPath, field),
              name ?? nodeCtx,
              lower,
              depth + 1,
              childErrorContext(errorContext, lower, nextSuccess),
              nextSuccess,
            );
          }
        });
        return;
      }
      value.forEach((entry, index) => {
        walk(
          entry,
          `${path}[${index}]`,
          nodeCtx,
          keyName,
          depth + 1,
          errorContext,
          successNode,
        );
      });
      return;
    }

    const record = value as UnknownRecord;
    const ownNode = explicitNodeName(record);
    const localNode = ownNode ?? nodeCtx ?? initialName;
    const directType = nonEmptyString(record.nodeType) ?? nonEmptyString(record.node_type);
    if (directType !== null && localNode !== null) {
      upsertNode(localNode, path).type ??= directType;
    }
    const looksExecuted =
      record.executionStatus !== undefined ||
      record.execution_status !== undefined ||
      record.error !== undefined ||
      record.errorMessage !== undefined ||
      record.error_message !== undefined ||
      record.items_in !== undefined ||
      record.itemsIn !== undefined ||
      record.items_out !== undefined ||
      record.itemsOut !== undefined ||
      (typeof record.status === "string" && /^(error|success|crashed|failed|not_run)$/i.test(record.status));
    const hasOwnNode = ownNode !== null;
    let nextSuccess = successNode;
    if (hasOwnNode && localNode !== null && looksExecuted) {
      recordNode(localNode, record, path);
      nextSuccess = entrySuccess(record, successNode);
    }

    for (const [key, child] of Object.entries(record)) {
      const lower = key.toLowerCase();
      const childPath = joinPath(path, key);
      if (lower === "rundata") {
        walkRunData(child, childPath, localNode, depth + 1, errorContext, nextSuccess);
        continue;
      }
      if (lower === "nodes") {
        walkNodeDefinitions(child, childPath, depth + 1, errorContext, nextSuccess);
        continue;
      }
      if (!nextSuccess && isStatusKey(lower)) {
        const code = numericStatus(child);
        if (code !== null && code >= 400 && code <= 599) {
          statusObservations.push({
            code,
            path: childPath,
            node: localNode,
            quote: typeof child === "string" ? child : `HTTP ${code}`,
            key: lower,
          });
        }
      }
      if (
        (lower === "type" || lower === "nodetype" || lower === "node_type") &&
        typeof child === "string" &&
        hasOwnNode &&
        localNode !== null
      ) {
        upsertNode(localNode, path).type ??= child;
      }
      if (!nextSuccess && isBodyKey(lower) && typeof child === "object" && child !== null) {
        const text = stringifyValue(child);
        if (text !== null) bodyCandidates.push({ path: childPath, node: localNode, text, key: lower });
      }
      walk(
        child,
        childPath,
        localNode,
        lower,
        depth + 1,
        childErrorContext(errorContext, lower, nextSuccess),
        nextSuccess,
      );
    }
  }

  walk(input, "", null, "", 0, false, false);

  const resolvedInitial = initialName ?? observedFailingNode;
  for (const observation of statusObservations) {
    observation.node ??= observedFailingNode ?? resolvedInitial;
  }
  for (const candidate of bodyCandidates) {
    candidate.node ??= observedFailingNode ?? resolvedInitial;
  }
  for (const text of textEntries) {
    text.node ??= observedFailingNode ?? resolvedInitial;
  }

  const grouped = new Map<number, StatusObservation[]>();
  for (const observation of statusObservations) {
    const bucket = grouped.get(observation.code);
    if (bucket === undefined) grouped.set(observation.code, [observation]);
    else bucket.push(observation);
  }

  const http: RawHttpSignal[] = [];
  for (const [code, observations] of grouped) {
    observations.sort((left, right) => scoreObservation(right) - scoreObservation(left));
    const observation = observations[0]!;
    const node = observation.node ?? observedFailingNode ?? resolvedInitial;
    const candidateBodies = bodyCandidates.filter((candidate) => {
      const candidateNode = candidate.node ?? observedFailingNode ?? resolvedInitial;
      return node === null || candidateNode === null || candidateNode === node;
    });
    candidateBodies.sort((left, right) => {
      const score = (candidate: BodyCandidate): number => {
        let value = 0;
        if (candidate.node === node) value += 2;
        if (candidate.key === "body" || candidate.key === "responsebody" || candidate.key === "response_body") value += 3;
        if (candidate.text.includes(String(code))) value += 2;
        if (candidate.path.startsWith(observation.path) || observation.path.startsWith(candidate.path)) value += 1;
        return value;
      };
      return score(right) - score(left);
    });
    const body = candidateBodies[0];
    const path = body?.path ?? observation.path ?? "fixture";
    http.push({
      code,
      node,
      path: path === "" ? "fixture" : path,
      rawQuote: body?.text ?? observation.quote,
      fromBody: body !== undefined,
    });
  }
  http.sort((left, right) => left.code - right.code);

  const nodes: NodeEvidence[] = [...nodeMap.values()].map((node) => {
    const type = node.type ?? typeByName.get(node.name) ?? null;
    const notRun = node.status !== null && /not_run|waiting|new/i.test(node.status);
    const isEmptyOutput =
      !notRun &&
      node.itemsOut === 0 &&
      (node.status === "success" || (node.itemsIn !== null && node.itemsIn > 0));
    return {
      name: node.name,
      type,
      status: node.status,
      itemsIn: node.itemsIn,
      itemsOut: node.itemsOut,
      errorMessage: node.errorMessage,
      isError: node.isError,
      isEmptyOutput,
      path: node.path || "timeline",
    };
  });

  if (!nodes.some((node) => node.isError) && resolvedInitial !== null && (sawErrorSignal || http.length > 0)) {
    const existing = nodes.find((node) => node.name === resolvedInitial);
    const alreadySucceeded =
      existing !== undefined &&
      existing.status !== null &&
      /^(?:success|succeeded|ok)$/i.test(existing.status);
    if (existing !== undefined && !alreadySucceeded) {
      existing.isError = true;
      existing.status = existing.status ?? "error";
    } else if (existing === undefined) {
      nodes.push({
        name: resolvedInitial,
        type: typeByName.get(resolvedInitial) ?? null,
        status: "error",
        itemsIn: null,
        itemsOut: null,
        errorMessage: null,
        isError: true,
        isEmptyOutput: false,
        path: initial?.path ?? "node",
      });
    }
  }

  return { http, nodes, textEntries };
}

/** Tolerantly collects normalized diagnosis signals. Never throws. */
export function collectDiagnosisSignals(input: unknown): CollectedSignals {
  try {
    return collectUnsafe(input);
  } catch {
    return { http: [], nodes: [], textEntries: [] };
  }
}
