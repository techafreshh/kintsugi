/**
 * Failure HTTP serialization (issue #93/#413): snake_case failure list/detail
 * payloads, diagnosis/patch/trace views, and recurrence link/rollback proposal
 * aliases. Routes import these helpers; no SQL or domain rules live here.
 */
import type {
  FailureAuditEvent,
  FailureDetailEntry,
  FailureDiagnosis,
  FailureListEntry,
  FailurePatch,
  FailureRecord,
  LlmTrace,
  RollbackProposal,
} from "../failures/index.js";
import { resolvePatchValidationResult } from "../pipeline/patch-validation-result.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { serializeReplay } from "./replay-view.js";

export interface FailureRecurrenceView {
  prior_failure_id: string | null;
  linked_failure_id: string | null;
  recurrence_of: string | null;
  previous_failure_id: string | null;
  original_failure_id: string | null;
  first_failure_id: string | null;
  root_failure_id: string | null;
  linked_failure_ids: string[];
  fingerprint: string | null;
  prior_failure: FailurePriorSummaryView | null;
  rollback_proposal: RollbackProposal | null;
  rollback_proposed: boolean;
  rollback_proposed_at: string | null;
  rollback_patch_id: string | null;
  rollback_target_patch_id: string | null;
}

export interface FailurePriorSummaryView {
  id: string;
  status: string | null;
  patch_id: string | null;
  patch_status: string | null;
  fingerprint: string | null;
}

export interface FailureView {
  id: string;
  tenant_id: string;
  instance_id: string | null;
  instance_label: string | null;
  workflow_id: string | null;
  execution_id: string | null;
  status: string;
  artifact_key: string | null;
  payload_object_key: string | null;
  timeline: TimelineNode[] | null;
  timeline_object_key: string | null;
  execution_object_key: string | null;
  workflow_object_key: string | null;
  error_message: string | null;
  payload: unknown;
  fingerprint: string | null;
  prior_failure_id: string | null;
  linked_failure_id: string | null;
  recurrence_of: string | null;
  previous_failure_id: string | null;
  original_failure_id: string | null;
  first_failure_id: string | null;
  root_failure_id: string | null;
  linked_failure_ids: string[];
  prior_failure: FailurePriorSummaryView | null;
  rollback_proposal: RollbackProposal | null;
  rollback_proposed: boolean;
  rollback_proposed_at: string | null;
  rollback_patch_id: string | null;
  rollback_target_patch_id: string | null;
  recurrence: FailureRecurrenceView;
  patch_refusal_reason: string | null;
  refusal_reason: string | null;
  snapshot_artifact_key: string | null;
  snapshot_version_id: string | null;
  published_version_id: string | null;
  published_at: string | null;
  rolled_back_at: string | null;
  restored_version_id: string | null;
  verified_at: string | null;
  verified_execution_id: string | null;
  mttr_ms: number | null;
  mttr_seconds: number | null;
  created_at: string;
  updated_at: string;
}

function buildRecurrenceView(
  record: FailureRecord,
  fingerprint: string | null,
): FailureRecurrenceView {
  const priorFailureId = record.priorFailureId ?? null;
  const proposal =
    priorFailureId === null ? null : (record.rollbackProposal ?? null);
  const priorState = record.priorFailureState ?? null;
  const priorStatus =
    priorState !== null
      ? priorState.status
      : (proposal?.prior_failure_status ?? null);
  const priorPatchStatus =
    priorState !== null
      ? priorState.patchStatus
      : (proposal?.prior_patch_status ?? null);
  const proposalView: RollbackProposal | null =
    proposal === null
      ? null
      : {
          ...proposal,
          prior_failure_status:
            priorStatus ?? proposal.prior_failure_status,
          prior_patch_status: priorPatchStatus ?? proposal.prior_patch_status,
        };
  const originalFailureId = proposalView?.original_failure_id ?? priorFailureId;
  const linkedFailureIds =
    proposalView !== null &&
    Array.isArray(proposalView.linked_failure_ids) &&
    proposalView.linked_failure_ids.length > 0
      ? [...proposalView.linked_failure_ids]
      : priorFailureId === null
        ? []
        : [priorFailureId];
  const rollbackPatchId = proposalView?.patch_id ?? null;
  const rollbackProposedAt =
    proposal === null
      ? null
      : (record.rollbackProposedAt ?? proposal.proposed_at ?? null);
  const priorFailure: FailurePriorSummaryView | null =
    priorFailureId === null
      ? null
      : {
          id: priorFailureId,
          status: priorStatus,
          patch_id: proposalView?.patch_id ?? null,
          patch_status: priorPatchStatus,
          fingerprint: proposalView?.fingerprint ?? fingerprint,
        };
  return {
    prior_failure_id: priorFailureId,
    linked_failure_id: priorFailureId,
    recurrence_of: priorFailureId,
    previous_failure_id: priorFailureId,
    original_failure_id: originalFailureId,
    first_failure_id: originalFailureId,
    root_failure_id: originalFailureId,
    linked_failure_ids: linkedFailureIds,
    fingerprint,
    prior_failure: priorFailure,
    rollback_proposal: proposalView,
    rollback_proposed: proposalView !== null,
    rollback_proposed_at: rollbackProposedAt,
    rollback_patch_id: rollbackPatchId,
    rollback_target_patch_id: rollbackPatchId,
  };
}

