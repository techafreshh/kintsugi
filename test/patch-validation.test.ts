import { describe, expect, it } from "vitest";
import { serializeApprovalContext } from "../apps/server/src/api/approval-view.js";
import { serializeDemoFailureDetail } from "../apps/server/src/api/demo-view.js";
import { serializePatch } from "../apps/server/src/api/failure-view.js";
import type { ApprovalPatchContext } from "../apps/server/src/approvals/index.js";
import { PATCHED_FAILURE } from "../apps/server/src/demo/fixtures/patched-failure.js";
import { VERIFIED_FAILURE } from "../apps/server/src/demo/fixtures/verified-failure.js";
import type {
  FailureDetailEntry,
  FailurePatch,
} from "../apps/server/src/failures/index.js";
import {
  PATCH_VALIDATION_CHECKS,
  buildPatchValidationFailure,
  buildPatchValidationResult,
  normalizePatchValidationResult,
  resolvePatchValidationResult,
} from "../apps/server/src/pipeline/patch-validation-result.js";

const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";

const readyPlan = {
  ops: [{ op: "set_retry", nodeId: "Fetch Invoices", retries: 3, retryOnFail: true }],
  affectedNodes: ["Fetch Invoices"],
  changedNodes: ["Fetch Invoices"],
  changedLineCount: 2,
  riskLevel: "low" as const,
};

function patchRecord(patch: unknown, overrides: Partial<FailurePatch> = {}): FailurePatch {
  return {
    id: PATCH_ID,
    tenantId: TENANT_ID,
    failureId: FAILURE_ID,
    diagnosisId: null,
    status: "patch_ready",
    riskLevel: "low",
    patch,
    createdAt: "2026-03-10T09:18:00.000Z",
    updatedAt: "2026-03-10T09:18:00.000Z",
    ...overrides,
  };
}

function approvalContext(patch: unknown): ApprovalPatchContext {
  return {
    id: PATCH_ID,
    tenantId: TENANT_ID,
    failureId: FAILURE_ID,
    instanceId: null,
    workflowId: "wf-1",
    status: "patch_ready",
    failureStatus: "patched",
    patch,
    riskLevel: "low",
    failurePayload: {},
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    approvalId: null,
    approvalStatus: null,
    decidedBy: null,
    decidedAt: null,
    diagnosis: null,
    latestReplay: null,
    snapshotArtifactKey: null,
    snapshotVersionId: null,
    publishedVersionId: null,
    publishedAt: null,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    createdAt: "2026-03-10T09:18:00.000Z",
    updatedAt: "2026-03-10T09:18:00.000Z",
  };
}

describe("patch validation record builder", () => {
  it("builds a valid canonical record with four passed checks and metadata", () => {
    const record = buildPatchValidationResult(readyPlan, {
      validatedAt: "2026-03-10T09:18:00.000Z",
    });
    expect(record).toMatchObject({
      valid: true,
      ok: true,
      passed: true,
      status: "valid",
      result: "valid",
      reason: null,
      error: null,
      errors: [],
      risk_level: "low",
      changed_nodes: ["Fetch Invoices"],
      changed_line_count: 2,
      op_count: 1,
      validated_at: "2026-03-10T09:18:00.000Z",
    });
    expect(record.checks.map((check) => check.name)).toEqual([...PATCH_VALIDATION_CHECKS]);
    expect(record.checks.every((check) => check.passed && check.ok)).toBe(true);
    expect(record.passed_checks).toEqual([...PATCH_VALIDATION_CHECKS]);
    expect(record.failed_checks).toEqual([]);
  });

  it("builds invalid records and maps reasons onto the failed check", () => {
    const pathFailure = buildPatchValidationFailure({
      reason: "unknown_path",
      error: "unknown path: nodes.Map.parameters.missing",
      opCount: 1,
    });
    expect(pathFailure).toMatchObject({
      valid: false,
      ok: false,
      passed: false,
      status: "invalid",
      result: "invalid",
      reason: "unknown_path",
      error: "unknown path: nodes.Map.parameters.missing",
    });
    expect(pathFailure.failed_checks).toEqual(["path_resolution"]);
    expect(pathFailure.errors).toContain("unknown path: nodes.Map.parameters.missing");
    expect(pathFailure.checks.find((c) => c.name === "allowlisted_ops")?.passed).toBe(true);

    expect(
      buildPatchValidationFailure({ reason: "out_of_scope" }).failed_checks,
    ).toEqual(["affected_node_scope"]);
    expect(
      buildPatchValidationFailure({ reason: "credentials", riskLevel: "high" }).failed_checks,
    ).toEqual(["allowlisted_ops"]);
    expect(
      buildPatchValidationFailure({ reason: "out_of_scope_diff" }).failed_checks,
    ).toEqual(["exact_diff"]);
  });
});

