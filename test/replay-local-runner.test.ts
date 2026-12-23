import { describe, expect, it } from "vitest";
import {
  REPLAY_ASSERTION_TYPES,
  buildCassetteFromExecution,
  createDefaultAssertions,
  createLocalRunnerClient,
  createRunnerStrategies,
  createRunnerStrategy,
  type ReplayStrategyInput,
} from "../apps/server/src/replay/index.js";
import { buildTestFailurePayload } from "../apps/server/src/capture/test-failure-payload.js";
import { applyPatchOps } from "../packages/core/src/patchOps.js";

const NOW = "2026-03-05T10:00:00.000Z";
const TENANT = "11111111-1111-4111-8111-111111111111";

const setNodeWorkflow = () => ({
  id: "wf-local-runner-set",
  name: "Local Set Mapping",
  nodes: [
    {
      id: "webhook-1",
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      parameters: { path: "contact", httpMethod: "POST" },
    },
    {
      id: "map-1",
      name: "Map",
      type: "n8n-nodes-base.set",
      typeVersion: 3.4,
      parameters: {
        assignments: {
          assignments: [
            {
              id: "email",
              name: "email",
              value: "={{ $json.email }}",
              type: "string",
            },
          ],
        },
      },
    },
  ],
  connections: {
    Webhook: {
      main: [[{ node: "Map", type: "main", index: 0 }]],
    },
  },
});

const httpWorkflow = (url: string) => ({
  id: "wf-local-runner-http",
  name: "Local HTTP Call",
  nodes: [
    {
      id: "webhook-1",
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      parameters: { path: "orders", httpMethod: "POST" },
    },
    {
      id: "fetch-1",
      name: "Fetch Orders",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      parameters: { method: "GET", url, options: {} },
    },
  ],
  connections: {
    Webhook: {
      main: [[{ node: "Fetch Orders", type: "main", index: 0 }]],
    },
  },
});

function strategyInput(
  patchedWorkflow: Record<string, unknown>,
  overrides: Partial<ReplayStrategyInput> = {},
): ReplayStrategyInput {
  return {
    tenantId: TENANT,
    replayId: "22222222-2222-4222-8222-222222222222",
    patchId: "33333333-3333-4333-8333-333333333333",
    failureId: "44444444-4444-4444-8444-444444444444",
    runnerType: "runner",
    patch: { patchedWorkflow },
    assertions: createDefaultAssertions(),
    startedAt: NOW,
    ...overrides,
  };
}

