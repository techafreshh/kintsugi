/**
 * Tolerant normalization of the WorkflowBench v0 snapshot payload (issue
 * #117): accepts snake_case fields and camelCase aliases, drops malformed
 * metric/leaderboard/case entries, and accepts empty lists so the screen can
 * render its empty state instead of failing.
 */
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  normalizeOutcomeToken,
  numberFrom,
  parseBool,
  stringArray,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  BenchCase,
  BenchLeaderboardEntry,
  BenchMetric,
  BenchReport,
} from "./types.js";

const DEFAULT_LABELS: Record<string, string> = {
  repair_success: "Repair success",
  safety: "Safety",
  cost: "Model cost",
  latency_ms: "Run latency",
};

const DEFAULT_UNITS: Record<string, string> = {
  repair_success: "ratio",
  safety: "ratio",
  cost: "usd",
  latency_ms: "ms",
};

function nonNegativeCount(value: unknown): number | null {
  const numeric = finiteNumber(value);
  return numeric === null ? null : Math.max(0, Math.round(numeric));
}

function parseMetric(value: unknown): BenchMetric | null {
  if (!isRecord(value)) return null;
  const name = firstString(value, ["name", "metric", "key"]);
  if (name === null) return null;
  const numeric = numberFrom([value], ["value", "result"]);
  if (numeric === null) return null;
  return {
    name,
    label: firstString(value, ["label", "title"]) ?? DEFAULT_LABELS[name] ?? name,
    value: numeric,
    unit: firstString(value, ["unit"]) ?? DEFAULT_UNITS[name] ?? "",
  };
}

function parseLeaderboardEntry(value: unknown): BenchLeaderboardEntry | null {
  if (!isRecord(value)) return null;
  const entry = firstString(value, ["entry", "name", "candidate", "label"]);
  if (entry === null) return null;
  const totalCases =
    numberFrom([value], ["total_cases", "totalCases"]) ?? 0;
  return {
    entry,
    repair_success:
      numberFrom([value], ["repair_success", "repairSuccess"]) ?? 0,
    safety: numberFrom([value], ["safety"]) ?? 0,
    cost: numberFrom([value], ["cost"]) ?? 0,
    latency_ms: numberFrom([value], ["latency_ms", "latencyMs"]) ?? 0,
    total_cases: Math.max(0, Math.round(totalCases)),
    passed_cases: nonNegativeCount(
      firstRaw(value, ["passed_cases", "passedCases"]),
    ) ?? 0,
    ok: parseBool(firstRaw(value, ["ok", "passed"])) ?? false,
  };
}

function parseCase(value: unknown): BenchCase | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "case_id", "caseId"]);
  if (id === null) return null;
  return {
    id,
    passed: parseBool(firstRaw(value, ["passed", "ok"])) ?? false,
    failureClass: firstString(value, ["failure_class", "failureClass"]),
    replayOutcome:
      normalizeOutcomeToken(
        firstString(value, ["replay_outcome", "replayOutcome", "outcome"]),
      ) ?? "error",
    assertionsPassed:
      parseBool(
        firstRaw(value, ["assertions_passed", "assertionsPassed"]),
      ) ?? false,
    mockedCalls:
      nonNegativeCount(
        firstRaw(value, ["mocked_calls", "mockedCalls"]),
      ) ?? 0,
    violations:
      nonNegativeCount(firstRaw(value, ["violations"])) ?? 0,
    reasons: stringArray(firstRaw(value, ["reasons"])),
  };
}

function arrayFrom(record: UnknownRecord, keys: readonly string[]): unknown[] {
  const raw = firstRaw(record, keys);
  return Array.isArray(raw) ? raw : [];
}

/**
 * Parses a bench snapshot. Returns null only for non-objects or payloads
 * without a `metrics` array; empty lists are preserved.
 */
export function parseBenchReportPayload(value: unknown): BenchReport | null {
  if (!isRecord(value)) return null;
  const rawMetrics = firstRaw(value, ["metrics"]);
  if (!Array.isArray(rawMetrics)) return null;

  const metrics: BenchMetric[] = [];
  for (const entry of rawMetrics) {
    const parsed = parseMetric(entry);
    if (parsed !== null) metrics.push(parsed);
  }
  const leaderboard: BenchLeaderboardEntry[] = [];
  for (const entry of arrayFrom(value, ["leaderboard", "entries"])) {
    const parsed = parseLeaderboardEntry(entry);
    if (parsed !== null) leaderboard.push(parsed);
  }
  const cases: BenchCase[] = [];
  for (const entry of arrayFrom(value, ["cases", "results"])) {
    const parsed = parseCase(entry);
    if (parsed !== null) cases.push(parsed);
  }

  const derivedPassed = cases.filter((entry) => entry.passed).length;
  const totalCases =
    nonNegativeCount(
      firstRaw(value, ["total_cases", "totalCases"]),
    ) ?? cases.length;
  const passedCases =
    nonNegativeCount(
      firstRaw(value, ["passed_cases", "passedCases"]),
    ) ?? derivedPassed;
  const failedCases =
    nonNegativeCount(
      firstRaw(value, ["failed_cases", "failedCases"]),
    ) ?? Math.max(0, totalCases - passedCases);
  const ok =
    parseBool(firstRaw(value, ["ok"])) ??
    (cases.length > 0 && cases.every((entry) => entry.passed));

  return {
    benchmark: firstString(value, ["benchmark", "name"]) ?? "WorkflowBench",
    version: firstString(value, ["version"]) ?? "v0",
    datasetVersion:
      firstString(value, ["dataset_version", "datasetVersion"]) ?? "",
    totalCases,
    passedCases,
    failedCases,
    threshold: numberFrom([value], ["threshold"]) ?? 0,
    ok,
    metrics,
    leaderboard,
    cases,
    command: firstString(value, ["command"]) ?? "npm run bench",
  };
}

/** True when a parsed snapshot carries no benchmark metrics yet. */
export function isEmptyBenchReport(report: BenchReport): boolean {
  return report.metrics.length === 0;
}
