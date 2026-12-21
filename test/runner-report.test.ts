import { describe, expect, it } from "vitest";
import { RUNNER_ASSERTION_TYPES, buildRunnerReport } from "../runner/src/report.js";

const TENANT = "11111111-1111-4111-8111-111111111111";

describe("runner report assertions", () => {
  it("evaluates the five default assertions when none are supplied", () => {
    const report = buildRunnerReport({
      nodeResults: [{ name: "HTTP", status: "success" }],
      mockedCalls: 1,
      violations: 0,
      durationMs: 10,
    });
    expect(report.outcome).toBe("passed");
    const assertions = report.assertions as Array<Record<string, unknown>>;
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...RUNNER_ASSERTION_TYPES,
    ]);
    expect(assertions.every((assertion) => assertion.passed === true)).toBe(true);
    expect(report.failedAssertions).toEqual([]);
  });

  it("targets the forwarded failingNode instead of requiring every node to succeed", () => {
    const nodeResults = [
      { name: "HTTP", status: "success" },
      { name: "Notify", status: "error", error: "boom" },
    ];
    const targeted = buildRunnerReport({
      assertions: [{ name: "failing_node_succeeds" }],
      nodeResults,
      failingNode: "HTTP",
      durationMs: 10,
    });
    expect(targeted.outcome).toBe("passed");
    expect(
      (targeted.assertions as Array<Record<string, unknown>>)[0],
    ).toMatchObject({ name: "failing_node_succeeds", passed: true });

    const degraded = buildRunnerReport({
      assertions: [{ name: "failing_node_succeeds" }],
      nodeResults,
      durationMs: 10,
    });
    expect(degraded.outcome).toBe("failed");
    expect(
      (degraded.assertions as Array<Record<string, unknown>>)[0],
    ).toMatchObject({ name: "failing_node_succeeds", passed: false });
  });

  it("reports a failed outcome when workflow or node execution fails", () => {
    const report = buildRunnerReport({
      nodeResults: [{ name: "HTTP", status: "error", error: "boom" }],
      violations: 0,
      durationMs: 10,
    });
    expect(report.outcome).toBe("failed");
    expect(report.failedAssertions).toContain("failing_node_succeeds");
    const assertions = report.assertions as Array<Record<string, unknown>>;
    const failing = assertions.find(
      (assertion) => assertion.name === "failing_node_succeeds",
    );
    expect(failing?.passed).toBe(false);
  });

  it("fails zero_live_outbound_calls when violations are present", () => {
    const report = buildRunnerReport({
      assertions: [{ name: "zero_live_outbound_calls" }],
      calls: [
        { method: "GET", url: "https://api.example.test/other", matched: true },
      ],
      mockedCalls: 1,
      violations: 2,
      violationRecords: [
        { reason: "unmatched_request", url: "https://unmatched.example.test/x", status: 599 },
      ],
      durationMs: 5,
    });
    expect(report.outcome).toBe("failed");
    const assertions = report.assertions as Array<Record<string, unknown>>;
    expect(assertions).toHaveLength(1);
    expect(assertions[0]).toMatchObject({
      name: "zero_live_outbound_calls",
      passed: false,
      actual: 2,
    });
    expect(report.failedAssertions).toEqual(["zero_live_outbound_calls"]);
    expect(report.violationRecords).toHaveLength(1);
    expect(report.violation_records).toEqual(report.violationRecords);
  });

  it("matches expected per-URL call counts including zero", () => {
    const calls = [
      { method: "GET", url: "https://api.example.test/items", matched: true },
    ];
    const passing = buildRunnerReport({
      assertions: [
        {
          name: "expected_downstream_call_counts",
          expected: { "GET:https://api.example.test/never": 0 },
        },
      ],
      calls,
      mockedCalls: 1,
      violations: 0,
      durationMs: 5,
    });
    expect(passing.outcome).toBe("passed");
    expect(
      (passing.assertions as Array<Record<string, unknown>>)[0],
    ).toMatchObject({
      passed: true,
      actual: { "GET:https://api.example.test/never": 0 },
    });

    const failing = buildRunnerReport({
      assertions: [
        {
          name: "expected_downstream_call_counts",
          expected: { "GET:https://api.example.test/never": 1 },
        },
      ],
      calls,
      mockedCalls: 1,
      violations: 0,
      durationMs: 5,
    });
    expect(failing.outcome).toBe("failed");
    expect(
      (failing.assertions as Array<Record<string, unknown>>)[0],
    ).toMatchObject({
      passed: false,
      actual: { "GET:https://api.example.test/never": 0 },
    });

    const numeric = buildRunnerReport({
      assertions: [
        { name: "expected_downstream_call_counts", expected: 2 },
      ],
      calls,
      mockedCalls: 2,
      violations: 0,
      durationMs: 5,
    });
    expect(numeric.outcome).toBe("passed");
    expect(
      (numeric.assertions as Array<Record<string, unknown>>)[0],
    ).toMatchObject({ passed: true, actual: 2 });
  });

  it("accepts string assertion entries without replacing them with defaults", () => {
    const report = buildRunnerReport({
      assertions: ["timeout"],
      nodeResults: [{ name: "HTTP", status: "success" }],
      durationMs: 5,
    });
    expect(report.outcome).toBe("passed");
    const assertions = report.assertions as Array<Record<string, unknown>>;
    expect(assertions).toHaveLength(1);
    expect(assertions[0]).toMatchObject({
      name: "timeout",
      type: "timeout",
      passed: true,
    });
  });

  it("redacts secrets in assertion actual and expected payloads", () => {
    const report = buildRunnerReport({
      output: {
        token: "SUPERSECRET123",
        note: "Bearer abcdefgh12345678",
      },
      assertions: [{ name: "output_shape", expected: null }],
      durationMs: 5,
    });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("SUPERSECRET123");
    expect(serialized).not.toContain("Bearer abcdefgh12345678");
    const assertions = report.assertions as Array<Record<string, unknown>>;
    expect(assertions[0]).toMatchObject({
      name: "output_shape",
      passed: true,
      actual: {
        token: "[REDACTED]",
        note: "Bearer [REDACTED]",
      },
    });
  });

  it("preserves report camel/snake aliases and redacts logs", () => {
    const report = buildRunnerReport({
      jobId: "job-1",
      replayId: "replay-1",
      tenantId: TENANT,
      patchId: "patch-1",
      failureId: "failure-1",
      runnerType: "runner",
      backend: "local",
      nodeResults: [{ name: "HTTP", status: "success" }],
      logs: {
        token: "secret-token-value",
        nested: { password: "secret-password-value" },
        credentials: { apiKey: "secret-key-value" },
      },
      mockedCalls: 1,
      violations: 0,
      durationMs: 12,
      startedAt: "2026-03-04T12:00:00.000Z",
      completedAt: "2026-03-04T12:00:00.012Z",
      caps: { timeoutMs: 5000 },
      cleanup: { containersRemoved: 0, tempFilesRemoved: true, complete: true },
      output: { ok: true },
    });
    expect(report).toMatchObject({
      runnerType: "runner",
      runner_type: "runner",
      jobId: "job-1",
      job_id: "job-1",
      replayId: "replay-1",
      replay_id: "replay-1",
      tenantId: TENANT,
      tenant_id: TENANT,
      patchId: "patch-1",
      patch_id: "patch-1",
      failureId: "failure-1",
      failure_id: "failure-1",
      outcome: "passed",
      mockedCalls: 1,
      mocked_calls: 1,
      durationMs: 12,
      duration_ms: 12,
      failedAssertions: [],
      failed_assertions: [],
      startedAt: "2026-03-04T12:00:00.000Z",
      started_at: "2026-03-04T12:00:00.000Z",
      completedAt: "2026-03-04T12:00:00.012Z",
      completed_at: "2026-03-04T12:00:00.012Z",
    });
    expect(report.nodeResults).toEqual(report.node_results);
    expect(report.nodeResults).toEqual(report.nodes);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("secret-token-value");
    expect(serialized).not.toContain("secret-password-value");
    expect(serialized).not.toContain("secret-key-value");
  });
});
