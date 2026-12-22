import { describe, expect, it } from "vitest";
import {
  REPLAY_ASSERTION_TYPES,
  createDefaultAssertions,
  createLocalRunnerClient,
  createRunnerStrategies,
  createRunnerStrategy,
  type ReplayStrategyInput,
} from "../apps/server/src/replay/index.js";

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
