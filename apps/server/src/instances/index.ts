/** Public instance domain surface (issue #89): use cases and health probe. */
export {
  createInstanceService,
  isInstanceId,
  type CreateInstanceInput,
  type CreateInstanceResult,
  type HookAuthResult,
  type InstanceProbe,
  type InstanceRecord,
  type InstanceRepository,
  type InstanceService,
  type InstanceServiceOptions,
  type RotateKeyInput,
  type RotateKeyRecord,
  type RotateKeyResult,
} from "./service.js";
export {
  buildWorkflowsProbeUrl,
  detectDeploymentType,
  probeInstance,
  type DeploymentType,
  type ProbeInput,
  type ProbeResult,
} from "./health.js";
export {
  buildHookUrl,
  directRequestOrigin,
  normalizePublicBaseUrl,
  type BuildHookUrlInput,
} from "./hook-url.js";
export {
  buildErrorWorkflow,
  ERROR_WORKFLOW_FILENAME,
  ERROR_WORKFLOW_NAME,
  ERROR_WORKFLOW_SECRET_PLACEHOLDER,
  ERROR_WORKFLOW_TOKEN_PLACEHOLDER,
  ERROR_TRIGGER_NODE_NAME,
  HTTP_REQUEST_NODE_NAME,
} from "./error-workflow.js";
