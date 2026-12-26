import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFailureDetail } from "../apps/web/features/failures/detail/parse.js";
import { parseTraces } from "../apps/web/features/failures/detail/parse-trace.js";
import {
  artifactApiPath,
  artifactIdFromKey,
} from "../apps/web/features/failures/detail/paths.js";

/**
 * Contracts and behavior for the failure detail LLM trace and artifact views
 * (issue #344): key parsing, tolerant payload normalization, and static UI
 * composition rules.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function expectDetail(value: unknown) {
  const detail = parseFailureDetail(value);
  expect(detail).not.toBeNull();
  if (detail === null) throw new Error("expected parsed detail");
  return detail;
}

describe("artifactIdFromKey and artifactApiPath", () => {
  it("accepts bare safe segments and tenant-prefixed keys", () => {
    expect(artifactIdFromKey("abc-123_DEF.4")).toBe("abc-123_DEF.4");
    expect(artifactIdFromKey("tenant/t1/art-1")).toBe("art-1");
    expect(artifactIdFromKey("tenant/Tenant_1/0f8a9b7c")).toBe("0f8a9b7c");
  });

  it("rejects traversal, empty, and non-canonical key shapes", () => {
    for (const value of [
      null,
      undefined,
      42,
      "",
      " ",
      ".",
      "..",
      "../secret",
      "tenant/../art",
      "tenant/./art",
      "tenant/t1/..",
      "tenant/t1/art/extra",
      "tenant/t1",
      "other/t1/art",
      "tenant//art",
      "tenant/t1/a b",
      "a/b",
      "/abs",
      "tenant/t1/art%2Fid",
    ]) {
      expect(artifactIdFromKey(value), String(value)).toBeNull();
    }
  });

  it("builds encoded same-origin artifact paths", () => {
    expect(artifactApiPath("abc-123")).toBe("/api/artifacts/abc-123");
    expect(artifactApiPath("a/b c")).toBe("/api/artifacts/a%2Fb%20c");
  });
});

describe("parseTraces and trace payload normalization", () => {
  it("normalizes snake_case trace rows and coerces counts and cost", () => {
    const traces = parseTraces([
      {
        id: "trace-a",
        failure_id: "f1",
        diagnosis_id: "d1",
        stage: "diagnose",
        model: "gpt-test",
        mode: "llm",
        duration_ms: "1200.4",
        tokens_in: "300",
        tokens_out: 80,
        cost: "0.0125",
        prompt: "Diagnose this failure",
        response: "{\"root_cause\":\"x\"}",
        parsed_verdict: { failure_class: "http_5xx" },
        error: null,
        created_at: "2026-01-02T03:04:05.000Z",
      },
      {
        id: "trace-negative",
        duration_ms: -50,
        tokens_in: -1,
        tokens_out: "NaN",
        cost: -2,
      },
    ]);

    expect(traces).toEqual([
      {
        id: "trace-a",
        failureId: "f1",
        diagnosisId: "d1",
        stage: "diagnose",
        model: "gpt-test",
        mode: "llm",
        durationMs: 1200,
        tokensIn: 300,
        tokensOut: 80,
        cost: 0.0125,
        prompt: "Diagnose this failure",
        response: "{\"root_cause\":\"x\"}",
        parsedVerdict: { failure_class: "http_5xx" },
        error: null,
        createdAt: "2026-01-02T03:04:05.000Z",
      },
      {
        id: "trace-negative",
        failureId: null,
        diagnosisId: null,
        stage: "diagnose",
        model: null,
        mode: null,
        durationMs: 0,
        tokensIn: 0,
        tokensOut: 0,
        cost: 0,
        prompt: null,
        response: null,
        parsedVerdict: null,
        error: null,
        createdAt: null,
      },
    ]);
  });

  it("accepts camelCase aliases and llm_traces fallback", () => {
    const detail = expectDetail({
      id: "f-traces",
      traces: [],
      llm_traces: [
        {
          id: "t1",
          failureId: "f-traces",
          diagnosisId: "d1",
          stage: "diagnose",
          model: "m1",
          mode: "llm",
          durationMs: 500,
          tokensIn: 10,
          tokensOut: 20,
          cost: 0,
          prompt: "p",
          response: "r",
          parsedVerdict: ["ok"],
          error: "timeout",
          createdAt: "2026-01-02T03:04:05.000Z",
        },
        null,
        4,
        "bad",
        {},
      ],
    });

    expect(detail.traces).toHaveLength(2);
    expect(detail.traces[0]).toEqual({
      id: "t1",
      failureId: "f-traces",
      diagnosisId: "d1",
      stage: "diagnose",
      model: "m1",
      mode: "llm",
      durationMs: 500,
      tokensIn: 10,
      tokensOut: 20,
      cost: 0,
      prompt: "p",
      response: "r",
      parsedVerdict: ["ok"],
      error: "timeout",
      createdAt: "2026-01-02T03:04:05.000Z",
    });
    expect(detail.traces[1]).toMatchObject({
      id: "trace-2",
      stage: "diagnose",
      model: null,
      parsedVerdict: null,
      error: null,
    });
  });

  it("prefers non-empty traces over llm_traces and drops malformed rows", () => {
    const detail = expectDetail({
      id: "f-both",
      traces: [null, { id: "primary" }, "nope"],
      llm_traces: [{ id: "fallback" }],
    });
    expect(detail.traces.map((trace) => trace.id)).toEqual(["primary"]);

    const malformed = parseTraces("nope", { id: "x" });
    expect(malformed).toEqual([]);
  });
});

describe("parseFailureDetail artifact derivation", () => {
  it("builds deduped artifact links from failure and patch keys", () => {
    const detail = expectDetail({
      id: "f-art",
      artifact_key: "tenant/t1/art-raw",
      payload_object_key: "tenant/t1/art-payload",
      timeline_object_key: "tenant/t1/art-timeline",
      execution_object_key: "tenant/t1/art-exec",
      workflow_object_key: "tenant/t1/art-wf",
      snapshot_artifact_key: "tenant/t1/art-snap",
      patches: [
        { id: "p1", snapshot_artifact_key: "tenant/t1/art-snap" },
        { id: "p2", snapshotArtifactKey: "bare-patch-snap" },
        { id: "p3", snapshot_artifact_key: "../escape" },
        "bad",
      ],
    });

    expect(detail.artifacts).toEqual([
      {
        id: "art-raw",
        label: "Raw payload",
        href: "/api/artifacts/art-raw",
        sourceKey: "tenant/t1/art-raw",
      },
      {
        id: "art-payload",
        label: "Redacted payload",
        href: "/api/artifacts/art-payload",
        sourceKey: "tenant/t1/art-payload",
      },
      {
        id: "art-timeline",
        label: "Timeline",
        href: "/api/artifacts/art-timeline",
        sourceKey: "tenant/t1/art-timeline",
      },
      {
        id: "art-exec",
        label: "Execution",
        href: "/api/artifacts/art-exec",
        sourceKey: "tenant/t1/art-exec",
      },
      {
        id: "art-wf",
        label: "Workflow",
        href: "/api/artifacts/art-wf",
        sourceKey: "tenant/t1/art-wf",
      },
      {
        id: "art-snap",
        label: "Snapshot",
        href: "/api/artifacts/art-snap",
        sourceKey: "tenant/t1/art-snap",
      },
      {
        id: "bare-patch-snap",
        label: "Patch snapshot",
        href: "/api/artifacts/bare-patch-snap",
        sourceKey: "bare-patch-snap",
      },
    ]);
  });

  it("derives replay log artifacts and per-replay links after failure and patch artifacts", () => {
    const detail = expectDetail({
      id: "f-replays",
      artifact_key: "tenant/t1/shared-art",
      patches: [
        { id: "p1", snapshot_artifact_key: "tenant/t1/patch-snap" },
      ],
      replays: [
        { id: "r1", logs_object_key: "tenant/t1/replay-logs-1" },
        { id: "r2", logsObjectKey: "tenant/t1/replay-logs-2" },
        {
          id: "r3",
          result: { logs_object_key: "tenant/t1/replay-logs-3" },
        },
        {
          id: "r4",
          result: { logsObjectKey: "tenant/t1/replay-logs-4" },
        },
        {
          id: "r5",
          logs_object_key: "tenant/t1/top-level-logs",
          result: { logs_object_key: "tenant/t1/nested-ignored" },
        },
        { id: "r6", logs_object_key: "tenant/t1/replay-logs-1" },
        { id: "r7", logs_object_key: "tenant/t1/shared-art" },
        { id: "r8", logs_object_key: "../escape" },
        { id: "r9", logs_object_key: "[REDACTED]" },
        { id: "r10", logs_object_key: "" },
        null,
        "bad",
      ],
    });

    expect(detail.artifacts).toEqual([
      {
        id: "shared-art",
        label: "Raw payload",
        href: "/api/artifacts/shared-art",
        sourceKey: "tenant/t1/shared-art",
      },
      {
        id: "patch-snap",
        label: "Patch snapshot",
        href: "/api/artifacts/patch-snap",
        sourceKey: "tenant/t1/patch-snap",
      },
      {
        id: "replay-logs-1",
        label: "Replay logs",
        href: "/api/artifacts/replay-logs-1",
        sourceKey: "tenant/t1/replay-logs-1",
      },
      {
        id: "replay-logs-2",
        label: "Replay logs",
        href: "/api/artifacts/replay-logs-2",
        sourceKey: "tenant/t1/replay-logs-2",
      },
      {
        id: "replay-logs-3",
        label: "Replay logs",
        href: "/api/artifacts/replay-logs-3",
        sourceKey: "tenant/t1/replay-logs-3",
      },
      {
        id: "replay-logs-4",
        label: "Replay logs",
        href: "/api/artifacts/replay-logs-4",
        sourceKey: "tenant/t1/replay-logs-4",
      },
      {
        id: "top-level-logs",
        label: "Replay logs",
        href: "/api/artifacts/top-level-logs",
        sourceKey: "tenant/t1/top-level-logs",
      },
    ]);
    expect(detail.replays.map((replay) => replay.logsArtifactHref)).toEqual([
      "/api/artifacts/replay-logs-1",
      "/api/artifacts/replay-logs-2",
      "/api/artifacts/replay-logs-3",
      "/api/artifacts/replay-logs-4",
      "/api/artifacts/top-level-logs",
      "/api/artifacts/replay-logs-1",
      "/api/artifacts/shared-art",
      null,
      null,
      null,
    ]);
  });

  it("ignores malformed keys, keeps first label on duplicates, and handles demo-shaped payloads", () => {
    const detail = expectDetail({
      id: "f-dup",
      artifact_key: "tenant/t1/shared",
      payload_object_key: "tenant/t1/shared",
      timeline_object_key: "../bad",
      workflow_object_key: "",
      patches: [
        { id: "p1", snapshot_artifact_key: "tenant/t1/shared" },
        null,
      ],
    });
    expect(detail.artifacts).toEqual([
      {
        id: "shared",
        label: "Raw payload",
        href: "/api/artifacts/shared",
        sourceKey: "tenant/t1/shared",
      },
    ]);

    const demo = expectDetail({
      id: "d2000000-0000-4000-8000-000000000001",
      status: "verified",
      error_message: "HTTP Request failed: 429 Too Many Requests",
      timeline: [],
      diagnosis: null,
      patches: [],
      replays: [],
    });
    expect(demo.traces).toEqual([]);
    expect(demo.artifacts).toEqual([]);

    const demoWithReplay = expectDetail({
      id: "d2000000-0000-4000-8000-000000000001",
      status: "verified",
      error_message: "HTTP Request failed: 429 Too Many Requests",
      timeline: [],
      diagnosis: null,
      patches: [],
      replays: [
        {
          id: "demo-replay",
          status: "passed",
          outcome: "passed",
          assertions: [],
          mocked_calls: 1,
          violations: 0,
        },
      ],
    });
    expect(demoWithReplay.artifacts).toEqual([]);
    expect(demoWithReplay.replays[0]?.logsArtifactHref).toBeNull();
  });
});

describe("failure detail trace and artifacts UI contracts", () => {
  const featureDir = "apps/web/features/failures/detail";

  it("ships the new trace and artifact modules", () => {
    for (const file of [
      "parse-trace.ts",
      "parse-artifacts.ts",
      "trace-card.tsx",
      "artifacts-card.tsx",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
  });

  it("composes trace and artifacts cards and loading skeletons in the detail screen", () => {
    const page = read(`${featureDir}/failure-detail-page.tsx`);
    expect(page).toContain("<TraceCard traces={state.detail.traces} />");
    expect(page).toContain(
      "<ArtifactsCard artifacts={state.detail.artifacts} />",
    );
    expect(page.indexOf("<TraceCard")).toBeGreaterThan(
      page.indexOf("<DiagnosisCard"),
    );
    expect(page.indexOf("<TraceCard")).toBeLessThan(page.indexOf("<PatchCard"));
    expect(page.indexOf("<ArtifactsCard")).toBeGreaterThan(
      page.indexOf("<ReplayCard"),
    );

    const states = read(`${featureDir}/detail-states.tsx`);
    expect(states).toContain('label="LLM trace"');
    expect(states).toContain('label="Artifacts"');

    const barrels = read(`${featureDir}/index.ts`);
    for (const name of [
      "FailureDetailTrace",
      "FailureDetailArtifact",
      "artifactIdFromKey",
      "artifactApiPath",
    ]) {
      expect(barrels).toContain(name);
    }
  });

  it("renders trace metadata, errors, verdict, and collapsed prompt/response blocks", () => {
    const trace = read(`${featureDir}/trace-card.tsx`);
    expect(trace).toContain("AiUsage7");
    expect(trace).toContain("formatJsonValue");
    expect(trace).toContain("formatDuration");
    expect(trace).toContain("formatTimestamp");
    const vendor = read("apps/web/components/techa/app-ui/ai-usage/AiUsage7.tsx");
    expect(vendor).toContain("LLM trace");
    expect(vendor).toContain("No LLM trace was recorded");
    expect(vendor).toContain("Trace error");
    expect(vendor).toContain("TAlert");
    expect(vendor).toContain("Parsed verdict");
    expect(vendor).toContain("<details");
    expect(vendor).toContain("<summary");
    expect(vendor).toContain("Prompt");
    expect(vendor).toContain("Response");
    expect(vendor).toContain("whitespace-pre-wrap");
    expect(vendor).toContain("Tokens in");
    expect(vendor).toContain("Tokens out");
    expect(vendor).toContain("Cost");
  });

  it("renders one-click replay log links in replay tabs and lists replay log artifacts", () => {
    const replay = read(`${featureDir}/replay-card.tsx`);
    expect(replay).toContain("logsArtifactHref");
    expect(replay).toContain("AgentActivity7");
    const replayVendor = read("apps/web/components/techa/app-ui/agent-activity/AgentActivity7.tsx");
    expect(replayVendor).toContain("View replay logs");
    expect(replayVendor).toContain('target="_blank"');
    expect(replayVendor).toContain('rel="noopener noreferrer"');
    expect(replayVendor).toContain("buttonClass");
    expect(replayVendor).toContain('"outline"');
    expect(replayVendor).toContain('"sm"');

    const artifacts = read(`${featureDir}/artifacts-card.tsx`);
    expect(artifacts).toContain("FileManager2");

    const parser = read(`${featureDir}/parse-artifacts.ts`);
    expect(parser).toContain("Replay logs");
    expect(parser).toContain("logs_object_key");
    expect(parser).toContain("logsObjectKey");
    expect(parser).toContain("result");

    const parse = read(`${featureDir}/parse.ts`);
    expect(parse).toContain("parseArtifacts(value, rawPatches, rawReplays)");
    expect(parse).not.toContain("FAILURE_ARTIFACT_FIELDS");
  });

  it("renders authenticated same-origin artifact links with an empty state", () => {
    const artifacts = read(`${featureDir}/artifacts-card.tsx`);
    expect(artifacts).toContain("FileManager2");
    const vendor = read("apps/web/components/techa/app-ui/file-manager/FileManager2.tsx");
    expect(vendor).toContain("Artifacts");
    expect(vendor).toContain("No artifacts were stored for this failure.");
    expect(vendor).toContain("View artifact");
    expect(vendor).toContain("artifact.href");
    expect(vendor).toContain("buttonClass");
    expect(vendor).toContain('target="_blank"');
    expect(vendor).toContain('rel="noopener noreferrer"');
    expect(vendor).toContain("TBadge");
  });

  it("records the new modules and reused primitives in repo docs", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("parse-trace.ts");
    expect(agents).toContain("parse-artifacts.ts");
    expect(agents).toContain("trace-card.tsx");
    expect(agents).toContain("artifacts-card.tsx");
    expect(agents).toContain("View replay logs");

    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #344");
    expect(ledger).toContain("issue #372");
    expect(ledger).toContain("`card`, `badge`, and `button`");
    expect(ledger).toContain("replay-log artifact links");
  });
});
