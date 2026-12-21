import { describe, expect, it } from "vitest";
import {
  createRunnerStrategy,
  resolveFailingNode,
  type ReplayStrategyInput,
} from "../apps/server/src/replay/index.js";

const TENANT = "11111111-1111-4111-8111-111111111111";

function errorTriggerPayload(): Record<string, unknown> {
  return {
    execution_id: "exec-1",
    workflow_id: "wf-orders",
    workflow: { id: "wf-orders", name: "Orders" },
    execution: {
      id: "exec-1",
      error: { message: "Request failed with status code 429" },
    },
    error_message: "Request failed with status code 429",
  };
}

function executionArtifact(): Record<string, unknown> {
  return {
    id: "exec-1",
    workflowId: "wf-orders",
    status: "error",
    data: {
      resultData: {
        lastNodeExecuted: "HTTP Request",
        runData: {
          Webhook: [
            {
              executionStatus: "success",
              data: { main: [[{ json: { orderId: "ord-1001" } }]] },
            },
          ],
          "HTTP Request": [
            {
              executionStatus: "error",
              error: { message: "Request failed with status code 429" },
              data: { main: [[{ json: { statusCode: 429 } }]] },
            },
          ],
        },
      },
    },
  };
}

function strategyInput(
  overrides: Partial<ReplayStrategyInput> = {},
): ReplayStrategyInput {
  return {
    tenantId: TENANT,
    replayId: "replay-1",
    patchId: "patch-1",
    failureId: "failure-1",
    runnerType: "runner",
    patch: {
      patched_workflow: {
        nodes: [
          {
            name: "HTTP Request",
            type: "n8n-nodes-base.httpRequest",
            parameters: {},
          },
        ],
        connections: {},
      },
    },
    assertions: [{ name: "failing_node_succeeds" }],
    startedAt: "2026-03-04T12:00:00.000Z",
    ...overrides,
  };
}

function capturingStrategy(artifacts: Record<string, unknown> = {}): {
  capturedJobs: Array<Record<string, unknown>>;
  strategy: ReturnType<typeof createRunnerStrategy>;
} {
  const capturedJobs: Array<Record<string, unknown>> = [];
  const strategy = createRunnerStrategy({
    client: {
      async run(job: Record<string, unknown>) {
        capturedJobs.push(job);
        return { outcome: "passed", nodeResults: [] };
      },
    },
    artifactReader: {
      read: (key: string) => artifacts[key] ?? null,
    },
  });
  return { capturedJobs, strategy };
}

