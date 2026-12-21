/**
 * Deterministic fixtures for the issue #112 vertical-slice E2E: one E2E
 * tenant/instance, an n8n workflow with a failing HTTP Request node, a
 * signed Error Trigger payload that produces HTTP 429, and the follow-up
 * successful execution that verifies the published patch.
 */

export const N8N_API_KEY = "e2e-n8n-api-key";
export const RUNNER_TOKEN_SECRET = "e2e-runner-token-secret-0123456789abcdef";
export const TENANT_SLUG = "e2e-workspace";
export const TENANT_NAME = "E2E Workspace";
export const OWNER_EMAIL = "owner@e2e.test";
export const OWNER_PASSWORD = "e2e-owner-password-123";

export const WORKFLOW_ID = "wf-e2e-orders";
export const WORKFLOW_NAME = "E2E Orders";
export const FAILURE_EXECUTION_ID = "exec-e2e-failure-001";
export const FOLLOWUP_EXECUTION_ID = "exec-e2e-followup-001";
export const INSTANCE_LABEL = "E2E Orders";
export const INSTANCE_API_KEY = N8N_API_KEY;

export const EXPECTED_FAILURE_CLASS = "rate_limit";
export const EXPECTED_RULE_HIT = "http_429";
export const EXPECTED_PATCH_OP = "set_retry";
export const EXPECTED_PATCH_TARGET = "HTTP Request";
export const EXPECTED_PATCH_STATUS = "patch_ready";
export const EXPECTED_VERIFIED_STATUS = "verified";

export const EXPECTED_ASSERTION_NAMES = [
  "failing_node_succeeds",
  "zero_live_outbound_calls",
  "expected_downstream_call_counts",
  "output_shape",
  "timeout",
] as const;

const FAILURE_STARTED_AT = "2026-01-01T00:00:00.000Z";
const FAILURE_STOPPED_AT = "2026-01-01T00:00:01.000Z";

export function createWorkflowFixture(
  versionId = "v1",
  versionCounter = 1,
): Record<string, unknown> {
  return {
    id: WORKFLOW_ID,
    name: WORKFLOW_NAME,
    active: true,
    versionId,
    activeVersionId: versionId,
    versionCounter,
    nodes: [
      {
        id: "node-webhook",
        name: "Webhook",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        position: [0, 0],
        parameters: {
          path: "orders",
          httpMethod: "POST",
        },
      },
      {
        id: "node-http-request",
        name: EXPECTED_PATCH_TARGET,
        type: "n8n-nodes-base.httpRequest",
        typeVersion: 4.2,
        position: [220, 0],
        parameters: {
          method: "GET",
          url: "https://api.example.test/orders",
          options: {},
        },
      },
    ],
    connections: {
      Webhook: {
        main: [[{ node: EXPECTED_PATCH_TARGET, type: "main", index: 0 }]],
      },
    },
    settings: {},
    createdAt: FAILURE_STARTED_AT,
    updatedAt: FAILURE_STARTED_AT,
  };
}

export function createFailingExecutionFixture(): Record<string, unknown> {
  return {
    id: FAILURE_EXECUTION_ID,
    workflowId: WORKFLOW_ID,
    status: "error",
    mode: "trigger",
    finished: true,
    startedAt: FAILURE_STARTED_AT,
    stoppedAt: FAILURE_STOPPED_AT,
    data: {
      resultData: {
        lastNodeExecuted: EXPECTED_PATCH_TARGET,
        runData: {
          Webhook: [
            {
              executionStatus: "success",
              startTime: 1767225600000,
              data: {
                main: [
                  [
                    {
                      json: {
                        orderId: "ord-1001",
                        customer: "e2e@example.test",
                      },
                    },
                  ],
                ],
              },
            },
          ],
          [EXPECTED_PATCH_TARGET]: [
            {
              executionStatus: "error",
              startTime: 1767225600100,
              error: {
                message: "Request failed with status code 429",
              },
              data: {
                main: [
                  [
                    {
                      json: {
                        statusCode: 429,
                        error: "Too Many Requests",
                        message: "Rate limit exceeded",
                      },
                    },
                  ],
                ],
              },
            },
          ],
        },
      },
    },
  };
}

export function createErrorTriggerPayload(): Record<string, unknown> {
  return {
    execution_id: FAILURE_EXECUTION_ID,
    workflow_id: WORKFLOW_ID,
    workflow: {
      id: WORKFLOW_ID,
      name: WORKFLOW_NAME,
    },
    execution: {
      id: FAILURE_EXECUTION_ID,
      error: {
        message: "Request failed with status code 429",
      },
    },
    error_message: "Request failed with status code 429",
  };
}

export function createFollowUpSuccessExecution(
  publishedAtMs: number,
): Record<string, unknown> {
  const startedAt = new Date(publishedAtMs + 500).toISOString();
  const stoppedAt = new Date(publishedAtMs + 1500).toISOString();
  return {
    id: FOLLOWUP_EXECUTION_ID,
    workflowId: WORKFLOW_ID,
    status: "success",
    mode: "trigger",
    finished: true,
    startedAt,
    stoppedAt,
    createdAt: startedAt,
  };
}
