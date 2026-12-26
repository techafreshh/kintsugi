/**
 * Patch planning persistence-facing use case (issue #96): loads tenant
 * failure/workflow/diagnosis artifacts through ports, runs `planPatch`, and
 * writes one patch row on success or refusal metadata without a patch row.
 * Framework-, SQL-, and HTTP-free so routes and the worker compose it.
 */
import type { WorkflowDiff } from "@kintsugi/core";
import {
  planPatch,
  type PatchReadyPlan,
  type PatchRejectedPlan,
  type PatchRefusedPlan,
  type PlanPatchInput,
} from "./patch-evaluate.js";
import type { PatchDiagnosisView } from "./patch-generate.js";
import { buildPatchValidationResult } from "./patch-validation-result.js";
import {
  deriveAffectedNodes,
  isRecord,
  stringArray,
  synthesizeDiagnosis,
  type PatchRefusalReason,
  type PatchRiskLevel,
} from "./patch-rules.js";
import type { TimelineNode } from "./timeline.js";

function extractWorkflowFromPayload(payload: unknown): unknown {
  if (!isRecord(payload)) return null;
  const direct = payload.workflow;
  if (isRecord(direct)) return direct;
  if (isRecord(payload.payload) && isRecord(payload.payload.workflow)) {
    return payload.payload.workflow;
  }
  return null;
}