describe("failing-node resolution for runner jobs", () => {
  it("forwards the failing node from the execution artifact when the hook payload has none", async () => {
    const payload = errorTriggerPayload();
    const execution = executionArtifact();
    const workflow = {
      nodes: [
        { name: "Webhook", type: "n8n-nodes-base.webhook" },
        { name: "HTTP Request", type: "n8n-nodes-base.httpRequest" },
      ],
      connections: {},
    };
    const { capturedJobs, strategy } = capturingStrategy({
      "tenant/t/payload": {
        failure_id: "failure-1",
        payload,
        execution,
        workflow,
        timeline: [],
      },
      "tenant/t/execution": execution,
      "tenant/t/workflow": workflow,
    });

    await strategy.execute(
      strategyInput({
        payloadObjectKey: "tenant/t/payload",
        executionObjectKey: "tenant/t/execution",
        workflowObjectKey: "tenant/t/workflow",
        failurePayload: payload,
        patchContext: {
          failurePayload: payload,
          payloadObjectKey: "tenant/t/payload",
          executionObjectKey: "tenant/t/execution",
          workflowObjectKey: "tenant/t/workflow",
        },
      }),
    );

    expect(capturedJobs).toHaveLength(1);
    expect(capturedJobs[0]).toMatchObject({ failingNode: "HTTP Request" });
  });

  it("forwards the failing node from patchContext.failureTimeline when no metadata exists", async () => {
    const { capturedJobs, strategy } = capturingStrategy();
    await strategy.execute(
      strategyInput({
        failurePayload: {},
        patchContext: {
          failurePayload: {},
          failureTimeline: [
            { name: "Webhook", status: "success", error_message: null },
            {
              name: "HTTP Request",
              status: "error",
              error_message: "429",
            },
            { name: "Cleanup", status: "success", error_message: null },
          ],
        },
      }),
    );
    expect(capturedJobs[0]).toMatchObject({ failingNode: "HTTP Request" });
  });

  it("resolves payload metadata aliases and nested wrappers", () => {
    const cases: Array<[unknown, string]> = [
      [{ lastNodeExecuted: "HTTP Request" }, "HTTP Request"],
      [{ last_node_executed: "HTTP Request" }, "HTTP Request"],
      [{ lastNode: "Map" }, "Map"],
      [{ last_node: "Map" }, "Map"],
      [{ node: "Set" }, "Set"],
      [{ nodeName: "Code" }, "Code"],
      [{ node_name: "Code" }, "Code"],
      [{ failingNode: { name: "HTTP Request" } }, "HTTP Request"],
      [{ failing_node: { name: "HTTP Request" } }, "HTTP Request"],
      [{ payload: { node: "Set" } }, "Set"],
      [{ body: { data: { lastNode: "Code" } } }, "Code"],
      [
        {
          execution: {
            data: { resultData: { lastNodeExecuted: "HTTP Request" } },
          },
        },
        "HTTP Request",
      ],
      [{ failure: { failing_node: { name: "HTTP" } } }, "HTTP"],
      [JSON.stringify({ node: "Map" }), "Map"],
    ];
    for (const [payload, expected] of cases) {
      expect(resolveFailingNode({ failurePayloads: [payload] })).toBe(expected);
    }
  });

  it("resolves execution metadata and runData error or last-node fallback", () => {
    expect(
      resolveFailingNode({
        execution: JSON.stringify({
          data: { resultData: { lastNodeExecuted: "HTTP Request" } },
        }),
      }),
    ).toBe("HTTP Request");

    expect(
      resolveFailingNode({
        execution: {
          data: {
            resultData: {
              runData: {
                Webhook: [{ executionStatus: "success" }],
                "HTTP Request": [
                  {
                    executionStatus: "error",
                    error: { message: "429" },
                  },
                ],
              },
            },
          },
        },
      }),
    ).toBe("HTTP Request");

    expect(
      resolveFailingNode({
        execution: {
          data: {
            resultData: {
              lastNodeExecuted: "HTTP Request",
              runData: {
                "HTTP Request": [{ executionStatus: "error" }],
                Cleanup: [{ executionStatus: "success" }],
              },
            },
          },
        },
      }),
    ).toBe("HTTP Request");

    expect(
      resolveFailingNode({
        execution: {
          runData: {
            Webhook: [{ executionStatus: "success" }],
            Cleanup: [{ executionStatus: "success" }],
          },
        },
      }),
    ).toBe("Cleanup");
  });

  it("prefers timeline error nodes, then the last non-not_run node", () => {
    expect(
      resolveFailingNode({
        timeline: [
          { name: "Webhook", status: "success", error_message: null },
          { name: "HTTP Request", status: "error", error_message: "429" },
          { name: "Cleanup", status: "success", error_message: null },
          { name: "Unused", status: "not_run", error_message: null },
        ],
      }),
    ).toBe("HTTP Request");

    expect(
      resolveFailingNode({
        timeline: JSON.stringify([
          { name: "Webhook", status: "success" },
          { name: "HTTP Request", status: "success" },
          { name: "Cleanup", status: "not_run" },
        ]),
      }),
    ).toBe("HTTP Request");
  });

  it("lets explicit input win over payload, execution, and timeline", () => {
    expect(
      resolveFailingNode({
        explicit: { name: "Explicit" },
        failurePayloads: [{ lastNodeExecuted: "Payload" }],
        execution: {
          data: { resultData: { lastNodeExecuted: "Execution" } },
        },
        timeline: [{ name: "Timeline", status: "error" }],
      }),
    ).toBe("Explicit");

    expect(
      resolveFailingNode({ explicit: { failing_node: { name: "Alias" } } }),
    ).toBe("Alias");
    expect(
      resolveFailingNode({ explicit: JSON.stringify({ name: "Json" }) }),
    ).toBe("Json");
    expect(resolveFailingNode({ explicit: "Direct" })).toBe("Direct");
  });

  it("forwards an explicit failing_node alias through the strategy", async () => {
    const { capturedJobs, strategy } = capturingStrategy();
    await strategy.execute(
      strategyInput({
        failing_node: "Set",
        failurePayload: { node: "Payload" },
        patchContext: {
          failurePayload: { node: "Payload" },
          failureTimeline: [{ name: "Timeline", status: "error" }],
        },
      }),
    );
    expect(capturedJobs[0]).toMatchObject({ failingNode: "Set" });
  });

  it("returns null for malformed, cyclic, or node-less inputs and omits failingNode", async () => {
    expect(resolveFailingNode({ explicit: "{not-json" })).toBeNull();
    expect(resolveFailingNode({ failurePayloads: [{ node: "   " }] })).toBeNull();
    expect(resolveFailingNode({ timeline: [{ status: "error" }] })).toBeNull();

    const cyclicPayload: Record<string, unknown> = {};
    cyclicPayload.payload = cyclicPayload;
    expect(resolveFailingNode({ failurePayloads: [cyclicPayload] })).toBeNull();

    const cyclicExplicit: Record<string, unknown> = {};
    cyclicExplicit.name = cyclicExplicit;
    expect(resolveFailingNode({ explicit: cyclicExplicit })).toBeNull();

    const cyclicExecution: Record<string, unknown> = { data: {} };
    (cyclicExecution.data as Record<string, unknown>).execution =
      cyclicExecution;
    expect(resolveFailingNode({ execution: cyclicExecution })).toBeNull();

    const { capturedJobs, strategy } = capturingStrategy();
    await strategy.execute(
      strategyInput({
        failurePayload: {},
        patchContext: { failurePayload: {}, failureTimeline: [] },
      }),
    );
    expect(capturedJobs[0]).not.toHaveProperty("failingNode");
  });
});
