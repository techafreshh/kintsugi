/**
 * Prebuilt n8n Error Workflow JSON (issue #107): Error Trigger → HTTP Request
 * posting the failed execution to the instance's Kintsugi hook URL with the
 * one-time `x-kintsugi-secret` header. Pure helpers only; no n8n API calls.
 */

export const ERROR_WORKFLOW_NAME = "Kintsugi Error Workflow";
export const ERROR_WORKFLOW_FILENAME = "kintsugi-error-workflow.json";

export const ERROR_TRIGGER_NODE_NAME = "Error Trigger";
export const HTTPS_REQUEST_NODE_NAME = "Send to Kintsugi";

function headerParameters(
  webhookSecret: string,
): Array<{ name: string; value: string }> {
  return [
    { name: "x-kintsugi-secret", value: webhookSecret },
    { name: "content-type", value: "application/json" },
  ];
}

/** Builds an importable n8n workflow object for the given hook credentials. */
export function buildErrorWorkflow(
  hookUrl: string,
  webhookSecret: string,
): Record<string, unknown> {
  return {
    name: ERROR_WORKFLOW_NAME,
    nodes: [
      {
        parameters: {},
        id: "kintsugi-error-trigger",
        name: ERROR_TRIGGER_NODE_NAME,
        type: "n8n-nodes-base.errorTrigger",
        typeVersion: 1,
        position: [0, 0],
      },
      {
        parameters: {
          method: "POST",
          url: hookUrl,
          sendHeaders: true,
          headerParameters: {
            parameters: headerParameters(webhookSecret),
          },
          sendBody: true,
          specifyBody: "json",
          jsonBody: "={{ JSON.stringify($json) }}",
          options: {},
        },
        id: "kintsugi-send-failure",
        name: HTTPS_REQUEST_NODE_NAME,
        type: "n8n-nodes-base.httpRequest",
        typeVersion: 4.2,
        position: [240, 0],
      },
    ],
    connections: {
      [ERROR_TRIGGER_NODE_NAME]: {
        main: [
          [
            {
              node: HTTPS_REQUEST_NODE_NAME,
              type: "main",
              index: 0,
            },
          ],
        ],
      },
    },
    active: false,
    settings: { executionOrder: "v1" },
    pinData: {},
  };
}

/** Pretty-printed workflow JSON for copy/download. */
export function serializeErrorWorkflow(
  hookUrl: string,
  webhookSecret: string,
): string {
  return `${JSON.stringify(buildErrorWorkflow(hookUrl, webhookSecret), null, 2)}\n`;
}

export function errorWorkflowFilename(): string {
  return ERROR_WORKFLOW_FILENAME;
}
