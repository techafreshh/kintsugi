/**
 * Tolerant normalization of `GET /api/failures/:id` payloads into failure
 * detail view models (issue #105). Accepts snake_case server fields and
 * camelCase aliases, never throws, and drops malformed collection entries.
 */
import type {
  FailureDetail,
  FailureDetailArtifact,
  FailureDetailAssertion,
  FailureDetailDiagnosis,
  FailureDetailDiff,
  FailureDetailDiffChange,
  FailureDetailEvidence,
  FailureDetailPatch,
  FailureDetailPatchOp,
  FailureDetailReplay,
  FailureDetailTimelineNode,
} from "./types.js";

import {
  errorMessageFrom,
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  nonEmptyString,
  nonNegativeInt,
  normalizeOutcomeToken,
  numberFrom,
  parseBool,
  stringArray,
  stringFrom,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import { parseTraces } from "@/features/failures/detail/parse-trace";
import { artifactApiPath, artifactIdFromKey } from "@/features/failures/detail/paths";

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

function parseEvidencePointer(value: unknown): FailureDetailEvidence | null {
  if (!isRecord(value)) return null;
  const node = firstString(value, ["node", "node_name", "nodeName"]);
  const path = nonEmptyString(firstRaw(value, ["path", "leaf_path", "leafPath"])) ?? "";
  const quote =
    nonEmptyString(firstRaw(value, ["quote", "text", "excerpt", "value"])) ?? "";
  if (node === null && path === "" && quote === "") return null;
  return {
    kind: firstString(value, ["kind"]) ?? "evidence",
    node,
    path,
    quote,
  };
}

function parseDiagnosis(value: unknown): FailureDetailDiagnosis | null {
  if (!isRecord(value)) return null;
  const primary = firstRaw(value, ["evidence"]);
  const fallback = firstRaw(value, ["evidence_pointers", "evidencePointers"]);
  const evidenceSource =
    Array.isArray(primary) && primary.length > 0
      ? primary
      : Array.isArray(fallback)
        ? fallback
        : primary;
  const evidence: FailureDetailEvidence[] = [];
  if (Array.isArray(evidenceSource)) {
    for (const entry of evidenceSource) {
      const parsed = parseEvidencePointer(entry);
      if (parsed !== null) evidence.push(parsed);
    }
  }
  const confidence = finiteNumber(firstRaw(value, ["confidence"]));
  return {
    failureClass: firstString(value, ["failure_class", "failureClass", "class"]),
    summary: firstString(value, ["summary"]),
    rootCause: firstString(value, ["root_cause", "rootCause"]),
    confidence,
    ruleHits: stringArray(firstRaw(value, ["rule_hits", "ruleHits"])),
    evidence,
    model: firstString(value, ["model"]),
    mode: firstString(value, ["mode"]),
    affectedNodes: stringArray(
      firstRaw(value, ["affected_nodes", "affectedNodes", "nodes"]),
    ),
    recommendedFix: firstString(value, [
      "recommended_fix",
      "recommendedFix",
      "fix",
    ]),
  };
}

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

function parseDiff(value: unknown): FailureDetailDiff {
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

function parsePatchOp(value: unknown): FailureDetailPatchOp | null {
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

function parsePatch(value: unknown, index: number): FailureDetailPatch | null {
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
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    updatedAt: stringFrom([value], ["updated_at", "updatedAt"]),
  };
}

function parseAssertion(
  value: unknown,
  index: number,
): FailureDetailAssertion | null {
  if (!isRecord(value)) return null;
  const type = firstString(value, ["type", "kind"]) ?? "";
  const name =
    firstString(value, ["name", "assertion", "id"]) ??
    (type !== "" ? type : `assertion-${index + 1}`);
  const passedField = firstRaw(value, [
    "passed",
    "ok",
    "success",
    "result",
    "status",
  ]);
  return {
    name,
    type: type !== "" ? type : name,
    passed: parseBool(passedField) ?? false,
    message: firstString(value, ["message", "error"]),
  };
}

const NON_TERMINAL_REPLAY_STATUSES = new Set([
  "queued",
  "pending",
  "running",
  "in_progress",
]);

function deriveReplayOutcome(
  record: UnknownRecord,
  inner: UnknownRecord,
  assertions: readonly FailureDetailAssertion[],
  fallbackStatus: string,
): string {
  const status =
    normalizeOutcomeToken(firstRaw(record, ["status"])) ??
    normalizeOutcomeToken(fallbackStatus);
  // Queued replays carry unevaluated default assertions (`passed: false`);
  // report the in-flight status instead of misreading them as failures.
  if (status !== null && NON_TERMINAL_REPLAY_STATUSES.has(status)) {
    return status;
  }
  const explicit =
    normalizeOutcomeToken(firstRaw(record, ["outcome"])) ??
    normalizeOutcomeToken(firstRaw(inner, ["outcome"]));
  if (explicit !== null) return explicit;
  if (assertions.length > 0) {
    return assertions.every((assertion) => assertion.passed)
      ? "passed"
      : "failed";
  }
  if (status === "passed" || status === "failed" || status === "error") {
    return status;
  }
  return status ?? "unknown";
}

function parseReplay(value: unknown, index: number): FailureDetailReplay | null {
  if (!isRecord(value)) return null;
  const inner = isRecord(value.result) ? value.result : {};
  const records = [value, inner];
  const id =
    stringFrom(records, ["id", "replay_id", "replayId"]) ??
    `replay-${index + 1}`;
  const status = stringFrom(records, ["status"]) ?? "queued";
  const assertionsSource = Array.isArray(value.assertions)
    ? value.assertions
    : Array.isArray(inner.assertions)
      ? inner.assertions
      : [];
  const assertions: FailureDetailAssertion[] = [];
  for (const entry of assertionsSource) {
    const parsed = parseAssertion(entry, assertions.length);
    if (parsed !== null) assertions.push(parsed);
  }
  const mockedCalls = numberFrom(records, ["mocked_calls", "mockedCalls"]);
  const violations = numberFrom(records, ["violations"]);
  const durationMs = numberFrom(records, ["duration_ms", "durationMs"]);
  return {
    id,
    status,
    outcome: deriveReplayOutcome(value, inner, assertions, status),
    runnerType: stringFrom(records, ["runner_type", "runnerType", "strategy"]),
    mockedCalls: mockedCalls === null ? 0 : Math.max(0, Math.round(mockedCalls)),
    violations: violations === null ? 0 : Math.max(0, Math.round(violations)),
    durationMs:
      durationMs === null ? null : Math.max(0, Math.round(durationMs)),
    assertions,
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    startedAt: stringFrom(records, ["started_at", "startedAt"]),
    completedAt: stringFrom(records, ["completed_at", "completedAt"]),
  };
}

const FAILURE_ARTIFACT_FIELDS: ReadonlyArray<
  readonly [readonly string[], string]
> = [
  [["artifact_key", "artifactKey"], "Raw payload"],
  [["payload_object_key", "payloadObjectKey"], "Redacted payload"],
  [["timeline_object_key", "timelineObjectKey"], "Timeline"],
  [["execution_object_key", "executionObjectKey"], "Execution"],
  [["workflow_object_key", "workflowObjectKey"], "Workflow"],
  [["snapshot_artifact_key", "snapshotArtifactKey"], "Snapshot"],
];

function parseArtifacts(
  value: UnknownRecord,
  rawPatches: unknown,
): FailureDetailArtifact[] {
  const artifacts: FailureDetailArtifact[] = [];
  const seen = new Set<string>();
  const add = (sourceKey: string | null, label: string): void => {
    if (sourceKey === null) return;
    const id = artifactIdFromKey(sourceKey);
    if (id === null || seen.has(id)) return;
    seen.add(id);
    artifacts.push({ id, label, href: artifactApiPath(id), sourceKey });
  };
  for (const [keys, label] of FAILURE_ARTIFACT_FIELDS) {
    add(stringFrom([value], keys), label);
  }
  if (Array.isArray(rawPatches)) {
    for (const entry of rawPatches) {
      if (!isRecord(entry)) continue;
      add(
        stringFrom([entry], ["snapshot_artifact_key", "snapshotArtifactKey"]),
        "Patch snapshot",
      );
    }
  }
  return artifacts;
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
    artifacts: parseArtifacts(value, rawPatches),
  };
}