describe("patch validation normalizer", () => {
  it("normalizes boolean, string, and alias object shapes", () => {
    expect(normalizePatchValidationResult(true)).toMatchObject({
      valid: true,
      status: "valid",
    });
    expect(normalizePatchValidationResult("refused")).toMatchObject({
      valid: false,
      status: "invalid",
      checks: expect.arrayContaining([
        expect.objectContaining({ name: "allowlisted_ops", passed: false }),
      ]),
    });
    expect(normalizePatchValidationResult("invalid").valid).toBe(false);
    expect(normalizePatchValidationResult("passed").valid).toBe(true);
    expect(normalizePatchValidationResult("corrupt").valid).toBe(false);

    const aliased = normalizePatchValidationResult({
      ok: false,
      status: "refused",
      reason: "credentials",
      errors: ["missing credential scope"],
    });
    expect(aliased).toMatchObject({
      valid: false,
      status: "invalid",
      reason: "credentials",
      errors: ["missing credential scope"],
    });
    expect(aliased.checks).toHaveLength(4);
    expect(aliased.failed_checks).toHaveLength(4);
  });

  it("infers validity from provided checks and fills missing standard checks", () => {
    const inferred = normalizePatchValidationResult({
      checks: [
        { name: "allowlisted_ops", passed: true },
        { name: "exact_diff", passed: false, detail: "node set changed" },
      ],
      risk_level: "HIGH",
      changed_nodes: ["Map"],
      changed_line_count: 3,
      op_count: 1,
    });
    expect(inferred.valid).toBe(false);
    expect(inferred.risk_level).toBe("high");
    expect(inferred.changed_nodes).toEqual(["Map"]);
    expect(inferred.checks).toHaveLength(4);
    expect(inferred.failed_checks).toEqual([
      "exact_diff",
      "affected_node_scope",
      "path_resolution",
    ]);

    const mapChecks = normalizePatchValidationResult({
      checks: { allowlisted_ops: true, exact_diff: false },
    });
    expect(mapChecks.valid).toBe(false);
    expect(mapChecks.checks.find((c) => c.name === "allowlisted_ops")?.passed).toBe(true);
    expect(mapChecks.checks.find((c) => c.name === "exact_diff")?.passed).toBe(false);
  });
});

describe("patch validation resolver", () => {
  it("prefers an explicit stored validation_result or validation alias", () => {
    const stored = normalizePatchValidationResult("valid");
    expect(resolvePatchValidationResult({ validation_result: stored })).toEqual(stored);
    expect(resolvePatchValidationResult({ validation: false })).toMatchObject({
      valid: false,
      status: "invalid",
    });
    expect(
      resolvePatchValidationResult({
        validation_result: { status: "rejected", reason: "empty_patch" },
      }),
    ).toMatchObject({ valid: false, reason: "empty_patch" });
  });

  it("derives a valid record with four checks for legacy rich patch metadata", () => {
    const legacy = resolvePatchValidationResult({
      ops: [{ op: "set_retry" }, { op: "set_parameter" }],
      diff: { added: [], removed: [], changed: [{ name: "Map" }, { name: "Map" }] },
      changed_nodes: ["Map"],
      affected_nodes: ["Map"],
      risk_level: "medium",
    });
    expect(legacy).toMatchObject({
      valid: true,
      status: "valid",
      risk_level: "medium",
      changed_nodes: ["Map"],
      changed_line_count: 2,
      op_count: 2,
    });
    expect(legacy.checks.every((check) => check.passed)).toBe(true);
    expect(legacy.passed_checks).toEqual([...PATCH_VALIDATION_CHECKS]);
  });
});

