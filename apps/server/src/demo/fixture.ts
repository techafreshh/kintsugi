/**
 * Pure deterministic demo fixture (issue #109): one demo instance, three
 * realistic failures (verified, patched, diagnosed), each with a diagnosis,
 * a minimal patch plan, and a mocked replay report. Fixed ids and timestamps
 * keep seeding idempotent; labels avoid mutation terminology so the public
 * preview renders as a read-only proof surface.
 */
import {
  DEMO_DIAGNOSIS_DIAGNOSED_ID,
  DEMO_DIAGNOSIS_PATCHED_ID,
  DEMO_DIAGNOSIS_VERIFIED_ID,
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_INSTANCE_ID,
  DEMO_PATCH_DIAGNOSED_ID,
  DEMO_PATCH_PATCHED_ID,
  DEMO_PATCH_VERIFIED_ID,
  DEMO_REPLAY_DIAGNOSED_ID,
  DEMO_REPLAY_PATCHED_ID,
  DEMO_REPLAY_VERIFIED_ID,
  DEMO_TENANT_ID,
  DEMO_TENANT_NAME,
  DEMO_TENANT_SLUG,
} from "./ids.js";
import type {
  DemoFixture,
  DemoFixtureFailure,
  DemoFixtureReplay,
} from "./types.js";

type Assertion = DemoFixtureReplay["assertions"][number];

function assertion(
  name: string,
  passed: boolean,
  message: string,
): Assertion {
  return { name, type: name, passed, message };
}

const VERIFIED_FAILURE: DemoFixtureFailure = {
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

const PATCHED_FAILURE: DemoFixtureFailure = {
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

const DIAGNOSED_FAILURE: DemoFixtureFailure = {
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
  patch: {
    id: DEMO_PATCH_DIAGNOSED_ID,
    status: "patch_ready",
    riskLevel: "medium",
    patch: {
      ops: [
        {
          op: "set_parameter",
          nodeId: "Lookup Customer",
          path: "nodes.Lookup Customer.parameters.authentication",
          value: "predefinedCredentialType",
        },
      ],
      diff: {
        added: [],
        removed: [],
        changed: [
          {
            name: "Lookup Customer",
            leaf_path:
              "nodes.Lookup Customer.parameters.authentication",
            before: "genericCredentialType",
            after: "predefinedCredentialType",
          },
        ],
      },
      changed_nodes: ["Lookup Customer"],
      affected_nodes: ["Lookup Customer"],
    },
    createdAt: "2026-03-08T11:14:00.000Z",
    updatedAt: "2026-03-08T11:14:00.000Z",
  },
  replay: {
    id: DEMO_REPLAY_DIAGNOSED_ID,
    status: "failed",
    runnerType: "runner",
    outcome: "failed",
    mockedCalls: 1,
    violations: 0,
    durationMs: 960,
    startedAt: "2026-03-08T11:16:00.000Z",
    completedAt: "2026-03-08T11:16:01.000Z",
    assertions: [
      assertion(
        "failing_node_succeeds",
        false,
        "Lookup Customer still returned HTTP 401 with the sample cassette.",
      ),
      assertion(
        "zero_live_outbound_calls",
        true,
        "No live outbound calls left the cassette.",
      ),
      assertion(
        "expected_downstream_call_counts",
        true,
        "Expected 1 mocked call and observed 1.",
      ),
      assertion(
        "output_shape",
        false,
        "Lookup output is missing the customer tier field.",
      ),
      assertion("timeout", true, "Replay finished within the 30s budget."),
    ],
    result: {
      outcome: "failed",
      summary: "Two assertions failed on the sample ticket payload.",
    },
    createdAt: "2026-03-08T11:16:01.000Z",
  },
};

/** Builds the fixed demo workspace fixture; pure and deterministic per call. */
export function buildDemoFixture(): DemoFixture {
  return {
    tenant: {
      id: DEMO_TENANT_ID,
      name: DEMO_TENANT_NAME,
      slug: DEMO_TENANT_SLUG,
      createdAt: "2026-03-01T09:00:00.000Z",
      updatedAt: "2026-03-10T09:00:00.000Z",
    },
    instance: {
      id: DEMO_INSTANCE_ID,
      name: "Demo Workspace n8n",
      baseUrl: "https://n8n.demo.kintsugi.test",
      status: "active",
      deploymentType: "cloud",
      scopes: ["workflow:read", "workflow:write", "execution:read"],
      healthStatus: "healthy",
      lastCheckedAt: "2026-03-10T09:00:00.000Z",
      createdAt: "2026-03-01T09:00:00.000Z",
      updatedAt: "2026-03-10T09:00:00.000Z",
    },
    failures: [
      structuredClone(VERIFIED_FAILURE),
      structuredClone(PATCHED_FAILURE),
      structuredClone(DIAGNOSED_FAILURE),
    ],
  };
}
