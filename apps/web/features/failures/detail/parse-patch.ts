/**
 * Tolerant patch, diff, and allowlisted operation normalization shared by the
 * failure detail and approvals payload parsers.
 */
import type {
  FailureDetailDiff,
  FailureDetailDiffChange,
  FailureDetailPatch,
  FailureDetailPatchOp,
} from "./types.js";
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  nonEmptyString,
  parseBool,
  stringFrom,
  trimmedString,
} from "@/features/failures/detail/parse-values";
import { parsePatchValidation } from "@/features/failures/detail/parse-validation";

function parseDiffNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const entry of value) {
    const name = isRecord(entry)
      ? firstString(entry, ["name", "node"])
      : trimmedString(entry);
    if (name !== null && !names.includes(name)) names.push(name);
  }
  return names;
}

export function parseDiff(value: unknown): FailureDetailDiff {
  const empty: FailureDetailDiff = { added: [], removed: [], changed: [] };
  if (!isRecord(value)) return empty;
  const changed: FailureDetailDiffChange[] = [];
  if (Array.isArray(value.changed)) {
    for (const entry of value.changed) {
      if (!isRecord(entry)) continue;
      const node = firstString(entry, ["name", "node", "node_name", "nodeName"]);
      const path =
        nonEmptyString(firstRaw(entry, ["leafPath", "leaf_path", "path"])) ?? "";
      if (node === null && path === "") continue;
      changed.push({
        node,
        path,
        before: Object.hasOwn(entry, "before") ? entry.before : undefined,
        after: Object.hasOwn(entry, "after") ? entry.after : undefined,
      });
    }
  }
  return {
    added: parseDiffNames(value.added),
    removed: parseDiffNames(value.removed),
    changed,
  };
}

export function parsePatchOp(value: unknown): FailureDetailPatchOp | null {
  if (!isRecord(value)) return null;
  const op = firstString(value, ["op", "type", "action"]);
  if (op === null) return null;
  const retries = finiteNumber(firstRaw(value, ["retries"]));
  return {
    op,
    nodeId: firstString(value, ["nodeId", "node_id", "node"]),
    path: nonEmptyString(firstRaw(value, ["path"])),
    mode: firstString(value, ["mode"]),
    value: firstRaw(value, ["value", "expression"]),
    retries: retries === null ? null : Math.max(0, Math.round(retries)),
    retryOnFail: parseBool(firstRaw(value, ["retryOnFail", "retry_on_fail"])),
  };
}

export function parsePatch(value: unknown, index: number): FailureDetailPatch | null {
  if (!isRecord(value)) return null;
  const inner = isRecord(value.patch) ? value.patch : {};
  const plan = isRecord(inner.plan) ? inner.plan : {};
  const records = [value, inner, plan];
  const id =
    stringFrom(records, ["id", "patch_id", "patchId"]) ?? `patch-${index + 1}`;
  const diffSource = [value.diff, inner.diff, plan.diff].find(isRecord) ?? null;
  const opsSource = [value.ops, inner.ops, plan.ops].find(Array.isArray) ?? [];
  const ops: FailureDetailPatchOp[] = [];
  for (const entry of opsSource) {
    const parsed = parsePatchOp(entry);
    if (parsed !== null) ops.push(parsed);
  }
  const riskLevel = stringFrom(records, ["risk_level", "riskLevel", "risk"]);
  return {
    id,
    status: stringFrom(records, ["status"]) ?? "patch",
    riskLevel: riskLevel === null ? null : riskLevel.toLowerCase(),
    diff: parseDiff(diffSource),
    ops,
    validation: parsePatchValidation(records),
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    updatedAt: stringFrom([value], ["updated_at", "updatedAt"]),
  };
}
