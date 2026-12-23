import { describe, expect, it } from "vitest";
import {
  planPatch,
  type PatchDiagnosisView,
} from "../apps/server/src/pipeline/patch-plan.js";
import { evaluateExpression } from "../runner/src/expression-eval.js";

const workflowFixture = () => ({
  name: "Order Mapping",
  nodes: [
    {
      id: "webhook-1",
      name: "Order Webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      parameters: { path: "orders", httpMethod: "POST" },
    },
    {
      id: "map-1",
      name: "Map Fields",
      type: "n8n-nodes-base.set",
      typeVersion: 3.4,
      parameters: {
        assignments: {
          assignments: [
            {
              id: "customer-email",
              name: "customer_email",
              value: "={{ $json.customer_email }}",
              type: "string",
            },
          ],
        },
      },
    },
  ],
  connections: {
    "Order Webhook": {
      main: [[{ node: "Map Fields", type: "main", index: 0 }]],
    },
  },
});

const expressionDiagnosis: PatchDiagnosisView = {
  failureClass: "expression_error",
  failure_class: "expression_error",
  rootCause: "Property or reference error: an expression read a missing or undefined property",
  ruleHits: ["property_error"],
  rule_hits: ["property_error"],
  affectedNodes: ["Map Fields"],
  affected_nodes: ["Map Fields"],
};

const fieldMappingDiagnosis: PatchDiagnosisView = {
  failureClass: "field_mapping_or_schema",
  failure_class: "field_mapping_or_schema",
  affectedNodes: ["Map Fields"],
  affected_nodes: ["Map Fields"],
};

function workflowWithExpression(value: string) {
  const workflow = workflowFixture();
  const node = (workflow.nodes as Array<Record<string, unknown>>)[1] as Record<
    string,
    unknown
  >;
  node.parameters = {
    assignments: {
      assignments: [
        {
          id: "customer-email",
          name: "customer_email",
          value,
          type: "string",
        },
      ],
    },
  };
  return workflow;
}

function executionWithJson(
  json: Record<string, unknown>,
  nodeName = "Map Fields",
): Record<string, unknown> {
  return {
    id: "exec-475",
    workflowId: "wf-475",
    status: "error",
    data: {
      resultData: {
        runData: {
          [nodeName]: [
            {
              executionStatus: "error",
              error: {
                message:
                  "Cannot read properties of undefined (reading 'customer_email')",
              },
              data: { main: [[{ json }]] },
            },
          ],
        },
      },
    },
  };
}

function runExpressionPlan(input: {
  workflow?: Record<string, unknown>;
  diagnosis?: PatchDiagnosisView;
  execution?: unknown;
}) {
  const result = planPatch({
    workflow: input.workflow ?? workflowFixture(),
    diagnosis: input.diagnosis ?? expressionDiagnosis,
    affectedNodes: ["Map Fields"],
    execution: input.execution,
  });
  expect(result.status).toBe("patch_ready");
  if (result.status !== "patch_ready") throw new Error("expected patch_ready");
  return result;
}

