import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createDefaultAssertions,
  createReplayEnqueuer,
  createReplayService,
  createRunnerStrategy,
  evaluateReplayAssertions,
  failedAssertionNames,
  normalizeReplayAssertions,
  normalizeReplayStrategy,
  parseReplayJobData,
  REPLAY_ASSERTION_TYPES,
  REPLAY_STRATEGIES,
  selectReplayStrategy,
  serializeReplayLogs,
  strategyRequiresApproval,
  buildReplayReport,
  deriveReplayOutcome,
  isReplayOutcome,
  type ReplayArtifactWriter,
  type ReplayEnqueuer,
  type ReplayJob,
  type ReplayPatchContext,
  type ReplayRecord,
  type ReplayRepository,
  type ReplayStrategyPort,
} from "../apps/server/src/replay/index.js";
import { REPLAY_QUEUE } from "../apps/server/src/queue/contracts.js";
import type { JobQueue } from "../apps/server/src/queue/index.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const PATCH_READY_2 = "99999999-9999-4999-8999-999999999998";
const PATCH_NOT_READY = "99999999-9999-4999-8999-999999999997";
const NOW = "2026-03-02T12:00:00.000Z";

function nextUuid(counter: { value: number }): string {
  const id = counter.value;
  counter.value += 1;
  return `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
}

class MemoryReplayRepository implements ReplayRepository {
  readonly contexts = new Map<string, ReplayPatchContext>();
  readonly records = new Map<string, ReplayRecord>();
  readonly deleted: string[] = [];
  private readonly counter = { value: 1 };

  addContext(context: Partial<ReplayPatchContext> & { id: string }): void {
    this.contexts.set(context.id, {
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      status: "patch_ready",
      approved: false,
      failureStatus: "patched",
      patch: { ops: [] },
      ...context,
    });
  }

  async findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayPatchContext | null> {
    const context = this.contexts.get(patchId);
    if (context === undefined || context.tenantId !== tenantId) return null;
    return { ...context };
  }

  async insertQueuedReplay(
    input: Parameters<ReplayRepository["insertQueuedReplay"]>[0],
  ): Promise<ReplayRecord> {
    const id = nextUuid(this.counter);
    const record: ReplayRecord = {
      id,
      tenantId: input.tenantId,
      failureId: input.failureId,
      patchId: input.patchId,
      status: "queued",
      runnerType: input.runnerType,
      assertions: input.assertions,
      outcome: null,
      mockedCalls: 0,
      violations: 0,
      logsObjectKey: null,
      durationMs: 0,
      startedAt: input.startedAt,
      completedAt: null,
      result: input.result ?? {},
      createdAt: input.startedAt,
    };
    this.records.set(id, record);
    return { ...record };
  }

  async recordResult(
    input: Parameters<ReplayRepository["recordResult"]>[0],
  ): Promise<ReplayRecord | null> {
    const record = this.records.get(input.replayId);
    if (record === undefined || record.tenantId !== input.tenantId) return null;
    if (record.outcome !== null) return null;
    const updated: ReplayRecord = {
      ...record,
      status: input.outcome,
      outcome: input.outcome,
      assertions: input.assertions,
      mockedCalls: input.mockedCalls,
      violations: input.violations,
      logsObjectKey: input.logsObjectKey,
      durationMs: input.durationMs,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      result: input.result,
    };
    this.records.set(record.id, updated);
    return { ...updated };
  }

  async findReplay(
    tenantId: string,
    replayId: string,
  ): Promise<ReplayRecord | null> {
    const record = this.records.get(replayId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return { ...record };
  }

  async findLatestReplayForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord | null> {
    const records = await this.listReplaysForPatch(tenantId, patchId);
    return records.length === 0 ? null : records[records.length - 1]!;
  }

  async listReplaysForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.tenantId === tenantId && record.patchId === patchId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async deleteReplay(tenantId: string, replayId: string): Promise<void> {
    const record = this.records.get(replayId);
    if (record === undefined || record.tenantId !== tenantId) return;
    this.records.delete(replayId);
    this.deleted.push(replayId);
  }
}

class MemoryArtifacts implements ReplayArtifactWriter {
  readonly files = new Map<string, { tenantId: string; id: string; data: string; contentType: string }>();

  store(input: { tenantId: string; id: string; data: string; contentType: string }): unknown {
    const key = `tenant/${input.tenantId}/${input.id}`;
    this.files.set(key, { ...input });
    return { key };
  }
}

class FakeEnqueuer implements ReplayEnqueuer {
  readonly jobs: ReplayJob[] = [];
  fail = false;

  async enqueue(job: ReplayJob): Promise<unknown> {
    if (this.fail) throw new Error("queue unavailable");
    this.jobs.push(job);
    return job.replayId;
  }
}

function serviceHarness(options: { withStrategy?: ReplayStrategyPort; artifacts?: boolean } = {}) {
  const repository = new MemoryReplayRepository();
  repository.addContext({ id: PATCH_ID });
  repository.addContext({ id: PATCH_READY_2 });
  repository.addContext({
    id: PATCH_NOT_READY,
    status: "proposed",
    failureStatus: "diagnosed",
  });
  const enqueuer = new FakeEnqueuer();
  const artifacts = options.artifacts === false ? undefined : new MemoryArtifacts();
  const service = createReplayService({
    repository,
    artifacts,
    enqueue: enqueuer,
    strategies: options.withStrategy === undefined ? undefined : [options.withStrategy],
    now: () => NOW,
  });
  return { repository, enqueuer, artifacts, service };
}

function passedStrategy(overrides: Partial<Awaited<ReturnType<ReplayStrategyPort["execute"]>>> = {}): ReplayStrategyPort {
  return {
    name: "runner",
    async execute() {
      return {
        assertions: [
          { name: "failing_node_succeeds", passed: true },
          { name: "zero_live_outbound_calls", passed: true },
          { name: "expected_downstream_call_counts", passed: true },
          { name: "output_shape", passed: true },
          { name: "timeout", passed: true },
        ],
        mocked_calls: 2,
        violations: 0,
        duration_ms: 125,
        started_at: NOW,
        logs: { token: "super-secret-token", output: "ok" },
        ...overrides,
      };
    },
  };
}

describe("replay domain contracts", () => {
  it("defines the three strategy names and gates retry on approval", () => {
    expect(REPLAY_STRATEGIES).toEqual(["runner", "test-run", "retry"]);
    expect(normalizeReplayStrategy("TEST_RUN")).toBe("test-run");
    expect(normalizeReplayStrategy(" testrun ")).toBe("test-run");
    expect(normalizeReplayStrategy("unknown")).toBeNull();
    expect(strategyRequiresApproval("retry")).toBe(true);
    expect(strategyRequiresApproval("runner")).toBe(false);
    expect(strategyRequiresApproval("test-run")).toBe(false);
    expect(selectReplayStrategy(undefined)).toEqual({ ok: true, strategy: "runner" });
    expect(selectReplayStrategy("retry", { approved: false })).toEqual({
      ok: false,
      error: "approval_required",
    });
    expect(selectReplayStrategy("retry", { approved: true })).toEqual({
      ok: true,
      strategy: "retry",
    });
    expect(selectReplayStrategy("bogus")).toEqual({
      ok: false,
      error: "invalid_strategy",
    });
  });

  it("models all five assertions, preserves names, and evaluates failed names", () => {
    expect([...REPLAY_ASSERTION_TYPES]).toEqual([
      "failing_node_succeeds",
      "zero_live_outbound_calls",
      "expected_downstream_call_counts",
      "output_shape",
      "timeout",
    ]);
    const defaults = createDefaultAssertions();
    expect(defaults.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(defaults.every((assertion) => assertion.passed === false)).toBe(true);

    const normalized = normalizeReplayAssertions([
      { name: "failing_node_succeeds", ok: true },
      { name: "downstream count", type: "expected_downstream_call_counts", passed: false },
      "timeout",
    ]);
    expect(normalized[0]).toMatchObject({
      name: "failing_node_succeeds",
      type: "failing_node_succeeds",
      passed: true,
    });
    expect(normalized[1]).toMatchObject({
      name: "downstream count",
      type: "expected_downstream_call_counts",
      passed: false,
    });
    expect(normalized[2]).toMatchObject({ name: "timeout", passed: true });

    const evaluation = evaluateReplayAssertions(normalized);
    expect(evaluation.passed).toBe(false);
    expect(evaluation.failedNames).toEqual(["downstream count"]);
    expect(failedAssertionNames(normalized)).toEqual(["downstream count"]);
    expect(evaluateReplayAssertions([{ name: "timeout", passed: true }]).passed).toBe(true);
  });

  it("derives outcome precedence and builds a complete report", () => {
    expect(isReplayOutcome("passed")).toBe(true);
    expect(isReplayOutcome("pending")).toBe(false);
    expect(
      deriveReplayOutcome({
        assertions: [{ name: "timeout", passed: true }],
      }),
    ).toBe("passed");
    expect(
      deriveReplayOutcome({
        assertions: [{ name: "timeout", passed: false }],
      }),
    ).toBe("failed");
    expect(deriveReplayOutcome({ error: "boom", outcome: "passed" })).toBe("error");
    expect(deriveReplayOutcome({ outcome: "failed" })).toBe("failed");
    expect(deriveReplayOutcome({ outcome: "passed" })).toBe("passed");
    expect(deriveReplayOutcome({ violations: 1 })).toBe("failed");
    expect(deriveReplayOutcome({ outcome: "passed", violations: 1 })).toBe("failed");
    expect(deriveReplayOutcome({ error: "boom", violations: 2 })).toBe("error");
    expect(
      deriveReplayOutcome({
        outcome: "failed",
        assertions: [{ name: "timeout", passed: true }],
        violations: 2,
      }),
    ).toBe("failed");

    const violationReport = buildReplayReport({ mockedCalls: 1, violations: 1 });
    expect(violationReport.outcome).toBe("failed");
    expect(violationReport.mockedCalls).toBe(1);
    expect(violationReport.violations).toBe(1);

    const report = buildReplayReport(
      {
        assertions: [{ name: "timeout", passed: true }],
        mocked_calls: 3,
        violations: 1,
        duration_ms: 42,
        started_at: "2026-03-02T11:00:00.000Z",
        logs: { token: "needs-redaction" },
      },
      { logsObjectKey: `tenant/${TENANT_A}/replay-1` },
    );
    expect(report).toMatchObject({
      outcome: "failed",
      mockedCalls: 3,
      mocked_calls: 3,
      violations: 1,
      durationMs: 42,
      duration_ms: 42,
      logsObjectKey: `tenant/${TENANT_A}/replay-1`,
      logs_object_key: `tenant/${TENANT_A}/replay-1`,
      error: null,
    });
    expect(report.started_at).toBe("2026-03-02T11:00:00.000Z");
    const explicitFailed = buildReplayReport({
      outcome: "failed",
      assertions: [{ name: "timeout", passed: true }],
      violations: 2,
    });
    expect(explicitFailed.outcome).toBe("failed");
    expect(explicitFailed.violations).toBe(2);
    expect(JSON.stringify(report.logs)).not.toContain("needs-redaction");
    const logText = serializeReplayLogs(report, { replayId: "r-1", tenantId: TENANT_A });
    expect(logText).toContain('"runner_type":"runner"');
    expect(logText).not.toContain("needs-redaction");

    const secretReport = buildReplayReport({
      error: "upstream failed with token=SUPERSECRET123",
      assertions: [
        {
          name: "output_shape",
          passed: false,
          actual: { token: "SUPERSECRET123" },
        },
      ],
    });
    const secretText = JSON.stringify(secretReport);
    expect(secretText).not.toContain("SUPERSECRET123");
    expect(secretReport.error).not.toContain("SUPERSECRET123");
    expect(secretReport.failedAssertions).toEqual(["output_shape"]);
  });

  it("redacts report error text and assertion payloads without changing evaluation", () => {
    const input = {
      error: "runner failed with token=report-error-secret",
      assertions: [
        {
          name: "output_shape",
          expected: "token=expected-secret-value",
          actual: "token=actual-secret-value",
          message: "token=message-secret-value",
          extra: { note: "password=extra-secret-value" },
        },
        {
          name: "timeout",
          passed: true,
          expected: "token=passed-secret-value",
        },
      ],
      logs: { token: "needs-redaction" },
      runnerType: "token=runner-secret-value",
      startedAt: "token=started-secret-value",
      completedAt: "password=completed-secret-value",
      logsObjectKey: "token=logs-key-secret-value",
      backend: "password=backend-secret-value",
      nodeResults: {
        node: "Set",
        token: "node-secret-value",
        note: "token=node-note-secret-value",
      },
      cleanup: { note: "password=cleanup-secret-value" },
      caps: { maxBytes: 10, note: "token=caps-secret-value" },
    };
    const report = buildReplayReport(input, {
      logsObjectKey: `tenant/${TENANT_A}/replay-redacted`,
    });
    const serialized = JSON.stringify(report);
    for (const secret of [
      "report-error-secret",
      "expected-secret-value",
      "actual-secret-value",
      "message-secret-value",
      "extra-secret-value",
      "passed-secret-value",
      "needs-redaction",
      "runner-secret-value",
      "started-secret-value",
      "completed-secret-value",
      "logs-key-secret-value",
      "backend-secret-value",
      "node-secret-value",
      "node-note-secret-value",
      "cleanup-secret-value",
      "caps-secret-value",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized).toContain("[REDACTED]");
    expect(report.outcome).toBe("error");
    expect(report.error).toContain("[REDACTED]");
    expect(report.runnerType).toContain("[REDACTED]");
    expect(report.startedAt).toContain("[REDACTED]");
    expect(report.completedAt).toContain("[REDACTED]");
    expect(report.logsObjectKey).toContain("[REDACTED]");
    expect(report.backend).toContain("[REDACTED]");
    expect(report.assertions).toHaveLength(2);
    expect(report.assertions[0]).toMatchObject({
      name: "output_shape",
      passed: false,
    });
    expect(report.assertions[1]).toMatchObject({ name: "timeout", passed: true });
    expect(report.failedAssertions).toEqual(["output_shape"]);
    expect(report.failed_assertions).toEqual(["output_shape"]);
    expect(input.assertions[0]!.expected).toBe("token=expected-secret-value");
    expect(input.error).toBe("runner failed with token=report-error-secret");
    expect(input.runnerType).toBe("token=runner-secret-value");
    expect(input.startedAt).toBe("token=started-secret-value");
    expect(input.logsObjectKey).toBe("token=logs-key-secret-value");
    expect(input.backend).toBe("password=backend-secret-value");

    const optionFallback = buildReplayReport(
      {},
      {
        runnerType: "token=option-runner-secret-value",
        startedAt: "token=option-started-secret-value",
        logsObjectKey: "token=option-logs-key-secret-value",
      },
    );
    const optionText = JSON.stringify(optionFallback);
    for (const secret of [
      "option-runner-secret-value",
      "option-started-secret-value",
      "option-logs-key-secret-value",
    ]) {
      expect(optionText).not.toContain(secret);
    }
    expect(optionText).toContain("[REDACTED]");

    const failedReport = buildReplayReport({ assertions: input.assertions });
    expect(failedReport.outcome).toBe("failed");
    expect(failedReport.error).toBeNull();
    expect(failedReport.failedAssertions).toEqual(["output_shape"]);
    expect(buildReplayReport({ error: "\u200B\u200B" }).error).toBeNull();
  });

  it("keeps replay domain free of framework, SQL, and concrete strategy code", () => {
    const files = [
      "strategy.ts",
      "assertions.ts",
      "report.ts",
      "types.ts",
      "persist.ts",
      "service.ts",
      "enqueue.ts",
      "cassettes.ts",
      "cassette-core.ts",
      "cassette-extract.ts",
      "mock-proxy.ts",
      "index.ts",
    ];
    for (const file of files) {
      const text = readFileSync(`apps/server/src/replay/${file}`, "utf8");
      expect(text).not.toMatch(/from\s+["'](?:hono|pg|pg-boss)/);
      expect(text).not.toMatch(/CREATE TABLE|SELECT .* FROM/i);
    }
    for (const file of ["cassettes.ts", "cassette-core.ts", "cassette-extract.ts", "mock-proxy.ts"]) {
      const text = readFileSync(`apps/server/src/replay/${file}`, "utf8");
      expect(text).not.toMatch(
        /from\s+["'](?:node:)?(?:http|https|http2|net|tls|dgram|dns)["']/,
      );
      expect(text).not.toMatch(/from\s+["'](?:undici|node-fetch|axios|got)["']/);
      expect(text).not.toMatch(/\b(?:globalThis\.)?fetch\s*\(/);
    }
    const migration = readFileSync(
      "apps/server/migrations/0012_replay_reports.sql",
      "utf8",
    );
    for (const column of [
      "runner_type",
      "assertions",
      "outcome",
      "mocked_calls",
      "violations",
      "logs_object_key",
      "duration_ms",
      "started_at",
      "completed_at",
    ]) {
      expect(migration).toMatch(new RegExp(`replays ADD COLUMN IF NOT EXISTS ${column}`, "i"));
    }
    expect(migration).toMatch(/replays_patch_created_idx\s+ON replays \(patch_id, created_at\)/i);
  });
});

describe("replay service", () => {
  it("queues a patch_ready replay with defaults, assertions, and a job", async () => {
    const { service, repository, enqueuer } = serviceHarness();
    const outcome = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    expect(outcome.status).toBe("queued");
    if (outcome.status !== "queued") throw new Error("expected queued");
    expect(outcome.replay).toMatchObject({
      status: "queued",
      runnerType: "runner",
      outcome: null,
      mockedCalls: 0,
      violations: 0,
      logsObjectKey: null,
      durationMs: 0,
      startedAt: NOW,
    });
    expect(outcome.replay.assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(enqueuer.jobs).toHaveLength(1);
    expect(enqueuer.jobs[0]).toMatchObject({
      tenantId: TENANT_A,
      replayId: outcome.replay.id,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      runnerType: "runner",
    });
    expect(await repository.findReplay(TENANT_A, outcome.replayId)).not.toBeNull();
  });

  it("redacts queued assertion payloads before writing the row and job", async () => {
    const { service, repository, enqueuer } = serviceHarness();
    const queued = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      assertions: [
        {
          name: "timeout",
          passed: true,
          expected: "token=queued-assertion-secret",
          message: "password=queued-message-secret",
          extra: { token: "queued-extra-secret" },
        },
        { name: "output_shape", passed: false, expected: "normal-expected" },
      ],
    });
    expect(queued.status).toBe("queued");
    if (queued.status !== "queued") throw new Error("expected queued");
    const record = repository.records.get(queued.replayId);
    expect(record).toBeDefined();
    const recordText = JSON.stringify(record);
    const jobText = JSON.stringify(enqueuer.jobs);
    for (const secret of [
      "queued-assertion-secret",
      "queued-message-secret",
      "queued-extra-secret",
    ]) {
      expect(recordText).not.toContain(secret);
      expect(jobText).not.toContain(secret);
    }
    expect(recordText).toContain("[REDACTED]");
    expect(jobText).toContain("[REDACTED]");
    expect(record?.assertions.map((assertion) => assertion.name)).toEqual([
      "timeout",
      "output_shape",
    ]);
    expect(record?.assertions[0]).toMatchObject({ name: "timeout", passed: true });
    expect(record?.assertions[1]).toMatchObject({
      name: "output_shape",
      passed: false,
    });
  });

  it("rejects non-ready patches, malformed assertions, and unapproved retry without writing", async () => {
    const { service, repository, enqueuer } = serviceHarness();
    expect(
      await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_NOT_READY }),
    ).toEqual({ status: "invalid_status", currentStatus: "proposed" });
    expect(
      await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID, strategy: "bogus" }),
    ).toEqual({ status: "invalid_strategy" });
    expect(
      await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID, assertions: "bad" }),
    ).toEqual({ status: "invalid_request", error: "assertions" });
    expect(
      await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID, strategy: "retry" }),
    ).toEqual({ status: "approval_required" });
    expect(await service.enqueue({ tenantId: TENANT_B, patchId: PATCH_ID })).toEqual({
      status: "not_found",
    });
    expect(repository.records.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);

    repository.addContext({ id: PATCH_READY_2, approved: true });
    const approved = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_READY_2,
      strategy: "retry",
    });
    expect(approved.status).toBe("queued");
    if (approved.status === "queued") {
      expect(approved.replay.runnerType).toBe("retry");
    }
  });

  it("compensates the queued row and reports enqueue_failed when the queue rejects", async () => {
    const { service, repository, enqueuer } = serviceHarness();
    enqueuer.fail = true;
    expect(
      await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID }),
    ).toEqual({ status: "enqueue_failed" });
    expect(repository.records.size).toBe(0);
    expect(repository.deleted).toHaveLength(1);
  });

  it("persists passed reports with assertions, metrics, and logs artifact keys", async () => {
    const { service, repository, artifacts } = serviceHarness();
    const queued = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      assertions: [{ name: "timeout", passed: false }],
    });
    if (queued.status !== "queued") throw new Error("expected queued");
    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      assertions: [
        { name: "failing_node_succeeds", passed: true },
        { name: "zero_live_outbound_calls", passed: true },
      ],
      mocked_calls: 4,
      violations: 0,
      duration_ms: 88,
      started_at: NOW,
      logs: { token: "secret-value", output: "ok" },
    });
    expect(persisted.status).toBe("persisted");
    if (persisted.status !== "persisted") throw new Error("expected persisted");
    expect(persisted.replay).toMatchObject({
      status: "passed",
      outcome: "passed",
      mockedCalls: 4,
      violations: 0,
      durationMs: 88,
      startedAt: NOW,
    });
    expect(persisted.replay.logsObjectKey).toBe(`tenant/${TENANT_A}/replay-${queued.replayId}`);
    expect(persisted.report.failedAssertions).toEqual([]);
    expect(artifacts?.files.get(persisted.replay.logsObjectKey!)).toBeDefined();
    expect(artifacts?.files.get(persisted.replay.logsObjectKey!)?.data).not.toContain(
      "secret-value",
    );
    expect(persisted.replay.logsObjectKey).toMatch(/^tenant\//);
    expect((await repository.findReplay(TENANT_A, queued.replayId))?.outcome).toBe("passed");
  });

  it("persists nonzero violations as failed even with passing assertions", async () => {
    const { service, repository } = serviceHarness();
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      assertions: [
        { name: "failing_node_succeeds", passed: true },
        { name: "zero_live_outbound_calls", passed: true },
      ],
      mocked_calls: 1,
      violations: 1,
    });
    expect(persisted.status).toBe("persisted");
    if (persisted.status !== "persisted") throw new Error("expected persisted");
    expect(persisted.replay.outcome).toBe("failed");
    expect(persisted.report.outcome).toBe("failed");
    expect(persisted.outcome).toBe("failed");
    expect((await repository.findReplay(TENANT_A, queued.replayId))?.outcome).toBe(
      "failed",
    );
  });

  it("normalizes completed records stored as passed with violations to failed", async () => {
    const { service, repository } = serviceHarness();
    const replayId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    repository.records.set(replayId, {
      id: replayId,
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      runnerType: "runner",
      assertions: [{ name: "timeout", type: "timeout", passed: true }],
      outcome: "passed",
      mockedCalls: 1,
      violations: 1,
      logsObjectKey: null,
      durationMs: 10,
      startedAt: NOW,
      completedAt: NOW,
      result: { outcome: "passed", violations: 1 },
      createdAt: NOW,
    });
    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId,
    });
    expect(persisted.status).toBe("persisted");
    if (persisted.status !== "persisted") throw new Error("expected persisted");
    expect(persisted.report.outcome).toBe("failed");
    expect(persisted.outcome).toBe("failed");
  });

  it("redacts persisted report errors and assertion payloads before storage", async () => {
    const { service, repository, artifacts } = serviceHarness();
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      error: "runner failed with token=service-error-secret",
      assertions: [
        {
          name: "output_shape",
          passed: false,
          expected: "token=service-expected-secret",
          actual: "token=service-actual-secret",
          message: "token=service-message-secret",
          extra: { note: "password=service-extra-secret" },
        },
        { name: "timeout", passed: true },
      ],
      mocked_calls: 2,
      logs: { token: "service-log-secret", output: "ok" },
      backend: "password=service-backend-secret",
      nodeResults: {
        node: "Set",
        token: "service-node-secret",
        note: "token=service-node-note-secret",
      },
      cleanup: { note: "password=service-cleanup-secret" },
      caps: { note: "token=service-caps-secret" },
    });
    expect(persisted.status).toBe("persisted");
    if (persisted.status !== "persisted") throw new Error("expected persisted");
    const needles = [
      "service-error-secret",
      "service-expected-secret",
      "service-actual-secret",
      "service-message-secret",
      "service-extra-secret",
      "service-log-secret",
      "service-backend-secret",
      "service-node-secret",
      "service-node-note-secret",
      "service-cleanup-secret",
      "service-caps-secret",
    ];
    const record = repository.records.get(queued.replayId);
    expect(record).toBeDefined();
    for (const text of [
      JSON.stringify(persisted.report),
      JSON.stringify(persisted.replay),
      JSON.stringify(record),
      artifacts!.files.get(persisted.replay.logsObjectKey!)!.data,
    ]) {
      for (const needle of needles) expect(text).not.toContain(needle);
    }
    expect(JSON.stringify(persisted.report)).toContain("[REDACTED]");
    expect(persisted.report.outcome).toBe("error");
    expect(persisted.report.error).toContain("[REDACTED]");
    expect(persisted.report.backend).toContain("[REDACTED]");
    expect(persisted.report.assertions[0]).toMatchObject({
      name: "output_shape",
      passed: false,
    });
    expect(persisted.replay.assertions.map((assertion) => assertion.name)).toEqual([
      "output_shape",
      "timeout",
    ]);
  });

  it("redacts strategy-returned and thrown report payloads through the service", async () => {
    const returned = serviceHarness({
      withStrategy: {
        name: "runner",
        async execute() {
          return {
            error: "strategy failed with token=strategy-error-secret",
            assertions: [
              {
                name: "output_shape",
                passed: false,
                expected: "token=strategy-expected-secret",
                actual: "token=strategy-actual-secret",
                message: "token=strategy-message-secret",
              },
              { name: "timeout", passed: true },
            ],
            backend: "password=strategy-backend-secret",
            nodeResults: { node: "Set", token: "strategy-node-secret" },
            cleanup: { note: "token=strategy-cleanup-secret" },
            caps: { note: "password=strategy-caps-secret" },
          };
        },
      },
    });
    const queued = await returned.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (queued.status !== "queued") throw new Error("expected queued");
    const run = await returned.service.run(jobFrom(queued.replayId));
    expect(run.status).toBe("persisted");
    if (run.status !== "persisted") throw new Error("expected persisted");
    const returnedSecrets = [
      "strategy-error-secret",
      "strategy-expected-secret",
      "strategy-actual-secret",
      "strategy-message-secret",
      "strategy-backend-secret",
      "strategy-node-secret",
      "strategy-cleanup-secret",
      "strategy-caps-secret",
    ];
    const record = returned.repository.records.get(queued.replayId);
    expect(record).toBeDefined();
    for (const text of [
      JSON.stringify(run.report),
      JSON.stringify(run.replay),
      JSON.stringify(record),
      returned.artifacts!.files.get(run.replay.logsObjectKey!)!.data,
    ]) {
      for (const needle of returnedSecrets) expect(text).not.toContain(needle);
    }
    expect(JSON.stringify(run.report)).toContain("[REDACTED]");
    expect(run.report.outcome).toBe("error");
    expect(run.report.error).toContain("[REDACTED]");

    const throwing = serviceHarness({
      withStrategy: {
        name: "runner",
        async execute() {
          throw new Error("strategy crashed with token=strategy-thrown-secret");
        },
      },
    });
    const throwingQueued = await throwing.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (throwingQueued.status !== "queued") throw new Error("expected queued");
    const thrownRun = await throwing.service.run(jobFrom(throwingQueued.replayId));
    if (thrownRun.status !== "persisted") throw new Error("expected persisted");
    const thrownRecord = throwing.repository.records.get(throwingQueued.replayId);
    expect(thrownRecord).toBeDefined();
    for (const text of [
      JSON.stringify(thrownRun.report),
      JSON.stringify(thrownRun.replay),
      JSON.stringify(thrownRecord),
      throwing.artifacts!.files.get(thrownRun.replay.logsObjectKey!)!.data,
    ]) {
      expect(text).not.toContain("strategy-thrown-secret");
    }
    expect(thrownRun.report.error).toContain("[REDACTED]");
  });

  it("persists failed outcomes with the failed assertion name and error outcomes", async () => {
    const { service } = serviceHarness();
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const failed = await service.persistResult({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      assertions: [
        { name: "zero_live_outbound_calls", passed: true },
        { name: "expected_downstream_call_counts", passed: false },
      ],
      mocked_calls: 1,
    });
    if (failed.status !== "persisted") throw new Error("expected persisted");
    expect(failed.replay.outcome).toBe("failed");
    expect(failed.replay.assertions.map((assertion) => assertion.name)).toContain(
      "expected_downstream_call_counts",
    );
    expect(failed.report.failedAssertions).toEqual([
      "expected_downstream_call_counts",
    ]);

    const second = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_READY_2,
    });
    if (second.status !== "queued") throw new Error("expected queued");
    const errored = await service.persistResult({
      tenantId: TENANT_A,
      replayId: second.replayId,
      error: "strategy exploded",
      assertions: [{ name: "timeout", passed: true }],
    });
    if (errored.status !== "persisted") throw new Error("expected persisted");
    expect(errored.replay.outcome).toBe("error");
    expect(errored.report.error).toBe("strategy exploded");
  });

  it("persists a runner failure even when the supplied assertions all pass", async () => {
    const strategy = createRunnerStrategy({
      client: {
        async run() {
          return {
            outcome: "failed",
            assertions: [{ name: "custom_check", type: "custom_check", passed: true }],
            mockedCalls: 1,
            violations: 2,
            nodeResults: [{ name: "HTTP", status: "error", ok: false }],
          };
        },
      },
      artifactReader: { read: () => null },
    });
    const { service } = serviceHarness({ withStrategy: strategy });
    const queued = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      assertions: [{ name: "custom_check", passed: true }],
    });
    if (queued.status !== "queued") throw new Error("expected queued");
    const run = await service.run(
      parseReplayJobData({
        tenantId: TENANT_A,
        replayId: queued.replayId,
        patchId: PATCH_ID,
        runnerType: "runner",
      }),
    );
    expect(run.status).toBe("persisted");
    if (run.status !== "persisted") throw new Error("expected persisted");
    expect(run.replay.outcome).toBe("failed");
    expect(run.report.outcome).toBe("failed");
    expect(run.report.violations).toBe(2);
    expect(run.report.failedAssertions).toContain("zero_live_outbound_calls");
  });

  it("uses a deterministic logs key without an artifact writer", async () => {
    const { service } = serviceHarness({ artifacts: false });
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      assertions: [{ name: "timeout", passed: true }],
    });
    if (persisted.status !== "persisted") throw new Error("expected persisted");
    expect(persisted.replay.outcome).toBe("passed");
    expect(persisted.replay.logsObjectKey).toBe(
      `tenant/${TENANT_A}/replay-${queued.replayId}`,
    );
  });

  it("runs injected strategies, catches failures, errors when unavailable, and skips completed rows", async () => {
    const harness = serviceHarness({ withStrategy: passedStrategy() });
    const queued = await harness.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (queued.status !== "queued") throw new Error("expected queued");
    const job = parseReplayJobData({
      tenantId: TENANT_A,
      replayId: queued.replayId,
      patchId: PATCH_ID,
      runnerType: "runner",
    });
    const run = await harness.service.run(job);
    expect(run.status).toBe("persisted");
    if (run.status !== "persisted") throw new Error("expected persisted");
    expect(run.replay.outcome).toBe("passed");
    expect(run.replay.mockedCalls).toBe(2);
    expect(run.replay.durationMs).toBe(125);
    expect(run.replay.startedAt).toBe(NOW);
    const again = await harness.service.run(job);
    expect(again.status).toBe("already_completed");

    const failing = serviceHarness({
      withStrategy: {
        name: "runner",
        async execute() {
          return {
            assertions: [{ name: "failing_node_succeeds", passed: false }],
            mocked_calls: 1,
          };
        },
      },
    });
    const failedQueued = await failing.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (failedQueued.status !== "queued") throw new Error("expected queued");
    const failedRun = await failing.service.run(jobFrom(failedQueued.replayId));
    if (failedRun.status !== "persisted") throw new Error("expected persisted");
    expect(failedRun.replay.outcome).toBe("failed");
    expect(failedRun.replay.assertions.map((assertion) => assertion.name)).toContain(
      "failing_node_succeeds",
    );

    const throwing = serviceHarness({
      withStrategy: {
        name: "runner",
        async execute() {
          throw new Error("runner crashed");
        },
      },
    });
    const throwingQueued = await throwing.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (throwingQueued.status !== "queued") throw new Error("expected queued");
    const thrownRun = await throwing.service.run(jobFrom(throwingQueued.replayId));
    if (thrownRun.status !== "persisted") throw new Error("expected persisted");
    expect(thrownRun.replay.outcome).toBe("error");
    expect(((thrownRun.replay.result as Record<string, unknown>).error)).toBe(
      "runner crashed",
    );

    const empty = serviceHarness();
    const emptyQueued = await empty.service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
    if (emptyQueued.status !== "queued") throw new Error("expected queued");
    const unavailable = await empty.service.run(jobFrom(emptyQueued.replayId));
    if (unavailable.status !== "persisted") throw new Error("expected persisted");
    expect(unavailable.replay.outcome).toBe("error");
    expect(String((unavailable.replay.result as Record<string, unknown>).error)).toBe(
      "replay_strategy_unavailable",
    );
  });

  it("parses job aliases, rejects malformed jobs, and reads records in order", async () => {
    expect(
      parseReplayJobData({
        tenant_id: TENANT_A,
        replay_id: "00000000-0000-4000-8000-000000000001",
        patch_id: PATCH_ID,
        failure_id: FAILURE_ID,
        runner_type: "test_run",
      }),
    ).toMatchObject({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      runnerType: "test-run",
    });
    expect(() => parseReplayJobData(null)).toThrow(/object/);
    expect(() => parseReplayJobData({ tenantId: TENANT_A })).toThrow(/replayId/);
    expect(() =>
      parseReplayJobData({
        tenantId: TENANT_A,
        replayId: "r",
        patchId: PATCH_ID,
        runnerType: "bogus",
      }),
    ).toThrow(/strategy/);

    const { service } = serviceHarness();
    const first = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (first.status !== "queued") throw new Error("expected queued");
    const list = await service.listForPatch(TENANT_A, PATCH_ID);
    expect(list).toHaveLength(1);
    expect(await service.get(TENANT_A, first.replayId)).not.toBeNull();
    expect(await service.get(TENANT_B, first.replayId)).toBeNull();
    expect((await service.latestForPatch(TENANT_A, PATCH_ID))?.id).toBe(first.replayId);
  });

  it("builds a replay enqueuer with a per-replay idempotency key and rejects null enqueue", async () => {
    const calls: Array<Record<string, unknown>> = [];
    let nextResult: string | null = "job-1";
    const queue = {
      async start() {},
      async enqueue(input: Record<string, unknown>) {
        calls.push(input);
        return nextResult;
      },
    } as unknown as JobQueue;
    const enqueuer = createReplayEnqueuer(queue);
    const base = {
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      runnerType: "runner" as const,
    };
    await enqueuer.enqueue({ ...base, replayId: "r-1" });
    await enqueuer.enqueue({ ...base, replayId: "r-2" });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      queue: REPLAY_QUEUE,
      failureId: FAILURE_ID,
      stage: "replay",
      attempt: 0,
      idempotencyKey: `${FAILURE_ID}:replay:r-1`,
      data: {
        tenantId: TENANT_A,
        replayId: "r-1",
        patchId: PATCH_ID,
        runnerType: "runner",
      },
    });
    expect(calls[1]?.idempotencyKey).toBe(`${FAILURE_ID}:replay:r-2`);

    nextResult = null;
    await expect(enqueuer.enqueue({ ...base, replayId: "r-3" })).rejects.toThrow(
      /not enqueued/,
    );
  });
});

function jobFrom(replayId: string): Record<string, unknown> {
  return {
    tenantId: TENANT_A,
    replayId,
    patchId: PATCH_ID,
    failureId: FAILURE_ID,
    runnerType: "runner",
  };
}

