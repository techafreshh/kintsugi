/**
 * Shared failure domain types (issue #93): canonical status/stage unions,
 * repository records and port, and service outcomes. Framework- and SQL-free
 * so routes, use cases, and repositories share one contract.
 */
import type { LlmTraceRecord } from "../llm/trace.js";
import type { EvidencePointer } from "../pipeline/evidence.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import type { RollbackProposal } from "./recurrence.js";

export type LlmTrace = LlmTraceRecord;

export type FailureStatus =
  | "received"
  | "new"
  | "diagnosing"
  | "diagnosed"
  | "patching"
  | "patched"
  | "verifying"
  | "verified"
  | "awaiting_approval"
  | "published"
  | "rolled_back"
  | "promoted"
  | "failed"
  | "replay_failed"
  | "flagged"
  | "rejected"
  | "reverted"
  | "dismissed";

export type FailureStage =
  | "capture"
  | "diagnosis"
  | "patch"
  | "verify"
  | "promotion"
  | "approval"
  | "revert"
  | "pipeline"
  | "api";

export interface FailurePriorState {
  status: string | null;
  patchStatus: string | null;
}

export interface FailureRecord {
  id: string;
  tenantId: string;
  instanceId: string | null;
  instanceLabel?: string | null;
  workflowId: string | null;
  executionId: string | null;
  status: string;
  artifactKey: string | null;
  payloadObjectKey: string | null;
  timeline: TimelineNode[] | null;
  timelineObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
  errorMessage: string | null;
  payload: unknown;
  captureCompletedAt: string | null;
  fingerprint?: string | null;
  priorFailureId?: string | null;
  rollbackProposal?: RollbackProposal | null;
  priorFailureState?: FailurePriorState | null;
  rollbackProposedAt?: string | null;
  patchRefusalReason?: string | null;
  snapshotArtifactKey?: string | null;
  snapshotVersionId?: string | null;
  publishedVersionId?: string | null;
  publishedAt?: string | null;
  rolledBackAt?: string | null;
  restoredVersionId?: string | null;
  verifiedAt?: string | null;
  verifiedExecutionId?: string | null;
  mttrMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface FailureDiagnosis {
  id: string;
  tenantId: string;
  failureId: string | null;
  failureClass: string | null;
  summary: string | null;
  confidence: number | null;
  createdAt: string;
  rootCause?: string | null;
  ruleHits?: string[];
  evidence?: EvidencePointer[];
  model?: string | null;
  mode?: string | null;
  affectedNodes?: string[];
  recommendedFix?: string | null;
  complex?: boolean;
}

export interface FailurePatch {
  id: string;
  tenantId: string;
  failureId: string | null;
  diagnosisId: string | null;
  status: string;
  riskLevel?: string | null;
  snapshotArtifactKey?: string | null;
  snapshotVersionId?: string | null;
  publishedVersionId?: string | null;
  publishedAt?: string | null;
  rolledBackAt?: string | null;
  restoredVersionId?: string | null;
  verifiedAt?: string | null;
  verifiedExecutionId?: string | null;
  mttrMs?: number | null;
  patch: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface FailureReplay {
  id: string;
  tenantId: string;
  failureId: string | null;
  patchId: string | null;
  status: string;
  runnerType?: string | null;
  assertions?: unknown[];
  outcome?: string | null;
  mockedCalls?: number;
  violations?: number;
  logsObjectKey?: string | null;
  durationMs?: number;
  startedAt?: string | null;
  completedAt?: string | null;
  result: unknown;
  createdAt: string;
}

export interface FailureAuditEvent {
  id: string;
  tenantId: string;
  actor: string | null;
  action: string;
  payload: unknown;
  createdAt: string;
}

export interface FailureListRow extends FailureRecord {
  latestDiagnosisClass: string | null;
}

export interface FailureDetailData extends FailureRecord {
  diagnosis: FailureDiagnosis | null;
  patches: FailurePatch[];
  replays: FailureReplay[];
  auditEvents: FailureAuditEvent[];
  traces?: LlmTrace[];
}

export interface FailureListFilters {
  statuses: readonly FailureStatus[] | null;
  instanceId: string | null;
  workflowId: string | null;
  from: string | null;
  to: string | null;
}

export interface StatusTransitionInput {
  tenantId: string;
  failureId: string;
  expectedStatus: string;
  nextStatus: FailureStatus;
  stage: FailureStage;
}

export type StatusTransitionResult =
  | { status: "ok"; failure: FailureDetailData }
  | { status: "not_found" }
  | { status: "stale"; currentStatus: string };

export interface FailureRepository {
  list(
    tenantId: string,
    filters: FailureListFilters,
  ): Promise<FailureListRow[]>;
  findDetail(
    tenantId: string,
    failureId: string,
  ): Promise<FailureDetailData | null>;
  applyStatusTransition(
    input: StatusTransitionInput,
  ): Promise<StatusTransitionResult>;
}

export interface FailureListEntry {
  failure: FailureRecord;
  fingerprint: string;
}

export interface FailureDetailEntry {
  failure: FailureRecord;
  fingerprint: string;
  diagnosis: FailureDiagnosis | null;
  patches: FailurePatch[];
  replays: FailureReplay[];
  auditEvents: FailureAuditEvent[];
  traces: LlmTrace[];
}

export type FailureListOutcome =
  | { ok: true; failures: FailureListEntry[] }
  | { ok: false; error: "invalid_request" };

export type FailureDetailOutcome =
  | { ok: true; failure: FailureDetailEntry }
  | { ok: false; error: "not_found" };

export type FailureMutationOutcome =
  | { ok: true; failure: FailureDetailEntry }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "invalid_request" }
  | {
      ok: false;
      error: "conflict";
      code: "invalid_transition" | "stage_not_owner";
      from: string;
      to: string;
    };

export interface FailureService {
  list(
    tenantId: string,
    query?: Record<string, string | undefined>,
  ): Promise<FailureListOutcome>;
  detail(tenantId: string, failureId: string): Promise<FailureDetailOutcome>;
  dismiss(tenantId: string, failureId: string): Promise<FailureMutationOutcome>;
  transition(
    tenantId: string,
    failureId: string,
    body: Record<string, unknown>,
  ): Promise<FailureMutationOutcome>;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for canonical hyphenated UUIDs; malformed ids never reach SQL. */
export function isFailureId(value: string): boolean {
  return UUID_PATTERN.test(value);
}
