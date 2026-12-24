/**
 * Verified demo failure fixture (issue #493): rate-limit failure with its
 * diagnosis, retry patch, and passed replay.
 */
import {
  DEMO_DIAGNOSIS_VERIFIED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_INSTANCE_ID,
  DEMO_PATCH_VERIFIED_ID,
  DEMO_REPLAY_VERIFIED_ID,
} from "../ids.js";
import type { DemoFixtureFailure } from "../types.js";
import { assertion } from "./replay-assertion.js";

export const VERIFIED_FAILURE: DemoFixtureFailure = {
  id: DEMO_FAILURE_VERIFIED_ID,
  instanceId: DEMO_INSTANCE_ID,
  workflowId: "wf-invoice-sync",
  executionId: "exec-demo-invoice-1042",
  status: "verified",
  payload: {
    workflow_name: "Invoice Sync",
    error: { message: "429 Too Many Requests", code: "429" },
    recorded_at: "2026-03-10T09:10:00.000Z",
  },
  errorMessage: "HTTP Request failed: 429 Too Many Requests",
  timeline: [
    {
      name: "Invoice Webhook",
      type: "n8n-nodes-base.webhook",
      status: "success",
      items_in: 0,
      items_out: 1,
      error_message: null,
    },
    {
      name: "Fetch Invoices",
      type: "n8n-nodes-base.httpRequest",
      status: "error",
      items_in: 1,
      items_out: 0,
      error_message: "429 Too Many Requests",
    },
    {
      name: "Normalize Invoice",
      type: "n8n-nodes-base.set",
      status: "not_run",
      items_in: 0,
      items_out: 0,
      error_message: null,
    },
  ],
  captureCompletedAt: "2026-03-10T09:12:00.000Z",
  createdAt: "2026-03-10T09:10:00.000Z",
  updatedAt: "2026-03-10T09:24:00.000Z",
  verifiedAt: "2026-03-10T09:24:00.000Z",
  verifiedExecutionId: "exec-demo-invoice-1043",
  mttrMs: 840000,
  diagnosis: {
    id: DEMO_DIAGNOSIS_VERIFIED_ID,
    failureClass: "rate_limit",
    summary: "Upstream invoicing API rate limited the request burst.",
    rootCause:
      "The invoice sync workflow sends one request per record with no retry, so a burst exceeds the provider's per-minute limit and returns HTTP 429.",
    confidence: 0.94,
    ruleHits: ["http_429"],
    evidence: [
      {
        kind: "node_error",
        node: "Fetch Invoices",
        path: "nodes.Fetch Invoices.parameters.url",
        quote: "HTTP 429: Too Many Requests",
      },
    ],
    model: "kintsugi-rules",
    mode: "rules",
    affectedNodes: ["Fetch Invoices"],
    recommendedFix:
      "Add bounded retry with backoff to Fetch Invoices and process records in smaller batches.",
    complex: false,
    createdAt: "2026-03-10T09:13:00.000Z",
  },
  patch: {
    id: DEMO_PATCH_VERIFIED_ID,
    status: "verified",
    riskLevel: "low",
    patch: {
      ops: [
        {
          op: "set_retry",
          nodeId: "Fetch Invoices",
          retries: 3,
          retryOnFail: true,
        },
      ],
      diff: {
        added: [],
        removed: [],
        changed: [
          {
            name: "Fetch Invoices",
            leaf_path: "nodes.Fetch Invoices.retryOnFail",
            before: false,
            after: true,
          },
          {
            name: "Fetch Invoices",
            leaf_path: "nodes.Fetch Invoices.maxTries",
            before: 1,
            after: 3,
          },
        ],
      },
      changed_nodes: ["Fetch Invoices"],
      affected_nodes: ["Fetch Invoices"],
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
          { name: "exact_diff", passed: true, ok: true, detail: "2 changed lines" },
        ],
        passed_checks: ["allowlisted_ops", "affected_node_scope", "path_resolution", "exact_diff"],
        failed_checks: [],
        risk_level: "low",
        changed_nodes: ["Fetch Invoices"],
        changed_line_count: 2,
        op_count: 1,
        validated_at: "2026-03-10T09:18:00.000Z",
      },
    },
    createdAt: "2026-03-10T09:18:00.000Z",
    updatedAt: "2026-03-10T09:24:00.000Z",
    verifiedAt: "2026-03-10T09:24:00.000Z",
    verifiedExecutionId: "exec-demo-invoice-1043",
    mttrMs: 840000,
  },
  replay: {
    id: DEMO_REPLAY_VERIFIED_ID,
    status: "passed",
    runnerType: "runner",
    outcome: "passed",
    mockedCalls: 2,
    violations: 0,
    durationMs: 1840,
    startedAt: "2026-03-10T09:19:00.000Z",
    completedAt: "2026-03-10T09:19:02.000Z",
    assertions: [
      assertion(
        "failing_node_succeeds",
        true,
        "Fetch Invoices returned HTTP 200 on the retry.",
      ),
      assertion(
        "zero_live_outbound_calls",
        true,
        "No live outbound calls left the cassette.",
      ),
      assertion(
        "expected_downstream_call_counts",
        true,
        "Expected 2 mocked calls and observed 2.",
      ),
      assertion(
        "output_shape",
        true,
        "Output matches the invoice schema.",
      ),
      assertion("timeout", true, "Replay finished within the 30s budget."),
    ],
    result: { outcome: "passed", summary: "All five assertions passed." },
    createdAt: "2026-03-10T09:19:02.000Z",
  },
};
