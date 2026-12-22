/**
 * Pure synthetic test-failure contract (issue #415): owns the unique execution
 * prefix, payload marker, deterministic embedded workflow/execution fixture,
 * Error Trigger payload builder, and the resolver that lets capture consume
 * synthetic failures without calling n8n. No I/O or framework imports.
 */

export const TEST_FAILURE_WORKFLOW_ID = "kintsugi-test-failure";
export const TEST_FAILURE_MESSAGE =
  "Kintsugi test failure triggered from the Instances page";
export const TEST_FAILURE_EXECUTION_PREFIX = "kintsugi-test-";
export const TEST_FAILURE_MARKER_KEY = "kintsugi_test_failure";

const TEST_FAILURE_WORKFLOW_NAME = "Kintsugi test failure";
const TEST_FAILURE_TRIGGER_NODE = "Kintsugi Test Trigger";
const TEST_FAILURE_HTTP_NODE = "HTTP Request";
const TEST_FAILURE_HTTP_ERROR = "Request failed with status code 429";
const TEST_FAILURE_HTTP_URL = "https://api.example.test/kintsugi-test";
const FALLBACK_TIMESTAMP = new Date(0);

type UnknownRecord = Record<string, unknown>;

export interface SyntheticTestFailure {
  execution: UnknownRecord;
  workflow: UnknownRecord;
  workflowId: string;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Deterministic two-node workflow ending in a failing HTTP Request call. */
export function buildTestFailureWorkflow(
  at: Date = new Date(),
): UnknownRecord {
  const timestamp = at.toISOString();
  return {
    id: TEST_FAILURE_WORKFLOW_ID,
    name: TEST_FAILURE_WORKFLOW_NAME,
    active: true,
    nodes: [
      {
        id: "node-kintsugi-test-trigger",
        name: TEST_FAILURE_TRIGGER_NODE,
        type: "n8n-nodes-base.manualTrigger",
        typeVersion: 1,
        position: [0, 0],
        parameters: {},
      },
      {
        id: "node-kintsugi-test-http",
        name: TEST_FAILURE_HTTP_NODE,
        type: "n8n-nodes-base.httpRequest",
        typeVersion: 4.2,
        position: [220, 0],
        parameters: {
          method: "GET",
          url: TEST_FAILURE_HTTP_URL,
          options: {},
        },
      },
    ],
    connections: {
      [TEST_FAILURE_TRIGGER_NODE]: {
        main: [[{ node: TEST_FAILURE_HTTP_NODE, type: "main", index: 0 }]],
      },
    },
    settings: {},
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/** Deterministic failed n8n execution matching the HTTP 429 fixture shape. */
export function buildTestFailureExecution(
  executionId: string,
  at: Date = new Date(),
): UnknownRecord {
  const timestamp = at.toISOString();
  const startTime = at.getTime();
  return {
    id: executionId,
    workflowId: TEST_FAILURE_WORKFLOW_ID,
    status: "error",
    mode: "trigger",
    finished: true,
    startedAt: timestamp,
    stoppedAt: timestamp,
    error: { message: TEST_FAILURE_MESSAGE },
    data: {
      resultData: {
        lastNodeExecuted: TEST_FAILURE_HTTP_NODE,
        error: { message: TEST_FAILURE_HTTP_ERROR },
        runData: {
          [TEST_FAILURE_TRIGGER_NODE]: [
            {
              executionStatus: "success",
              startTime,
              data: {
                main: [[{ json: { testFailure: true } }]],
              },
            },
          ],
          [TEST_FAILURE_HTTP_NODE]: [
            {
              executionStatus: "error",
              startTime,
              error: { message: TEST_FAILURE_HTTP_ERROR },
              data: {
                main: [
                  [
                    {
                      json: {
                        statusCode: 429,
                        error: "Too Many Requests",
                        message: "Rate limit exceeded",
                      },
                    },
                  ],
                ],
              },
            },
          ],
        },
      },
    },
  };
}

/** Synthetic Error Trigger payload with a unique `kintsugi-test-<id>` execution. */
export function buildTestFailurePayload(
  executionId: string,
  at: Date = new Date(),
): UnknownRecord {
  const timestamp = at.toISOString();
  return {
    [TEST_FAILURE_MARKER_KEY]: true,
    execution_id: executionId,
    workflow_id: TEST_FAILURE_WORKFLOW_ID,
    workflow_name: TEST_FAILURE_WORKFLOW_NAME,
    error_message: TEST_FAILURE_MESSAGE,
    execution: buildTestFailureExecution(executionId, at),
    workflow: buildTestFailureWorkflow(at),
    triggered_at: timestamp,
  };
}

function parseTriggeredAt(payload: UnknownRecord): Date {
  const value = payload.triggered_at;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return FALLBACK_TIMESTAMP;
}

function embeddedWorkflowId(
  workflow: UnknownRecord,
  payloadWorkflowId: unknown,
): string {
  return (
    nonEmptyString(workflow.id) ??
    nonEmptyString(payloadWorkflowId) ??
    TEST_FAILURE_WORKFLOW_ID
  );
}

/**
 * Resolves a synthetic test failure's embedded workflow/execution. Returns
 * null for normal webhook payloads; marked payloads use embedded data when
 * present, and legacy `kintsugi-test-` rows rebuild the deterministic fixture.
 */
export function resolveSyntheticTestFailure(
  payload: unknown,
  executionId: string,
): SyntheticTestFailure | null {
  const record = isRecord(payload) ? payload : {};
  const marked = record[TEST_FAILURE_MARKER_KEY] === true;
  const legacy = executionId.startsWith(TEST_FAILURE_EXECUTION_PREFIX);
  if (!marked && !legacy) return null;

  if (isRecord(record.execution) && isRecord(record.workflow)) {
    return {
      execution: record.execution,
      workflow: record.workflow,
      workflowId: embeddedWorkflowId(record.workflow, record.workflow_id),
    };
  }

  const at = parseTriggeredAt(record);
  return {
    execution: buildTestFailureExecution(executionId, at),
    workflow: buildTestFailureWorkflow(at),
    workflowId: TEST_FAILURE_WORKFLOW_ID,
  };
}
