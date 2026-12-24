import { describe, expect, it } from "vitest";
import { fetchFailureDetail } from "../apps/web/features/failures/detail/client.js";
import {
  assertionBadgeVariant,
  assertionResultLabel,
  formatConfidence,
  formatDuration,
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
  isTerminalReplayOutcome,
  outcomeBadgeVariant,
  outcomeLabel,
  replayCountLabel,
  riskBadgeVariant,
  riskLabel,
  showReplayStatusBadge,
  timelineStatusBadgeVariant,
} from "../apps/web/features/failures/detail/format.js";
import { parseFailureDetail } from "../apps/web/features/failures/detail/parse.js";
import {
  APPROVALS_APP_PATH,
  approvalsPath,
  FAILURES_BACK_PATH,
  parseFailureIdFromPath,
} from "../apps/web/features/failures/detail/paths.js";
import type {
  FailureDetail,
  FailureDetailPatchOp,
} from "../apps/web/features/failures/detail/types.js";
import {
  emptyValue,
  formatTimestamp,
} from "../apps/web/features/failures/format.js";
import { failureDetailPath } from "../apps/web/features/failures/list/paths.js";

/**
 * Contract + behavior tests for issue #105 domain layer: failure detail
 * payload parsing, presentation format helpers, same-origin transport, and
 * path parsing.
 */

const FAILURE_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

function detailPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const diff = {
    added: [{ name: "Extra Node" }],
    removed: [{ name: "Old Node" }],
    changed: [
      {
        name: "HTTP Request",
        leafPath: "nodes.HTTP Request.parameters.url",
        before: "http://old.example",
        after: "http://new.example",
      },
    ],
    changedLineCount: 3,
  };
  const retryOp = {
    op: "set_retry",
    nodeId: "HTTP Request",
    retries: 3,
    retryOnFail: true,
  };
  return {
    id: FAILURE_ID,
    tenant_id: "11111111-1111-4111-8111-111111111111",
    instance_id: "inst-1",
    instance_label: "Walk n8n Cloud",
    workflow_id: "wf-1",
    execution_id: "exec-1",
    status: "awaiting_approval",
    error_message: "HTTP Request failed: 503 Service Unavailable",
    patch_refusal_reason: null,
    refusal_reason: null,
    created_at: "2026-01-02T03:04:05.000Z",
    updated_at: "2026-01-02T03:05:05.000Z",
    verified_at: "2026-01-02T03:06:05.000Z",
    verified_execution_id: "exec-verified",
    mttr_ms: 42000,
    timeline: [
      {
        name: "Webhook",
        type: "n8n-nodes-base.webhook",
        status: "success",
        items_in: 0,
        items_out: 1,
        error_message: null,
      },
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_in: 1,
        items_out: 0,
        error_message: "503 Service Unavailable",
      },
    ],
    diagnosis: {
      id: "diag-1",
      failure_class: "upstream_http",
      summary: "Upstream returned 503",
      root_cause: "The upstream endpoint was temporarily unavailable.",
      confidence: 0.92,
      rule_hits: ["http_5xx"],
      evidence: [
        {
          kind: "node_error",
          node: "HTTP Request",
          path: "nodes.HTTP Request.parameters.url",
          quote: "HTTP 503: Service Unavailable",
        },
      ],
      evidence_pointers: [
        {
          kind: "node_error",
          node: "HTTP Request",
          path: "nodes.HTTP Request.parameters.url",
          quote: "HTTP 503: Service Unavailable",
        },
      ],
      model: "rule-engine",
      mode: "rules",
      affected_nodes: ["HTTP Request"],
      recommended_fix: "Add retry with backoff.",
      complex: false,
    },
    patches: [
      {
        id: "patch-1",
        status: "awaiting_approval",
        risk_level: "low",
        patch: { ops: [retryOp], diff },
        ops: [retryOp],
        diff,
        created_at: "2026-01-02T03:04:40.000Z",
        updated_at: "2026-01-02T03:04:41.000Z",
      },
    ],
    replays: [
      {
        id: "replay-1",
        status: "failed",
        runner_type: "runner",
        outcome: "failed",
        assertions: [
          {
            name: "failing_node_succeeds",
            type: "failing_node_succeeds",
            passed: true,
            message: "HTTP Request returned 200",
          },
          {
            name: "zero_live_outbound_calls",
            type: "zero_live_outbound_calls",
            passed: false,
            message: "1 unmatched call",
          },
        ],
        mocked_calls: 3,
        violations: 2,
        duration_ms: 1250,
        started_at: "2026-01-02T03:04:44.000Z",
        completed_at: "2026-01-02T03:04:46.000Z",
        created_at: "2026-01-02T03:04:42.000Z",
      },
      {
        id: "replay-2",
        status: "passed",
        runner_type: "test-run",
        outcome: "passed",
        assertions: [
          {
            name: "output_shape",
            type: "output_shape",
            passed: true,
            message: "Shape matched",
          },
        ],
        mocked_calls: 4,
        violations: 0,
        duration_ms: 800,
        started_at: "2026-01-02T03:04:50.000Z",
        completed_at: "2026-01-02T03:04:51.000Z",
        created_at: "2026-01-02T03:04:48.000Z",
      },
    ],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function expectDetail(detail: FailureDetail | null): FailureDetail {
  expect(detail).not.toBeNull();
  if (detail === null) throw new Error("expected parsed detail");
  return detail;
}

