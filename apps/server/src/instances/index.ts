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
