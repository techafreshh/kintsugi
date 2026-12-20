import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { N8nClient } from "../apps/server/src/n8n/index.js";
import {
  REPLAY_ASSERTION_TYPES,
  createDefaultAssertions,
  createReplayService,
  createTestRunStrategy,
  hasEvaluationTrigger,
  mapTestRunReport,
  parseReplayJobData,
  type ReplayArtifactWriter,
  type ReplayEnqueuer,
  type ReplayJob,
  type ReplayPatchContext,
  type ReplayRecord,
  type ReplayRepository,
  type ReplayStrategyInput,
  type TestRunN8nClient,
} from "../apps/server/src/replay/index.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const PATCH_TRIGGERLESS = "99999999-9999-4999-8999-999999999998";
const REPLAY_ID = "77777777-7777-4777-8777-777777777777";
const NOW = "2026-03-02T12:00:00.000Z";
const STARTED_AT = "2026-03-02T11:59:00.000Z";

function workflowWithTrigger() {
  return {
    id: "wf-1",
    name: "Evaluation workflow",
    nodes: [
      { name: "Evaluation", type: "n8n-nodes-base.evaluationTrigger" },
      { name: "Set", type: "n8n-nodes-base.set" },
    ],
    connections: {},
  };
}

function workflowWithoutTrigger() {
  return {
    id: "wf-1",
    name: "Plain workflow",
    nodes: [{ name: "Set", type: "n8n-nodes-base.set" }],
    connections: {},
  };
}

function baseInput(overrides: Partial<ReplayStrategyInput> = {}): ReplayStrategyInput {
  return {
    tenantId: TENANT_A,
    replayId: REPLAY_ID,
    patchId: PATCH_ID,
    failureId: FAILURE_ID,
    runnerType: "test-run",
    instanceId: "instance-1",
    workflowId: "wf-1",
    patch: { patched_workflow: workflowWithTrigger() },
    patchContext: {
      id: PATCH_ID,
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      instanceId: "instance-1",
      workflowId: "wf-1",
      status: "patch_ready",
      approved: false,
      failureStatus: "patched",
      patch: { patched_workflow: workflowWithTrigger() },
    },
    assertions: createDefaultAssertions(),
    startedAt: STARTED_AT,
    ...overrides,
  };
}

function spyClient(overrides: Partial<TestRunN8nClient> = {}) {
  const creates: Array<{
    workflowId: string | number;
    body?: Record<string, unknown>;
    options?: { idempotencyKey?: string };
  }> = [];
  const gets: Array<{ workflowId: string | number; runId: string | number }> = [];
  const client: TestRunN8nClient = {
    createTestRun(workflowId, body, options) {
      creates.push({ workflowId, body, options });
      if (overrides.createTestRun) {
        return overrides.createTestRun(workflowId, body, options);
      }
      return Promise.resolve({
        id: "run-1",
        status: "completed",
        finalResult: "success",
      });
    },
    getTestRun(workflowId, runId) {
      gets.push({ workflowId, runId });
      if (overrides.getTestRun) {
        return overrides.getTestRun(workflowId, runId);
      }
      return Promise.resolve({
        id: "run-1",
        status: "completed",
        finalResult: "success",
      });
    },
  };
  return { client, creates, gets };
}