describe("parseFailureDetail", () => {
  it("normalizes the full server detail payload", () => {
    const detail = expectDetail(parseFailureDetail(detailPayload()));
    expect(detail.id).toBe(FAILURE_ID);
    expect(detail.status).toBe("awaiting_approval");
    expect(detail.instanceId).toBe("inst-1");
    expect(detail.instanceLabel).toBe("Walk n8n Cloud");
    expect(detail.workflowId).toBe("wf-1");
    expect(detail.executionId).toBe("exec-1");
    expect(detail.errorMessage).toBe(
      "HTTP Request failed: 503 Service Unavailable",
    );
    expect(detail.refusalReason).toBeNull();
    expect(detail.createdAt).toBe("2026-01-02T03:04:05.000Z");
    expect(detail.updatedAt).toBe("2026-01-02T03:05:05.000Z");
    expect(detail.verifiedAt).toBe("2026-01-02T03:06:05.000Z");
    expect(detail.verifiedExecutionId).toBe("exec-verified");
    expect(detail.mttrMs).toBe(42000);

    expect(detail.timeline).toEqual([
      {
        name: "Webhook",
        type: "n8n-nodes-base.webhook",
        status: "success",
        itemsIn: 0,
        itemsOut: 1,
        errorMessage: null,
      },
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        itemsIn: 1,
        itemsOut: 0,
        errorMessage: "503 Service Unavailable",
      },
    ]);

    expect(detail.diagnosis).toEqual({
      failureClass: "upstream_http",
      summary: "Upstream returned 503",
      rootCause: "The upstream endpoint was temporarily unavailable.",
      confidence: 0.92,
      ruleHits: ["http_5xx"],
      evidence: [
        {
          kind: "node_error",
          node: "HTTP Request",
          path: "nodes.HTTP Request.parameters.url",
          quote: "HTTP 503: Service Unavailable",
        },
      ],
      model: "rule-engine",
      mode: "rules",
      affectedNodes: ["HTTP Request"],
      recommendedFix: "Add retry with backoff.",
    });

    expect(detail.patches).toHaveLength(1);
    expect(detail.patches[0]).toMatchObject({
      id: "patch-1",
      status: "awaiting_approval",
      riskLevel: "low",
      createdAt: "2026-01-02T03:04:40.000Z",
      updatedAt: "2026-01-02T03:04:41.000Z",
    });
    expect(detail.patches[0]?.diff.changed).toEqual([
      {
        node: "HTTP Request",
        path: "nodes.HTTP Request.parameters.url",
        before: "http://old.example",
        after: "http://new.example",
      },
    ]);
    expect(detail.patches[0]?.diff.added).toEqual(["Extra Node"]);
    expect(detail.patches[0]?.diff.removed).toEqual(["Old Node"]);
    expect(detail.patches[0]?.ops).toEqual([
      {
        op: "set_retry",
        nodeId: "HTTP Request",
        path: null,
        mode: null,
        value: undefined,
        retries: 3,
        retryOnFail: true,
      },
    ]);

    expect(detail.replays).toHaveLength(2);
    expect(detail.replays[0]).toMatchObject({
      id: "replay-1",
      status: "failed",
      outcome: "failed",
      runnerType: "runner",
      mockedCalls: 3,
      violations: 2,
      durationMs: 1250,
      startedAt: "2026-01-02T03:04:44.000Z",
      completedAt: "2026-01-02T03:04:46.000Z",
      createdAt: "2026-01-02T03:04:42.000Z",
    });
    expect(detail.replays[0]?.assertions).toEqual([
      {
        name: "failing_node_succeeds",
        type: "failing_node_succeeds",
        passed: true,
        message: "HTTP Request returned 200",
      },
      {
        name: "zero_live_outbound_calls",
        type: "zero_live_outbound_calls",
        passed: false,
        message: "1 unmatched call",
      },
    ]);
    expect(detail.replays[1]).toMatchObject({
      id: "replay-2",
      status: "passed",
      outcome: "passed",
      runnerType: "test-run",
      mockedCalls: 4,
      violations: 0,
      durationMs: 800,
      assertions: [
        {
          name: "output_shape",
          type: "output_shape",
          passed: true,
          message: "Shape matched",
        },
      ],
    });
  });

  it("accepts camelCase aliases, evidence_pointers fallback, and derives replay outcomes", () => {
    const detail = expectDetail(
      parseFailureDetail({
        id: " f2 ",
        status: "verified",
        instanceId: "inst-2",
        instanceLabel: "Walk Fake n8n",
        workflowId: "wf-2",
        executionId: "exec-2",
        errorMessage: "boom",
        patchRefusalReason: "credentials",
        createdAt: "2026-01-02T03:04:05.000Z",
        updatedAt: "2026-01-02T03:05:05.000Z",
        verifiedAt: "2026-01-02T03:06:05.000Z",
        verifiedExecutionId: "exec-v",
        mttrMs: "1500",
        timeline: null,
        diagnosis: {
          failureClass: "auth",
          summary: "Auth failed",
          rootCause: "Bad token",
          confidence: "0.5",
          ruleHits: ["auth_401", "auth_401"],
          evidence: [],
          evidence_pointers: [
            {
              kind: "text",
              node: "Auth",
              path: "nodes.Auth.parameters",
              quote: "401 Unauthorized",
            },
          ],
          affectedNodes: ["Auth"],
          recommendedFix: "Rotate token",
          model: "m",
          mode: "llm",
        },
        patches: [
          {
            id: "patch-x",
            status: "patched",
            risk: "medium",
            patch: {
              ops: [
                {
                  op: "set_expression",
                  path: "nodes.Set.parameters.value",
                  expression: "={{ $json.name }}",
                },
              ],
            },
          },
        ],
        replays: [
          {
            id: "r1",
            status: "passed",
            assertions: [{ type: "output_shape", status: "passed" }],
          },
          { id: "r2", status: "failed" },
          { id: "r3", status: "queued" },
          "bad",
        ],
      }),
    );

    expect(detail.id).toBe("f2");
    expect(detail.instanceId).toBe("inst-2");
    expect(detail.instanceLabel).toBe("Walk Fake n8n");
    expect(detail.workflowId).toBe("wf-2");
    expect(detail.executionId).toBe("exec-2");
    expect(detail.refusalReason).toBe("credentials");
    expect(detail.verifiedExecutionId).toBe("exec-v");
    expect(detail.mttrMs).toBe(1500);
    expect(detail.timeline).toEqual([]);
    expect(detail.diagnosis?.evidence).toEqual([
      {
        kind: "text",
        node: "Auth",
        path: "nodes.Auth.parameters",
        quote: "401 Unauthorized",
      },
    ]);
    expect(detail.diagnosis?.confidence).toBe(0.5);
    expect(detail.diagnosis?.ruleHits).toEqual(["auth_401"]);
    expect(detail.diagnosis?.affectedNodes).toEqual(["Auth"]);
    expect(detail.diagnosis?.recommendedFix).toBe("Rotate token");
    expect(detail.diagnosis?.rootCause).toBe("Bad token");
    expect(detail.patches[0]).toMatchObject({
      id: "patch-x",
      riskLevel: "medium",
      diff: { added: [], removed: [], changed: [] },
    });
    expect(detail.patches[0]?.ops).toEqual([
      {
        op: "set_expression",
        nodeId: null,
        path: "nodes.Set.parameters.value",
        mode: null,
        value: "={{ $json.name }}",
        retries: null,
        retryOnFail: null,
      },
    ]);
    expect(detail.replays.map((replay) => replay.outcome)).toEqual([
      "passed",
      "failed",
      "queued",
    ]);
    expect(detail.replays[0]?.assertions[0]).toMatchObject({
      name: "output_shape",
      type: "output_shape",
      passed: true,
    });
  });

  it("keeps queued replays queued instead of deriving failure from default assertions", () => {
    const defaultAssertions = [
      { name: "failing_node_succeeds", type: "failing_node_succeeds", passed: false, expected: true },
      { name: "zero_live_outbound_calls", type: "zero_live_outbound_calls", passed: false, expected: 0 },
      { name: "expected_downstream_call_counts", type: "expected_downstream_call_counts", passed: false, expected: {} },
      { name: "output_shape", type: "output_shape", passed: false, expected: null },
      { name: "timeout", type: "timeout", passed: false, expected: 30000 },
    ];
    const detail = expectDetail(
      parseFailureDetail({
        id: "f-queued",
        replays: [
          {
            id: "replay-queued",
            status: "queued",
            outcome: null,
            assertions: defaultAssertions,
            mocked_calls: 0,
            violations: 0,
          },
        ],
      }),
    );
    expect(detail.replays[0]).toMatchObject({
      id: "replay-queued",
      status: "queued",
      outcome: "queued",
    });
    expect(detail.replays[0]?.assertions).toHaveLength(5);
    expect(detail.replays[0]?.assertions.every((item) => !item.passed)).toBe(
      true,
    );
  });

  it("never throws on malformed payloads and returns null without an id", () => {
    expect(parseFailureDetail(null)).toBeNull();
    expect(parseFailureDetail([])).toBeNull();
    expect(parseFailureDetail("nope")).toBeNull();
    expect(parseFailureDetail({ status: "new" })).toBeNull();
    expect(parseFailureDetail({ id: "   " })).toBeNull();

    const detail = expectDetail(
      parseFailureDetail({
        id: "f",
        timeline: "nope",
        diagnosis: {
          evidence: [null, 4, { node: "N" }],
          confidence: "x",
        },
        patches: "nope",
        replays: [
          null,
          3,
          { id: "r", assertions: "nope", mocked_calls: "NaN" },
        ],
      }),
    );
    expect(detail.status).toBe("unknown");
    expect(detail.timeline).toEqual([]);
    expect(detail.diagnosis).toEqual({
      failureClass: null,
      summary: null,
      rootCause: null,
      confidence: null,
      ruleHits: [],
      evidence: [{ kind: "evidence", node: "N", path: "", quote: "" }],
      model: null,
      mode: null,
      affectedNodes: [],
      recommendedFix: null,
    });
    expect(detail.patches).toEqual([]);
    expect(detail.replays).toHaveLength(1);
    expect(detail.replays[0]).toMatchObject({
      id: "r",
      status: "queued",
      outcome: "queued",
      mockedCalls: 0,
      violations: 0,
      durationMs: null,
    });
  });
});

