/**
 * Patched demo failure fixture (issue #493): field-mapping failure with its
 * diagnosis, expression patch, and passed replay.
 */
import {
  DEMO_DIAGNOSIS_PATCHED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_INSTANCE_ID,
  DEMO_PATCH_PATCHED_ID,
  DEMO_REPLAY_PATCHED_ID,
} from "../ids.js";
import type { DemoFixtureFailure } from "../types.js";
import { assertion } from "./replay-assertion.js";

export const PATCHED_FAILURE: DemoFixtureFailure = {
  id: DEMO_FAILURE_PATCHED_ID,
  instanceId: DEMO_INSTANCE_ID,
  workflowId: "wf-order-fulfillment",
  executionId: "exec-demo-order-2087",
  status: "patched",
  payload: {
    workflow_name: "Order Fulfillment",
    error: {
      message: "Cannot read properties of undefined (reading 'customer_email')",
    },
    recorded_at: "2026-03-09T14:20:00.000Z",
  },
  errorMessage:
    "Set node failed: Cannot read properties of undefined (reading 'customer_email')",
  timeline: [
    {
      name: "Order Webhook",
      type: "n8n-nodes-base.webhook",
      status: "success",
      items_in: 0,
      items_out: 1,
      error_message: null,
    },
    {
      name: "Map Order Fields",
      type: "n8n-nodes-base.set",
      status: "error",
      items_in: 1,
      items_out: 0,
      error_message:
        "Cannot read properties of undefined (reading 'customer_email')",
    },
    {
      name: "Create Fulfillment",
      type: "n8n-nodes-base.httpRequest",
      status: "not_run",
      items_in: 0,
      items_out: 0,
      error_message: null,
    },
  ],
  captureCompletedAt: "2026-03-09T14:22:00.000Z",
  createdAt: "2026-03-09T14:20:00.000Z",
  updatedAt: "2026-03-09T14:35:00.000Z",
  diagnosis: {
    id: DEMO_DIAGNOSIS_PATCHED_ID,
    failureClass: "field_mapping_or_schema",
    summary:
      "Incoming order payload uses email while the Set node reads customer_email.",
    rootCause:
      "The order webhook payload renamed the contact field from customer_email to email, so the Set node expression resolves to undefined.",
    confidence: 0.91,
    ruleHits: ["expression_property_missing"],
    evidence: [
      {
        kind: "node_error",
        node: "Map Order Fields",
        path: "nodes.Map Order Fields.parameters.assignments.assignments[0].value",
        quote:
          "Cannot read properties of undefined (reading 'customer_email')",
      },
    ],
    model: "kintsugi-rules",
    mode: "rules",
    affectedNodes: ["Map Order Fields"],
    recommendedFix:
      "Read $json.email with a fallback to the legacy customer_email field.",
    complex: false,
    createdAt: "2026-03-09T14:23:00.000Z",
  },
  patch: {
    id: DEMO_PATCH_PATCHED_ID,
    status: "patch_ready",
    riskLevel: "low",
    patch: {
      ops: [
        {
          op: "set_expression",
          nodeId: "Map Order Fields",
          path: "nodes.Map Order Fields.parameters.assignments.assignments[0].value",
          value: "={{ $json.email ?? $json.customer_email }}",
        },
      ],
      diff: {
        added: [],
        removed: [],
        changed: [
          {
            name: "Map Order Fields",
            leaf_path:
              "nodes.Map Order Fields.parameters.assignments.assignments[0].value",
            before: "={{ $json.customer_email }}",
            after: "={{ $json.email ?? $json.customer_email }}",
          },
        ],
      },
      changed_nodes: ["Map Order Fields"],
      affected_nodes: ["Map Order Fields"],
      validation_result: {
        valid: true,
        ok: true,
        passed: true,
        status: "valid",
        result: "valid",
        reason: null,
        error: null,
        errors: [],
        checks: [
          { name: "allowlisted_ops", passed: true, ok: true, detail: "1 allowlisted op" },
          { name: "affected_node_scope", passed: true, ok: true, detail: "1 affected node" },
          { name: "path_resolution", passed: true, ok: true, detail: "All op paths resolve" },
          { name: "exact_diff", passed: true, ok: true, detail: "1 changed line" },
        ],
        passed_checks: ["allowlisted_ops", "affected_node_scope", "path_resolution", "exact_diff"],
        failed_checks: [],
        risk_level: "low",
        changed_nodes: ["Map Order Fields"],
        changed_line_count: 1,
        op_count: 1,
        validated_at: "2026-03-09T14:28:00.000Z",
      },
    },
    createdAt: "2026-03-09T14:28:00.000Z",
    updatedAt: "2026-03-09T14:28:00.000Z",
  },
  replay: {
    id: DEMO_REPLAY_PATCHED_ID,
    status: "passed",
    runnerType: "test-run",
    outcome: "passed",
    mockedCalls: 1,
    violations: 0,
    durationMs: 720,
    startedAt: "2026-03-09T14:30:00.000Z",
    completedAt: "2026-03-09T14:30:01.000Z",
    assertions: [
      assertion(
        "failing_node_succeeds",
        true,
        "Map Order Fields produced the order payload.",
      ),
      assertion(
        "zero_live_outbound_calls",
        true,
        "The mocked fulfillment endpoint was never contacted live.",
      ),
      assertion(
        "expected_downstream_call_counts",
        true,
        "Expected 1 mocked call and observed 1.",
      ),
      assertion(
        "output_shape",
        true,
        "Order output includes email and fulfillment fields.",
      ),
      assertion("timeout", true, "Replay finished within the 30s budget."),
    ],
    result: { outcome: "passed", summary: "All five assertions passed." },
    createdAt: "2026-03-09T14:30:01.000Z",
  },
};
