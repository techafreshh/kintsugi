import { describe, expect, it } from "vitest";
import {
  planPatch,
  type PatchDiagnosisView,
} from "../apps/server/src/pipeline/patch-plan.js";

const EXPRESSION_DIAGNOSIS: PatchDiagnosisView = {
  failureClass: "expression_error",
  failure_class: "expression_error",
  rootCause: "Property or reference error: an expression read a missing property",
  ruleHits: ["property_error"],
  rule_hits: ["property_error"],
  affectedNodes: ["Map Fields"],
  affected_nodes: ["Map Fields"],
};

const FIELD_MAPPING_DIAGNOSIS: PatchDiagnosisView = {
  failureClass: "field_mapping_or_schema",
  failure_class: "field_mapping_or_schema",
  affectedNodes: ["Map Fields"],
  affected_nodes: ["Map Fields"],
};

function setNode(value: string): Record<string, unknown> {
  return {
    id: "map-1",
    name: "Map Fields",
    type: "n8n-nodes-base.set",
    typeVersion: 3.4,
    parameters: {
      assignments: {
        assignments: [{ id: "field", name: "field", value, type: "string" }],
      },
    },
  };
}

function buildWorkflow(input: {
  value: string;
  connections: Record<string, unknown>;
  extraNodes?: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  return {
    name: "Order Mapping",
    nodes: [
      {
        id: "webhook-1",
        name: "Order Webhook",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        parameters: { path: "orders", httpMethod: "POST" },
      },
      ...(input.extraNodes ?? []),
      setNode(input.value),
    ],
    connections: input.connections,
  };
}

function executionWithRunData(
  runData: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id: "exec-483",
    workflowId: "wf-483",
    status: "error",
    data: { resultData: { runData } },
  };
}

function taskWithJson(json: Record<string, unknown>): Record<string, unknown> {
  return { executionStatus: "success", data: { main: [[{ json }]] } };
}

function erroredTask(): Record<string, unknown> {
  return {
    executionStatus: "error",
    error: { message: "Cannot read properties of undefined" },
  };
}

function runPlan(input: {
  workflow: Record<string, unknown>;
  diagnosis: PatchDiagnosisView;
  execution: unknown;
}) {
  const result = planPatch({
    workflow: input.workflow,
    diagnosis: input.diagnosis,
    affectedNodes: ["Map Fields"],
    execution: input.execution,
  });
  expect(result.status).toBe("patch_ready");
  if (result.status !== "patch_ready") throw new Error("expected patch_ready");
  return result;
}

const EXPRESSION_PATH =
  "nodes.Map Fields.parameters.assignments.assignments.0.value";

describe("expression repair observed-field scoping (issue #483)", () => {
  it("keeps an optional-chain guard when an unrelated node carries the exact field", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      connections: {
        "Order Webhook": {
          main: [[{ node: "Map Fields", type: "main", index: 0 }]],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: EXPRESSION_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [taskWithJson({ status: "new" })],
        "Unrelated Node": [taskWithJson({ customer_email: "buyer@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json?.customer_email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("does not let an unrelated node's better-scoring field win a rewrite", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      connections: {
        "Order Webhook": {
          main: [[{ node: "Map Fields", type: "main", index: 0 }]],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [taskWithJson({ email: "buyer@example.test" })],
        "Unrelated Node": [taskWithJson({ customerEmail: "leak@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("uses a connected upstream node when the failing node captured no items", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      extraNodes: [
        {
          id: "fetch-1",
          name: "Fetch Order",
          type: "n8n-nodes-base.httpRequest",
          parameters: {},
        },
      ],
      connections: {
        "Fetch Order": {
          main: [[{ node: "Map Fields", type: "main", index: 0 }]],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: EXPRESSION_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [erroredTask()],
        "Fetch Order": [taskWithJson({ email: "buyer@example.test" })],
        "Unrelated Node": [taskWithJson({ customerEmail: "leak@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("reads only the connected output slot of a branching IF node", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      extraNodes: [
        {
          id: "if-1",
          name: "Route",
          type: "n8n-nodes-base.if",
          parameters: {},
        },
        {
          id: "other-1",
          name: "Other Branch",
          type: "n8n-nodes-base.set",
          parameters: {},
        },
      ],
      connections: {
        Route: {
          main: [
            [{ node: "Map Fields", type: "main", index: 0 }],
            [{ node: "Other Branch", type: "main", index: 0 }],
          ],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [erroredTask()],
        Route: [
          {
            executionStatus: "success",
            data: {
              main: [
                [{ json: { email: "buyer@example.test" } }],
                [{ json: { customerEmail: "wrong@example.test" } }],
              ],
            },
          },
        ],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("unions fields from multiple connected upstream parents", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      extraNodes: [
        { id: "parent-a", name: "Parent A", type: "n8n-nodes-base.set", parameters: {} },
        { id: "parent-b", name: "Parent B", type: "n8n-nodes-base.set", parameters: {} },
      ],
      connections: {
        "Parent A": { main: [[{ node: "Map Fields", type: "main", index: 0 }]] },
        "Parent B": { main: [[{ node: "Map Fields", type: "main", index: 0 }]] },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [erroredTask()],
        "Parent A": [taskWithJson({ status: "new" })],
        "Parent B": [taskWithJson({ email: "buyer@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("prefers the target's own captured item over a connected upstream schema", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      extraNodes: [
        {
          id: "fetch-1",
          name: "Fetch Order",
          type: "n8n-nodes-base.httpRequest",
          parameters: {},
        },
      ],
      connections: {
        "Fetch Order": {
          main: [[{ node: "Map Fields", type: "main", index: 0 }]],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [taskWithJson({ email: "buyer@example.test" })],
        "Fetch Order": [taskWithJson({ customerEmail: "wrong@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("treats a captured empty json item as observed instead of climbing upstream", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      extraNodes: [
        {
          id: "fetch-1",
          name: "Fetch Order",
          type: "n8n-nodes-base.httpRequest",
          parameters: {},
        },
      ],
      connections: {
        "Fetch Order": {
          main: [[{ node: "Map Fields", type: "main", index: 0 }]],
        },
      },
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: executionWithRunData({
        "Map Fields": [taskWithJson({})],
        "Fetch Order": [taskWithJson({ email: "buyer@example.test" })],
      }),
    });
    expect(result.ops).toEqual([
      { op: "set_retry", nodeId: "Map Fields", retries: 3, retryOnFail: true },
    ]);
  });

  it("uses embedded execution workflow connections when the workflow has none", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      connections: {},
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: {
        id: "exec-483",
        status: "error",
        workflowData: {
          connections: {
            "Fetch Order": {
              main: [[{ node: "Map Fields", type: "main", index: 0 }]],
            },
          },
        },
        data: {
          resultData: {
            runData: {
              "Map Fields": [erroredTask()],
              "Fetch Order": [taskWithJson({ email: "buyer@example.test" })],
              "Unrelated Node": [taskWithJson({ customerEmail: "leak@example.test" })],
            },
          },
        },
      },
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("keeps the legacy no-runData fallback for bare json payload fixtures", () => {
    const workflow = buildWorkflow({
      value: "={{ $json.customer_email }}",
      connections: {},
    });
    const result = runPlan({
      workflow,
      diagnosis: FIELD_MAPPING_DIAGNOSIS,
      execution: {
        id: "exec-legacy",
        data: { main: [[{ json: { email: "buyer@example.test" } }]] },
      },
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: EXPRESSION_PATH,
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });
});