describe("detail presentation format helpers", () => {
  it("formats timestamps in UTC and renders em dashes for blanks", () => {
    const formatted = formatTimestamp("2026-01-02T03:04:05.000Z");
    expect(formatted).toContain("2026");
    expect(formatted).toContain("3:04");
    expect(formatted.endsWith(" UTC")).toBe(true);
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("not-a-date")).toBe("not-a-date");
    expect(emptyValue(null)).toBe("—");
    expect(emptyValue("  ")).toBe("—");
    expect(emptyValue("value")).toBe("value");
  });

  it("maps risk, outcome, assertion, and timeline states to semantic badges", () => {
    expect(riskLabel("low")).toBe("low");
    expect(riskLabel(" ")).toBe("unknown");
    expect(riskBadgeVariant("low")).toBe("success");
    expect(riskBadgeVariant("medium")).toBe("warning");
    expect(riskBadgeVariant("high")).toBe("error");
    expect(riskBadgeVariant(null)).toBe("outline");
    expect(outcomeLabel(" PASSED ")).toBe("passed");
    expect(outcomeBadgeVariant("passed")).toBe("success");
    expect(outcomeBadgeVariant("failed")).toBe("error");
    expect(outcomeBadgeVariant("error")).toBe("error");
    expect(outcomeBadgeVariant("queued")).toBe("info");
    expect(outcomeBadgeVariant("custom")).toBe("outline");
    expect(assertionBadgeVariant(true)).toBe("success");
    expect(assertionBadgeVariant(false)).toBe("error");
    expect(assertionResultLabel(true)).toBe("passed");
    expect(assertionResultLabel(false)).toBe("failed");
    expect(replayCountLabel(0)).toBe("0 replays");
    expect(replayCountLabel(1)).toBe("1 replay");
    expect(replayCountLabel(2)).toBe("2 replays");
    expect(isTerminalReplayOutcome("passed")).toBe(true);
    expect(isTerminalReplayOutcome("failed")).toBe(true);
    expect(isTerminalReplayOutcome("error")).toBe(true);
    expect(isTerminalReplayOutcome("queued")).toBe(false);
    expect(isTerminalReplayOutcome("pending")).toBe(false);
    expect(isTerminalReplayOutcome("running")).toBe(false);
    expect(showReplayStatusBadge("passed", "passed")).toBe(false);
    expect(showReplayStatusBadge("queued", "queued")).toBe(false);
    expect(showReplayStatusBadge("completed", "failed")).toBe(true);
    expect(timelineStatusBadgeVariant("success")).toBe("success");
    expect(timelineStatusBadgeVariant("error")).toBe("error");
    expect(timelineStatusBadgeVariant("not_run")).toBe("info");
    expect(timelineStatusBadgeVariant("canceled")).toBe("secondary");
    expect(timelineStatusBadgeVariant("verified")).toBe("success");
  });

  it("formats diff values, durations, confidence, and patch operations", () => {
    expect(formatJsonValue(undefined)).toBe("—");
    expect(formatJsonValue(null)).toBe("null");
    expect(formatJsonValue("text")).toBe('"text"');
    expect(formatJsonValue(12)).toBe("12");
    expect(formatJsonValue(true)).toBe("true");
    expect(formatJsonValue({ a: 1 })).toBe('{"a":1}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(typeof formatJsonValue(circular)).toBe("string");
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(450)).toBe("450 ms");
    expect(formatDuration(1250)).toBe("1.25 s");
    expect(formatConfidence(null)).toBe("—");
    expect(formatConfidence(0.92)).toBe("92%");
    expect(formatConfidence(1.5)).toBe("1.5");

    const baseOp: FailureDetailPatchOp = {
      op: "set_retry",
      nodeId: "HTTP Request",
      path: null,
      mode: null,
      value: undefined,
      retries: 3,
      retryOnFail: true,
    };
    expect(formatPatchOpTarget(baseOp)).toBe("HTTP Request");
    expect(
      formatPatchOpTarget({ ...baseOp, nodeId: null, path: "nodes.Set.value" }),
    ).toBe("nodes.Set.value");
    expect(formatPatchOpTarget({ ...baseOp, nodeId: null, path: null })).toBe(
      "—",
    );
    expect(formatPatchOpDetail(baseOp)).toBe("retries: 3, retryOnFail: true");
    expect(
      formatPatchOpDetail({
        ...baseOp,
        op: "set_on_error",
        nodeId: "HTTP Request",
        mode: "continueRegularOutput",
      }),
    ).toBe("mode: continueRegularOutput");
    expect(
      formatPatchOpDetail({
        ...baseOp,
        op: "set_parameter",
        path: "nodes.HTTP Request.parameters.url",
        value: "http://new.example",
      }),
    ).toBe('value: "http://new.example"');
    expect(
      formatPatchOpDetail({
        ...baseOp,
        op: "set_expression",
        path: "nodes.Set.parameters.value",
        value: "={{ $json.name }}",
      }),
    ).toBe('expression: "={{ $json.name }}"');
  });
});

