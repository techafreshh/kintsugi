import type { ApprovalPatchContext } from "../../apps/server/src/approvals/index.js";

/**
 * Deterministic approval test fixtures (issue #378): shared IDs, clock, and
 * the base ApprovalPatchContext factory used by approval suites.
 */

export const TENANT = "11111111-1111-4111-8111-111111111111";
export const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
export const PATCH_ID = "99999999-9999-4999-8999-999999999999";
export const APPROVAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
export const WORKFLOW_ID = "wf-42";
export const NOW = "2026-03-05T10:00:00.000Z";

export function context(overrides: Partial<ApprovalPatchContext> = {}): ApprovalPatchContext {
  return {
    id: PATCH_ID,
    tenantId: TENANT,
    failureId: FAILURE_ID,
    instanceId: INSTANCE_ID,
    workflowId: WORKFLOW_ID,
    status: "patch_ready",
    failureStatus: "patched",
    patch: {
      patched_workflow: {
        name: "Orders",
        nodes: [
          {
            name: "Set",
            parameters: { value: "fixed" },
            credentials: { http: { apiKey: "secret" } },
          },
        ],
        connections: {},
      },
    },
    riskLevel: "low",
    failurePayload: { node: "Set" },
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    approvalId: null,
    approvalStatus: null,
    decidedBy: null,
    decidedAt: null,
    diagnosis: null,
    latestReplay: {
      id: "replay-1",
      tenantId: TENANT,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      runnerType: "runner",
      assertions: [],
      outcome: "passed",
      mockedCalls: 0,
      violations: 0,
      logsObjectKey: null,
      durationMs: 0,
      startedAt: NOW,
      completedAt: NOW,
      result: {},
      createdAt: NOW,
    },
    snapshotArtifactKey: null,
    snapshotVersionId: null,
    publishedVersionId: null,
    publishedAt: null,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
