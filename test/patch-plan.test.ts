import { mkdtempSync, rmSync } from "node:fs";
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
import {
  createFailureService,
  type FailureAuditEvent,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailurePatch,
  type FailureRecord,
  type FailureRepository,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";
import type { CaptureService } from "../apps/server/src/pipeline/capture.js";
import type { DiagnosisService } from "../apps/server/src/pipeline/diagnose.js";
import {
  ALLOWED_PATCH_OPS,
  classifyPatchRisk,
  createPatchPlanService,
  deriveAffectedNodes,
  evaluatePatchRefusal,
  isAllowedPatchOp,
  planPatch,
  synthesizeDiagnosis,
  validateAllowlistedOps,
  validateExactDiff,
  validatePatchPlan,
  type PatchDiagnosisView,
  type PatchPlanFailureContext,
  type PatchPlanPersistenceInput,
  type PatchPlanRepository,
  type PatchPlanService,
  type PatchRecordOutcome,
  type PatchRefusalOutcome,
  type PatchRefusalPersistenceInput,
  type StoredPatchRecord,
} from "../apps/server/src/pipeline/patch-plan.js";
import { CAPTURE_QUEUE } from "../apps/server/src/queue/contracts.js";
import { createCaptureJobHandler } from "../apps/server/src/worker/handlers/capture.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_FAILURE_ID = "55555555-5555-4555-8555-555555555555";
const DIAGNOSIS_ID = "66666666-6666-4666-8666-666666666666";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOKEN_A = "patch-session-a";
const TOKEN_B = "patch-session-b";

const workflowFixture = () => ({
  name: "Example Workflow",
  nodes: [
    {
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      parameters: { path: "hook" },
      position: [0, 0],
    },
    {
      name: "Map",
      type: "n8n-nodes-base.set",
      parameters: {
        values: {
          string: [{ name: "user", value: "={{ $json.old_name }}" }],
        },
        options: {},
      },
      position: [1, 0],
    },
    {
      name: "Call API",
      type: "n8n-nodes-base.httpRequest",
      parameters: { method: "GET", url: "https://example.test/users" },
      position: [2, 0],
    },
  ],
  connections: {
    Webhook: { main: [[{ node: "Map", type: "main", index: 0 }]] },
    Map: { main: [[{ node: "Call API", type: "main", index: 0 }]] },
  },
});

const fieldMappingDiagnosis: PatchDiagnosisView = {
  id: DIAGNOSIS_ID,
  failureClass: "field_mapping_or_schema",
  rootCause: "HTTP 422 Unprocessable Entity: field mapping mismatch",
  confidence: 0.92,
  ruleHits: ["http_422"],
  evidence: [
    {
      kind: "node_output",
      node: "Map",
      path: "fixture",
      quote: "HTTP 422: field mapping mismatch",
    },
  ],
  affectedNodes: ["Map"],
};

class MemoryArtifacts {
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

class MemoryPatchRepository implements PatchPlanRepository {
  readonly contexts = new Map<string, PatchPlanFailureContext>();
  readonly patches: StoredPatchRecord[] = [];
  readonly refusals: PatchRefusalPersistenceInput[] = [];
  readonly patchInputs: PatchPlanPersistenceInput[] = [];
  private nextId = 1;

  add(context: PatchPlanFailureContext): PatchPlanFailureContext {
    this.contexts.set(context.id, context);
    return context;
  }

  async findContext(
    tenantId: string,
    failureId: string,
  ): Promise<PatchPlanFailureContext | null> {
    const context = this.contexts.get(failureId);
    if (context === undefined || context.tenantId !== tenantId) return null;
    return { ...context };
  }

  async recordPatch(input: PatchPlanPersistenceInput): Promise<PatchRecordOutcome> {
    const context = this.contexts.get(input.failureId);
    if (context === undefined || context.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (context.status === "patched") {
      const existing = [...this.patches].reverse().find((p) => p.failureId === input.failureId) ?? null;
      return { status: "already_patched", patch: existing };
    }
    if (context.status !== "diagnosed" && context.status !== "patching") {
      return { status: "invalid_status", currentStatus: context.status };
    }
    this.patchInputs.push(input);
    const now = "2026-02-01T00:00:00.000Z";
    const record: StoredPatchRecord = {
      id: `77777777-7777-4777-8777-${String(this.nextId).padStart(12, "0")}`,
      tenantId: input.tenantId,
      failureId: input.failureId,
      diagnosisId: input.diagnosisId,
      status: "patch_ready",
      riskLevel: input.riskLevel,
      patch: input.patch,
      createdAt: now,
      updatedAt: now,
    };
    this.nextId += 1;
    this.patches.push(record);
    context.status = "patched";
    context.existingPatch = record;
    context.patchRefusalReason = null;
    return { status: "recorded", patch: record, failureStatus: "patched" };
  }

  async recordRefusal(
    input: PatchRefusalPersistenceInput,
  ): Promise<PatchRefusalOutcome> {
    const context = this.contexts.get(input.failureId);
    if (context === undefined || context.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (context.status !== "diagnosed" && context.status !== "patching") {
      return { status: "invalid_status", currentStatus: context.status };
    }
    if (context.patchRefusalReason === input.reason) return { status: "unchanged" };
    this.refusals.push(input);
    context.patchRefusalReason = input.reason;
    return { status: "recorded" };
  }
}

function patchContext(
  overrides: Partial<PatchPlanFailureContext> = {},
): PatchPlanFailureContext {
  return {
    id: FAILURE_ID,
    tenantId: TENANT_A,
    status: "diagnosed",
    payload: { node: "Map", statusCode: 422 },
    errorMessage: "HTTP 422 field mapping mismatch",
    timeline: null,
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: "tenant/a/workflow",
    diagnosis: fieldMappingDiagnosis,
    existingPatch: null,
    patchRefusalReason: null,
    ...overrides,
  };
}

function serviceHarness(
  context: PatchPlanFailureContext = patchContext(),
  withWorkflow = true,
): {
  repository: MemoryPatchRepository;
  artifacts: MemoryArtifacts;
  service: PatchPlanService;
  context: PatchPlanFailureContext;
} {
  const repository = new MemoryPatchRepository();
  const record = repository.add(context);
  const artifacts = new MemoryArtifacts();
  if (withWorkflow) artifacts.add("tenant/a/workflow", workflowFixture());
  const service = createPatchPlanService({ repository, artifacts });
  return { repository, artifacts, service, context: record };
}

describe("allowlist and refusal rules", () => {
  it("allows exactly set_parameter, set_expression, set_retry, and set_on_error", () => {
    expect([...ALLOWED_PATCH_OPS].sort()).toEqual(
      ["set_on_error", "set_expression", "set_parameter", "set_retry"].sort(),
    );
    expect(isAllowedPatchOp("set_parameter")).toBe(true);
    expect(isAllowedPatchOp("add_node")).toBe(false);
    expect(isAllowedPatchOp("remove_node")).toBe(false);
    const ok = validateAllowlistedOps([
      { op: "set_parameter", path: "nodes.Map.parameters.options", value: {} },
      { op: "set_expression", path: "nodes.Map.parameters.empty", expression: "={{ 1 }}" },
      { op: "set_retry", nodeId: "Call API", retries: 2, retryOnFail: true },
      { op: "set_on_error", nodeId: "Call API", mode: "continueRegularOutput" },
    ]);
    expect(ok.ok).toBe(true);
    expect(validateAllowlistedOps([{ op: "add_node", node: { name: "X" } }])).toMatchObject({
      ok: false,
      reason: "op_not_allowlisted",
    });
    expect(validateAllowlistedOps([])).toMatchObject({ ok: false, reason: "empty_patch" });
    expect(
      validateAllowlistedOps([{ op: "set_on_error", nodeId: "Map", mode: "bypassEverything" }]),
    ).toMatchObject({ ok: false, reason: "invalid_schema" });
  });

  it("refuses credentials, data tables, triggers/webhooks, destructive calls, and rewiring", () => {
    const workflow = workflowFixture();
    expect(
      evaluatePatchRefusal({
        diagnosis: { failureClass: "credential_or_permission" },
        workflow,
        affectedNodes: ["Map"],
      }),
    ).toBe("credentials");
    expect(
      evaluatePatchRefusal({
        diagnosis: { failureClass: "data_table_sync_failed" },
        workflow,
        affectedNodes: ["Map"],
      }),
    ).toBe("data_table");
    expect(
      evaluatePatchRefusal({
        diagnosis: fieldMappingDiagnosis,
        workflow,
        affectedNodes: ["Webhook"],
      }),
    ).toBe("trigger_node");
    expect(
      evaluatePatchRefusal({
        diagnosis: {
          failureClass: "destructive_external_call",
          rootCause: "Would delete remote records",
        },
        workflow,
        affectedNodes: ["Map"],
      }),
    ).toBe("destructive_external");
    expect(
      evaluatePatchRefusal({
        diagnosis: fieldMappingDiagnosis,
        workflow,
        affectedNodes: ["Map"],
        ops: [
          { op: "set_parameter", path: "connections.Map", value: {} },
        ],
      }),
    ).toBe("workflow_rewiring");
    expect(
      evaluatePatchRefusal({
        diagnosis: fieldMappingDiagnosis,
        workflow,
        affectedNodes: ["Map"],
        ops: [{ op: "remove_node", nodeId: "Map" }],
      }),
    ).toBe("workflow_rewiring");
    expect(
      evaluatePatchRefusal({
        diagnosis: fieldMappingDiagnosis,
        workflow,
        affectedNodes: ["Map"],
        ops: [
          {
            op: "set_parameter",
            path: "nodes.Map.parameters.values",
            value: {},
          },
        ],
      }),
    ).toBeNull();
  });

  it("refuses diagnosis-driven rewiring, http 401/403 wording, and unresolved trigger names", () => {
    const workflow = workflowFixture();
    expect(
      evaluatePatchRefusal({
        diagnosis: { failureClass: "workflow_rewiring" },
        workflow,
        affectedNodes: ["Map"],
      }),
    ).toBe("workflow_rewiring");
    expect(
      evaluatePatchRefusal({
        diagnosis: {
          failureClass: "http_401",
          rootCause: "Request failed with status code 401",
        },
        workflow,
        affectedNodes: ["Map"],
      }),
    ).toBe("credentials");
    expect(
      evaluatePatchRefusal({
        workflow: null,
        diagnosis: fieldMappingDiagnosis,
        affectedNodes: ["Webhook"],
      }),
    ).toBe("trigger_node");
    expect(
      synthesizeDiagnosis({
        payload: { error: "Request failed with status code 403" },
      }).failureClass,
    ).toBe("credential_or_permission");
  });

  it("derives affected nodes from diagnosis evidence, timeline, and payload fields", () => {
    expect(
      deriveAffectedNodes({
        diagnosis: {
          affectedNodes: ["Map"],
          evidence: [{ kind: "node_error", node: "Call API", path: "x", quote: "err" }],
        },
        payload: { lastNodeExecuted: "Webhook" },
        timeline: [
          {
            name: "Map",
            type: "n8n-nodes-base.set",
            status: "error",
            items_in: 1,
            items_out: 0,
            error_message: "boom",
          },
        ],
      }),
    ).toEqual(["Map", "Call API", "Webhook"]);
  });
});

describe("exact-diff and plan validation", () => {
  it("rejects a diff touching two unrelated nodes", () => {
    const before = workflowFixture();
    const after = workflowFixture();
    (after.nodes[1]!.parameters as Record<string, unknown>).options = { a: 1 };
    (after.nodes[2]!.parameters as Record<string, unknown>).method = "POST";
    const result = validateExactDiff(before, after);
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("multiple_nodes_changed");
    expect(result.changedNodes.sort()).toEqual(["Call API", "Map"]);
  });

  it("accepts a single-node explained diff and rejects added/removed nodes or unexplained leaves", () => {
    const before = workflowFixture();
    const after = workflowFixture();
    (after.nodes[1]!.parameters as Record<string, unknown>).options = { a: 1 };
    const ops = [
      { op: "set_parameter", path: "nodes.Map.parameters.options", value: { a: 1 } },
    ];
    expect(
      validateExactDiff(before, after, { ops, affectedNodes: ["Map"] }).valid,
    ).toBe(true);
    const tampered = workflowFixture();
    (tampered.nodes[1]!.parameters as Record<string, unknown>).options = { a: 1 };
    (tampered.nodes[1]!.parameters as Record<string, unknown>).extra = true;
    const unexplained = validateExactDiff(before, tampered, {
      ops,
      affectedNodes: ["Map"],
    });
    expect(unexplained.valid).toBe(false);
    expect(unexplained.reason).toBe("unexplained_change");
    const added = validateExactDiff(before, {
      ...workflowFixture(),
      nodes: [
        ...workflowFixture().nodes,
        { name: "New", type: "n8n-nodes-base.noOp" },
      ],
    });
    expect(added.valid).toBe(false);
  });

  it("rejects unresolved paths, renames, out-of-scope nodes, and no-op plans", () => {
    const workflow = workflowFixture();
    const affected = ["Map"];
    expect(
      validatePatchPlan({
        workflow,
        ops: [{ op: "set_parameter", path: "nodes.Map.parameters.missing", value: 1 }],
        affectedNodes: affected,
      }),
    ).toMatchObject({ valid: false, reason: "unknown_path" });
    expect(
      validatePatchPlan({
        workflow,
        ops: [{ op: "set_parameter", path: "nodes.Map.name", value: "Renamed" }],
        affectedNodes: affected,
      }),
    ).toMatchObject({ valid: false, reason: "rename_disallowed" });
    expect(
      validatePatchPlan({
        workflow,
        ops: [{ op: "set_retry", nodeId: "Call API", retries: 2, retryOnFail: true }],
        affectedNodes: affected,
      }),
    ).toMatchObject({ valid: false, reason: "out_of_scope" });
    expect(
      validatePatchPlan({
        workflow,
        ops: [
          { op: "set_parameter", path: "nodes.Map.parameters.options", value: {} },
        ],
        affectedNodes: affected,
      }),
    ).toMatchObject({ valid: false, reason: "empty_diff" });
  });

  it("assigns low/medium/high risk labels across value/expression/retry/onError/logic/large diff", () => {
    const workflow = workflowFixture();
    const low = validatePatchPlan({
      workflow,
      ops: [{ op: "set_retry", nodeId: "Call API", retries: 3, retryOnFail: true }],
      affectedNodes: ["Call API"],
    });
    expect(low.valid && low.riskLevel).toBe("low");
    const continueError = validatePatchPlan({
      workflow,
      ops: [{ op: "set_on_error", nodeId: "Call API", mode: "continueRegularOutput" }],
      affectedNodes: ["Call API"],
    });
    expect(continueError.valid && continueError.riskLevel).toBe("low");
    const stop = validatePatchPlan({
      workflow,
      ops: [{ op: "set_on_error", nodeId: "Call API", mode: "stopWorkflow" }],
      affectedNodes: ["Call API"],
    });
    expect(stop.valid && stop.riskLevel).toBe("high");
    const logicWorkflow = {
      nodes: [
        {
          name: "Check",
          type: "n8n-nodes-base.if",
          parameters: { conditions: { value: 1 } },
        },
      ],
    };
    const logic = validatePatchPlan({
      workflow: logicWorkflow,
      ops: [{ op: "set_retry", nodeId: "Check", retries: 2, retryOnFail: true }],
      affectedNodes: ["Check"],
    });
    expect(logic.valid && logic.riskLevel).toBe("medium");
    expect(
      classifyPatchRisk({
        ops: [{ op: "set_parameter", path: "nodes.X.a", value: 1 }],
        workflow,
        diff: { added: [], removed: [], changed: [], changedLineCount: 5 },
      }),
    ).toBe("medium");
    expect(classifyPatchRisk({ refused: true })).toBe("high");
  });
});

describe("deterministic planPatch", () => {
  it("rewrites observable Set field mappings for 422 on the affected node only", () => {
    const workflow = workflowFixture();
    const before = JSON.parse(JSON.stringify(workflow)) as typeof workflow;
    const result = planPatch({
      workflow,
      diagnosis: fieldMappingDiagnosis,
      affectedNodes: ["Map"],
      execution: {
        data: {
          resultData: {
            runData: {
              Map: [{ data: { main: [[{ json: { new_name: "Ada" } }]] } }],
            },
          },
        },
      },
    });
    expect(result.status).toBe("patch_ready");
    if (result.status !== "patch_ready") throw new Error("expected patch_ready");
    expect(result.changedNodes).toEqual(["Map"]);
    expect(result.riskLevel).toBe("low");
    expect(result.ops[0]).toMatchObject({ op: "set_expression" });
    expect(
      (result.patchedWorkflow.nodes as Array<Record<string, unknown>>)[1],
    ).toMatchObject({
      parameters: { values: { string: [{ name: "user", value: "={{ $json.new_name }}" }] } },
    });
    expect(workflow).toEqual(before);
  });

  it("falls back to a low-risk retry op when no observable mapping exists", () => {
    const result = planPatch({
      workflow: workflowFixture(),
      diagnosis: fieldMappingDiagnosis,
      affectedNodes: ["Map"],
    });
    expect(result.status).toBe("patch_ready");
    if (result.status !== "patch_ready") throw new Error("expected patch_ready");
    expect(result.ops).toEqual([
      { op: "set_retry", nodeId: "Map", retries: 3, retryOnFail: true },
    ]);
    expect(result.changedNodes).toEqual(["Map"]);
    expect(["low", "medium"]).toContain(result.riskLevel);
  });

  it("refuses unsafe classes and leaves the workflow unmutated", () => {
    const workflow = workflowFixture();
    const snapshot = JSON.parse(JSON.stringify(workflow)) as typeof workflow;
    expect(
      planPatch({
        workflow,
        diagnosis: fieldMappingDiagnosis,
        affectedNodes: ["Webhook"],
      }),
    ).toMatchObject({ status: "refused", reason: "trigger_node", riskLevel: "high" });
    expect(
      planPatch({
        workflow,
        diagnosis: { failureClass: "credential_or_permission" },
        affectedNodes: ["Map"],
      }),
    ).toMatchObject({ status: "refused", reason: "credentials" });
    expect(
      planPatch({
        workflow,
        diagnosis: fieldMappingDiagnosis,
        affectedNodes: ["Map"],
        ops: [{ op: "set_parameter", path: "connections.Map", value: {} }],
      }),
    ).toMatchObject({ status: "refused", reason: "workflow_rewiring" });
    expect(
      planPatch({
        workflow,
        diagnosis: { failureClass: "workflow_rewiring" },
        affectedNodes: ["Map"],
      }),
    ).toMatchObject({ status: "refused", reason: "workflow_rewiring", riskLevel: "high" });
    expect(
      planPatch({
        workflow: null,
        diagnosis: fieldMappingDiagnosis,
        affectedNodes: ["Webhook"],
      }),
    ).toMatchObject({ status: "refused", reason: "trigger_node", riskLevel: "high" });
    expect(
      planPatch({
        workflow,
        diagnosis: {
          failureClass: "http_401",
          rootCause: "Request failed with status code 401",
        },
        affectedNodes: ["Map"],
      }),
    ).toMatchObject({ status: "refused", reason: "credentials", riskLevel: "high" });
    expect(workflow).toEqual(snapshot);
  });

  it("rejects an unresolved injected path", () => {
    const result = planPatch({
      workflow: workflowFixture(),
      diagnosis: fieldMappingDiagnosis,
      affectedNodes: ["Map"],
      ops: [
        { op: "set_parameter", path: "nodes.Map.parameters.nope", value: 1 },
      ],
    });
    expect(result).toMatchObject({ status: "rejected", reason: "unknown_path" });
    expect(result.diff).toBeNull();
  });
});

describe("patch planning service", () => {
  it("writes one patch row for a 422 field-mapping failure and marks failure patched", async () => {
    const { service, repository, context, artifacts } = serviceHarness();
    const outcome = await service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome.status).toBe("patch_ready");
    if (outcome.status !== "patch_ready") throw new Error("expected patch_ready");
    expect(outcome.failureStatus).toBe("patched");
    expect(["low", "medium"]).toContain(outcome.riskLevel);
    expect(outcome.changedNodes).toEqual(["Map"]);
    expect(repository.patchInputs).toHaveLength(1);
    expect(repository.patches).toHaveLength(1);
    expect(repository.patches[0]).toMatchObject({ status: "patch_ready", riskLevel: outcome.riskLevel });
    expect(context.status).toBe("patched");
    expect(artifacts.reads.every((key) => !key.includes("proposed"))).toBe(true);
  });

  it("refuses webhook trigger nodes with trigger_node and writes no patch row", async () => {
    const diagnosis = { ...fieldMappingDiagnosis, affectedNodes: ["Webhook"] };
    const { service, repository, context } = serviceHarness(
      patchContext({ diagnosis }),
    );
    const outcome = await service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome).toMatchObject({
      status: "refused",
      reason: "trigger_node",
      refusal_reason: "trigger_node",
      riskLevel: "high",
      patch: null,
    });
    if (outcome.status === "refused") expect(outcome.failureStatus).toBe("diagnosed");
    expect(repository.patches).toHaveLength(0);
    expect(repository.refusals).toEqual([
      expect.objectContaining({ reason: "trigger_node" }),
    ]);
    expect(context.status).toBe("diagnosed");
    expect(context.patchRefusalReason).toBe("trigger_node");
  });

  it("refuses credential diagnoses, keeps status without patched/patch_ready, and persists credentials", async () => {
    const diagnosis = {
      ...fieldMappingDiagnosis,
      failureClass: "credential_or_permission",
      rootCause: "HTTP 401 Unauthorized: invalid credential",
    };
    const { service, repository, context } = serviceHarness(
      patchContext({ diagnosis }),
    );
    const outcome = await service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(outcome).toMatchObject({
      status: "refused",
      refusal_reason: "credentials",
      riskLevel: "high",
    });
    expect(outcome.status === "refused" && outcome.failureStatus).toBe("diagnosed");
    expect(repository.patches).toHaveLength(0);
    expect(context.status).not.toBe("patched");
    expect(context.patchRefusalReason).toBe("credentials");
  });

  it("refuses diagnosis-driven rewiring, http 401 wording, and unresolved trigger names with persisted reasons", async () => {
    const rewiring = serviceHarness(
      patchContext({
        diagnosis: {
          ...fieldMappingDiagnosis,
          failureClass: "workflow_rewiring",
          rootCause: "Workflow-wide rewiring required",
        },
      }),
    );
    expect(
      await rewiring.service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID }),
    ).toMatchObject({ status: "refused", refusal_reason: "workflow_rewiring", patch: null });
    expect(rewiring.repository.patches).toHaveLength(0);
    expect(rewiring.repository.refusals).toEqual([
      expect.objectContaining({ reason: "workflow_rewiring" }),
    ]);
    expect(rewiring.context.patchRefusalReason).toBe("workflow_rewiring");

    const unauthorized = serviceHarness(
      patchContext({
        diagnosis: {
          ...fieldMappingDiagnosis,
          failureClass: "http_401",
          rootCause: "Request failed with status code 401",
        },
      }),
    );
    expect(
      await unauthorized.service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID }),
    ).toMatchObject({ status: "refused", refusal_reason: "credentials", patch: null });
    expect(unauthorized.repository.patches).toHaveLength(0);
    expect(unauthorized.context.patchRefusalReason).toBe("credentials");

    const missingWorkflow = serviceHarness(
      patchContext({
        diagnosis: { ...fieldMappingDiagnosis, affectedNodes: ["Webhook"] },
      }),
      false,
    );
    expect(
      await missingWorkflow.service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID }),
    ).toMatchObject({ status: "refused", refusal_reason: "trigger_node", patch: null });
    expect(missingWorkflow.repository.patches).toHaveLength(0);
    expect(missingWorkflow.repository.refusals).toEqual([
      expect.objectContaining({ reason: "trigger_node" }),
    ]);
    expect(missingWorkflow.context.patchRefusalReason).toBe("trigger_node");
  });

  it("rejects unresolved paths with no patch row, refusal, or artifact writes", async () => {
    const { service, repository, artifacts } = serviceHarness();
    const outcome = await service.plan({
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      ops: [{ op: "set_parameter", path: "nodes.Map.parameters.missing", value: 1 }],
    });
    expect(outcome).toMatchObject({ status: "rejected", reason: "unknown_path", patch: null });
    expect(repository.patches).toHaveLength(0);
    expect(repository.patchInputs).toHaveLength(0);
    expect(repository.refusals).toHaveLength(0);
    expect(artifacts.reads).toEqual(["tenant/a/workflow"]);
  });

  it("handles not_found, invalid_status, and idempotent patched repeats", async () => {
    const { service } = serviceHarness();
    expect(
      await service.plan({ tenantId: TENANT_B, failureId: FAILURE_ID }),
    ).toEqual({ status: "not_found" });
    expect(
      await service.plan({ tenantId: TENANT_A, failureId: "not-a-uuid" }),
    ).toEqual({ status: "not_found" });

    const invalid = serviceHarness(patchContext({ status: "diagnosing" }));
    expect(
      await invalid.service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID }),
    ).toMatchObject({ status: "invalid_status", currentStatus: "diagnosing" });

    const first = await service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID });
    const second = await service.plan({ tenantId: TENANT_A, failureId: FAILURE_ID });
    expect(first.status).toBe("patch_ready");
    expect(second.status).toBe("patch_ready");
    if (first.status === "patch_ready" && second.status === "patch_ready") {
      expect(second.alreadyPatched).toBe(true);
      expect(second.patchId).toBe(first.patchId);
    }
  });
});

