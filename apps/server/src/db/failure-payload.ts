/**
 * Shared failure payload extraction (issue #412): tolerant display-name
 * lookup used by reports and overview row mapping. No SQL or domain imports.
 */

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" ? null : text;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function firstNonEmpty(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = trimmed(record[key]);
    if (value !== null) return value;
  }
  return null;
}

/** Extracts a display workflow name from the stored failure payload. */
export function workflowNameFromPayload(payload: unknown): string | null {
  const parsed = parseJson(payload);
  if (!isRecord(parsed)) return null;
  const candidates: UnknownRecord[] = [parsed];
  for (const key of ["body", "data"]) {
    const nested = parsed[key];
    if (isRecord(nested)) candidates.push(nested);
  }
  for (const record of candidates) {
    const direct = firstNonEmpty(record, ["workflow_name", "workflowName"]);
    if (direct !== null) return direct;
    const workflow = record.workflow;
    if (isRecord(workflow)) {
      const nested = firstNonEmpty(workflow, [
        "name",
        "workflow_name",
        "workflowName",
      ]);
      if (nested !== null) return nested;
    }
  }
  return null;
}
