import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import { serializeFailureDetail } from "../apps/server/src/api/failures.js";
import { serializeReplay } from "../apps/server/src/api/replay-view.js";
import type { FailureDetailEntry } from "../apps/server/src/failures/index.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  createDefaultAssertions,
  createReplayEnqueuer,
  createReplayService,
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
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";
import { createReplayJobHandler } from "../apps/server/src/worker/handlers/replay.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const PATCH_READY_2 = "99999999-9999-4999-8999-999999999998";
const PATCH_NOT_READY = "99999999-9999-4999-8999-999999999997";
const TOKEN_A = "replay-session-a";
const TOKEN_B = "replay-session-b";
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

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-replay-framework-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    if (token === TOKEN_B) return { tenantId: TENANT_B, userId: USER_A, role: "member" };
    return null;
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook() {
    return { status: "not_found" as const };
  },
};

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
      outcome: "passed",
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
    expect(JSON.stringify(report.logs)).not.toContain("needs-redaction");
    const logText = serializeReplayLogs(report, { replayId: "r-1", tenantId: TENANT_A });
    expect(logText).toContain('"runner_type":"runner"');
    expect(logText).not.toContain("needs-redaction");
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
      "index.ts",
    ];
    for (const file of files) {
      const text = readFileSync(`apps/server/src/replay/${file}`, "utf8");
      expect(text).not.toMatch(/from\s+["'](?:hono|pg|pg-boss)/);
      expect(text).not.toMatch(/CREATE TABLE|SELECT .* FROM/i);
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
      violations: 2,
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
      violations: 2,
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

  it("builds a replay enqueuer using the replay queue and failure key", async () => {
    const calls: unknown[] = [];
    const queue = {
      async start() {},
      async enqueue(input: unknown) {
        calls.push(input);
        return "job-1";
      },
    } as unknown as JobQueue;
    const enqueuer = createReplayEnqueuer(queue);
    await enqueuer.enqueue({
      tenantId: TENANT_A,
      replayId: "r-1",
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      runnerType: "runner",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      queue: REPLAY_QUEUE,
      failureId: FAILURE_ID,
      stage: "replay",
      attempt: 0,
      data: {
        tenantId: TENANT_A,
        replayId: "r-1",
        patchId: PATCH_ID,
        runnerType: "runner",
      },
    });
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

describe("replay HTTP routes and serialization", () => {
  function routeHarness() {
    const repository = new MemoryReplayRepository();
    repository.addContext({ id: PATCH_ID });
    repository.addContext({ id: PATCH_READY_2, approved: true });
    repository.addContext({
      id: PATCH_NOT_READY,
      status: "proposed",
      failureStatus: "diagnosed",
    });
    const enqueuer = new FakeEnqueuer();
    const artifacts = new MemoryArtifacts();
    const service = createReplayService({
      repository,
      artifacts,
      enqueue: enqueuer,
      now: () => NOW,
    });
    const app = createApp({
      auth: new FakeAuthService(),
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: {
        maxPayloadBytes: 1024,
        async capture() {
          return { status: "not_found" as const };
        },
      },
      replay: service,
    });
    return {
      app,
      repository,
      service,
      enqueuer,
      headersA: { cookie: `kintsugi_session=${TOKEN_A}` },
      headersB: { cookie: `kintsugi_session=${TOKEN_B}` },
    };
  }

  it("requires auth and queues replays with 202 and queued report fields", async () => {
    const { app, headersA, enqueuer } = routeHarness();
    const unauthorized = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const response = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: headersA,
    });
    expect(response.status).toBe(202);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      status: "queued",
      runner_type: "runner",
      outcome: null,
      mocked_calls: 0,
      violations: 0,
      logs_object_key: null,
      duration_ms: 0,
      started_at: NOW,
      replay_id: expect.any(String),
    });
    expect(Array.isArray(body.assertions)).toBe(true);
    expect((body.assertions as Array<Record<string, unknown>>).map((a) => a.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(body.replay).toMatchObject({ id: body.id, status: "queued" });
    expect(enqueuer.jobs).toHaveLength(1);
  });

  it("validates ids, bodies, strategies, statuses, and approval with JSON errors", async () => {
    const { app, headersA, headersB, enqueuer } = routeHarness();
    expect(
      (
        await app.request("/api/patches/not-a-uuid/replay", {
          method: "POST",
          headers: headersA,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/patches/${PATCH_ID}/replay`, {
          method: "POST",
          headers: headersB,
        })
      ).status,
    ).toBe(404);
    const malformed = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: "{broken",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });

    const badStrategy = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ strategy: "bogus" }),
    });
    expect(badStrategy.status).toBe(400);
    expect(await badStrategy.json()).toEqual({ error: "invalid_request" });

    const badAssertions = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ assertions: { name: "timeout", passed: true } }),
    });
    expect(badAssertions.status).toBe(400);

    const notReady = await app.request(`/api/patches/${PATCH_NOT_READY}/replay`, {
      method: "POST",
      headers: headersA,
    });
    expect(notReady.status).toBe(409);
    expect(await notReady.json()).toMatchObject({
      error: "invalid_status",
      status: "proposed",
    });

    const unapprovedRetry = await app.request(
      `/api/patches/${PATCH_ID}/replay`,
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ strategy: "retry" }),
      },
    );
    expect(unapprovedRetry.status).toBe(409);
    expect(await unapprovedRetry.json()).toEqual({ error: "approval_required" });
    expect(enqueuer.jobs).toHaveLength(0);

    const approvedRetry = await app.request(
      `/api/patches/${PATCH_READY_2}/replay`,
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ strategy: "retry" }),
      },
    );
    expect(approvedRetry.status).toBe(202);
    const approvedBody = (await approvedRetry.json()) as Record<string, unknown>;
    expect(approvedBody.runner_type).toBe("retry");
  });

  it("returns queued and persisted reports with metrics and timestamps on reads", async () => {
    const { app, service, headersA, headersB } = routeHarness();
    const created = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ assertions: [{ name: "timeout", passed: true }] }),
    });
    expect(created.status).toBe(202);
    const createdBody = (await created.json()) as Record<string, unknown>;
    const replayId = String(createdBody.replay_id);

    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId,
      assertions: [
        { name: "failing_node_succeeds", passed: true },
        { name: "timeout", passed: true },
      ],
      mocked_calls: 5,
      violations: 0,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
      completed_at: NOW,
      logs: { output: "ok" },
    });
    expect(persisted.status).toBe("persisted");

    const latest = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      headers: headersA,
    });
    expect(latest.status).toBe(200);
    const latestBody = (await latest.json()) as Record<string, unknown>;
    expect(latestBody).toMatchObject({
      id: replayId,
      outcome: "passed",
      mocked_calls: 5,
      violations: 0,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
      completed_at: NOW,
      runner_type: "runner",
      logs_object_key: `tenant/${TENANT_A}/replay-${replayId}`,
    });
    expect(latestBody.report).toMatchObject({
      outcome: "passed",
      mocked_calls: 5,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
    });
    expect(latestBody.assertions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "failing_node_succeeds", passed: true }),
      ]),
    );

    const list = await app.request(`/api/patches/${PATCH_ID}/replays`, {
      headers: headersA,
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { replays: Array<Record<string, unknown>> };
    expect(listBody.replays).toHaveLength(1);
    expect(listBody.replays[0]).toMatchObject({ id: replayId, outcome: "passed" });

    const byId = await app.request(`/api/replays/${replayId}`, {
      headers: headersA,
    });
    expect(byId.status).toBe(200);
    expect(await byId.json()).toMatchObject({
      id: replayId,
      outcome: "passed",
      mocked_calls: 5,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
    });

    const crossTenant = await app.request(`/api/replays/${replayId}`, {
      headers: headersB,
    });
    expect(crossTenant.status).toBe(404);
  });

  it("serializes legacy replay rows and failure-detail replays with report fields", () => {
    const legacy = serializeReplay({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      result: {
        outcome: "passed",
        mocked_calls: 2,
        duration_ms: 55,
        started_at: "2026-03-02T10:00:00.000Z",
        logs_object_key: `tenant/${TENANT_A}/replay-legacy`,
        assertions: [{ name: "timeout", passed: true }],
      },
      createdAt: NOW,
    });
    expect(legacy).toMatchObject({
      outcome: "passed",
      mocked_calls: 2,
      duration_ms: 55,
      started_at: "2026-03-02T10:00:00.000Z",
      logs_object_key: `tenant/${TENANT_A}/replay-legacy`,
    });

    const detail: FailureDetailEntry = {
      failure: {
        id: FAILURE_ID,
        tenantId: TENANT_A,
        instanceId: null,
        workflowId: "wf-1",
        executionId: "exec-1",
        status: "patched",
        artifactKey: null,
        payloadObjectKey: null,
        timeline: null,
        timelineObjectKey: null,
        executionObjectKey: null,
        workflowObjectKey: null,
        errorMessage: "failed",
        payload: {},
        captureCompletedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      fingerprint: "f".repeat(64),
      diagnosis: null,
      patches: [],
      replays: [
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          patchId: PATCH_ID,
          status: "failed",
          outcome: "failed",
          runnerType: "test-run",
          assertions: [{ name: "output_shape", type: "output_shape", passed: false }],
          mockedCalls: 1,
          violations: 1,
          logsObjectKey: `tenant/${TENANT_A}/replay-x`,
          durationMs: 90,
          startedAt: NOW,
          completedAt: NOW,
          result: {},
          createdAt: NOW,
        },
      ],
      auditEvents: [],
      traces: [],
    };
    const serialized = serializeFailureDetail(detail);
    const replays = serialized.replays as Array<Record<string, unknown>>;
    expect(replays[0]).toMatchObject({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      outcome: "failed",
      runner_type: "test-run",
      mocked_calls: 1,
      duration_ms: 90,
      started_at: NOW,
      logs_object_key: `tenant/${TENANT_A}/replay-x`,
      failed_assertions: ["output_shape"],
    });
  });

  it("mounts the replay worker handler to persist unavailable-strategy errors", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({ id: PATCH_ID });
    const service = createReplayService({ repository, now: () => NOW });
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const handler = createReplayJobHandler(service);
    await handler([
      {
        id: "job-1",
        name: REPLAY_QUEUE,
        data: jobFrom(queued.replayId),
        retryCount: 1,
      } as unknown as MetadataJob,
    ]);
    const record = await repository.findReplay(TENANT_A, queued.replayId);
    expect(record?.outcome).toBe("error");
    expect(record?.logsObjectKey).toBe(`tenant/${TENANT_A}/replay-${queued.replayId}`);
    await expect(
      handler([{ id: "job-2", name: REPLAY_QUEUE, data: {}, retryCount: 0 } as unknown as MetadataJob]),
    ).rejects.toThrow(/missing/);
  });
});