describe("expression/property patch planning (issue #475)", () => {
  it("rewrites the failing Set expression to the observed incoming field", () => {
    const workflow = workflowFixture();
    const snapshot = JSON.parse(JSON.stringify(workflow)) as typeof workflow;
    const result = runExpressionPlan({
      workflow,
      execution: executionWithJson({ email: "buyer@example.test" }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.email }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
    expect(result.changedNodes).toEqual(["Map Fields"]);
    expect(result.riskLevel).toBe("low");
    const nodes = result.patchedWorkflow.nodes as Array<Record<string, unknown>>;
    expect(nodes[1]).toMatchObject({
      name: "Map Fields",
      parameters: {
        assignments: {
          assignments: [{ value: "={{ $json.email }}" }],
        },
      },
    });
    expect(workflow).toEqual(snapshot);
  });

  it("still picks email when unrelated observed fields are present", () => {
    const result = runExpressionPlan({
      execution: executionWithJson({
        id: "ord-475",
        status: "new",
        created_at: "2026-03-01T10:00:00.000Z",
        invoiceId: "inv-1",
        email: "buyer@example.test",
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.email }}",
      },
    ]);
  });

  it("guards unresolved property chains when no incoming fields are observable", () => {
    const workflow = workflowFixture();
    const node = (workflow.nodes as Array<Record<string, unknown>>)[1] as Record<
      string,
      unknown
    >;
    node.parameters = {
      assignments: {
        assignments: [
          {
            id: "greeting",
            name: "greeting",
            value: "={{ 'Hello ' + $json.customer.name }}",
            type: "string",
          },
          {
            id: "email",
            name: "email",
            value: "={{ $json['customer_email'] }}",
            type: "string",
          },
        ],
      },
    };
    const result = runExpressionPlan({
      workflow,
      diagnosis: {
        ...expressionDiagnosis,
        affectedNodes: ["Map Fields"],
        affected_nodes: ["Map Fields"],
      },
      execution: null,
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ 'Hello ' + $json?.customer?.name }}",
      },
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.1.value",
        value: "={{ $json?.['customer_email'] }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("leaves references already present on the observed item unguarded", () => {
    const workflow = workflowFixture();
    const node = (workflow.nodes as Array<Record<string, unknown>>)[1] as Record<
      string,
      unknown
    >;
    node.parameters = {
      assignments: {
        assignments: [
          {
            id: "customer-email",
            name: "customer_email",
            value: "={{ $json.email }}",
            type: "string",
          },
        ],
      },
    };
    const result = runExpressionPlan({
      workflow,
      execution: executionWithJson({ email: "buyer@example.test" }),
    });
    expect(result.ops).toEqual([
      { op: "set_retry", nodeId: "Map Fields", retries: 3, retryOnFail: true },
    ]);
  });

  it("guards unresolved deeper segments when the chain head is observed", () => {
    const first = workflowFixture();
    const firstNode = (first.nodes as Array<Record<string, unknown>>)[1] as Record<
      string,
      unknown
    >;
    firstNode.parameters = {
      assignments: {
        assignments: [
          {
            id: "customer-email",
            name: "customer_email",
            value: "={{ $json.customer.email }}",
            type: "string",
          },
        ],
      },
    };
    const firstResult = runExpressionPlan({
      workflow: first,
      execution: executionWithJson({ customer: null }),
    });
    expect(firstResult.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.customer?.email }}",
      },
    ]);

    const second = workflowFixture();
    const secondNode = (second.nodes as Array<Record<string, unknown>>)[1] as Record<
      string,
      unknown
    >;
    secondNode.parameters = {
      assignments: {
        assignments: [
          {
            id: "customer-profile-email",
            name: "customer_profile_email",
            value: "={{ $json.customer.profile.email }}",
            type: "string",
          },
        ],
      },
    };
    const secondResult = runExpressionPlan({
      workflow: second,
      execution: executionWithJson({ customer: { profile: null } }),
    });
    expect(secondResult.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.customer?.profile?.email }}",
      },
    ]);
  });

  it("guards deeper segments when a missing head is rewritten to an observed field", () => {
    const workflow = workflowFixture();
    const node = (workflow.nodes as Array<Record<string, unknown>>)[1] as Record<
      string,
      unknown
    >;
    node.parameters = {
      assignments: {
        assignments: [
          {
            id: "customer-email-name",
            name: "customer_email_name",
            value: "={{ $json.customer_email.name }}",
            type: "string",
          },
        ],
      },
    };
    const result = runExpressionPlan({
      workflow,
      execution: executionWithJson({ email: null }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.email?.name }}",
      },
    ]);
    expect(
      evaluateExpression("$json.email?.name", { scope: { $json: { email: null } } }),
    ).toBeUndefined();
  });

  it("prefers the best-scoring observed field over a lower-scoring token subset", () => {
    const result = runExpressionPlan({
      execution: executionWithJson({
        customerEmail: "buyer@example.test",
        email: "other@example.test",
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.customerEmail }}",
      },
    ]);
  });

  it("prefers the token-subset field over a longer superstring candidate", () => {
    const result = runExpressionPlan({
      execution: executionWithJson({
        customer_email_verified: true,
        email: "buyer@example.test",
      }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.email }}",
      },
    ]);
  });

  it("rewrites legacy values.string[0].value paths without mutating the workflow", () => {
    const workflow = {
      name: "Legacy Set Mapping",
      nodes: [
        {
          name: "Map",
          type: "n8n-nodes-base.set",
          parameters: {
            values: {
              string: [{ name: "user", value: "={{ $json.old_name }}" }],
            },
            options: {},
          },
        },
      ],
      connections: {},
    };
    const snapshot = JSON.parse(JSON.stringify(workflow)) as typeof workflow;
    const result = planPatch({
      workflow,
      diagnosis: {
        failureClass: "field_mapping_or_schema",
        affectedNodes: ["Map"],
      },
      affectedNodes: ["Map"],
      execution: executionWithJson({ new_name: "Ada" }, "Map"),
    });
    expect(result.status).toBe("patch_ready");
    if (result.status !== "patch_ready") throw new Error("expected patch_ready");
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map.parameters.values.string.0.value",
        value: "={{ $json.new_name }}",
      },
    ]);
    expect(result.changedNodes).toEqual(["Map"]);
    const nodes = result.patchedWorkflow.nodes as Array<Record<string, unknown>>;
    expect(nodes[0]).toMatchObject({
      parameters: {
        values: { string: [{ name: "user", value: "={{ $json.new_name }}" }] },
      },
    });
    expect(workflow).toEqual(snapshot);
  });
});