export function serializeFailure(
  record: FailureRecord,
  fingerprint?: string | null,
): FailureView {
  const resolvedFingerprint = fingerprint ?? record.fingerprint ?? null;
  const recurrence = buildRecurrenceView(record, resolvedFingerprint);
  return {
    id: record.id,
    tenant_id: record.tenantId,
    instance_id: record.instanceId,
    instance_label: record.instanceLabel ?? null,
    workflow_id: record.workflowId,
    execution_id: record.executionId,
    status: record.status,
    artifact_key: record.artifactKey,
    payload_object_key: record.payloadObjectKey,
    timeline: record.timeline,
    timeline_object_key: record.timelineObjectKey,
    execution_object_key: record.executionObjectKey,
    workflow_object_key: record.workflowObjectKey,
    error_message: record.errorMessage,
    payload: record.payload,
    fingerprint: recurrence.fingerprint,
    prior_failure_id: recurrence.prior_failure_id,
    linked_failure_id: recurrence.linked_failure_id,
    recurrence_of: recurrence.recurrence_of,
    previous_failure_id: recurrence.previous_failure_id,
    original_failure_id: recurrence.original_failure_id,
    first_failure_id: recurrence.first_failure_id,
    root_failure_id: recurrence.root_failure_id,
    linked_failure_ids: recurrence.linked_failure_ids,
    prior_failure: recurrence.prior_failure,
    rollback_proposal: recurrence.rollback_proposal,
    rollback_proposed: recurrence.rollback_proposed,
    rollback_proposed_at: recurrence.rollback_proposed_at,
    rollback_patch_id: recurrence.rollback_patch_id,
    rollback_target_patch_id: recurrence.rollback_target_patch_id,
    recurrence,
    patch_refusal_reason: record.patchRefusalReason ?? null,
    refusal_reason: record.patchRefusalReason ?? null,
    snapshot_artifact_key: record.snapshotArtifactKey ?? null,
    snapshot_version_id: record.snapshotVersionId ?? null,
    published_version_id: record.publishedVersionId ?? null,
    published_at: record.publishedAt ?? null,
    rolled_back_at: record.rolledBackAt ?? null,
    restored_version_id: record.restoredVersionId ?? null,
    verified_at: record.verifiedAt ?? null,
    verified_execution_id: record.verifiedExecutionId ?? null,
    mttr_ms: record.mttrMs ?? null,
    mttr_seconds:
      record.mttrMs === null || record.mttrMs === undefined
        ? null
        : Math.round(record.mttrMs / 1000),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function serializeDiagnosis(
  diagnosis: FailureDiagnosis,
): Record<string, unknown> {
  const evidence = diagnosis.evidence ?? [];
  return {
    id: diagnosis.id,
    tenant_id: diagnosis.tenantId,
    failure_id: diagnosis.failureId,
    failure_class: diagnosis.failureClass,
    summary: diagnosis.summary,
    root_cause: diagnosis.rootCause ?? diagnosis.summary ?? null,
    confidence: diagnosis.confidence,
    rule_hits: diagnosis.ruleHits ?? [],
    evidence,
    evidence_pointers: evidence,
    model: diagnosis.model ?? null,
    mode: diagnosis.mode ?? null,
    affected_nodes: diagnosis.affectedNodes ?? [],
    recommended_fix: diagnosis.recommendedFix ?? null,
    complex: diagnosis.complex ?? false,
    created_at: diagnosis.createdAt,
  };
}

export function serializeTrace(trace: LlmTrace): Record<string, unknown> {
  return {
    id: trace.id,
    tenant_id: trace.tenantId,
    failure_id: trace.failureId,
    diagnosis_id: trace.diagnosisId,
    stage: trace.stage,
    model: trace.model,
    mode: trace.mode,
    duration_ms: trace.durationMs,
    tokens_in: trace.tokensIn,
    tokens_out: trace.tokensOut,
    cost: trace.cost,
    prompt: trace.prompt,
    response: trace.response,
    parsed_verdict: trace.parsedVerdict ?? null,
    error: trace.error,
    created_at: trace.createdAt,
  };
}

export function serializePatch(
  patch: FailurePatch,
): Record<string, unknown> {
  const rich =
    typeof patch.patch === "object" &&
    patch.patch !== null &&
    !Array.isArray(patch.patch)
      ? (patch.patch as Record<string, unknown>)
      : {};
  const risk =
    patch.riskLevel ??
    (typeof rich.risk_level === "string" ? rich.risk_level : null);
  const validation = resolvePatchValidationResult(rich);
  return {
    id: patch.id,
    tenant_id: patch.tenantId,
    failure_id: patch.failureId,
    diagnosis_id: patch.diagnosisId,
    status: patch.status,
    risk_level: risk,
    risk,
    validation,
    validation_result: validation,
    patch: patch.patch,
    ops: rich.ops ?? null,
    diff: rich.diff ?? null,
    changed_nodes: rich.changed_nodes ?? rich.changedNodes ?? [],
    affected_nodes: rich.affected_nodes ?? rich.affectedNodes ?? [],
    snapshot_artifact_key: patch.snapshotArtifactKey ?? null,
    snapshot_version_id: patch.snapshotVersionId ?? null,
    published_version_id: patch.publishedVersionId ?? null,
    published_at: patch.publishedAt ?? null,
    rolled_back_at: patch.rolledBackAt ?? null,
    restored_version_id: patch.restoredVersionId ?? null,
    verified_at: patch.verifiedAt ?? null,
    verified_execution_id: patch.verifiedExecutionId ?? null,
    mttr_ms: patch.mttrMs ?? null,
    mttr_seconds:
      patch.mttrMs === null || patch.mttrMs === undefined
        ? null
        : Math.round(patch.mttrMs / 1000),
    created_at: patch.createdAt,
    updated_at: patch.updatedAt,
  };
}

function serializeAuditEvent(
  event: FailureAuditEvent,
): Record<string, unknown> {
  return {
    id: event.id,
    tenant_id: event.tenantId,
    actor: event.actor,
    action: event.action,
    payload: event.payload,
    created_at: event.createdAt,
  };
}

export function serializeFailureListEntry(
  entry: FailureListEntry,
): FailureView & { fingerprint: string } {
  return {
    ...serializeFailure(entry.failure, entry.fingerprint),
    fingerprint: entry.fingerprint,
  };
}

export function serializeFailureDetail(
  entry: FailureDetailEntry,
): Record<string, unknown> {
  const events = entry.auditEvents;
  const traces = entry.traces ?? [];
  const serializedTraces = traces.map(serializeTrace);
  return {
    ...serializeFailure(entry.failure, entry.fingerprint),
    fingerprint: entry.fingerprint,
    diagnosis:
      entry.diagnosis === null ? null : serializeDiagnosis(entry.diagnosis),
    patches: entry.patches.map(serializePatch),
    replays: entry.replays.map(serializeReplay),
    traces: serializedTraces,
    llm_traces: serializedTraces,
    audit_summary: {
      total: events.length,
      latest_at: events[0]?.createdAt ?? null,
      events: events.map(serializeAuditEvent),
    },
  };
}