class MemoryStore implements FailureRepository, PatchPlanRepository {
  readonly failures = new Map<string, FailureDetailData>();
  readonly contexts = new Map<string, PatchPlanFailureContext>();
  readonly patches: StoredPatchRecord[] = [];
  readonly audits: FailureAuditEvent[] = [];
  private readonly artifacts = new MemoryArtifacts();
  private nextPatch = 1;
  private nextAudit = 1;

  constructor() {
    this.artifacts.add("tenant/a/workflow", workflowFixture());
  }

  add(
    context: PatchPlanFailureContext,
    record: FailureDetailData,
  ): void {
    this.contexts.set(context.id, context);
    this.failures.set(record.id, record);
  }

  artifactsReader(): MemoryArtifacts {
    return this.artifacts;
  }

  async list(tenantId: string, _filters: FailureListFilters): Promise<FailureListRow[]> {
    return [...this.failures.values()]
      .filter((record) => record.tenantId === tenantId)
      .map((record) => ({ ...record, latestDiagnosisClass: record.diagnosis?.failureClass ?? null }));
  }

  async findDetail(tenantId: string, failureId: string): Promise<FailureDetailData | null> {
    const record = this.failures.get(failureId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return record;
  }

  async applyStatusTransition(input: StatusTransitionInput): Promise<StatusTransitionResult> {
    const record = this.failures.get(input.failureId);
    if (record === undefined || record.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    record.status = input.nextStatus;
    return { status: "ok", failure: record };
  }

  async findContext(tenantId: string, failureId: string): Promise<PatchPlanFailureContext | null> {
    const context = this.contexts.get(failureId);
    if (context === undefined || context.tenantId !== tenantId) return null;
    return { ...context };
  }

  async recordPatch(input: PatchPlanPersistenceInput): Promise<PatchRecordOutcome> {
    const context = this.contexts.get(input.failureId);
    const record = this.failures.get(input.failureId);
    if (context === undefined || record === undefined || context.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (context.status === "patched") {
      const existing = [...this.patches].reverse().find((p) => p.failureId === input.failureId) ?? null;
      return { status: "already_patched", patch: existing };
    }
    if (context.status !== "diagnosed" && context.status !== "patching") {
      return { status: "invalid_status", currentStatus: context.status };
    }
    const now = "2026-02-02T00:00:00.000Z";
    const patchRow: StoredPatchRecord = {
      id: `77777777-7777-4777-8777-${String(this.nextPatch).padStart(12, "0")}`,
      tenantId: input.tenantId,
      failureId: input.failureId,
      diagnosisId: input.diagnosisId,
      status: "patch_ready",
      riskLevel: input.riskLevel,
      patch: input.patch,
      createdAt: now,
      updatedAt: now,
    };
    this.nextPatch += 1;
    this.patches.push(patchRow);
    context.status = "patched";
    context.existingPatch = patchRow;
    record.status = "patched";
    record.patches.push({
      id: patchRow.id,
      tenantId: input.tenantId,
      failureId: input.failureId,
      diagnosisId: input.diagnosisId,
      status: "patch_ready",
      riskLevel: input.riskLevel,
      patch: input.patch,
      createdAt: now,
      updatedAt: now,
    });
    this.audits.push({
      id: `88888888-8888-4888-8888-${String(this.nextAudit++).padStart(12, "0")}`,
      tenantId: input.tenantId,
      actor: "patch",
      action: "status_transition",
      payload: { failure_id: input.failureId, from: "diagnosed", to: "patched", stage: "patch" },
      createdAt: now,
    });
    return { status: "recorded", patch: patchRow, failureStatus: "patched" };
  }

  async recordRefusal(input: PatchRefusalPersistenceInput): Promise<PatchRefusalOutcome> {
    const context = this.contexts.get(input.failureId);
    const record = this.failures.get(input.failureId);
    if (context === undefined || record === undefined || context.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (context.status !== "diagnosed" && context.status !== "patching") {
      return { status: "invalid_status", currentStatus: context.status };
    }
    context.patchRefusalReason = input.reason;
    record.patchRefusalReason = input.reason;
    this.audits.push({
      id: `88888888-8888-4888-8888-${String(this.nextAudit++).padStart(12, "0")}`,
      tenantId: input.tenantId,
      actor: "patch",
      action: "patch_refused",
      payload: { failure_id: input.failureId, reason: input.reason, stage: "patch" },
      createdAt: "2026-02-02T00:00:00.000Z",
    });
    return { status: "recorded" };
  }
}

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    if (token === TOKEN_B) return { tenantId: TENANT_B, userId: USER_A, role: "owner" };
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
  async authenticateHook(): Promise<HookAuthResult> {
    return { status: "not_found" };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

function failureDetail(
  context: PatchPlanFailureContext,
): FailureDetailData {
  return {
    id: context.id,
    tenantId: context.tenantId,
    instanceId: null,
    workflowId: "wf-1",
    executionId: "exec-1",
    status: context.status,
    artifactKey: null,
    payloadObjectKey: null,
    timeline: context.timeline,
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: context.workflowObjectKey,
    errorMessage: context.errorMessage,
    payload: context.payload,
    captureCompletedAt: null,
    patchRefusalReason: context.patchRefusalReason ?? null,
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    diagnosis: context.diagnosis === null ? null : {
      id: context.diagnosis.id ?? DIAGNOSIS_ID,
      tenantId: context.tenantId,
      failureId: context.id,
      failureClass: context.diagnosis.failureClass ?? null,
      summary: context.diagnosis.rootCause ?? null,
      confidence: context.diagnosis.confidence ?? null,
      createdAt: "2026-02-01T00:00:00.000Z",
      rootCause: context.diagnosis.rootCause ?? null,
      evidence: context.diagnosis.evidence ?? [],
      affectedNodes: context.diagnosis.affectedNodes ?? [],
    },
    patches: [],
    replays: [],
    auditEvents: [],
    traces: [],
  };
}

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-patch-plan-test-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

function routeHarness(context = patchContext()) {
  const store = new MemoryStore();
  const detail = failureDetail(context);
  store.add(context, detail);
  const patchPlanning = createPatchPlanService({
    repository: store,
    artifactReader: store.artifactsReader(),
  });
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    failures: createFailureService({ repository: store }),
    patchPlanning,
  });
  return {
    app,
    store,
    context,
    detail,
    headersA: { cookie: `kintsugi_session=${TOKEN_A}` },
    headersB: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

describe("patch planning routes", () => {
  it("plans a 422 failure over HTTP, persists one patch row, and returns risk/diff detail", async () => {
    const { app, store, headersA } = routeHarness();
    const unauthorized = await app.request(`/api/failures/${FAILURE_ID}/patch`, { method: "POST" });
    expect(unauthorized.status).toBe(401);

    const malformed = await app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);

    const crossTenant = await app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: { cookie: `kintsugi_session=${TOKEN_B}` },
    });
    expect(crossTenant.status).toBe(404);

    const response = await app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: headersA,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_ID,
      status: "patch_ready",
      failure_status: "patched",
      valid: true,
      risk_level: expect.stringMatching(/^(low|medium)$/),
    });
    expect((body.patch as Record<string, unknown>).status).toBe("patch_ready");
    expect((body.patch as Record<string, unknown>).risk_level).toBe(body.risk_level);
    expect(body.validation).toMatchObject({
      valid: true,
      ok: true,
      passed: true,
      status: "valid",
      result: "valid",
    });
    expect(body.validation_result).toEqual(body.validation);
    expect((body.patch as Record<string, unknown>).validation).toEqual(body.validation);
    expect((body.patch as Record<string, unknown>).validation_result).toEqual(body.validation);
    expect((body.result as Record<string, unknown>).validation).toEqual(body.validation);
    expect(body.patches).toEqual([
      expect.objectContaining({
        status: "patch_ready",
        validation: body.validation,
        validation_result: body.validation,
      }),
    ]);
    const changed = (body.diff as { changed: Array<Record<string, unknown>> }).changed;
    expect(changed.map((entry) => entry.name)).toEqual(["Map", "Map", "Map"]);
    expect(changed.every((entry) => String(entry.leafPath).startsWith("nodes.Map."))).toBe(true);
    expect(store.patches).toHaveLength(1);

    const detail = await app.request(`/api/failures/${FAILURE_ID}`, { headers: headersA });
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody).toMatchObject({ status: "patched" });
    expect(detailBody.patches).toEqual([
      expect.objectContaining({
        status: "patch_ready",
        risk_level: body.risk_level,
        validation: expect.objectContaining({ valid: true, status: "valid" }),
        validation_result: expect.objectContaining({ valid: true, status: "valid" }),
      }),
    ]);
  });

