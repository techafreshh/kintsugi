/**
 * Tolerant normalization of `GET /api/failures/:id` payloads into failure
 * detail view models (issue #105). Composes diagnosis/patch/replay parsers,
 * never throws, and drops malformed collection entries.
 */
import type {
  FailureDetail,
  FailureDetailPatch,
  FailureDetailReplay,
  FailureDetailTimelineNode,
} from "./types.js";

import {
  errorMessageFrom,
  firstRaw,
  firstString,
  isRecord,
  nonNegativeInt,
  numberFrom,
  stringFrom,
} from "@/features/failures/detail/parse-values";
import { parseArtifacts } from "@/features/failures/detail/parse-artifacts";
import { parseDiagnosis } from "@/features/failures/detail/parse-diagnosis";
import { parsePatch } from "@/features/failures/detail/parse-patch";
import { parseRecurrence } from "@/features/failures/detail/parse-recurrence";
import { parseReplay } from "@/features/failures/detail/parse-replay";
import { parseTraces } from "@/features/failures/detail/parse-trace";

function parseTimeline(value: unknown): FailureDetailTimelineNode[] {
  if (!Array.isArray(value)) return [];
  const nodes: FailureDetailTimelineNode[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    nodes.push({
      name:
        firstString(entry, ["name", "node", "node_name", "nodeName"]) ??
        "unknown",
      type: firstString(entry, ["type"]) ?? "unknown",
      status: firstString(entry, ["status"]) ?? "unknown",
      itemsIn: nonNegativeInt(firstRaw(entry, ["items_in", "itemsIn"]), 0),
      itemsOut: nonNegativeInt(firstRaw(entry, ["items_out", "itemsOut"]), 0),
      errorMessage: errorMessageFrom(entry),
    });
  }
  return nodes;
}

/** Parses one API detail payload into a view model; returns null when no id exists. */
export function parseFailureDetail(value: unknown): FailureDetail | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "failure_id", "failureId"]);
  if (id === null) return null;

  const diagnosis = parseDiagnosis(firstRaw(value, ["diagnosis"]));
  const patches: FailureDetailPatch[] = [];
  const rawPatches = firstRaw(value, ["patches"]);
  if (Array.isArray(rawPatches)) {
    for (const entry of rawPatches) {
      const parsed = parsePatch(entry, patches.length);
      if (parsed !== null) patches.push(parsed);
    }
  }
  const replays: FailureDetailReplay[] = [];
  const rawReplays = firstRaw(value, ["replays"]);
  if (Array.isArray(rawReplays)) {
    for (const entry of rawReplays) {
      const parsed = parseReplay(entry, replays.length);
      if (parsed !== null) replays.push(parsed);
    }
  }
  const mttrRaw = numberFrom([value], ["mttr_ms", "mttrMs"]);
  const traces = parseTraces(
    firstRaw(value, ["traces"]),
    firstRaw(value, ["llm_traces", "llmTraces"]),
  );
  return {
    id,
    status: firstString(value, ["status"]) ?? "unknown",
    instanceId: stringFrom([value], ["instance_id", "instanceId"]),
    instanceLabel: stringFrom([value], [
      "instance_label",
      "instanceLabel",
      "instance_name",
      "instanceName",
    ]),
    workflowId: stringFrom([value], ["workflow_id", "workflowId"]),
    executionId: stringFrom([value], ["execution_id", "executionId"]),
    errorMessage: stringFrom([value], ["error_message", "errorMessage"]),
    refusalReason: stringFrom([value], [
      "patch_refusal_reason",
      "patchRefusalReason",
      "refusal_reason",
      "refusalReason",
    ]),
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    updatedAt: stringFrom([value], ["updated_at", "updatedAt"]),
    verifiedAt: stringFrom([value], ["verified_at", "verifiedAt"]),
    verifiedExecutionId: stringFrom([value], [
      "verified_execution_id",
      "verifiedExecutionId",
    ]),
    mttrMs: mttrRaw === null ? null : Math.max(0, Math.round(mttrRaw)),
    timeline: parseTimeline(firstRaw(value, ["timeline"])),
    diagnosis,
    patches,
    replays,
    traces,
    artifacts: parseArtifacts(value, rawPatches, rawReplays),
    recurrence: parseRecurrence(value),
  };
}
