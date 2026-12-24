/** View-model contracts for the failure detail screen (issue #105). */

export interface FailureDetailTimelineNode {
  name: string;
  type: string;
  status: string;
  itemsIn: number;
  itemsOut: number;
  errorMessage: string | null;
}

export interface FailureDetailEvidence {
  kind: string;
  node: string | null;
  path: string;
  quote: string;
}

export interface FailureDetailDiagnosis {
  failureClass: string | null;
  summary: string | null;
  rootCause: string | null;
  confidence: number | null;
  ruleHits: string[];
  evidence: FailureDetailEvidence[];
  model: string | null;
  mode: string | null;
  affectedNodes: string[];
  recommendedFix: string | null;
}

export interface FailureDetailDiffChange {
  node: string | null;
  path: string;
  before: unknown;
  after: unknown;
}

export interface FailureDetailDiff {
  added: string[];
  removed: string[];
  changed: FailureDetailDiffChange[];
}

export interface FailureDetailPatchOp {
  op: string;
  nodeId: string | null;
  path: string | null;
  mode: string | null;
  value: unknown;
  retries: number | null;
  retryOnFail: boolean | null;
}

export interface FailureDetailPatchValidationCheck {
  name: string;
  passed: boolean;
  detail: string | null;
}

export interface FailureDetailPatchValidation {
  valid: boolean;
  status: string;
  reason: string | null;
  error: string | null;
  errors: string[];
  checks: FailureDetailPatchValidationCheck[];
  riskLevel: string | null;
  changedNodes: string[];
  changedLineCount: number;
  opCount: number;
  validatedAt: string | null;
}

export interface FailureDetailPatch {
  id: string;
  status: string;
  riskLevel: string | null;
  diff: FailureDetailDiff;
  ops: FailureDetailPatchOp[];
  validation?: FailureDetailPatchValidation | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface FailureDetailAssertion {
  name: string;
  type: string;
  passed: boolean;
  message: string | null;
}

export interface FailureDetailReplay {
  id: string;
  status: string;
  outcome: string;
  runnerType: string | null;
  mockedCalls: number;
  violations: number;
  durationMs: number | null;
  assertions: FailureDetailAssertion[];
  logsArtifactHref: string | null;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface FailureDetailTrace {
  id: string;
  failureId: string | null;
  diagnosisId: string | null;
  stage: string;
  model: string | null;
  mode: string | null;
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  prompt: string | null;
  response: string | null;
  parsedVerdict: unknown;
  error: string | null;
  createdAt: string | null;
}

export interface FailureDetailArtifact {
  id: string;
  label: string;
  href: string;
  sourceKey: string;
}

export interface FailureDetailRollbackProposal {
  status: string;
  action: string;
  reason: string | null;
  failureId: string | null;
  priorFailureId: string | null;
  originalFailureId: string | null;
  linkedFailureIds: string[];
  targetFailureId: string | null;
  priorFailureStatus: string | null;
  patchId: string | null;
  targetPatchId: string | null;
  priorPatchId: string | null;
  priorPatchStatus: string | null;
  fingerprint: string | null;
  rollbackEndpoint: string | null;
  proposedAt: string | null;
  requiresApproval: boolean;
  message: string | null;
}

export interface FailureDetailPriorFailure {
  id: string;
  status: string | null;
  patchId: string | null;
  patchStatus: string | null;
  fingerprint: string | null;
}

export interface FailureDetailRecurrence {
  priorFailureId: string | null;
  originalFailureId: string | null;
  linkedFailureIds: string[];
  fingerprint: string | null;
  rollbackProposed: boolean;
  rollbackProposedAt: string | null;
  rollbackPatchId: string | null;
  rollbackProposal: FailureDetailRollbackProposal | null;
  priorFailure?: FailureDetailPriorFailure | null;
}

export interface FailureDetail {
  id: string;
  status: string;
  instanceId: string | null;
  instanceLabel: string | null;
  workflowId: string | null;
  executionId: string | null;
  errorMessage: string | null;
  refusalReason: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  verifiedAt: string | null;
  verifiedExecutionId: string | null;
  mttrMs: number | null;
  timeline: FailureDetailTimelineNode[];
  diagnosis: FailureDetailDiagnosis | null;
  patches: FailureDetailPatch[];
  replays: FailureDetailReplay[];
  traces: FailureDetailTrace[];
  artifacts: FailureDetailArtifact[];
  recurrence?: FailureDetailRecurrence | null;
}

export type FetchFailureDetailResult =
  | { ok: true; detail: FailureDetail }
  | { ok: false; error: "not_found" }
  | {
      ok: false;
      error: "network" | "server" | "malformed";
      message: string;
    };