  it("supports the planner route aliases and body ops validation", async () => {
    for (const path of ["patch-plan", "plan-patch", "patches"]) {
      const { app, headersA } = routeHarness();
      const response = await app.request(`/api/failures/${FAILURE_ID}/${path}`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          ops: [{ op: "set_retry", nodeId: "Map", retries: 2, retryOnFail: true }],
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        status: "patch_ready",
        failure_status: "patched",
        risk_level: "low",
      });
    }
    const { app, headersA } = routeHarness();
    const rejected = await app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({
        ops: [{ op: "set_parameter", path: "nodes.Map.parameters.missing", value: 1 }],
      }),
    });
    expect(rejected.status).toBe(200);
    const body = (await rejected.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: "rejected",
      failure_status: "diagnosed",
      valid: false,
      reason: "unknown_path",
      patch: null,
      patches: [],
    });
    expect((body.result as Record<string, unknown>).valid).toBe(false);
    expect(body.validation).toMatchObject({
      valid: false,
      status: "invalid",
      reason: "unknown_path",
    });
    expect(body.validation_result).toEqual(body.validation);
    expect(
      (body.validation as Record<string, unknown>).failed_checks,
    ).toEqual(["path_resolution"]);
  });

  it("refuses a webhook-trigger failure with trigger_node and keeps failure status unchanged", async () => {
    const context = patchContext({
      diagnosis: { ...fieldMappingDiagnosis, affectedNodes: ["Webhook"] },
    });
    const { app, store, headersA } = routeHarness(context);
    const response = await app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: headersA,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      status: "refused",
      failure_status: "diagnosed",
      reason: "trigger_node",
      refusal_reason: "trigger_node",
      risk_level: "high",
      patch: null,
      patches: [],
      validation: expect.objectContaining({
        valid: false,
        status: "invalid",
        reason: "trigger_node",
      }),
    });
    expect(body.validation_result).toEqual(body.validation);
    expect(store.patches).toHaveLength(0);
    expect(store.audits).toEqual([
      expect.objectContaining({ action: "patch_refused" }),
    ]);
    const detail = await app.request(`/api/failures/${FAILURE_ID}`, { headers: headersA });
    expect(await detail.json()).toMatchObject({
      status: "diagnosed",
      patch_refusal_reason: "trigger_node",
      refusal_reason: "trigger_node",
      patches: [],
    });
  });

  it("refuses credential diagnoses and returns 409 for non-plannable status", async () => {
    const credential = routeHarness(
      patchContext({
        diagnosis: {
          ...fieldMappingDiagnosis,
          failureClass: "credential_or_permission",
          rootCause: "HTTP 401 Unauthorized: credential rejected",
        },
      }),
    );
    const refused = await credential.app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: credential.headersA,
    });
    expect(refused.status).toBe(200);
    expect(await refused.json()).toMatchObject({
      status: "refused",
      failure_status: "diagnosed",
      refusal_reason: "credentials",
      risk_level: "high",
    });
    expect(credential.store.patches).toHaveLength(0);
    expect(credential.store.audits).toEqual([
      expect.objectContaining({ action: "patch_refused" }),
    ]);

    const invalid = routeHarness(patchContext({ status: "diagnosing" }));
    const conflict = await invalid.app.request(`/api/failures/${FAILURE_ID}/patch`, {
      method: "POST",
      headers: invalid.headersA,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: "invalid_transition",
      from: "diagnosing",
      to: "patched",
    });
  });

  it("refuses diagnosis-driven rewiring, http 401 wording, and missing-workflow triggers over HTTP", async () => {
    const cases = [
      {
        context: patchContext({
          diagnosis: {
            ...fieldMappingDiagnosis,
            failureClass: "workflow_rewiring",
            rootCause: "Workflow-wide rewiring required",
          },
        }),
        reason: "workflow_rewiring",
      },
      {
        context: patchContext({
          diagnosis: {
            ...fieldMappingDiagnosis,
            failureClass: "http_401",
            rootCause: "Request failed with status code 401",
          },
        }),
        reason: "credentials",
      },
      {
        context: patchContext({
          workflowObjectKey: null,
          diagnosis: { ...fieldMappingDiagnosis, affectedNodes: ["Webhook"] },
        }),
        reason: "trigger_node",
      },
    ];
    for (const { context, reason } of cases) {
      const harness = routeHarness(context);
      const response = await harness.app.request(`/api/failures/${FAILURE_ID}/patch`, {
        method: "POST",
        headers: harness.headersA,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        status: "refused",
        failure_status: "diagnosed",
        refusal_reason: reason,
        risk_level: "high",
        patch: null,
        patches: [],
      });
      expect(harness.store.patches).toHaveLength(0);
      expect(harness.store.audits).toEqual([
        expect.objectContaining({ action: "patch_refused" }),
      ]);
      expect(harness.context.patchRefusalReason).toBe(reason);
    }
  });
});