describe("test-run strategy", () => {
  it("maps an immediate completed success response to a passed test-run execution", async () => {
    const { client, creates, gets } = spyClient({
      createTestRun: async () => ({
        id: "run-1",
        status: "completed",
        finalResult: "success",
        runAt: "2026-03-02T11:59:00.000Z",
        completedAt: NOW,
        metrics: { passed: 2, failed: 0 },
        testCaseCount: 2,
      }),
    });
    const strategy = createTestRunStrategy({ client, now: () => NOW });
    expect(strategy.name).toBe("test-run");

    const execution = await strategy.execute(baseInput());

    expect(creates).toHaveLength(1);
    expect(gets).toHaveLength(0);
    expect(creates[0]?.workflowId).toBe("wf-1");
    expect(creates[0]?.body).toMatchObject({
      ...workflowWithTrigger(),
      workflow: workflowWithTrigger(),
      workflowId: "wf-1",
    });
    expect(creates[0]?.options?.idempotencyKey).toBe(`test-run-${REPLAY_ID}`);
    expect(execution).toMatchObject({
      runnerType: "test-run",
      runner_type: "test-run",
      strategy: "test-run",
      outcome: "passed",
      mockedCalls: 0,
      mocked_calls: 0,
      violations: 0,
      durationMs: 60_000,
      duration_ms: 60_000,
      startedAt: "2026-03-02T11:59:00.000Z",
      completedAt: NOW,
    });
    const assertions = execution.assertions as Array<Record<string, unknown>>;
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(assertions.every((assertion) => assertion.passed === true)).toBe(true);
    expect(execution.logs).toMatchObject({
      run_id: "run-1",
      status: "completed",
      finalResult: "success",
      testCaseCount: 2,
      metrics: { passed: 2, failed: 0 },
    });
  });

  it("polls pending runs with injected sleep until terminal and bounds timeout", async () => {
    const responses = [
      { id: "run-2", status: "completed", finalResult: "success" },
    ];
    const polls: string[] = [];
    const { client } = spyClient({
      createTestRun: async () => ({ id: "run-2", status: "new" }),
      getTestRun: async (_workflowId, runId) => {
        polls.push(String(runId));
        return responses.shift() ?? { id: "run-2", status: "running" };
      },
    });
    const sleeps: number[] = [];
    const strategy = createTestRunStrategy({
      client,
      now: () => NOW,
      pollIntervalMs: 25,
      maxPolls: 5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const execution = await strategy.execute(baseInput());
    expect(execution.outcome).toBe("passed");
    expect(execution.runner_type).toBe("test-run");
    expect(polls).toEqual(["run-2"]);
    expect(sleeps).toEqual([25]);
    expect(
      (execution.assertions as Array<Record<string, unknown>>).every(
        (assertion) => assertion.passed === true,
      ),
    ).toBe(true);

    const timeoutClient = spyClient({
      createTestRun: async () => ({ id: "run-3", status: "new" }),
      getTestRun: async () => ({ id: "run-3", status: "running" }),
    });
    const timeout = await createTestRunStrategy({
      client: timeoutClient.client,
      now: () => NOW,
      pollIntervalMs: 10,
      maxPolls: 2,
      sleep: async () => undefined,
    }).execute(baseInput());
    expect(timeout).toMatchObject({
      outcome: "error",
      status: 504,
      statusCode: 504,
      error_status: 504,
      errorCode: "test_run_timeout",
      error_code: "test_run_timeout",
    });
    expect(
      (timeout.assertions as Array<Record<string, unknown>>).every(
        (assertion) => assertion.passed === false,
      ),
    ).toBe(true);
    expect(timeout.logs).toMatchObject({
      run_id: "run-3",
      operation: "poll",
      last_status: "running",
    });
  });

  it("keeps polling when a running response carries testCaseCount, null metrics, and empty assertions", async () => {
    const runningPayload = {
      id: "run-running",
      status: "running",
      runAt: "2026-03-02T11:59:00.000Z",
      completedAt: null,
      metrics: null,
      errorCode: null,
      errorDetails: null,
      finalResult: null,
      testCaseCount: 2,
      assertions: [],
    };
    const responses: unknown[] = [
      runningPayload,
      { ...runningPayload, status: "completed", finalResult: "success" },
    ];
    const polls: string[] = [];
    const { client } = spyClient({
      createTestRun: async () => ({ id: "run-running", status: "new", assertions: [] }),
      getTestRun: async (_workflowId, runId) => {
        polls.push(String(runId));
        return responses.shift() ?? runningPayload;
      },
    });
    const sleeps: number[] = [];
    const execution = await createTestRunStrategy({
      client,
      now: () => NOW,
      pollIntervalMs: 15,
      maxPolls: 5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    }).execute(baseInput());
    expect(execution.outcome).toBe("passed");
    expect(polls).toEqual(["run-running", "run-running"]);
    expect(sleeps).toEqual([15, 15]);
    expect(
      (execution.assertions as Array<Record<string, unknown>>).every(
        (assertion) => assertion.passed === true,
      ),
    ).toBe(true);
  });

  it("treats a running payload with report-ish fields as non-terminal and times out instead of passing", async () => {
    const running = {
      id: "run-still-running",
      status: "running",
      completedAt: null,
      metrics: null,
      testCaseCount: 2,
      assertions: [],
      passed: false,
      result: null,
    };
    const polls: string[] = [];
    const { client } = spyClient({
      createTestRun: async () => ({ id: "run-still-running", status: "new" }),
      getTestRun: async (_workflowId, runId) => {
        polls.push(String(runId));
        return running;
      },
    });
    const execution = await createTestRunStrategy({
      client,
      now: () => NOW,
      pollIntervalMs: 5,
      maxPolls: 2,
      sleep: async () => undefined,
    }).execute(baseInput());
    expect(polls).toEqual(["run-still-running", "run-still-running"]);
    expect(execution).toMatchObject({
      outcome: "error",
      status: 504,
      errorCode: "test_run_timeout",
    });
  });

  it("maps warning reports to failed and overlays explicit assertions while keeping the standard list", async () => {
    const { client } = spyClient({
      createTestRun: async () => ({
        id: "run-warn",
        status: "completed",
        finalResult: "warning",
        assertions: [
          { name: "timeout", passed: true },
          { name: "custom_check", passed: false, message: "bad" },
        ],
      }),
    });
    const execution = await createTestRunStrategy({
      client,
      now: () => NOW,
    }).execute(baseInput());
    expect(execution).toMatchObject({
      runner_type: "test-run",
      outcome: "failed",
    });
    const assertions = execution.assertions as Array<Record<string, unknown>>;
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
      "custom_check",
    ]);
    expect(
      assertions.find((assertion) => assertion.name === "timeout")?.passed,
    ).toBe(true);
    expect(
      assertions.find((assertion) => assertion.name === "failing_node_succeeds")
        ?.passed,
    ).toBe(false);
    expect(
      assertions.find((assertion) => assertion.name === "custom_check")?.passed,
    ).toBe(false);
  });

  it("returns a 409-class error for a workflow without an evaluation trigger without calling the client", async () => {
    const { client, creates, gets } = spyClient();
    const strategy = createTestRunStrategy({ client, now: () => NOW });
    const execution = await strategy.execute(
      baseInput({
        patch: { patched_workflow: workflowWithoutTrigger() },
        patchContext: undefined,
      }),
    );
    expect(creates).toHaveLength(0);
    expect(gets).toHaveLength(0);
    expect(execution).toMatchObject({
      runnerType: "test-run",
      runner_type: "test-run",
      outcome: "error",
      status: 409,
      statusCode: 409,
      error_status: 409,
      errorCode: "evaluation_trigger_missing",
      error_code: "evaluation_trigger_missing",
    });
    expect(String(execution.error)).toContain("evaluation trigger");
    const assertions = execution.assertions as Array<Record<string, unknown>>;
    expect(assertions).toHaveLength(REPLAY_ASSERTION_TYPES.length);
    expect(assertions.every((assertion) => assertion.passed === false)).toBe(true);
    expect(execution.logs).toMatchObject({
      error_code: "evaluation_trigger_missing",
      status: 409,
    });
  });

  it("detects evaluation triggers in array and keyed node collections", () => {
    expect(hasEvaluationTrigger(workflowWithTrigger())).toBe(true);
    expect(
      hasEvaluationTrigger({
        nodes: {
          eval: { type: "Evaluation_Trigger" },
          set: { type: "n8n-nodes-base.set" },
        },
      }),
    ).toBe(true);
    expect(hasEvaluationTrigger(workflowWithoutTrigger())).toBe(false);
  });

  it("reports missing workflow, unsupported API, and instance resolution failures as explicit errors", async () => {
    const { client, creates } = spyClient();
    const missingWorkflow = await createTestRunStrategy({
      client,
      now: () => NOW,
    }).execute(baseInput({ patch: { ops: [] }, patchContext: undefined }));
    expect(missingWorkflow).toMatchObject({
      outcome: "error",
      status: 409,
      errorCode: "test_run_workflow_unavailable",
    });
    expect(creates).toHaveLength(0);

    const unsupported = await createTestRunStrategy({
      client: spyClient({
        createTestRun: async () => {
          throw Object.assign(new Error("forbidden"), { status: 403 });
        },
      }).client,
      now: () => NOW,
    }).execute(baseInput());
    expect(unsupported).toMatchObject({
      outcome: "error",
      status: 409,
      statusCode: 409,
      error_status: 409,
      errorCode: "test_run_unsupported",
      error_code: "test_run_unsupported",
    });
    expect(String(unsupported.error)).toContain("HTTP 403");
    expect(
      (unsupported.assertions as Array<Record<string, unknown>>).every(
        (assertion) => assertion.passed === false,
      ),
    ).toBe(true);

    const resolverCalls: string[] = [];
    const unavailable = await createTestRunStrategy({
      resolveClient: async ({ tenantId, instanceId, workflowId }) => {
        resolverCalls.push(`${tenantId}:${instanceId}:${workflowId}`);
        return null;
      },
      now: () => NOW,
    }).execute(baseInput());
    expect(resolverCalls).toEqual([`${TENANT_A}:instance-1:wf-1`]);
    expect(unavailable).toMatchObject({
      outcome: "error",
      status: 409,
      errorCode: "test_run_instance_unavailable",
      error_code: "test_run_instance_unavailable",
    });

    const throwing = await createTestRunStrategy({
      resolveClient: async () => {
        throw new Error("lookup failed");
      },
      now: () => NOW,
    }).execute(baseInput());
    expect(throwing).toMatchObject({
      outcome: "error",
      status: 409,
      errorCode: "test_run_instance_unavailable",
    });
  });

  it("polls through an unsupported GET status as a 409-class error", async () => {
    const { client } = spyClient({
      createTestRun: async () => ({ id: "run-4", status: "new" }),
      getTestRun: async () => {
        throw Object.assign(new Error("not found"), { statusCode: 404 });
      },
    });
    const execution = await createTestRunStrategy({
      client,
      now: () => NOW,
      maxPolls: 1,
      sleep: async () => undefined,
    }).execute(baseInput());
    expect(execution).toMatchObject({
      outcome: "error",
      status: 409,
      errorCode: "test_run_unsupported",
    });
    expect(execution.logs).toMatchObject({
      operation: "poll",
      run_id: "run-4",
      http_status: 404,
    });
  });

  it("retries 429s through a real N8nClient and maps the retried success", async () => {
    const requests: Array<{
      method: string;
      url: string;
      headers: IncomingHttpHeaders;
      body: string;
    }> = [];
    let calls = 0;
    const server: Server = createServer((req, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        requests.push({
          method: req.method ?? "",
          url: req.url ?? "",
          headers: req.headers,
          body,
        });
        calls += 1;
        if (calls === 1) {
          res.writeHead(429, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "slow down" }));
          return;
        }
        res.writeHead(201, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "run-live",
            status: "completed",
            finalResult: "success",
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const sleeps: number[] = [];
      const client = new N8nClient({
        baseUrl,
        apiKey: "test-api-key",
        retryBaseDelayMs: 50,
        retryMaxDelayMs: 100,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      const execution = await createTestRunStrategy({
        client,
        now: () => NOW,
      }).execute(baseInput());
      expect(execution).toMatchObject({
        outcome: "passed",
        runner_type: "test-run",
      });
      expect(requests).toHaveLength(2);
      expect(sleeps).toEqual([50]);
      expect(requests[0]?.method).toBe("POST");
      expect(requests[0]?.url).toBe("/api/v1/workflows/wf-1/test-runs");
      expect(requests[0]?.headers["x-n8n-api-key"]).toBe("test-api-key");
      expect(requests[0]?.headers["idempotency-key"]).toBe(
        `test-run-${REPLAY_ID}`,
      );
      expect(requests[1]?.headers["idempotency-key"]).toBe(
        `test-run-${REPLAY_ID}`,
      );
      expect(JSON.parse(requests[1]?.body ?? "")).toEqual(
        JSON.parse(requests[0]?.body ?? ""),
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

});

describe("test-run negative signals and artifact resolution", () => {
  async function executeResponse(response: unknown) {
    const { client, creates } = spyClient({
      createTestRun: async () => response,
    });
    const execution = await createTestRunStrategy({
      client,
      now: () => NOW,
    }).execute(baseInput());
    return { execution, creates };
  }

  it("maps cancelled, aborted, partial, and incomplete aliases away from passed", async () => {
    for (const outcome of ["cancelled", "canceled", "aborted"]) {
      const { execution } = await executeResponse({
        id: "run-1",
        status: "completed",
        outcome,
      });
      expect(execution.outcome).toBe("error");
      expect(
        (execution.assertions as Array<Record<string, unknown>>).some(
          (assertion) => assertion.passed === false,
        ),
      ).toBe(true);
    }
    for (const outcome of ["partial", "incomplete"]) {
      const { execution } = await executeResponse({
        id: "run-1",
        status: "completed",
        outcome,
      });
      expect(execution.outcome).toBe("failed");
      expect(
        (execution.assertions as Array<Record<string, unknown>>).some(
          (assertion) => assertion.passed === false,
        ),
      ).toBe(true);
    }
  });

  it("derives failed/error outcomes from boolean string and nested result fields", async () => {
    const failedResult = await executeResponse({
      id: "run-1",
      status: "completed",
      result: "failed",
    });
    expect(failedResult.execution.outcome).toBe("failed");

    const falseResult = await executeResponse({
      id: "run-1",
      result: false,
    });
    expect(falseResult.execution.outcome).toBe("failed");

    const nested = await executeResponse({
      id: "run-1",
      status: "completed",
      result: {
        outcome: "failed",
        assertions: [{ name: "output_shape", passed: false }],
      },
    });
    expect(nested.execution.outcome).toBe("failed");
    expect(
      (nested.execution.assertions as Array<Record<string, unknown>>).find(
        (assertion) => assertion.name === "output_shape",
      )?.passed,
    ).toBe(false);

    for (const flag of ["passed", "ok", "success"] as const) {
      const mapped = mapTestRunReport(
        { [flag]: "false" },
        { startedAt: STARTED_AT },
        () => NOW,
      );
      expect(mapped.outcome).toBe("failed");
    }
  });

  it("resolves triggerless and trigger workflows from artifacts during execution", async () => {
    const { client, creates } = spyClient();
    const triggerlessReader = {
      read: async (key: string) =>
        key === "tenant/t/workflow"
          ? { workflow: workflowWithoutTrigger() }
          : null,
    };
    const blocked = await createTestRunStrategy({
      client,
      artifactReader: triggerlessReader,
      now: () => NOW,
    }).execute(
      baseInput({
        patch: { ops: [] },
        patchContext: undefined,
        workflowObjectKey: "tenant/t/workflow",
      }),
    );
    expect(blocked).toMatchObject({
      outcome: "error",
      status: 409,
      errorCode: "evaluation_trigger_missing",
    });
    expect(creates).toHaveLength(0);

    const { client: okClient, creates: okCreates } = spyClient();
    const triggerReader = {
      read: async (key: string) =>
        key === "tenant/t/workflow"
          ? { patched_workflow: workflowWithTrigger() }
          : null,
    };
    const allowed = await createTestRunStrategy({
      client: okClient,
      artifactReader: triggerReader,
      now: () => NOW,
    }).execute(
      baseInput({
        patch: undefined,
        patchContext: undefined,
        workflowObjectKey: "tenant/t/workflow",
      }),
    );
    expect(allowed.outcome).toBe("passed");
    expect(okCreates).toHaveLength(1);
  });
});

function nextUuid(counter: { value: number }): string {
  const id = counter.value;
  counter.value += 1;
  return `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
}

class MemoryReplayRepository implements ReplayRepository {
  readonly contexts = new Map<string, ReplayPatchContext>();
  readonly records = new Map<string, ReplayRecord>();
  private readonly counter = { value: 1 };

  addContext(context: Partial<ReplayPatchContext> & { id: string }): void {
    this.contexts.set(context.id, {
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      status: "patch_ready",
      approved: false,
      failureStatus: "patched",
      patch: { patched_workflow: workflowWithTrigger() },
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
      .filter(
        (record) => record.tenantId === tenantId && record.patchId === patchId,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async deleteReplay(tenantId: string, replayId: string): Promise<void> {
    const record = this.records.get(replayId);
    if (record !== undefined && record.tenantId === tenantId) {
      this.records.delete(replayId);
    }
  }
}

class MemoryArtifacts implements ReplayArtifactWriter {
  readonly files = new Map<
    string,
    { tenantId: string; id: string; data: string; contentType: string }
  >();

  store(input: {
    tenantId: string;
    id: string;
    data: string;
    contentType: string;
  }): unknown {
    const key = `tenant/${input.tenantId}/${input.id}`;
    this.files.set(key, { ...input });
    return { key };
  }
}

class FakeEnqueuer implements ReplayEnqueuer {
  readonly jobs: ReplayJob[] = [];

  async enqueue(job: ReplayJob): Promise<unknown> {
    this.jobs.push(job);
    return job.replayId;
  }
}

describe("test-run service integration", () => {
  it("persists a passed test-run report with standard assertions and logs artifact", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({
      id: PATCH_ID,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { patched_workflow: workflowWithTrigger() },
    });
    const artifacts = new MemoryArtifacts();
    const enqueuer = new FakeEnqueuer();
    const { client, creates } = spyClient();
    const service = createReplayService({
      repository,
      artifacts,
      enqueue: enqueuer,
      strategies: [createTestRunStrategy({ client, now: () => NOW })],
      now: () => NOW,
    });

    const queued = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
      strategy: "test-run",
    });
    expect(queued.status).toBe("queued");
    if (queued.status !== "queued") throw new Error("expected queued");
    expect(queued.replay.runnerType).toBe("test-run");
    expect(
      queued.replay.assertions.map((assertion) => assertion.name),
    ).toEqual([...REPLAY_ASSERTION_TYPES]);
    expect(enqueuer.jobs).toHaveLength(1);
    expect(enqueuer.jobs[0]?.runnerType).toBe("test-run");

    const ran = await service.run(
      parseReplayJobData({
        tenantId: TENANT_A,
        replayId: queued.replayId,
        patchId: PATCH_ID,
        failureId: FAILURE_ID,
        runnerType: "test-run",
        strategy: "test-run",
      }),
    );
    expect(ran.status).toBe("persisted");
    expect(creates).toHaveLength(1);
    const record = await repository.findReplay(TENANT_A, queued.replayId);
    expect(record).toMatchObject({
      runnerType: "test-run",
      status: "passed",
      outcome: "passed",
      logsObjectKey: `tenant/${TENANT_A}/replay-${queued.replayId}`,
    });
    const assertions = record?.assertions ?? [];
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(assertions.every((assertion) => assertion.passed)).toBe(true);
    const stored = artifacts.files.get(
      `tenant/${TENANT_A}/replay-${queued.replayId}`,
    );
    expect(stored).toBeDefined();
    const logsDocument = JSON.parse(stored!.data) as Record<string, unknown>;
    expect(logsDocument).toMatchObject({
      runner_type: "test-run",
      outcome: "passed",
    });
    expect(
      (logsDocument.assertions as Array<Record<string, unknown>>).map(
        (assertion) => assertion.name,
      ),
    ).toEqual([...REPLAY_ASSERTION_TYPES]);
  });

  it("rejects triggerless test-run enqueue with evaluation_trigger_missing and writes nothing", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({
      id: PATCH_TRIGGERLESS,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { patched_workflow: workflowWithoutTrigger() },
    });
    const artifacts = new MemoryArtifacts();
    const enqueuer = new FakeEnqueuer();
    const { client, creates } = spyClient();
    const service = createReplayService({
      repository,
      artifacts,
      enqueue: enqueuer,
      strategies: [createTestRunStrategy({ client, now: () => NOW })],
      now: () => NOW,
    });

    const outcome = await service.enqueue({
      tenantId: TENANT_A,
      patchId: PATCH_TRIGGERLESS,
      strategy: "test-run",
    });
    expect(outcome).toEqual({ status: "evaluation_trigger_missing" });
    expect(repository.records.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
    expect(creates).toHaveLength(0);
  });

  it("persists an error outcome when a queued triggerless job bypasses enqueue preflight", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({
      id: PATCH_TRIGGERLESS,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { patched_workflow: workflowWithoutTrigger() },
    });
    const queued = await repository.insertQueuedReplay({
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_TRIGGERLESS,
      runnerType: "test-run",
      assertions: createDefaultAssertions(),
      startedAt: STARTED_AT,
      result: { status: "queued", runner_type: "test-run" },
    });
    const artifacts = new MemoryArtifacts();
    const { client, creates } = spyClient();
    const service = createReplayService({
      repository,
      artifacts,
      strategies: [createTestRunStrategy({ client, now: () => NOW })],
      now: () => NOW,
    });

    const ran = await service.run(
      parseReplayJobData({
        tenantId: TENANT_A,
        replayId: queued.id,
        patchId: PATCH_TRIGGERLESS,
        failureId: FAILURE_ID,
        runnerType: "test-run",
        strategy: "test-run",
      }),
    );
    expect(ran.status).toBe("persisted");
    expect(creates).toHaveLength(0);
    const record = await repository.findReplay(TENANT_A, queued.id);
    expect(record).toMatchObject({
      runnerType: "test-run",
      status: "error",
      outcome: "error",
    });
    expect(record?.outcome).not.toBe("passed");
    expect(
      (record?.assertions ?? []).every((assertion) => assertion.passed === false),
    ).toBe(true);
    expect(record?.logsObjectKey).toBe(
      `tenant/${TENANT_A}/replay-${queued.id}`,
    );
  });
});

describe("test-run strategy error isolation", () => {
  it("resolves enqueue preflight from workflow and payload artifacts", async () => {
    const repository = new MemoryReplayRepository();
    const workflowReader = {
      read: async (key: string) => {
        if (key === "tenant/t/workflow") return { workflow: workflowWithoutTrigger() };
        if (key === "tenant/t/trigger") return { patched_workflow: workflowWithTrigger() };
        if (key === "tenant/t/payload") return { workflow: workflowWithoutTrigger() };
        return null;
      },
    };
    const payloadPatch = "99999999-9999-4999-8999-999999999996";
    const triggerPatch = "99999999-9999-4999-8999-999999999997";
    repository.addContext({
      id: PATCH_TRIGGERLESS,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { ops: [] },
      workflowObjectKey: "tenant/t/workflow",
    });
    repository.addContext({
      id: payloadPatch,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { ops: [] },
      payloadObjectKey: "tenant/t/payload",
    });
    repository.addContext({
      id: triggerPatch,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: { ops: [] },
      workflowObjectKey: "tenant/t/trigger",
    });
    const enqueuer = new FakeEnqueuer();
    const { client, creates } = spyClient();
    const service = createReplayService({
      repository,
      artifactReader: workflowReader,
      enqueue: enqueuer,
      strategies: [createTestRunStrategy({ client, now: () => NOW })],
      now: () => NOW,
    });

    expect(
      await service.enqueue({
        tenantId: TENANT_A,
        patchId: PATCH_TRIGGERLESS,
        strategy: "test-run",
      }),
    ).toEqual({ status: "evaluation_trigger_missing" });
    expect(
      await service.enqueue({
        tenantId: TENANT_A,
        patchId: payloadPatch,
        strategy: "test-run",
      }),
    ).toEqual({ status: "evaluation_trigger_missing" });
    expect(repository.records.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
    expect(creates).toHaveLength(0);

    const queued = await service.enqueue({
      tenantId: TENANT_A,
      patchId: triggerPatch,
      strategy: "test-run",
    });
    expect(queued.status).toBe("queued");
    if (queued.status !== "queued") throw new Error("expected queued");
    expect(queued.replay.runnerType).toBe("test-run");
    expect(enqueuer.jobs).toHaveLength(1);
    expect(enqueuer.jobs[0]?.runnerType).toBe("test-run");
  });

  it("never reports a passed replay for tenant B against tenant A context", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({
      id: PATCH_ID,
      workflowId: "wf-1",
      instanceId: "instance-1",
    });
    const service = createReplayService({
      repository,
      strategies: [
        createTestRunStrategy({ client: spyClient().client, now: () => NOW }),
      ],
      now: () => NOW,
    });
    const outcome = await service.enqueue({
      tenantId: TENANT_B,
      patchId: PATCH_ID,
      strategy: "test-run",
    });
    expect(outcome).toEqual({ status: "not_found" });
    expect(repository.records.size).toBe(0);
  });
});
