import { describe, expect, it } from "vitest";
import {
  createDiagnosisService,
  type DiagnosisArtifactReader,
  type DiagnosisFailureContext,
  type DiagnosisPersistenceInput,
  type DiagnosisRecordOutcome,
  type DiagnosisRepository,
} from "../apps/server/src/pipeline/diagnose.js";
import type { CaptureService } from "../apps/server/src/pipeline/capture.js";
import { CAPTURE_QUEUE } from "../apps/server/src/queue/contracts.js";
import { createCaptureJobHandler } from "../apps/server/src/worker/handlers/capture.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_FAILURE_ID = "55555555-5555-4555-8555-555555555555";

function failure(overrides: Partial<DiagnosisFailureContext> = {}): DiagnosisFailureContext {
  return {
    id: FAILURE_ID,
    tenantId: TENANT_A,
    status: "diagnosing",
    payload: {},
    errorMessage: null,
    timeline: null,
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    ...overrides,
  };
}

class MemoryDiagnosisRepository implements DiagnosisRepository {
  readonly failures = new Map<string, DiagnosisFailureContext>();
  readonly recorded: DiagnosisPersistenceInput[] = [];
  readonly diagnoses: Array<{
    id: string;
    tenantId: string;
    failureId: string;
    result: DiagnosisPersistenceInput["result"];
  }> = [];
  readonly audits: Array<{ actor: string; action: string; payload: unknown }> = [];
  private nextId = 1;

  add(value: DiagnosisFailureContext): DiagnosisFailureContext {
    this.failures.set(value.id, value);
    return value;
  }