export interface StoredPatchRecord {
  id: string;
  tenantId: string;
  failureId: string | null;
  diagnosisId: string | null;
  status: string;
  riskLevel: string | null;
  patch: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface PatchPlanFailureContext {
  id: string;
  tenantId: string;
  status: string;
  payload: unknown;
  errorMessage: string | null;
  timeline: TimelineNode[] | null;
  payloadObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
  diagnosis: PatchDiagnosisView | null;
  existingPatch?: StoredPatchRecord | null;
  patchRefusalReason?: string | null;
}

export interface PatchPlanPersistenceInput {
  tenantId: string;
  failureId: string;
  diagnosisId: string | null;
  riskLevel: PatchRiskLevel;
  patch: Record<string, unknown>;
}

export interface PatchRefusalPersistenceInput {
  tenantId: string;
  failureId: string;
  diagnosisId: string | null;
  reason: PatchRefusalReason;
  riskLevel: "high";
  details: Record<string, unknown>;
}

export type PatchRecordOutcome =
  | { status: "recorded"; patch: StoredPatchRecord; failureStatus: "patched" }
  | { status: "already_patched"; patch: StoredPatchRecord | null }
  | { status: "not_found" }
  | { status: "invalid_status"; currentStatus: string };

export type PatchRefusalOutcome =
  | { status: "recorded" }
  | { status: "unchanged" }
  | { status: "not_found" }
  | { status: "invalid_status"; currentStatus: string };

export interface PatchPlanRepository {
  findContext(
    tenantId: string,
    failureId: string,
  ): Promise<PatchPlanFailureContext | null>;
  recordPatch(input: PatchPlanPersistenceInput): Promise<PatchRecordOutcome>;
  recordRefusal?(
    input: PatchRefusalPersistenceInput,
  ): Promise<PatchRefusalOutcome>;
}

export interface PatchPlanArtifactReader {
  read(key: string): Promise<unknown | null> | unknown | null;
}

export interface PatchPlanServiceInput {
  tenantId: string;
  failureId: string;
  ops?: unknown;
  plan?: unknown;
}

export type PatchPlanServiceOutcome =
  | {
      status: "patch_ready";
      failureId: string;
      failureStatus: string;
      alreadyPatched: boolean;
      riskLevel: PatchRiskLevel;
      risk_level: PatchRiskLevel;
      reason: null;
      refusalReason: null;
      refusal_reason: null;
      error: null;
      patch: StoredPatchRecord;
      patchId: string;
      ops: unknown[];
      diff: WorkflowDiff | null;
      changedNodes: string[];
      changed_nodes: string[];
      affectedNodes: string[];
      result: PatchReadyPlan | null;
    }
  | {
      status: "refused";
      failureId: string;
      failureStatus: string;
      riskLevel: "high";
      risk_level: "high";
      reason: PatchRefusalReason;
      refusalReason: PatchRefusalReason;
      refusal_reason: PatchRefusalReason;
      error: null;
      patch: null;
      ops: unknown[];
      diff: null;
      changedNodes: string[];
      changed_nodes: string[];
      affectedNodes: string[];
      result: PatchRefusedPlan;
    }
  | {
      status: "rejected";
      failureId: string;
      failureStatus: string;
      riskLevel: null;
      risk_level: null;
      reason: string;
      refusalReason: null;
      refusal_reason: null;
      error: string;
      patch: null;
      ops: unknown[];
      diff: WorkflowDiff | null;
      changedNodes: string[];
      changed_nodes: string[];
      affectedNodes: string[];
      result: PatchRejectedPlan;
    }
  | { status: "not_found" }
  | { status: "invalid_status"; failureId: string; currentStatus: string };

export interface PatchPlanService {
  plan(input: PatchPlanServiceInput): Promise<PatchPlanServiceOutcome>;
}

export interface PatchPlanServiceOptions {
  repository: PatchPlanRepository;
  artifactReader?: PatchPlanArtifactReader;
  artifacts?: PatchPlanArtifactReader;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalStatus(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function embeddedWorkflow(execution: unknown): unknown {
  if (!isRecord(execution)) return null;
  if (isRecord(execution.workflowData)) return execution.workflowData;
  if (isRecord(execution.workflow)) return execution.workflow;
  return null;
}

interface LoadedPatchArtifacts {
  payloadDocument: unknown;
  execution: unknown;
  workflow: unknown;
  timeline: TimelineNode[] | null;
}

async function loadPatchArtifacts(
  failure: PatchPlanFailureContext,
  readArtifact: (key: string | null) => Promise<unknown | null>,
): Promise<LoadedPatchArtifacts> {
  const payloadDocument = await readArtifact(failure.payloadObjectKey);
  let execution = await readArtifact(failure.executionObjectKey);
  if (execution === null && isRecord(payloadDocument)) {
    execution = payloadDocument.execution ?? null;
  }
  let workflow = await readArtifact(failure.workflowObjectKey);
  if (workflow === null && isRecord(payloadDocument)) {
    workflow = payloadDocument.workflow ?? null;
  }
  if (workflow === null) workflow = embeddedWorkflow(execution);
  if (workflow === null) workflow = extractWorkflowFromPayload(failure.payload);
  if (workflow === null && isRecord(payloadDocument) && isRecord(payloadDocument.nodes)) {
    workflow = payloadDocument;
  }
  let timeline: TimelineNode[] | null = Array.isArray(failure.timeline)
    ? failure.timeline
    : null;
  if (timeline === null && isRecord(payloadDocument) && Array.isArray(payloadDocument.timeline)) {
    timeline = payloadDocument.timeline as TimelineNode[];
  }
  return { payloadDocument, execution, workflow, timeline };
}

function richPatchJson(
  plan: PatchReadyPlan,
  diagnosisId: string | null,
): Record<string, unknown> {
  return {
    ops: plan.ops,
    applied_ops: plan.appliedOps,
    appliedOps: plan.appliedOps,
    diff: plan.diff,
    changed_nodes: plan.changedNodes,
    changedNodes: plan.changedNodes,
    affected_nodes: plan.affectedNodes,
    affectedNodes: plan.affectedNodes,
    changed_line_count: plan.changedLineCount,
    patched_workflow: plan.patchedWorkflow,
    patchedWorkflow: plan.patchedWorkflow,
    risk: plan.riskLevel,
    risk_level: plan.riskLevel,
    validation_result: buildPatchValidationResult(plan, {
      validatedAt: new Date().toISOString(),
    }),
    diagnosis_id: diagnosisId,
    generated: plan.generated,
  };
}

function readyOutcomeFromStored(
  failureId: string,
  failureStatus: string,
  record: StoredPatchRecord,
  plan: PatchReadyPlan | null,
  alreadyPatched: boolean,
): PatchPlanServiceOutcome {
  const rich = isRecord(record.patch) ? record.patch : {};
  const ops = Array.isArray(rich.ops) ? rich.ops : (plan?.ops ?? []);
  const diff = isRecord(rich.diff) ? (rich.diff as unknown as WorkflowDiff) : (plan?.diff ?? null);
  const changedNodes = Array.isArray(rich.changed_nodes)
    ? stringArray(rich.changed_nodes)
    : (plan?.changedNodes ?? []);
  const affectedNodes = Array.isArray(rich.affected_nodes)
    ? stringArray(rich.affected_nodes)
    : (plan?.affectedNodes ?? []);
  const riskLevel = (record.riskLevel ?? "low") as PatchRiskLevel;
  return {
    status: "patch_ready",
    failureId,
    failureStatus,
    alreadyPatched,
    riskLevel,
    risk_level: riskLevel,
    reason: null,
    refusalReason: null,
    refusal_reason: null,
    error: null,
    patch: record,
    patchId: record.id,
    ops,
    diff,
    changedNodes,
    changed_nodes: changedNodes,
    affectedNodes,
    result: plan,
  };
}

/**
 * Composes patch planning over injected persistence/artifact ports. Never
 * throws to the route; refusals update failure refusal metadata without a patch,
 * rejections write nothing, and successful plans write one patch row.
 */
export function createPatchPlanService(
  options: PatchPlanServiceOptions,
): PatchPlanService {
  const { repository } = options;
  const reader = options.artifactReader ?? options.artifacts ?? { read: () => null };

  async function readArtifact(key: string | null): Promise<unknown | null> {
    if (key === null || key.trim() === "") return null;
    try {
      const value = await Promise.resolve(reader.read(key));
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  }

  return {
    async plan(input: PatchPlanServiceInput): Promise<PatchPlanServiceOutcome> {
      if (!UUID_PATTERN.test(input.failureId)) return { status: "not_found" };
      const failure = await repository.findContext(
        input.tenantId,
        input.failureId,
      );
      if (failure === null) return { status: "not_found" };
      const rawStatus = failure.status;
      const failureStatus = canonicalStatus(rawStatus);
      if (failureStatus === "patched") {
        if (failure.existingPatch !== undefined && failure.existingPatch !== null) {
          return readyOutcomeFromStored(
            input.failureId,
            "patched",
            failure.existingPatch,
            null,
            true,
          );
        }
        const recorded = await repository.recordPatch({
          tenantId: input.tenantId,
          failureId: input.failureId,
          diagnosisId: failure.diagnosis?.id ?? null,
          riskLevel: "low",
          patch: {},
        });
        if (recorded.status === "already_patched" && recorded.patch !== null) {
          return readyOutcomeFromStored(
            input.failureId,
            "patched",
            recorded.patch,
            null,
            true,
          );
        }
        return {
          status: "invalid_status",
          failureId: input.failureId,
          currentStatus: rawStatus,
        };
      }
      if (failureStatus !== "diagnosed" && failureStatus !== "patching") {
        return {
          status: "invalid_status",
          failureId: input.failureId,
          currentStatus: rawStatus,
        };
      }
      const artifacts = await loadPatchArtifacts(failure, readArtifact);
      const diagnosis = synthesizeDiagnosis({
        diagnosis: failure.diagnosis,
        payload: failure.payload,
        errorMessage: failure.errorMessage,
      });
      const derivedAffected = deriveAffectedNodes({
        diagnosis,
        failure: failure.payload,
        payload: failure.payload,
        timeline: artifacts.timeline,
      });
      const planInput: PlanPatchInput = {
        workflow: artifacts.workflow,
        affectedNodes: derivedAffected,
        diagnosis,
        payload: failure.payload,
        execution: artifacts.execution,
        timeline: artifacts.timeline,
        failure: failure.payload,
      };
      if (input.ops !== undefined) planInput.ops = input.ops;
      if (input.plan !== undefined) planInput.plan = input.plan;
      const plan = planPatch(planInput);
      const diagnosisId = diagnosis.id ?? null;

      if (plan.status === "refused") {
        if (repository.recordRefusal !== undefined) {
          await repository.recordRefusal({
            tenantId: input.tenantId,
            failureId: input.failureId,
            diagnosisId,
            reason: plan.reason,
            riskLevel: "high",
            details: {
              stage: "patch",
              ops: plan.ops,
              affected_nodes: plan.affectedNodes,
            },
          });
        }
        return {
          status: "refused",
          failureId: input.failureId,
          failureStatus,
          riskLevel: "high",
          risk_level: "high",
          reason: plan.reason,
          refusalReason: plan.reason,
          refusal_reason: plan.reason,
          error: null,
          patch: null,
          ops: plan.ops,
          diff: null,
          changedNodes: [],
          changed_nodes: [],
          affectedNodes: plan.affectedNodes,
          result: plan,
        };
      }
      if (plan.status === "rejected") {
        return {
          status: "rejected",
          failureId: input.failureId,
          failureStatus,
          riskLevel: null,
          risk_level: null,
          reason: plan.reason,
          refusalReason: null,
          refusal_reason: null,
          error: plan.error,
          patch: null,
          ops: plan.ops,
          diff: plan.diff,
          changedNodes: plan.changedNodes,
          changed_nodes: plan.changedNodes,
          affectedNodes: plan.affectedNodes,
          result: plan,
        };
      }
      const recorded = await repository.recordPatch({
        tenantId: input.tenantId,
        failureId: input.failureId,
        diagnosisId,
        riskLevel: plan.riskLevel,
        patch: richPatchJson(plan, diagnosisId),
      });
      if (recorded.status === "not_found") return { status: "not_found" };
      if (recorded.status === "invalid_status") {
        return {
          status: "invalid_status",
          failureId: input.failureId,
          currentStatus: recorded.currentStatus,
        };
      }
      if (recorded.status === "already_patched") {
        if (recorded.patch === null) {
          return {
            status: "invalid_status",
            failureId: input.failureId,
            currentStatus: "patched",
          };
        }
        return readyOutcomeFromStored(
          input.failureId,
          "patched",
          recorded.patch,
          null,
          true,
        );
      }
      return {
        status: "patch_ready",
        failureId: input.failureId,
        failureStatus: "patched",
        alreadyPatched: false,
        riskLevel: plan.riskLevel,
        risk_level: plan.riskLevel,
        reason: null,
        refusalReason: null,
        refusal_reason: null,
        error: null,
        patch: recorded.patch,
        patchId: recorded.patch.id,
        ops: plan.ops,
        diff: plan.diff,
        changedNodes: plan.changedNodes,
        changed_nodes: plan.changedNodes,
        affectedNodes: plan.affectedNodes,
        result: plan,
      };
    },
  };
}

/** Alias matching planner prose for the composed planning service. */
export const createPatchPlanningService = createPatchPlanService;

