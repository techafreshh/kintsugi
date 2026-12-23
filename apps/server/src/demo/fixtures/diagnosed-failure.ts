/**
 * Diagnosed demo failure fixture (issue #493): HTTP 401 credential failure
 * refused by patch planning with no patch or replay.
 */
import {
  DEMO_DIAGNOSIS_DIAGNOSED_ID,
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_INSTANCE_ID,
} from "../ids.js";
import type { DemoFixtureFailure } from "../types.js";

export const DIAGNOSED_FAILURE: DemoFixtureFailure = {
  id: DEMO_FAILURE_DIAGNOSED_ID,
  instanceId: DEMO_INSTANCE_ID,
  workflowId: "wf-support-triage",
  executionId: "exec-demo-triage-3120",
  status: "diagnosed",
  payload: {
    workflow_name: "Support Triage",
    error: { message: "401 Unauthorized", code: "401" },
    recorded_at: "2026-03-08T11:05:00.000Z",
  },
  errorMessage: "HTTP Request failed: 401 Unauthorized",
  timeline: [
    {
      name: "Ticket Webhook",
      type: "n8n-nodes-base.webhook",
      status: "success",
      items_in: 0,
      items_out: 1,
      error_message: null,
    },
    {
      name: "Lookup Customer",
      type: "n8n-nodes-base.httpRequest",
      status: "error",
      items_in: 1,
      items_out: 0,
      error_message: "401 Unauthorized",
    },
    {
      name: "Apply Priority",
      type: "n8n-nodes-base.set",
      status: "not_run",
      items_in: 0,
      items_out: 0,
      error_message: null,
    },
  ],
  captureCompletedAt: "2026-03-08T11:07:00.000Z",
  createdAt: "2026-03-08T11:05:00.000Z",
  updatedAt: "2026-03-08T11:20:00.000Z",
  diagnosis: {
    id: DEMO_DIAGNOSIS_DIAGNOSED_ID,
    failureClass: "credential_or_permission",
    summary: "The customer lookup request was rejected with HTTP 401.",
    rootCause:
      "The support lookup node uses a legacy credential that no longer carries the scope required by the ticketing API.",
    confidence: 0.88,
    ruleHits: ["http_401"],
    evidence: [
      {
        kind: "node_error",
        node: "Lookup Customer",
        path: "nodes.Lookup Customer.parameters.url",
        quote: "HTTP 401: Unauthorized",
      },
    ],
    model: "kintsugi-llm",
    mode: "llm",
    affectedNodes: ["Lookup Customer"],
    recommendedFix:
      "Point Lookup Customer at the dedicated support credential and confirm the required scope is granted.",
    complex: true,
    createdAt: "2026-03-08T11:08:00.000Z",
  },
  patch: null,
  replay: null,
  patchRefusalReason: "credentials",
};