  async findFailure(
    tenantId: string,
    failureId: string,
  ): Promise<DiagnosisFailureContext | null> {
    const record = this.failures.get(failureId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return { ...record };
  }

  async recordRuleDiagnosis(
    input: DiagnosisPersistenceInput,
  ): Promise<DiagnosisRecordOutcome> {
    this.recorded.push(input);
    const record = this.failures.get(input.failureId);
    if (record === undefined || record.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (record.status === "diagnosed") return { status: "already_diagnosed" };
    if (record.status !== "diagnosing") {
      return { status: "invalid_status", currentStatus: record.status };
    }
    const diagnosisId = `diagnosis-${this.nextId++}`;
    this.diagnoses.push({
      id: diagnosisId,
      tenantId: input.tenantId,
      failureId: input.failureId,
      result: input.result,
    });
    if (!input.result.conclusive) {
      return {
        status: "recorded",
        diagnosisId,
        conclusive: false,
        failureStatus: "diagnosing",
      };
    }
    record.status = "diagnosed";
    this.audits.push({
      actor: "diagnosis",
      action: "status_transition",
      payload: {
        failure_id: input.failureId,
        from: "diagnosing",
        to: "diagnosed",
        stage: "diagnosis",
      },
    });
    return {
      status: "recorded",
      diagnosisId,
      conclusive: true,
      failureStatus: "diagnosed",
    };
  }
}

class MemoryArtifactReader implements DiagnosisArtifactReader {
  readonly values = new Map<string, unknown>();
  readonly reads: string[] = [];

  add(key: string, value: unknown): void {
    this.values.set(key, value);
  }

  read(key: string): unknown | null {
    this.reads.push(key);
    return this.values.has(key) ? this.values.get(key) : null;
  }
}

describe("deterministic diagnosis service", () => {
  it("diagnoses a conclusive 401 artifact and records hits, root cause, confidence, and evidence", async () => {
    const repository = new MemoryDiagnosisRepository();
    const artifacts = new MemoryArtifactReader();
    const record = repository.add(
      failure({
        executionObjectKey: "tenant/a/execution",
        workflowObjectKey: "tenant/a/workflow",
      }),
    );
    artifacts.add("tenant/a/execution", {
      data: {
        resultData: {
          runData: {
            Map: [
              {
                executionStatus: "error",
                error: { message: "Request failed with status code 401" },
                data: { main: [[{ json: { statusCode: 401, body: { error: "Unauthorized" } } }]] },
              },
            ],
          },
        },
      },
    });
    artifacts.add("tenant/a/workflow", {
      nodes: [{ name: "Map", type: "n8n-nodes-base.set" }],
    });
    const service = createDiagnosisService({ repository, artifacts });

    const outcome = await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("diagnosed");
    expect(record.status).toBe("diagnosed");
    expect(repository.diagnoses).toHaveLength(1);
    expect(repository.audits).toEqual([
      expect.objectContaining({ actor: "diagnosis", action: "status_transition" }),
    ]);
    const result = repository.diagnoses[0]!.result;
    expect(result.failure_class).toBe("credential_or_permission");
    expect(result.root_cause).toContain("401");
    expect(result.rule_hits).toContain("http_401");
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.conclusive).toBe(true);
    expect(result.affected_nodes).toEqual(["Map"]);
    expect(result.affectedNodes).toEqual(["Map"]);
    expect(result.recommended_fix).toEqual(expect.stringMatching(/credential|token|API key/i));
    expect(result.recommendedFix).toBe(result.recommended_fix);
    expect(repository.recorded[0]).toMatchObject({
      affectedNodes: ["Map"],
      recommendedFix: result.recommended_fix,
    });
  });

  it("scrubs secret values from deterministic evidence before persistence and return", async () => {
    const repository = new MemoryDiagnosisRepository();
    const secret = "instance-secret-key-1234567890abcdef";
    repository.add(
      failure({
        payload: {
          node: "Map",
          statusCode: 401,
          api_key: secret,
          body: { error: "Unauthorized", detail: `rejected key ${secret}` },
        },
        errorMessage: `Request failed with key ${secret}`,
      }),
    );
    const service = createDiagnosisService({ repository });
    const outcome = await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("diagnosed");
    if (outcome.status !== "diagnosed") throw new Error("expected diagnosed");
    expect(outcome.result.failure_class).toBe("credential_or_permission");
    expect(outcome.result.rule_hits).toContain("http_401");
    const persisted = repository.diagnoses[0]!.result;
    expect(persisted.failure_class).toBe("credential_or_permission");
    expect(persisted.rule_hits).toContain("http_401");
    for (const evidence of [persisted.evidence, outcome.result.evidence]) {
      const serialized = JSON.stringify(evidence);
      expect(serialized).toContain("[REDACTED]");
      expect(serialized).not.toContain(secret);
    }
  });

  it("falls back to the payload artifact document for execution, workflow, and timeline", async () => {
    const repository = new MemoryDiagnosisRepository();
    const artifacts = new MemoryArtifactReader();
    const record = repository.add(
      failure({ payloadObjectKey: "tenant/a/payload", payload: { node: "Map" } }),
    );
    artifacts.add("tenant/a/payload", {
      failure_id: FAILURE_ID,
      payload: { node: "Map" },
      execution: {
        data: {
          resultData: {
            runData: {
              Map: [
                {
                  executionStatus: "error",
                  error: { message: "429 Too Many Requests" },
                },
              ],
            },
          },
        },
      },
      workflow: { nodes: [{ name: "Map", type: "n8n-nodes-base.httpRequest" }] },
      timeline: [],
    });
    const service = createDiagnosisService({
      repository,
      artifactReader: artifacts,
    });
    const outcome = await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("diagnosed");
    expect(record.status).toBe("diagnosed");
    expect(repository.diagnoses[0]?.result.failure_class).toBe("rate_limit");
    expect(repository.diagnoses[0]?.result.rule_hits).toContain("http_429");
    expect(repository.diagnoses[0]?.result.affected_nodes).toEqual(["Map"]);
    expect(repository.recorded[0]).toMatchObject({
      affectedNodes: ["Map"],
      recommendedFix: expect.stringMatching(/retry|backoff/i),
    });
    expect(artifacts.reads).toEqual(["tenant/a/payload"]);
  });

  it("keeps inconclusive failures in diagnosing and still records the diagnosis row", async () => {
    const repository = new MemoryDiagnosisRepository();
    const artifacts = new MemoryArtifactReader();
    const record = repository.add(
      failure({
        payload: { error: "fetch failed" },
        payloadObjectKey: "tenant/a/payload",
        executionObjectKey: "tenant/a/execution",
      }),
    );
    artifacts.add("tenant/a/payload", { payload: { error: "fetch failed" } });
    artifacts.add("tenant/a/execution", {
      data: {
        resultData: {
          runData: {
            "HTTP Request": [
              {
                executionStatus: "error",
                error: { message: "fetch failed" },
                data: { main: [[{ json: { id: 1 } }, { json: { id: 2 } }]] },
              },
            ],
          },
        },
      },
    });
    const service = createDiagnosisService({ repository, artifacts });
    const outcome = await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("inconclusive");
    expect(record.status).toBe("diagnosing");
    expect(repository.diagnoses).toHaveLength(1);
    expect(repository.diagnoses[0]?.result).toMatchObject({
      failure_class: null,
      root_cause: null,
      confidence: 0,
      rule_hits: [],
      conclusive: false,
      affected_nodes: [],
      recommended_fix: null,
    });
    expect(repository.recorded[0]).toMatchObject({
      affectedNodes: [],
      recommendedFix: null,
    });
    expect(repository.audits).toHaveLength(0);
  });

  it("handles already-diagnosed, non-diagnosing, missing, and cross-tenant failures", async () => {
    const repository = new MemoryDiagnosisRepository();
    const artifacts = new MemoryArtifactReader();
    repository.add(failure({ status: "diagnosed" }));
    const service = createDiagnosisService({ repository, artifacts });

    expect(await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID })).toEqual({
      status: "already_diagnosed",
      failureId: FAILURE_ID,
    });
    expect(artifacts.reads).toEqual([]);
    expect(repository.recorded).toHaveLength(0);

    expect(await service.diagnose({ tenantId: TENANT_A, failureId: OTHER_FAILURE_ID })).toEqual({
      status: "not_found",
    });
    expect(await service.diagnose({ tenantId: TENANT_B, failureId: FAILURE_ID })).toEqual({
      status: "not_found",
    });
    expect(await service.diagnose({ tenantId: TENANT_A, failureId: "bad-id" })).toEqual({
      status: "not_found",
    });

    repository.add(failure({ id: OTHER_FAILURE_ID, status: "new" }));
    expect(
      await service.diagnose({ tenantId: TENANT_A, failureId: OTHER_FAILURE_ID }),
    ).toEqual({
      status: "invalid_status",
      failureId: OTHER_FAILURE_ID,
      currentStatus: "new",
    });
    expect(repository.recorded).toHaveLength(0);
  });

