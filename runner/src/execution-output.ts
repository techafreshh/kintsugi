/**
 * n8n execution/proxy output parsing extracted from the Docker backend
 * (issue #99): tolerant JSON extraction, runData node result mapping,
 * execution error detection, and cassette proxy metric shaping.
 */
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (isRecord(value)) {
    const message = value.message ?? value.error ?? value.description;
    if (typeof message === "string" && message.trim() !== "") return message.trim();
  }
  return null;
}

export function parseJsonPayload(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    const objectStart = trimmed.indexOf("{");
    const arrayStart = trimmed.indexOf("[");
    const starts = [objectStart, arrayStart].filter((index) => index >= 0);
    if (starts.length === 0) return null;
    const start = Math.min(...starts);
    const endObject = trimmed.lastIndexOf("}");
    const endArray = trimmed.lastIndexOf("]");
    const end = Math.max(endObject, endArray);
    if (end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    } catch {
      return null;
    }
  }
}

function findRunData(value: unknown, depth = 0): unknown {
  if (depth > 6 || !isRecord(value)) return undefined;
  const direct =
    value.runData ??
    (isRecord(value.resultData) ? value.resultData.runData : undefined) ??
    (isRecord(value.data) ? findRunData(value.data, depth + 1) : undefined) ??
    (isRecord(value.execution) ? findRunData(value.execution, depth + 1) : undefined);
  return direct;
}

function runOutputItems(run: UnknownRecord): unknown[] {
  const data = isRecord(run.data) ? run.data : {};
  const main = data.main;
  const items: unknown[] = [];
  if (Array.isArray(main)) {
    for (const branch of main) {
      if (!Array.isArray(branch)) continue;
      for (const item of branch) {
        if (isRecord(item) && Object.hasOwn(item, "json")) items.push(item.json);
        else if (isRecord(item) && isRecord(item.json)) items.push(item.json);
        else items.push(item);
      }
    }
  }
  return items;
}

export function extractNodeResults(parsed: unknown): UnknownRecord[] {
  const runData = findRunData(parsed);
  const results: UnknownRecord[] = [];
  const pushNode = (name: string, runs: unknown[]): void => {
    const run = runs[runs.length - 1] ?? {};
    if (!isRecord(run)) {
      results.push({
        name,
        node: name,
        type: "unknown",
        status: "success",
        ok: true,
        passed: true,
        error: null,
        output: [],
      });
      return;
    }
    const error =
      errorText(run.error) ?? errorText(isRecord(run.data) ? run.data.error : undefined);
    const output = runOutputItems(run);
    let durationMs: number | undefined;
    if (typeof run.startTime === "string" && typeof run.stopTime === "string") {
      const started = Date.parse(run.startTime);
      const stopped = Date.parse(run.stopTime);
      if (Number.isFinite(started) && Number.isFinite(stopped) && stopped >= started) {
        durationMs = stopped - started;
      }
    }
    results.push({
      name,
      node: name,
      type: typeof run.type === "string" ? run.type : "unknown",
      status: error !== null ? "error" : "success",
      ok: error === null,
      passed: error === null,
      error,
      output,
      ...(durationMs !== undefined ? { durationMs } : {}),
    });
  };
  if (Array.isArray(runData)) {
    for (const entry of runData) {
      if (!isRecord(entry)) continue;
      const name = String(entry.nodeName ?? entry.name ?? entry.node ?? "node");
      const runs = Array.isArray(entry.runs) ? entry.runs : [entry];
      pushNode(name, runs);
    }
  } else if (isRecord(runData)) {
    for (const [name, runs] of Object.entries(runData)) {
      pushNode(name, Array.isArray(runs) ? runs : [runs]);
    }
  }
  if (results.length === 0 && isRecord(parsed)) {
    const candidates = parsed.nodeResults ?? parsed.node_results ?? parsed.nodes;
    if (Array.isArray(candidates)) {
      for (const entry of candidates) {
        if (isRecord(entry)) results.push(entry);
      }
    }
  }
  return results;
}

export function extractExecutionError(parsed: unknown): string | null {
  if (!isRecord(parsed)) return null;
  const resultData =
    isRecord(parsed.data) && isRecord(parsed.data.resultData)
      ? parsed.data.resultData
      : isRecord(parsed.resultData)
        ? parsed.resultData
        : isRecord(parsed.data)
          ? parsed.data
          : parsed;
  return errorText(resultData.error);
}

export function proxyReportFrom(parsed: unknown): {
  mockedCalls: number;
  violations: number;
  calls: unknown[];
  violationRecords: unknown[];
} {
  if (!isRecord(parsed)) {
    return { mockedCalls: 0, violations: 0, calls: [], violationRecords: [] };
  }
  const mockedCalls = Number(parsed.mockedCalls ?? parsed.mocked_calls ?? 0);
  const violations = Number(parsed.violations ?? 0);
  const calls = Array.isArray(parsed.calls)
    ? parsed.calls
    : Array.isArray(parsed.logs)
      ? parsed.logs
      : [];
  const violationRecords = Array.isArray(parsed.violationRecords)
    ? parsed.violationRecords
    : [];
  return {
    mockedCalls: Number.isFinite(mockedCalls) ? Math.max(0, Math.round(mockedCalls)) : 0,
    violations: Number.isFinite(violations) ? Math.max(0, Math.round(violations)) : 0,
    calls,
    violationRecords,
  };
}