describe("patch validation serializers", () => {
  it("exposes validation and validation_result on serialized patches", () => {
    const record = buildPatchValidationResult(readyPlan, {
      validatedAt: "2026-03-10T09:18:00.000Z",
    });
    const serialized = serializePatch(
      patchRecord({
        ops: readyPlan.ops,
        diff: { added: [], removed: [], changed: [] },
        risk_level: "low",
        validation_result: record,
      }),
    );
    expect(serialized.validation).toEqual(record);
    expect(serialized.validation_result).toEqual(record);
    expect(serialized.validation).toBe(serialized.validation_result);

    const legacy = serializePatch(
      patchRecord({
        ops: readyPlan.ops,
        diff: { added: [], removed: [], changed: [] },
        risk_level: "low",
        changed_nodes: ["Fetch Invoices"],
      }),
    );
    expect(legacy.validation).toMatchObject({
      valid: true,
      status: "valid",
      risk_level: "low",
      op_count: 1,
    });
    expect(legacy.validation_result).toEqual(legacy.validation);
  });

  it("exposes top-level validation on approval/patch context and nested patch", () => {
    const view = serializeApprovalContext(
      approvalContext({
        ops: readyPlan.ops,
        diff: { added: [], removed: [], changed: [] },
        changed_nodes: ["Fetch Invoices"],
        risk_level: "low",
      }),
    );
    expect(view.valid).toBe(true);
    expect(view.validation).toMatchObject({ valid: true, status: "valid" });
    expect(view.validation_result).toEqual(view.validation);
    expect((view.patch as Record<string, unknown>).validation).toEqual(view.validation);
    expect((view.patch as Record<string, unknown>).validation_result).toEqual(
      view.validation,
    );
  });

  it("ships explicit validation_result on demo fixtures and demo detail patches", () => {
    expect(VERIFIED_FAILURE.patch?.patch.validation_result).toMatchObject({
      valid: true,
      status: "valid",
      risk_level: "low",
    });
    expect(PATCHED_FAILURE.patch?.patch.validation_result).toMatchObject({
      valid: true,
      status: "valid",
      changed_line_count: 1,
    });

    const fixturePatch = VERIFIED_FAILURE.patch;
    if (fixturePatch === null) throw new Error("fixture patch missing");
    const entry: FailureDetailEntry = {
      failure: {
        id: VERIFIED_FAILURE.id,
        tenantId: TENANT_ID,
        instanceId: VERIFIED_FAILURE.instanceId,
        workflowId: VERIFIED_FAILURE.workflowId,
        executionId: VERIFIED_FAILURE.executionId,
        status: VERIFIED_FAILURE.status,
        artifactKey: null,
        payloadObjectKey: null,
        timeline: VERIFIED_FAILURE.timeline,
        timelineObjectKey: null,
        executionObjectKey: null,
        workflowObjectKey: null,
        errorMessage: VERIFIED_FAILURE.errorMessage,
        payload: VERIFIED_FAILURE.payload,
        captureCompletedAt: VERIFIED_FAILURE.captureCompletedAt,
        createdAt: VERIFIED_FAILURE.createdAt,
        updatedAt: VERIFIED_FAILURE.updatedAt,
      },
      fingerprint: "fp-1",
      diagnosis: null,
      patches: [
        {
          id: fixturePatch.id,
          tenantId: TENANT_ID,
          failureId: VERIFIED_FAILURE.id,
          diagnosisId: null,
          status: fixturePatch.status,
          riskLevel: fixturePatch.riskLevel,
          patch: fixturePatch.patch,
          createdAt: fixturePatch.createdAt,
          updatedAt: fixturePatch.updatedAt,
        },
      ],
      replays: [],
      auditEvents: [],
      traces: [],
    };
    const view = serializeDemoFailureDetail(entry);
    const patches = view.patches as Array<Record<string, unknown>>;
    expect(patches[0]?.validation).toMatchObject({
      valid: true,
      status: "valid",
    });
    expect(patches[0]?.validation_result).toEqual(patches[0]?.validation);
  });
});
