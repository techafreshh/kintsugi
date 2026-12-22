/**
 * Loopback n8n v2 fake for the issue #115 reliability suite: API-key auth,
 * deterministic execution/workflow fixtures, an optional one-shot hold on
 * execution fetches (worker-kill crash tests), versioned workflow PUTs, and
 * POST /publish with public-API `Idempotency-Key` response caching and
 * concurrent same-key coalescing so effective publishes can be counted.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

type UnknownRecord = Record<string, unknown>;

const MAX_BODY_BYTES = 1_000_000;
export const RELIABILITY_WORKFLOW_ID = "wf-reliability-orders";

export interface FakeN8nRequest {
  method: string;
  path: string;
  idempotencyKey: string | null;
}

export interface FakeN8nSnapshot {
  effectivePublishes: number;
  publishRequests: number;
  publishCacheHits: number;
  executionFetches: number;
  heldExecutionFetches: number;
  workflowReads: number;
  workflowUpdates: number;
  publicationStatusReads: number;
  testRunCreates: number;
  testRunReads: number;
  invalidAuth: number;
  currentVersionId: string;
  activeVersionId: string;
  publishedVersionId: string | null;
  publicationStatus: string;
  requests: FakeN8nRequest[];
}

export interface FakeN8nFailureOptions {
  statusCode?: number;
  message?: string;
}

export interface FakeN8nOptions {
  apiKey: string;
  workflowId?: string;
  publishDelayMs?: number;
  evaluationTrigger?: boolean;
  failure?: FakeN8nFailureOptions;
  workflow?: UnknownRecord;
  execution?: UnknownRecord;
}

export interface FakeN8n {
  readonly url: string;
  readonly apiKey: string;
  readonly workflowId: string;
  snapshot(): FakeN8nSnapshot;
  holdNextExecution(): void;
  waitForExecutionHold(timeoutMs?: number): Promise<string>;
  releaseHeldExecutions(): void;
  close(): Promise<void>;
}

interface HeldExecution {
  executionId: string;
  release: () => void;
}

interface CachedResponse {
  status: number;
  body: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const HTTP_STATUS_TEXT: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Payload Too Large",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

function createWorkflowFixture(
  workflowId: string,
  versionId: string,
  evaluationTrigger = false,
): UnknownRecord {
  const nodes: UnknownRecord[] = [
    {
      id: "node-webhook",
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      parameters: { path: "reliability", httpMethod: "POST" },
    },
    {
      id: "node-http",
      name: "HTTP Request",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [220, 0],
      parameters: {
        method: "GET",
        url: "https://api.example.test/orders",
        options: {},
      },
      credentials: { http: { id: "cred-1", name: "Orders API" } },
    },
  ];
  if (evaluationTrigger) {
    nodes.push({
      id: "node-evaluation",
      name: "Evaluation",
      type: "n8n-nodes-base.evaluationTrigger",
      typeVersion: 1,
      position: [440, 0],
      parameters: {},
    });
  }
  return {
    id: workflowId,
    name: "Reliability Orders",
    active: true,
    versionId,
    activeVersionId: versionId,
    versionCounter: 1,
    nodes,
    connections: {
      Webhook: {
        main: [[{ node: "HTTP Request", type: "main", index: 0 }]],
      },
    },
    settings: {},
  };
}

function failureFixtureDetails(
  failure: FakeN8nFailureOptions | undefined,
): { statusCode: number; message: string; error: string } {
  const statusCode = failure?.statusCode ?? 401;
  const message =
    failure?.message ??
    (statusCode === 401
      ? "Request failed with status code 401"
      : `Request failed with status code ${statusCode}`);
  return {
    statusCode,
    message,
    error: HTTP_STATUS_TEXT[statusCode] ?? message,
  };
}

function createExecutionFixture(
  executionId: string,
  workflowId: string,
  failure?: FakeN8nFailureOptions,
): UnknownRecord {
  const details = failureFixtureDetails(failure);
  return {
    id: executionId,
    workflowId,
    status: "error",
    mode: "trigger",
    finished: true,
    startedAt: "2026-01-01T00:00:00.000Z",
    stoppedAt: "2026-01-01T00:00:01.000Z",
    data: {
      resultData: {
        lastNodeExecuted: "HTTP Request",
        runData: {
          "HTTP Request": [
            {
              executionStatus: "error",
              error: { message: details.message },
              data: {
                main: [
                  [
                    {
                      json: {
                        statusCode: details.statusCode,
                        error: details.error,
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
    credentials: { shared: { id: "exec-cred" } },
  };
}

function createTestRunFixture(
  runId: string,
  workflowId: string,
): UnknownRecord {
  return {
    id: runId,
    workflowId,
    status: "completed",
    outcome: "passed",
    finalResult: "success",
    assertions: [],
    metrics: { mockedCalls: 2, violations: 0, durationMs: 120 },
  };
}

function headerString(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === "string") {
    return raw[0];
  }
  return null;
}

function respond(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  } catch {
    // The caller may have been SIGKILLed while a held response was pending.
  }
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<{ ok: true; value: UnknownRecord } | { ok: false; status: number }> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > MAX_BODY_BYTES) return { ok: false, status: 413 };
      chunks.push(buffer);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text === "") return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed)
      ? { ok: true, value: parsed }
      : { ok: false, status: 400 };
  } catch {
    return { ok: false, status: 400 };
  }
}

interface WorkflowPath {
  workflowId: string;
  suffix: string;
}

function parseWorkflowPath(pathname: string): WorkflowPath | null {
  const prefix = "/api/v1/workflows/";
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (rest === "") return null;
  const slash = rest.indexOf("/");
  const rawId = slash === -1 ? rest : rest.slice(0, slash);
  try {
    const workflowId = decodeURIComponent(rawId);
    if (workflowId === "") return null;
    return {
      workflowId,
      suffix: slash === -1 ? "" : rest.slice(slash),
    };
  } catch {
    return null;
  }
}

export async function startFakeN8n(
  options: FakeN8nOptions,
): Promise<FakeN8n> {
  const apiKey = options.apiKey;
  const workflowId = options.workflowId ?? RELIABILITY_WORKFLOW_ID;
  const publishDelayMs = Math.max(0, options.publishDelayMs ?? 0);
  const requests: FakeN8nRequest[] = [];
  const held: HeldExecution[] = [];
  const holdWaiters: Array<(executionId: string) => void> = [];
  const versions = new Map<string, UnknownRecord>();
  const publishCache = new Map<string, Promise<CachedResponse>>();
  const updateCache = new Map<string, Promise<CachedResponse>>();

  let effectivePublishes = 0;
  let publishRequests = 0;
  let publishCacheHits = 0;
  let executionFetches = 0;
  let heldExecutionFetches = 0;
  let workflowReads = 0;
  let workflowUpdates = 0;
  let publicationStatusReads = 0;
  let testRunCreates = 0;
  let testRunReads = 0;
  let invalidAuth = 0;
  let holdNextCount = 0;
  let versionCounter = 1;
  let currentVersionId = "v1";
  let activeVersionId = "v1";
  let publishedVersionId: string | null = null;
  let publicationStatus = "not_published";
  let liveWorkflow: UnknownRecord = options.workflow !== undefined
    ? options.workflow
    : createWorkflowFixture(
        workflowId,
        "v1",
        options.evaluationTrigger === true,
      );
  versions.set("v1", liveWorkflow);

  function currentWorkflow(): UnknownRecord {
    return {
      ...liveWorkflow,
      id: workflowId,
      versionId: currentVersionId,
      activeVersionId,
      versionCounter,
    };
  }

  async function performPublish(versionId: string): Promise<CachedResponse> {
    if (publishDelayMs > 0) await sleep(publishDelayMs);
    effectivePublishes += 1;
    publishedVersionId = versionId;
    activeVersionId = versionId;
    publicationStatus = "published";
    liveWorkflow = { ...liveWorkflow, active: true };
    return {
      status: 200,
      body: {
        id: workflowId,
        name: String(liveWorkflow.name ?? "Reliability Orders"),
        active: true,
        activeVersionId: versionId,
        versionId,
      },
    };
  }

  function publishFor(
    idempotencyKey: string | null,
    requestedVersion: string,
  ): Promise<CachedResponse> {
    if (idempotencyKey === null) {
      return performPublish(requestedVersion);
    }
    const cached = publishCache.get(idempotencyKey);
    if (cached !== undefined) {
      publishCacheHits += 1;
      return cached;
    }
    const pending = performPublish(requestedVersion);
    publishCache.set(idempotencyKey, pending);
    return pending;
  }

  async function route(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      respond(res, 400, { message: "bad request" });
      return;
    }
    if (!pathname.startsWith("/api/v1")) {
      respond(res, 404, { message: "not found" });
      return;
    }
    if (headerString(req, "x-n8n-api-key") !== apiKey) {
      invalidAuth += 1;
      respond(res, 401, { message: "unauthorized" });
      return;
    }
    requests.push({
      method,
      path: pathname,
      idempotencyKey: headerString(req, "idempotency-key"),
    });

    if (method === "GET" && pathname === "/api/v1/workflows") {
      respond(res, 200, {
        data: [{ id: workflowId, name: "Reliability Orders", active: true }],
        nextCursor: null,
        scopes: ["workflows:read", "workflows:write", "executions:read"],
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/v1/executions/")) {
      executionFetches += 1;
      let executionId = "";
      try {
        executionId = decodeURIComponent(
          pathname.slice("/api/v1/executions/".length),
        );
      } catch {
        respond(res, 400, { message: "bad execution id" });
        return;
      }
      if (executionId === "") {
        respond(res, 404, { message: "execution not found" });
        return;
      }
      if (holdNextCount > 0) {
        holdNextCount -= 1;
        heldExecutionFetches += 1;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        held.push({ executionId, release });
        const waiter = holdWaiters.shift();
        waiter?.(executionId);
        await gate;
      }
      const execution = options.execution !== undefined
        ? { ...options.execution, id: executionId, workflowId }
        : createExecutionFixture(executionId, workflowId, options.failure);
      respond(res, 200, execution);
      return;
    }

    const workflowPath = parseWorkflowPath(pathname);
    if (workflowPath !== null && workflowPath.workflowId === workflowId) {
      if (
        method === "GET" &&
        workflowPath.suffix === "/publication-status"
      ) {
        publicationStatusReads += 1;
        respond(res, 200, {
          status: publicationStatus,
          versionId: publishedVersionId,
          liveVersionId: activeVersionId,
          pendingVersionId: null,
          triggers: [],
        });
        return;
      }
      if (method === "POST" && workflowPath.suffix === "/publish") {
        const body = await readJsonBody(req);
        if (!body.ok) {
          respond(res, body.status, { message: "invalid body" });
          return;
        }
        publishRequests += 1;
        const rawVersion = body.value.versionId;
        const requestedVersion =
          typeof rawVersion === "string" && rawVersion.trim() !== ""
            ? rawVersion.trim()
            : currentVersionId;
        const outcome = await publishFor(
          headerString(req, "idempotency-key"),
          requestedVersion,
        );
        respond(res, outcome.status, outcome.body);
        return;
      }
      if (method === "POST" && workflowPath.suffix === "/test-runs") {
        const body = await readJsonBody(req);
        if (!body.ok) {
          respond(res, body.status, { message: "invalid body" });
          return;
        }
        testRunCreates += 1;
        respond(
          res,
          201,
          createTestRunFixture(`test-run-${testRunCreates}`, workflowId),
        );
        return;
      }
      if (method === "GET" && workflowPath.suffix === "/test-runs") {
        testRunReads += 1;
        respond(res, 200, {
          data: [createTestRunFixture("test-run-1", workflowId)],
          nextCursor: null,
        });
        return;
      }
      if (
        method === "GET" &&
        workflowPath.suffix.startsWith("/test-runs/")
      ) {
        testRunReads += 1;
        const rawRunId = workflowPath.suffix.slice("/test-runs/".length);
        let runId = "";
        try {
          runId = decodeURIComponent(rawRunId);
        } catch {
          respond(res, 400, { message: "bad test run id" });
          return;
        }
        if (runId === "") {
          respond(res, 404, { message: "test run not found" });
          return;
        }
        respond(res, 200, createTestRunFixture(runId, workflowId));
        return;
      }
      if (method === "GET" && workflowPath.suffix.startsWith("/versions/")) {
        const versionId = decodeURIComponent(
          workflowPath.suffix.slice("/versions/".length),
        );
        const version = versions.get(versionId) ?? liveWorkflow;
        respond(res, 200, {
          ...version,
          versionId,
          workflowId,
        });
        return;
      }
      if (method === "GET" && workflowPath.suffix === "") {
        workflowReads += 1;
        respond(res, 200, currentWorkflow());
        return;
      }
      if (method === "PUT" && workflowPath.suffix === "") {
        const body = await readJsonBody(req);
        if (!body.ok) {
          respond(res, body.status, { message: "invalid body" });
          return;
        }
        const updateKey = headerString(req, "idempotency-key");
        const cachedUpdate =
          updateKey === null ? undefined : updateCache.get(updateKey);
        if (cachedUpdate !== undefined) {
          const outcome = await cachedUpdate;
          respond(res, outcome.status, outcome.body);
          return;
        }
        const pendingUpdate = (async (): Promise<CachedResponse> => {
          workflowUpdates += 1;
          versionCounter += 1;
          currentVersionId = `v${versionCounter}`;
          liveWorkflow = {
            ...liveWorkflow,
            ...body.value,
            id: workflowId,
            versionId: currentVersionId,
            activeVersionId,
            versionCounter,
            updatedAt: new Date().toISOString(),
          };
          versions.set(currentVersionId, liveWorkflow);
          return { status: 200, body: currentWorkflow() };
        })();
        if (updateKey !== null) updateCache.set(updateKey, pendingUpdate);
        const outcome = await pendingUpdate;
        respond(res, outcome.status, outcome.body);
        return;
      }
    }

    respond(res, 404, { message: "not found" });
  }

  let closePromise: Promise<void> | null = null;
  const server: Server = createServer((req, res) => {
    void route(req, res).catch(() => {
      respond(res, 500, { message: "fake n8n error" });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;

  function releaseHeldExecutions(): void {
    const items = held.splice(0);
    for (const item of items) item.release();
  }

  function waitForExecutionHold(timeoutMs = 20_000): Promise<string> {
    const existing = held[held.length - 1];
    if (existing !== undefined) return Promise.resolve(existing.executionId);
    return new Promise<string>((resolve, reject) => {
      const onHold = (executionId: string): void => {
        clearTimeout(timer);
        resolve(executionId);
      };
      const timer = setTimeout(() => {
        const index = holdWaiters.indexOf(onHold);
        if (index >= 0) holdWaiters.splice(index, 1);
        reject(new Error("timed out waiting for a held execution fetch"));
      }, timeoutMs);
      holdWaiters.push(onHold);
    });
  }

  function close(): Promise<void> {
    if (closePromise === null) {
      closePromise = new Promise<void>((resolve) => {
        releaseHeldExecutions();
        server.closeIdleConnections();
        server.closeAllConnections();
        server.close(() => resolve());
      });
    }
    return closePromise;
  }

  return {
    url,
    apiKey,
    workflowId,
    snapshot: () => ({
      effectivePublishes,
      publishRequests,
      publishCacheHits,
      executionFetches,
      heldExecutionFetches,
      workflowReads,
      workflowUpdates,
      publicationStatusReads,
      testRunCreates,
      testRunReads,
      invalidAuth,
      currentVersionId,
      activeVersionId,
      publishedVersionId,
      publicationStatus,
      requests: requests.map((request) => ({ ...request })),
    }),
    holdNextExecution(): void {
      holdNextCount += 1;
    },
    waitForExecutionHold,
    releaseHeldExecutions,
    close,
  };
}