describe("failure detail client transport", () => {
  it("GETs the encoded detail URL same-origin with no-store", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fakeFetch = (async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return jsonResponse(detailPayload());
    }) as typeof fetch;

    const result = await fetchFailureDetail("id/with space", fakeFetch);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/failures/id%2Fwith%20space");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.credentials).toBe("same-origin");
    expect((calls[0]?.init as { cache?: string } | undefined)?.cache).toBe(
      "no-store",
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.detail.id).toBe(FAILURE_ID);
  });

  it("maps 404 to not_found and other failures to explicit errors", async () => {
    const notFound = (async (): Promise<Response> =>
      jsonResponse({ error: "not_found" }, 404)) as typeof fetch;
    expect(await fetchFailureDetail("missing", notFound)).toEqual({
      ok: false,
      error: "not_found",
    });

    for (const status of [401, 403, 500]) {
      const failing = (async (): Promise<Response> =>
        jsonResponse({ error: "nope" }, status)) as typeof fetch;
      const result = await fetchFailureDetail("f1", failing);
      expect(result).toMatchObject({ ok: false, error: "server" });
      if (!result.ok && "message" in result) {
        expect(result.message).toMatch(/could not return this failure/i);
      }
    }

    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await fetchFailureDetail("f1", network)).toMatchObject({
      ok: false,
      error: "network",
    });

    const malformed = (async (): Promise<Response> =>
      new Response("not json", { status: 200 })) as typeof fetch;
    expect(await fetchFailureDetail("f1", malformed)).toMatchObject({
      ok: false,
      error: "malformed",
    });

    const missingId = (async (): Promise<Response> =>
      jsonResponse({ status: "new" })) as typeof fetch;
    expect(await fetchFailureDetail("f1", missingId)).toMatchObject({
      ok: false,
      error: "malformed",
    });
  });
});

