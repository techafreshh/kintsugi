/**
 * Public patch planning surface (issue #96): re-exports pure rules, exact-diff
 * validation, risk classification, deterministic planning, and the composed
 * persistence-facing service from focused domain modules.
 */
export type { PatchDiagnosisView } from "./patch-generate.js";
export {
  collectWorkflowNodes,
  findWorkflowNode,
  generatePatchOps,
  parseNodePath,
  resolveOpTargetNode,
} from "./patch-generate.js";
export {
  ALLOWED_PATCH_OPS,
  deriveAffectedNodes,
  evaluatePatchRefusal,
  isAllowedPatchOp,
  synthesizeDiagnosis,
  validateAllowlistedOps,
  type AllowedPatchOpName,
  type AllowlistValidation,
  type DeriveAffectedNodesInput,
  type PatchRefusalInput,
  type PatchRefusalReason,
  type PatchRiskLevel,
} from "./patch-rules.js";
export {
  classifyPatchRisk,
  validateExactDiff,
  validatePatchPlan,
  type ClassifyPatchRiskInput,
  type ExactDiffValidation,
  type PatchValidationFailure,
  type PatchValidationInput,
  type PatchValidationResult,
  type PatchValidationSuccess,
  type ValidateExactDiffOptions,
} from "./patch-validate.js";
export {
  planPatch,
  type PatchPlanResult,
  type PatchReadyPlan,
  type PatchRefusedPlan,
  type PatchRejectedPlan,
  type PlanPatchInput,
} from "./patch-evaluate.js";
export {
  createPatchPlanService,
  createPatchPlanningService,
  type PatchPlanArtifactReader,
  type PatchPlanFailureContext,
  type PatchPlanPersistenceInput,
  type PatchPlanRepository,
  type PatchPlanService,
  type PatchPlanServiceInput,
  type PatchPlanServiceOptions,
  type PatchPlanServiceOutcome,
  type PatchRecordOutcome,
  type PatchRefusalOutcome,
  type PatchRefusalPersistenceInput,
  type StoredPatchRecord,
} from "./patch-service.js";