describe("single-candidate field-mapping fallback (issue #484)", () => {
  it("rewrites a dissimilar lone observed field for field-mapping drift", () => {
    const result = runExpressionPlan({
      workflow: workflowWithExpression("={{ $json.full_name }}"),
      diagnosis: fieldMappingDiagnosis,
      execution: executionWithJson({ displayName: "Ada" }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.displayName }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
    const nodes = result.patchedWorkflow.nodes as Array<Record<string, unknown>>;
    expect(nodes[1]).toMatchObject({
      name: "Map Fields",
      parameters: {
        assignments: {
          assignments: [{ value: "={{ $json.displayName }}" }],
        },
      },
    });
  });

  it("rewrites a lone upstream observed field when the target node has no items", () => {
    const workflow = workflowWithExpression("={{ $json.full_name }}");
    (workflow.nodes as Array<Record<string, unknown>>).splice(1, 0, {
      id: "fetch-1",
      name: "Fetch Order",
      type: "n8n-nodes-base.httpRequest",
      parameters: {},
    });
    (workflow as { connections: Record<string, unknown> }).connections = {
      "Fetch Order": {
        main: [[{ node: "Map Fields", type: "main", index: 0 }]],
      },
    };
    const result = runExpressionPlan({
      workflow,
      diagnosis: fieldMappingDiagnosis,
      execution: {
        id: "exec-484",
        workflowId: "wf-484",
        status: "error",
        data: {
          resultData: {
            runData: {
              "Map Fields": [
                {
                  executionStatus: "error",
                  error: { message: "Cannot read properties of undefined" },
                },
              ],
              "Fetch Order": [
                {
                  executionStatus: "success",
                  data: { main: [[{ json: { displayName: "Ada" } }]] },
                },
              ],
            },
          },
        },
      },
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json.displayName }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });

  it("still retries when multiple candidates are below the match threshold", () => {
    const result = runExpressionPlan({
      workflow: workflowWithExpression("={{ $json.full_name }}"),
      diagnosis: fieldMappingDiagnosis,
      execution: executionWithJson({
        displayName: "Ada",
        email: "ada@example.test",
      }),
    });
    expect(result.ops).toEqual([
      { op: "set_retry", nodeId: "Map Fields", retries: 3, retryOnFail: true },
    ]);
  });

  it("keeps guard mode from rewriting to a dissimilar lone observed field", () => {
    const result = runExpressionPlan({
      workflow: workflowWithExpression("={{ $json.full_name }}"),
      diagnosis: expressionDiagnosis,
      execution: executionWithJson({ displayName: "Ada" }),
    });
    expect(result.ops).toEqual([
      {
        op: "set_expression",
        path: "nodes.Map Fields.parameters.assignments.assignments.0.value",
        value: "={{ $json?.full_name }}",
      },
    ]);
    expect(result.ops.some((op) => op.op === "set_retry")).toBe(false);
  });
});