describe("failure detail paths", () => {
  it("parses single-segment detail pathnames and rejects other paths", () => {
    expect(parseFailureIdFromPath("/app/failures/abc-123")).toBe("abc-123");
    expect(parseFailureIdFromPath("/app/failures/abc-123/")).toBe("abc-123");
    expect(parseFailureIdFromPath("/app/failures/abc-123/index.html")).toBe(
      "abc-123",
    );
    expect(parseFailureIdFromPath("/app/failures/abc-123/index.txt")).toBe(
      "abc-123",
    );
    expect(parseFailureIdFromPath("/app/failures/a%20b")).toBe("a b");
    expect(parseFailureIdFromPath("/app/failures")).toBeNull();
    expect(parseFailureIdFromPath("/app/failures/")).toBeNull();
    expect(parseFailureIdFromPath("/app/failures/a/b")).toBeNull();
    expect(parseFailureIdFromPath("/app/failures/%2e%2e")).toBeNull();
    expect(parseFailureIdFromPath("/app/failures/%E0%A4%A")).toBeNull();
    expect(parseFailureIdFromPath("")).toBeNull();
    expect(parseFailureIdFromPath(null)).toBeNull();
    expect(parseFailureIdFromPath(undefined)).toBeNull();
    expect(parseFailureIdFromPath(failureDetailPath(FAILURE_ID))).toBe(
      FAILURE_ID,
    );
  });

  it("builds the approvals link with an optional encoded patch id", () => {
    expect(FAILURES_BACK_PATH).toBe("/failures");
    expect(APPROVALS_APP_PATH).toBe("/app/approvals");
    expect(approvalsPath()).toBe("/app/approvals");
    expect(approvalsPath(null)).toBe("/app/approvals");
    expect(approvalsPath("  ")).toBe("/app/approvals");
    expect(approvalsPath("patch-1")).toBe("/app/approvals?patch=patch-1");
    expect(approvalsPath(" patch/1 ")).toBe(
      "/app/approvals?patch=patch%2F1",
    );
  });
});
