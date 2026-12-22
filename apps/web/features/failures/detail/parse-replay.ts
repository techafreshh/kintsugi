/**
 * Tolerant replay report normalization shared by failure detail and approval
 * payloads: assertions, outcome derivation, counts, and replay log links.
 */
import type {
  FailureDetailAssertion,
  FailureDetailReplay,
} from "./types.js";
import {
  firstRaw,
  firstString,
  isRecord,
  normalizeOutcomeToken,
  numberFrom,
  parseBool,
  stringFrom,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import { replayLogsKey } from "@/features/failures/detail/parse-artifacts";
import {
  artifactApiPath,
  artifactIdFromKey,
} from "@/features/failures/detail/paths";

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

export function parseReplay(value: unknown, index: number): FailureDetailReplay | null {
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
  const logsKey = replayLogsKey(value);
  const logsId = logsKey === null ? null : artifactIdFromKey(logsKey);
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
    logsArtifactHref: logsId === null ? null : artifactApiPath(logsId),
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    startedAt: stringFrom(records, ["started_at", "startedAt"]),
    completedAt: stringFrom(records, ["completed_at", "completedAt"]),
  };
}
