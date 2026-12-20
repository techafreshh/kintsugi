import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicy,
  resolveFailureDetailShell,
} from "@kintsugi/shared";
import { fetchFailureDetail } from "../apps/web/features/failures/detail/client.js";
import {
  assertionBadgeVariant,
  assertionResultLabel,
  formatConfidence,
  formatDuration,
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
  outcomeBadgeVariant,
  outcomeLabel,
  riskBadgeVariant,
  riskLabel,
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
import { createApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { openStore, type Store } from "../src/store/store.js";

/**
 * Contract + behavior tests for issue #105: failure detail payload parsing,
 * same-origin transport, static-route shell resolution on both hosts, and the
 * thin route / approved-UI feature boundaries.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function tokenFor(content: string): string {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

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
        status: "completed",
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
        status: "completed",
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

function makeReceiverApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createApp({ store, settings, webRoots });
}

const SHELL_SCRIPT = 'window.__detailShell="ok";';
const SHELL_HTML =
  `<!DOCTYPE html><html><head><script>${SHELL_SCRIPT}</script></head>` +
  "<body>Failure detail shell Loading…</body></html>";
const SHELL_RSC = '1:{"shell":"failure-detail"}';

function makeDetailExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-detail-web-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><body>Repair operator console</body></html>",
  );
  const detailDir = join(dir, "app", "failures", "unknown");
  mkdirSync(detailDir, { recursive: true });
  writeFileSync(join(detailDir, "index.html"), SHELL_HTML);
  writeFileSync(join(detailDir, "index.txt"), SHELL_RSC);
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close(() => reject(new Error("no tcp address")));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

function waitForListen(child: ChildProcess, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for "${needle}"`)),
      5000,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes(needle)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`process exited early with code ${String(code)}`));
    });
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
      status: "completed",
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
            status: "completed",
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

describe("resolveFailureDetailShell", () => {
  it("resolves single-segment detail paths, html files, and RSC payloads", () => {
    for (const pathname of [
      "/app/failures/abc-123",
      "/app/failures/abc-123/",
      "/app/failures/abc-123/index.html",
      "/app/failures/unknown",
    ]) {
      expect(resolveFailureDetailShell(pathname)).toEqual({
        kind: "html",
        shellPath: "app/failures/unknown/index.html",
      });
    }
    for (const pathname of [
      "/app/failures/abc-123/index.txt",
      "/app/failures/unknown/index.txt",
    ]) {
      expect(resolveFailureDetailShell(pathname)).toEqual({
        kind: "rsc",
        shellPath: "app/failures/unknown/index.txt",
      });
    }
  });

  it("rejects list paths, extra segments, index files, traversal, and other routes", () => {
    for (const pathname of [
      "",
      "/",
      "/app",
      "/app/failures",
      "/app/failures/",
      "/app/failures/abc/extra",
      "/app/failures/abc/extra/index.html",
      "/app/failures/abc/index.html/",
      "/app/failures//",
      "/app/failures/index.html",
      "/app/failures/index.txt",
      "/app/failures/..",
      "/app/failures/../secret",
      "/app/failures/%2e%2e",
      "/app/failures/%2e%2e%2fsecret",
      "/app/failures/a%2fb",
      "/app/failures/a%5cb",
      "/failures/abc",
      "/app/approvals",
    ]) {
      expect(resolveFailureDetailShell(pathname), pathname).toBeNull();
    }
  });

  it("keeps static-route rules in shared, host-free code", () => {
    const shared = read("packages/shared/src/static-routes.ts");
    expect(shared).not.toMatch(/from ["']node:/);
    expect(shared).not.toMatch(/from ["'](hono|next|react|@base-ui)/);
    expect(read("packages/shared/src/index.ts")).toContain(
      'export * from "./static-routes.js";',
    );
    expect(read("apps/web/scripts/serve-export.mjs")).toContain(
      "resolveFailureDetailShell",
    );
    expect(read("src/receiver/web-shell.ts")).toContain(
      "resolveFailureDetailShell",
    );
  });
});

describe("static host fallback for /app/failures/<id>", () => {
  it("receiver serves the detail shell with CSP and keeps guards/non-detail 404s", async () => {
    const fixture = makeDetailExportFixture();
    const app = makeReceiverApp([fixture]);
    const expectedCsp = htmlContentSecurityPolicy({
      scriptHashes: [tokenFor(SHELL_SCRIPT)],
      styleHashes: [],
    });

    const detail = await app.request(`/app/failures/${FAILURE_ID}`, {
      headers: { cookie: "kintsugi_session=test-token" },
    });
    expect(detail.status).toBe(200);
    expect(detail.headers.get("content-type")).toContain("text/html");
    expect(detail.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      expectedCsp,
    );
    expect(detail.headers.get("set-cookie")).toContain(
      "kintsugi_session_hint=1",
    );
    expect(await detail.text()).toBe(SHELL_HTML);

    const trailing = await app.request(`/app/failures/${FAILURE_ID}/`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toBe(SHELL_HTML);

    const htmlFile = await app.request(
      `/app/failures/${FAILURE_ID}/index.html`,
      { headers: { cookie: "kintsugi_session_hint=1" } },
    );
    expect(htmlFile.status).toBe(200);
    expect(await htmlFile.text()).toBe(SHELL_HTML);

    const rsc = await app.request(`/app/failures/${FAILURE_ID}/index.txt`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(rsc.status).toBe(200);
    expect(rsc.headers.get("content-type")).toContain("text/plain");
    expect(rsc.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await rsc.text()).toBe(SHELL_RSC);

    const head = await app.request(`/app/failures/${FAILURE_ID}`, {
      method: "HEAD",
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("text/html");
    expect(head.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(expectedCsp);
    expect(await head.text()).toBe("");

    const anonymous = await app.request(`/app/failures/${FAILURE_ID}`);
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toBe("/login");

    const deeper = await app.request(`/app/failures/${FAILURE_ID}/extra`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(deeper.status).toBe(404);
    expect(deeper.headers.get("content-type")).toContain("application/json");
  });

  it("standalone export server serves the same shell and RSC payload over loopback", async () => {
    const fixture = makeDetailExportFixture();
    const port = await freePort();
    const child = spawn(
      process.execPath,
      ["apps/web/scripts/serve-export.mjs"],
      {
        env: {
          ...process.env,
          PORT: String(port),
          KINTSUGI_WEB_EXPORT_DIR: fixture,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(child);
    await waitForListen(child, "listening");

    const expectedCsp = htmlContentSecurityPolicy({
      scriptHashes: [tokenFor(SHELL_SCRIPT)],
      styleHashes: [],
    });
    const cookie = { cookie: "kintsugi_session=test-token" };

    const detail = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { headers: cookie },
    );
    expect(detail.status).toBe(200);
    expect(detail.headers.get("content-type")).toContain("text/html");
    expect(detail.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      expectedCsp,
    );
    expect(await detail.text()).toBe(SHELL_HTML);

    const trailing = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/`,
      { headers: cookie },
    );
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toBe(SHELL_HTML);

    const htmlFile = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/index.html`,
      { headers: cookie },
    );
    expect(htmlFile.status).toBe(200);
    expect(await htmlFile.text()).toBe(SHELL_HTML);

    const rsc = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/index.txt`,
      { headers: cookie },
    );
    expect(rsc.status).toBe(200);
    expect(rsc.headers.get("content-type")).toContain("text/plain");
    expect(rsc.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await rsc.text()).toBe(SHELL_RSC);

    const anonymous = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { redirect: "manual" },
    );
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toBe("/login");

    const deeper = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/extra`,
      { headers: cookie },
    );
    expect(deeper.status).toBe(404);

    const missing = await fetch(`http://127.0.0.1:${port}/missing`);
    expect(missing.status).toBe(404);

    const rejected = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { method: "POST", headers: cookie },
    );
    expect(rejected.status).toBe(405);
  });
});

describe("failure detail route and UI contracts", () => {
  const featureDir = "apps/web/features/failures/detail";
  const route = "apps/web/app/(app)/app/failures/[id]/page.tsx";
  const approvalsRoute = "apps/web/app/(app)/app/approvals/page.tsx";

  it("keeps the detail route a thin static-param composition", () => {
    expect(existsSync(route)).toBe(true);
    const source = read(route);
    expect(source).toContain('from "@/features/failures/detail"');
    expect(source).toContain("<FailureDetailPage />");
    expect(source).toContain("generateStaticParams");
    expect(source).toContain('id: "unknown"');
    expect(source).not.toContain("dynamicParams");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("adds a thin approvals placeholder without mutations", () => {
    expect(existsSync(approvalsRoute)).toBe(true);
    const source = read(approvalsRoute);
    expect(source).toContain("SectionPlaceholder");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source).not.toContain("/api/approvals");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the detail feature modules under apps/web/features/failures/detail", () => {
    for (const file of [
      "types.ts",
      "paths.ts",
      "parse.ts",
      "parse-values.ts",
      "client.ts",
      "format.ts",
      "detail-meta.tsx",
      "detail-states.tsx",
      "detail-header.tsx",
      "timeline-card.tsx",
      "diagnosis-card.tsx",
      "patch-card.tsx",
      "replay-card.tsx",
      "failure-detail-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/failure-detail-page.tsx`);
    expect(page).toContain("usePathname");
    expect(page).toContain("parseFailureIdFromPath");
    expect(page).toContain("fetchFailureDetail");
    expect(page).toContain("<FailureDetailLoadingState");
    expect(page).toContain("<FailureNotFoundState");
    expect(page).toContain("<FailureDetailErrorState");
    expect(page).toContain("<FailureDetailHeader");
    expect(page).toContain("<TimelineCard");
    expect(page).toContain("<DiagnosisCard");
    expect(page).toContain("<PatchCard");
    expect(page).toContain("<ReplayCard");
  });

  it("renders required copy with approved coss primitives across detail states and sections", () => {
    const states = read(`${featureDir}/detail-states.tsx`);
    expect(states).toContain("Failure not found");
    expect(states).toContain("Loading…");
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Could not load failure");
    expect(states).toContain('<Alert variant="error"');
    expect(states).toContain("Retry");
    expect(states).toContain("<Badge");

    const header = read(`${featureDir}/detail-header.tsx`);
    expect(header).toContain("<Badge");
    expect(header).toContain("<Button");
    expect(header).toContain("disabled");
    expect(header).toContain("buttonVariants");
    expect(header).toContain("approvalsPath");
    expect(header).toContain("awaiting_approval");
    expect(header).toContain("Back to failures");
    expect(header).toContain("available once the patch is awaiting approval");
    expect(header).toContain("Instance");
    expect(header).toContain("Workflow");
    expect(header).toContain("Execution");
    expect(header).toContain("Verified");

    const timeline = read(`${featureDir}/timeline-card.tsx`);
    expect(timeline).toContain("<Table");
    expect(timeline).toContain("<Badge");
    expect(timeline).toContain("Execution timeline");
    expect(timeline).toContain("No timeline was captured");

    const diagnosis = read(`${featureDir}/diagnosis-card.tsx`);
    expect(diagnosis).toContain("<Badge");
    expect(diagnosis).toContain("Diagnosis");
    expect(diagnosis).toContain("Evidence");
    expect(diagnosis).toContain("Node");
    expect(diagnosis).toContain("Path");
    expect(diagnosis).toContain("Quote");
    expect(diagnosis).toContain("Patch refused");
    expect(diagnosis).toContain("No diagnosis yet");

    const patch = read(`${featureDir}/patch-card.tsx`);
    expect(patch).toContain("<Tabs");
    expect(patch).toContain("<TabsList");
    expect(patch).toContain("<TabsTab");
    expect(patch).toContain("<TabsPanel");
    expect(patch).toContain("<Table");
    expect(patch).toContain("<Badge");
    expect(patch).toContain("Risk");
    expect(patch).toContain("Before");
    expect(patch).toContain("After");
    expect(patch).toContain("No patch has been planned");

    const replay = read(`${featureDir}/replay-card.tsx`);
    expect(replay).toContain("<Tabs");
    expect(replay).toContain("<TabsList");
    expect(replay).toContain("<TabsTab");
    expect(replay).toContain("<TabsPanel");
    expect(replay).toContain("<Table");
    expect(replay).toContain("Replay report");
    expect(replay).toContain("Mocked calls");
    expect(replay).toContain("Violations");
    expect(replay).toContain("Assertions");
    expect(replay).toContain("No replay has been recorded");

    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain('"passed"');
    expect(format).toContain('"failed"');
    expect(format).toContain('"low"');
    expect(format).toContain('"medium"');
    expect(format).toContain('"high"');
  });

  it("vendors coss tabs + segmented-control and records them in the UI ledger", () => {
    for (const primitive of ["tabs", "segmented-control"]) {
      const file = `apps/web/components/ui/${primitive}.tsx`;
      expect(existsSync(file), file).toBe(true);
      const source = read(file);
      expect(source).toContain("@/lib/utils");
      expect(source).not.toContain("@/registry/default");
    }
    expect(read("apps/web/components/ui/tabs.tsx")).toContain(
      "@/components/ui/segmented-control",
    );
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("`tabs`");
    expect(ledger).toContain("`segmented-control`");
    expect(ledger).toContain("issue #105");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/failures/detail/");
    expect(agents).toContain("/app/failures/[id]");
    expect(agents).toContain("/app/approvals");
    expect(agents).toContain("static-routes.ts");
  });
});
