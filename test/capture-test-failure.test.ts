import { describe, expect, it } from "vitest";
import {
  buildTestFailureExecution,
  buildTestFailurePayload,
  buildTestFailureWorkflow,
  resolveSyntheticTestFailure,
  TEST_FAILURE_EXECUTION_PREFIX,
  TEST_FAILURE_MARKER_KEY,
  TEST_FAILURE_MESSAGE,
  TEST_FAILURE_WORKFLOW_ID,
} from "../apps/server/src/capture/index.js";
import {
  createCaptureService,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureClientResolver,
  type CaptureCompletionInput,
  type CaptureFailureRecord,
  type CaptureJobInput,
  type CapturePipelineRepository,
} from "../apps/server/src/pipeline/capture.js";
import { evaluateDiagnosisRules } from "../apps/server/src/pipeline/diagnose-rules.js";
import { planPatch } from "../apps/server/src/pipeline/patch-evaluate.js";
import { extractNodeTimeline } from "../apps/server/src/pipeline/timeline.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const FIXED_AT = new Date("2026-04-01T10:00:00.000Z");
const FIXED_ISO = "2026-04-01T10:00:00.000Z";

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

describe("synthetic test-failure payload contract", () => {
  it("embeds a marked workflow and failed HTTP 429 execution while preserving legacy fields", () => {
    const payload = buildTestFailurePayload("kintsugi-test-abc", FIXED_AT);
    expect(payload).toMatchObject({
      [TEST_FAILURE_MARKER_KEY]: true,
      execution_id: "kintsugi-test-abc",
      workflow_id: TEST_FAILURE_WORKFLOW_ID,
      error_message: TEST_FAILURE_MESSAGE,
      execution: {
        id: "kintsugi-test-abc",
        workflowId: TEST_FAILURE_WORKFLOW_ID,
        error: { message: TEST_FAILURE_MESSAGE },
        status: "error",
        mode: "trigger",
        finished: true,
        startedAt: FIXED_ISO,
        stoppedAt: FIXED_ISO,
      },
      triggered_at: FIXED_ISO,
    });

    const execution = asRecord(payload.execution);
    const resultData = asRecord(asRecord(execution.data).resultData);
    expect(resultData.lastNodeExecuted).toBe("HTTP Request");
    const runData = asRecord(resultData.runData);
    expect(runData["Kintsugi Test Trigger"]).toBeDefined();
    expect(runData["HTTP Request"]).toBeDefined();
    const httpEntry = (runData["HTTP Request"] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(httpEntry).toMatchObject({
      executionStatus: "error",
      error: { message: "Request failed with status code 429" },
    });
    const httpData = asRecord(httpEntry.data);
    const main = httpData.main as unknown[][];
    const firstItem = (main[0] as unknown[])[0] as Record<string, unknown>;
    expect(firstItem.json).toEqual({
      statusCode: 429,
      error: "Too Many Requests",
      message: "Rate limit exceeded",
    });

    const workflow = asRecord(payload.workflow);
    expect(workflow.id).toBe(TEST_FAILURE_WORKFLOW_ID);
    const nodes = workflow.nodes as Array<Record<string, unknown>>;
    expect(nodes.map((node) => [node.name, node.type])).toEqual([
      ["Kintsugi Test Trigger", "n8n-nodes-base.manualTrigger"],
      ["HTTP Request", "n8n-nodes-base.httpRequest"],
    ]);
  });

  it("returns null for normal webhook payloads and embedded data for marked payloads", () => {
    expect(
      resolveSyntheticTestFailure(
        {
          execution_id: "exec-real-1",
          workflow_id: "wf-real",
          error_message: "Request failed",
        },
        "exec-real-1",
      ),
    ).toBeNull();

    const payload = buildTestFailurePayload("kintsugi-test-marked", FIXED_AT);
    const resolved = resolveSyntheticTestFailure(
      payload,
      "kintsugi-test-marked",
    );
    expect(resolved).not.toBeNull();
    expect(resolved?.execution).toEqual(payload.execution);
    expect(resolved?.workflow).toEqual(payload.workflow);
    expect(resolved?.workflowId).toBe(TEST_FAILURE_WORKFLOW_ID);

    const customWorkflow = {
      ...buildTestFailureWorkflow(FIXED_AT),
      id: "wf-synthetic-custom",
    };
    const customResolved = resolveSyntheticTestFailure(
      {
        [TEST_FAILURE_MARKER_KEY]: true,
        workflow: customWorkflow,
        execution: buildTestFailureExecution("kintsugi-test-custom", FIXED_AT),
      },
      "kintsugi-test-custom",
    );
    expect(customResolved?.workflowId).toBe("wf-synthetic-custom");
    expect(customResolved?.workflow).toEqual(customWorkflow);
  });

  it("rebuilds a deterministic fixture for legacy prefix-only and embedded-less marked payloads", () => {
    const legacy = resolveSyntheticTestFailure(
      {
        execution_id: "kintsugi-test-legacy",
        triggered_at: FIXED_ISO,
        error_message: TEST_FAILURE_MESSAGE,
      },
      "kintsugi-test-legacy",
    );
    expect(legacy).not.toBeNull();
    expect(legacy?.workflowId).toBe(TEST_FAILURE_WORKFLOW_ID);
    expect(legacy?.execution).toMatchObject({
      id: "kintsugi-test-legacy",
      workflowId: TEST_FAILURE_WORKFLOW_ID,
      status: "error",
      startedAt: FIXED_ISO,
    });
    expect(legacy?.execution).toEqual(
      buildTestFailureExecution("kintsugi-test-legacy", FIXED_AT),
    );
    expect(legacy?.workflow).toEqual(buildTestFailureWorkflow(FIXED_AT));

    const markedWithoutEmbedded = resolveSyntheticTestFailure(
      {
        [TEST_FAILURE_MARKER_KEY]: true,
        triggered_at: "not-a-date",
      },
      `${TEST_FAILURE_EXECUTION_PREFIX}marked`,
    );
    expect(markedWithoutEmbedded?.execution).toEqual(
      buildTestFailureExecution(
        `${TEST_FAILURE_EXECUTION_PREFIX}marked`,
        new Date(0),
      ),
    );
    expect(markedWithoutEmbedded?.workflow).toEqual(
      buildTestFailureWorkflow(new Date(0)),
    );
  });
});

class MemoryArtifacts implements CaptureArtifactWriter {
  readonly files = new Map<string, CaptureArtifactInput>();

  store(input: CaptureArtifactInput): unknown {
    this.files.set(`${input.tenantId}:${input.id}`, { ...input });
    return { key: `tenant/${input.tenantId}/${input.id}` };
  }
}

class MemoryCaptureRepository implements CapturePipelineRepository {
  readonly completions: CaptureCompletionInput[] = [];

  constructor(private readonly failure: CaptureFailureRecord) {}

  async findFailure(
    tenantId: string,
    failureId: string,
  ): Promise<CaptureFailureRecord | null> {
    if (this.failure.tenantId !== tenantId || this.failure.id !== failureId) {
      return null;
    }
    return { ...this.failure };
  }

  async completeCapture(input: CaptureCompletionInput): Promise<boolean> {
    this.completions.push(input);
    Object.assign(this.failure, {
      status: "diagnosing",
      payload: input.payload,
      errorMessage: input.errorMessage,
      payloadObjectKey: input.payloadObjectKey,
      timeline: input.timeline,
      timelineObjectKey: input.timelineObjectKey,
      executionObjectKey: input.executionObjectKey,
      workflowObjectKey: input.workflowObjectKey,
      captureCompletedAt: new Date().toISOString(),
    });
    return true;
  }
}

function makeSyntheticHarness(
  payload: Record<string, unknown>,
  executionId: string,
  resolveClient: CaptureClientResolver,
) {
  const now = FIXED_ISO;
  const failure: CaptureFailureRecord = {
    id: FAILURE_ID,
    tenantId: TENANT_A,
    instanceId: INSTANCE_ID,
    workflowId: TEST_FAILURE_WORKFLOW_ID,
    executionId,
    status: "new",
    payload,
    errorMessage: TEST_FAILURE_MESSAGE,
    artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
    payloadObjectKey: null,
    timeline: null,
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    captureCompletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const repository = new MemoryCaptureRepository(failure);
  const artifacts = new MemoryArtifacts();
  const service = createCaptureService({
    repository,
    artifacts,
    resolveClient,
  });
  const job: CaptureJobInput = {
    failureId: FAILURE_ID,
    tenantId: TENANT_A,
    instanceId: INSTANCE_ID,
    executionId,
    artifactId: FAILURE_ID,
    artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
    workflowId: TEST_FAILURE_WORKFLOW_ID,
  };
  return { repository, artifacts, service, job, failure };
}

function parseArtifact<T = Record<string, unknown>>(
  artifacts: MemoryArtifacts,
  id: string,
): T {
  const stored = artifacts.files.get(`${TENANT_A}:${id}`);
  expect(stored, `artifact ${id}`).toBeDefined();
  return JSON.parse(stored?.data ?? "null") as T;
}

describe("capture pipeline synthetic source resolution", () => {
  it.each([
    ["null client", async () => null],
    [
      "throwing resolver",
      async () => {
        throw new Error("n8n must not be called for synthetic capture");
      },
    ],
  ])(
    "captures a marked synthetic failure with a %s and zero n8n reads",
    async (_label, resolveClient) => {
      const executionId = `${TEST_FAILURE_EXECUTION_PREFIX}offline`;
      const payload = buildTestFailurePayload(executionId, FIXED_AT);
      const { repository, artifacts, service, job, failure } =
        makeSyntheticHarness(
          payload,
          executionId,
          resolveClient as CaptureClientResolver,
        );

      expect(await service.capture(job)).toEqual({ status: "captured" });
      expect(repository.completions).toHaveLength(1);
      const completion = repository.completions[0]!;
      expect(completion.workflowId).toBe(TEST_FAILURE_WORKFLOW_ID);
      expect(completion.payloadObjectKey).toBe(
        `tenant/${TENANT_A}/${FAILURE_ID}-payload`,
      );
      expect(completion.executionObjectKey).toBe(
        `tenant/${TENANT_A}/${FAILURE_ID}-execution`,
      );
      expect(completion.workflowObjectKey).toBe(
        `tenant/${TENANT_A}/${FAILURE_ID}-workflow`,
      );
      expect(completion.timelineObjectKey).toBe(
        `tenant/${TENANT_A}/${FAILURE_ID}-timeline`,
      );
      expect(completion.timeline.find((node) => node.name === "HTTP Request"))
        .toMatchObject({
          status: "error",
          error_message: "Request failed with status code 429",
        });
      expect(failure.status).toBe("diagnosing");

      const payloadDoc = parseArtifact(artifacts, `${FAILURE_ID}-payload`);
      expect(payloadDoc).toMatchObject({
        failure_id: FAILURE_ID,
        payload: { [TEST_FAILURE_MARKER_KEY]: true },
        workflow: { id: TEST_FAILURE_WORKFLOW_ID },
        execution: { id: executionId, status: "error" },
      });
      expect(payloadDoc.timeline).toBeInstanceOf(Array);
      expect(parseArtifact(artifacts, `${FAILURE_ID}-execution`)).toMatchObject({
        id: executionId,
        status: "error",
      });
      expect(parseArtifact(artifacts, `${FAILURE_ID}-workflow`)).toMatchObject({
        id: TEST_FAILURE_WORKFLOW_ID,
      });
      expect(
        parseArtifact<unknown[]>(artifacts, `${FAILURE_ID}-timeline`),
      ).toHaveLength(2);
    },
  );

  it("rebuilds capture source for legacy in-flight kintsugi-test rows without a workflow id", async () => {
    const executionId = `${TEST_FAILURE_EXECUTION_PREFIX}legacy-row`;
    const legacyPayload = {
      execution_id: executionId,
      workflow_id: TEST_FAILURE_WORKFLOW_ID,
      error_message: TEST_FAILURE_MESSAGE,
      triggered_at: FIXED_ISO,
    };
    let resolverCalls = 0;
    const resolveClient: CaptureClientResolver = async () => {
      resolverCalls += 1;
      return null;
    };
    const { repository, artifacts, service, job, failure } =
      makeSyntheticHarness(legacyPayload, executionId, resolveClient);
    const legacyJob: CaptureJobInput = {
      failureId: job.failureId,
      tenantId: job.tenantId,
      instanceId: job.instanceId,
      executionId: job.executionId,
      artifactId: job.artifactId,
      artifactKey: job.artifactKey,
    };

    expect(await service.capture(legacyJob)).toEqual({ status: "captured" });
    expect(resolverCalls).toBe(0);
    expect(failure.status).toBe("diagnosing");
    const completion = repository.completions[0]!;
    expect(completion.workflowId).toBe(TEST_FAILURE_WORKFLOW_ID);
    expect(completion.workflowObjectKey).not.toBeNull();
    expect(completion.timeline.find((node) => node.name === "HTTP Request"))
      .toMatchObject({
        status: "error",
        error_message: "Request failed with status code 429",
      });
    expect(parseArtifact(artifacts, `${FAILURE_ID}-workflow`)).toMatchObject({
      id: TEST_FAILURE_WORKFLOW_ID,
    });
  });
});

describe("deterministic diagnosis and patch planning on the synthetic fixture", () => {
  it("yields a conclusive http_429 rate-limit diagnosis and low-risk retry patch", () => {
    const payload = buildTestFailurePayload(
      `${TEST_FAILURE_EXECUTION_PREFIX}diagnose`,
      FIXED_AT,
    );
    const execution = payload.execution;
    const workflow = payload.workflow;
    const timeline = extractNodeTimeline(execution, workflow);
    expect(timeline.map((node) => node.name)).toEqual([
      "Kintsugi Test Trigger",
      "HTTP Request",
    ]);
    expect(timeline[1]).toMatchObject({
      name: "HTTP Request",
      status: "error",
      error_message: "Request failed with status code 429",
    });

    const result = evaluateDiagnosisRules({
      failureId: FAILURE_ID,
      payload,
      errorMessage: TEST_FAILURE_MESSAGE,
      timeline,
      execution,
      workflow,
    });
    expect(result.conclusive).toBe(true);
    expect(result.failure_class).toBe("rate_limit");
    expect(result.rule_hits).toContain("http_429");
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.evidence.some((pointer) => pointer.node === "HTTP Request")).toBe(
      true,
    );

    const plan = planPatch({
      workflow,
      diagnosis: result,
      payload,
      execution,
      timeline,
    });
    expect(plan.status).toBe("patch_ready");
    if (plan.status !== "patch_ready") return;
    expect(plan.riskLevel).toBe("low");
    expect(plan.affectedNodes).toContain("HTTP Request");
    expect(plan.ops).toContainEqual(
      expect.objectContaining({
        op: "set_retry",
        nodeId: "HTTP Request",
        retryOnFail: true,
      }),
    );
    const patchedNode = (
      (plan.patchedWorkflow.nodes as Array<Record<string, unknown>>) ?? []
    ).find((node) => node.name === "HTTP Request");
    expect(patchedNode).toMatchObject({ retryOnFail: true, retries: 3 });
  });
});