  it("does not require or touch any LLM dependency to diagnose", async () => {
    const repository = new MemoryDiagnosisRepository();
    repository.add(
      failure({
        payload: { node: "Map", statusCode: 401, body: { error: "Unauthorized" } },
      }),
    );
    const service = createDiagnosisService({ repository });
    const outcome = await service.diagnose({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("diagnosed");
    if (outcome.status !== "diagnosed") throw new Error("expected diagnosed");
    expect(outcome.result.failure_class).toBe("credential_or_permission");
    expect(outcome.result.rule_hits).toContain("http_401");
  });
});

describe("capture handler diagnosis continuation", () => {
  function job(): MetadataJob {
    return {
      id: "job-1",
      name: CAPTURE_QUEUE,
      retryCount: 0,
      data: {
        failureId: FAILURE_ID,
        tenantId: TENANT_A,
        instanceId: "33333333-3333-4333-8333-333333333333",
        executionId: "exec-1",
      },
    } as unknown as MetadataJob;
  }

  it("runs diagnosis after captured and already_captured outcomes only", async () => {
    const calls: string[] = [];
    let outcome: Awaited<ReturnType<CaptureService["capture"]>> = {
      status: "captured",
    };
    const capture: CaptureService = {
      async capture(input) {
        calls.push(`capture:${input.failureId}`);
        return outcome;
      },
    };
    const diagnoseCalls: Array<{ tenantId: string; failureId: string }> = [];
    const handler = createCaptureJobHandler(capture, {
      async diagnose(input) {
        diagnoseCalls.push(input);
        calls.push(`diagnose:${input.failureId}`);
        return { status: "inconclusive", failureId: input.failureId, diagnosisId: "d", result: {} as never };
      },
    });

    await handler([job()]);
    expect(calls).toEqual([`capture:${FAILURE_ID}`, `diagnose:${FAILURE_ID}`]);

    outcome = { status: "already_captured" };
    await handler([job()]);
    expect(diagnoseCalls).toHaveLength(2);

    outcome = { status: "skipped", reason: "not_found" };
    await handler([job()]);
    expect(diagnoseCalls).toHaveLength(2);
    expect(calls.filter((entry) => entry.startsWith("capture:"))).toHaveLength(3);
  });

  it("preserves one-argument capture handler behavior", async () => {
    const captured: string[] = [];
    const handler = createCaptureJobHandler({
      async capture(input) {
        captured.push(input.failureId);
        return { status: "captured" };
      },
    });
    await handler([job()]);
    expect(captured).toEqual([FAILURE_ID]);
  });
});