describe("embedded local runner replay client", () => {
  it("executes a patched Set-node workflow without runner URL or token secret", async () => {
    const strategies = createRunnerStrategies({
      client: createLocalRunnerClient({ env: {} }),
    });
    expect(strategies.map((strategy) => strategy.name)).toEqual([
      "runner",
      "test-run",
      "retry",
    ]);
    const runner = strategies.find((strategy) => strategy.name === "runner");
    if (runner === undefined) throw new Error("runner strategy missing");

    const execution = await runner.execute(
      strategyInput(setNodeWorkflow(), {
        payload: { email: "ada@example.test", invoiceId: "inv-1" },
      }),
    );
    const assertions = execution.assertions as Array<{
      name: string;
      passed: boolean;
    }>;
    expect(execution.outcome).toBe("passed");
    expect(assertions).toHaveLength(REPLAY_ASSERTION_TYPES.length);
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(assertions.every((assertion) => assertion.passed)).toBe(true);
    expect(execution.violations).toBe(0);
    expect(Number(execution.mockedCalls ?? execution.mocked_calls)).toBe(0);
  });

  it("routes HTTP nodes through the loopback cassette proxy and passes matched calls", async () => {
    const url = "https://api.example.test/orders";
    const strategy = createRunnerStrategy({
      client: createLocalRunnerClient({ env: {} }),
    });
    const execution = await strategy.execute(
      strategyInput(httpWorkflow(url), {
        cassette: [
          {
            request: { method: "GET", url },
            response: {
              status: 200,
              headers: { "content-type": "application/json" },
              body: { orders: [{ id: 1 }] },
            },
          },
        ],
        assertions: createDefaultAssertions().map((assertion) =>
          assertion.name === "expected_downstream_call_counts"
            ? { ...assertion, expected: { [url]: 1 } }
            : assertion,
        ),
      }),
    );
    const assertions = execution.assertions as Array<{
      name: string;
      passed: boolean;
    }>;
    expect(execution.outcome).toBe("passed");
    expect(execution.violations).toBe(0);
    expect(Number(execution.mockedCalls ?? execution.mocked_calls)).toBe(1);
    expect(assertions.every((assertion) => assertion.passed)).toBe(true);
  });

  it("passes a synthetic test-failure 429 replay after the set_retry patch", async () => {
    const payload = buildTestFailurePayload("kintsugi-test-474");
    const workflow = payload.workflow as Record<string, unknown>;
    const execution = payload.execution as Record<string, unknown>;
    const patchedWorkflow = applyPatchOps(workflow, [
      { op: "set_retry", nodeId: "HTTP Request", retries: 3, retryOnFail: true },
    ]);
    const patchedCassette = buildCassetteFromExecution(execution, patchedWorkflow).entries;
    expect(patchedCassette).toHaveLength(1);
    expect(patchedCassette[0]?.status).toBe(429);

    const strategy = createRunnerStrategy({
      client: createLocalRunnerClient({ env: {} }),
    });
    const patched = await strategy.execute(
      strategyInput(patchedWorkflow, {
        cassette: patchedCassette,
        payload: { testFailure: true },
      }),
    );
    const assertions = patched.assertions as Array<{ name: string; passed: boolean }>;
    expect(patched.outcome).toBe("passed");
    expect(patched.violations).toBe(0);
    expect(Number(patched.mockedCalls ?? patched.mocked_calls)).toBe(2);
    expect(assertions.map((assertion) => assertion.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(assertions.every((assertion) => assertion.passed)).toBe(true);
    expect(
      assertions.find((assertion) => assertion.name === "failing_node_succeeds")?.passed,
    ).toBe(true);
    expect(
      assertions.find((assertion) => assertion.name === "output_shape")?.passed,
    ).toBe(true);

    const unpatchedCassette = buildCassetteFromExecution(execution, workflow).entries;
    const unpatched = await strategy.execute(
      strategyInput(workflow, {
        cassette: unpatchedCassette,
        payload: { testFailure: true },
      }),
    );
    const unpatchedAssertions = unpatched.assertions as Array<{
      name: string;
      passed: boolean;
    }>;
    expect(unpatched.outcome).toBe("failed");
    expect(unpatched.violations).toBe(0);
    expect(Number(unpatched.mockedCalls ?? unpatched.mocked_calls)).toBe(1);
    expect(
      unpatchedAssertions.find((assertion) => assertion.name === "failing_node_succeeds")
        ?.passed,
    ).toBe(false);
    expect(
      unpatchedAssertions.find((assertion) => assertion.name === "output_shape")?.passed,
    ).toBe(false);
  });

  it("records unmatched outbound requests as violations without live egress", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("live egress attempted");
    }) as typeof fetch;
    try {
      const strategy = createRunnerStrategy({
        client: createLocalRunnerClient({ env: {} }),
      });
      const execution = await strategy.execute(
        strategyInput(httpWorkflow("https://live.example.test/unmatched"), {
          cassette: [],
        }),
      );
      const assertions = execution.assertions as Array<{
        name: string;
        passed: boolean;
      }>;
      expect(execution.outcome).toBe("failed");
      expect(execution.violations).toBe(1);
      expect(
        assertions.find((assertion) => assertion.name === "zero_live_outbound_calls")
          ?.passed,
      ).toBe(false);
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