describe("capture handler patch continuation", () => {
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

  it("runs patch planning after already-captured and already-diagnosed retries", async () => {
    const calls: string[] = [];
    const capture: CaptureService = {
      async capture() {
        calls.push("capture");
        return { status: "already_captured" };
      },
    };
    const diagnosis: DiagnosisService = {
      async diagnose() {
        calls.push("diagnose");
        return { status: "already_diagnosed", failureId: FAILURE_ID };
      },
    };
    const patchPlanning: PatchPlanService = {
      async plan() {
        calls.push("patch");
        return { status: "not_found" };
      },
    };
    const handler = createCaptureJobHandler(capture, diagnosis, patchPlanning);
    await handler([job()]);
    expect(calls).toEqual(["capture", "diagnose", "patch"]);
  });

  it("runs patch planning only after a conclusive diagnosis following capture", async () => {
    const calls: string[] = [];
    let diagnosisStatus: "diagnosed" | "inconclusive" = "diagnosed";
    const capture: CaptureService = {
      async capture(input) {
        calls.push(`capture:${input.failureId}`);
        return { status: "captured" };
      },
    };
    const diagnosis: DiagnosisService = {
      async diagnose(input) {
        calls.push(`diagnose:${input.failureId}`);
        return {
          status: diagnosisStatus,
          failureId: input.failureId,
          diagnosisId: "d",
          result: {} as never,
        };
      },
    };
    const patchPlanning: PatchPlanService = {
      async plan(input) {
        calls.push(`patch:${input.failureId}`);
        return { status: "not_found" };
      },
    };
    const handler = createCaptureJobHandler(capture, diagnosis, patchPlanning);
    await handler([job()]);
    expect(calls).toEqual([`capture:${FAILURE_ID}`, `diagnose:${FAILURE_ID}`, `patch:${FAILURE_ID}`]);

    calls.length = 0;
    diagnosisStatus = "inconclusive";
    await handler([job()]);
    expect(calls).toEqual([`capture:${FAILURE_ID}`, `diagnose:${FAILURE_ID}`]);
  });
});
