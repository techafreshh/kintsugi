/**
 * Replay assertion model (issue #97): the five standard assertions, tolerant
 * normalization that preserves assertion names, pending default descriptors,
 * and evaluation helpers. Pure domain code with no I/O.
 */

export const REPLAY_ASSERTION_TYPES = [
  "failing_node_succeeds",
  "zero_live_outbound_calls",
  "expected_downstream_call_counts",
  "output_shape",
  "timeout",
] as const;

export type ReplayAssertionType = (typeof REPLAY_ASSERTION_TYPES)[number];

export interface ReplayAssertion {
  name: string;
  type: string;
  passed: boolean;
  expected?: unknown;
  actual?: unknown;
  message?: string | null;
  [key: string]: unknown;
}

const CANONICAL_BY_KEY: Readonly<Record<string, ReplayAssertionType>> = {
  failing_node_succeeds: "failing_node_succeeds",
  failingnodesucceeds: "failing_node_succeeds",
  zero_live_outbound_calls: "zero_live_outbound_calls",
  zeroliveoutboundcalls: "zero_live_outbound_calls",
  expected_downstream_call_counts: "expected_downstream_call_counts",
  expecteddownstreamcallcounts: "expected_downstream_call_counts",
  output_shape: "output_shape",
  outputshape: "output_shape",
  timeout: "timeout",
};

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keyOf(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Maps a standard assertion name (snake/camel/kebab) to its canonical type. */
export function normalizeAssertionType(value: unknown): ReplayAssertionType | null {
  if (typeof value !== "string") return null;
  const key = keyOf(value);
  if (key === "") return null;
  const compact = key.replace(/_/g, "");
  return CANONICAL_BY_KEY[key] ?? CANONICAL_BY_KEY[compact] ?? null;
}

function parsePassedFlag(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (["true", "1", "yes", "pass", "passed", "ok", "success", "succeeded"].includes(key)) {
    return true;
  }
  if (["false", "0", "no", "fail", "failed", "error", "errored"].includes(key)) {
    return false;
  }
  return null;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

function derivePassed(record: UnknownRecord): boolean {
  for (const key of ["passed", "ok", "success", "satisfied", "result"]) {
    if (key in record) {
      const parsed = parsePassedFlag(record[key]);
      if (parsed !== null) return parsed;
    }
  }
  if ("status" in record) {
    const parsed = parsePassedFlag(record.status);
    if (parsed !== null) return parsed;
  }
  if ("expected" in record && "actual" in record) {
    return deepEqual(record.expected, record.actual);
  }
  return false;
}

function firstString(record: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

function normalizeOne(value: unknown, index: number): ReplayAssertion | null {
  if (typeof value === "string") {
    const name = value.trim();
    if (name === "") return null;
    const type = normalizeAssertionType(name) ?? name;
    return { name, type, passed: true };
  }
  if (!isRecord(value)) return null;
  const name =
    firstString(value, ["name", "type", "assertion", "kind", "id"]) ??
    `assertion_${index + 1}`;
  const typeSource = value.type ?? value.assertion ?? name;
  const canonical = normalizeAssertionType(typeSource) ?? normalizeAssertionType(name);
  const type = canonical ?? (typeof typeSource === "string" ? typeSource.trim() : name);
  const { expected, actual, message, reason, error, ...rest } = value;
  const normalized: ReplayAssertion = {
    ...rest,
    name,
    type,
    passed: derivePassed(value),
  };
  if (expected !== undefined) normalized.expected = expected;
  if (actual !== undefined) normalized.actual = actual;
  if (typeof message === "string") normalized.message = message;
  else if (typeof reason === "string") normalized.message = reason;
  else if (typeof error === "string") normalized.message = error;
  return normalized;
}

/** Normalizes any assertion list/object into the typed assertion model. */
export function normalizeReplayAssertions(value: unknown): ReplayAssertion[] {
  const entries = Array.isArray(value) ? value : isRecord(value) ? [value] : [];
  const assertions: ReplayAssertion[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const assertion = normalizeOne(entries[index], index);
    if (assertion !== null) assertions.push(assertion);
  }
  return assertions;
}

/** Alias for callers normalizing one assertion at a time. */
export function normalizeReplayAssertion(
  value: unknown,
  index = 0,
): ReplayAssertion | null {
  return normalizeOne(value, index);
}

/** Pending descriptors queued before any strategy has evaluated them. */
export function createDefaultAssertions(): ReplayAssertion[] {
  return [
    {
      name: "failing_node_succeeds",
      type: "failing_node_succeeds",
      passed: false,
      expected: true,
    },
    {
      name: "zero_live_outbound_calls",
      type: "zero_live_outbound_calls",
      passed: false,
      expected: 0,
    },
    {
      name: "expected_downstream_call_counts",
      type: "expected_downstream_call_counts",
      passed: false,
      expected: {},
    },
    {
      name: "output_shape",
      type: "output_shape",
      passed: false,
      expected: null,
    },
    {
      name: "timeout",
      type: "timeout",
      passed: false,
      expected: 30_000,
    },
  ];
}

export interface ReplayAssertionEvaluation {
  assertions: ReplayAssertion[];
  passed: boolean;
  failedNames: string[];
  failed: string[];
  failedAssertions: ReplayAssertion[];
}

/** Evaluates normalized assertions and reports every failed assertion name. */
export function evaluateReplayAssertions(value: unknown): ReplayAssertionEvaluation {
  const assertions = normalizeReplayAssertions(value);
  const failedAssertions = assertions.filter((assertion) => !assertion.passed);
  const failedNames = failedAssertions.map((assertion) => assertion.name);
  return {
    assertions,
    passed: failedAssertions.length === 0,
    failedNames,
    failed: failedNames,
    failedAssertions,
  };
}

/** Convenience helper returning just the failed assertion names. */
export function failedAssertionNames(value: unknown): string[] {
  return evaluateReplayAssertions(value).failedNames;
}
