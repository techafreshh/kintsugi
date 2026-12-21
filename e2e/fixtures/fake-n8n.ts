/**
 * Stateful loopback n8n v2 API fake for the E2E vertical slice. It checks
 * the API key on `/api/v1/*`, answers the onboarding probe, serves the
 * failing execution/workflow, records exactly one PUT -> publish sequence,
 * reports publication status, and exposes the follow-up successful execution
 * only after publish so post-publish verification can select it.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  FAILURE_EXECUTION_ID,
  FOLLOWUP_EXECUTION_ID,
  WORKFLOW_ID,
  WORKFLOW_NAME,
  createFailingExecutionFixture,
  createFollowUpSuccessExecution,
  createWorkflowFixture,
} from "./fixture-data.js";
import type { FakeN8nSnapshot } from "./state.js";

type UnknownRecord = Record<string, unknown>;

const MAX_BODY_BYTES = 1_000_000;

export interface FakeN8n {
  readonly url: string;
  readonly stateUrl: string;
  snapshot(): FakeN8nSnapshot;
  close(): Promise<void>;
}

export interface FakeN8nOptions {
  apiKey: string;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function respond(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<
  | { ok: true; value: UnknownRecord }
  | { ok: false; status: number }
> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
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
    const parsed = JSON.parse(text) as unknown;
    return isRecord(parsed)
      ? { ok: true, value: parsed }
      : { ok: false, status: 400 };
  } catch {
    return { ok: false, status: 400 };
  }
}

function isWorkflowPath(pathname: string): boolean {
  return pathname === "/api/v1/workflows";
}

function workflowIdFromPath(pathname: string, suffix = ""): string | null {
  const prefix = "/api/v1/workflows/";
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (suffix !== "") {
    if (!rest.endsWith(suffix)) return null;
    const raw = rest.slice(0, -suffix.length);
    if (raw === "" || raw.includes("/")) return null;
    return decodeURIComponent(raw);
  }
  if (rest === "" || rest.includes("/")) return null;
  return decodeURIComponent(rest);
}

export async function startFakeN8n(options: FakeN8nOptions): Promise<FakeN8n> {
  const apiKey = options.apiKey;
  const snapshot: FakeN8nSnapshot = {
    probe: 0,
    getExecution: 0,
    getWorkflow: 0,
    updateWorkflow: 0,
    publishWorkflow: 0,
    publicationStatus: 0,
    listExecutions: 0,
    invalidAuth: 0,
    requests: [],
    versions: {
      current: "v1",
      active: "v1",
      publishedVersionId: null,
    },
    published: false,
    publishedAt: null,
  };
  let publishedAtMs = 0;
  let liveWorkflow: UnknownRecord = createWorkflowFixture("v1", 1);
  let versionCounter = 1;

  function currentWorkflow(): UnknownRecord {
    return {
      ...liveWorkflow,
      id: WORKFLOW_ID,
      versionId: snapshot.versions.current,
      activeVersionId: snapshot.versions.active,
    };
  }

  async function handle(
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

    if (pathname === "/__e2e/state") {
      respond(res, 200, snapshot);
      return;
    }
    snapshot.requests.push({ method, path: pathname });

    if (pathname === "/api/v1" || pathname.startsWith("/api/v1/")) {
      const incomingKey = req.headers["x-n8n-api-key"];
      if (typeof incomingKey !== "string" || incomingKey !== apiKey) {
        snapshot.invalidAuth += 1;
        respond(res, 401, { message: "unauthorized" });
        return;
      }
    } else {
      respond(res, 404, { message: "not found" });
      return;
    }

    if (method === "GET" && isWorkflowPath(pathname)) {
      snapshot.probe += 1;
      respond(res, 200, {
        data: [{ id: WORKFLOW_ID, name: WORKFLOW_NAME, active: true }],
        nextCursor: null,
        scopes: ["workflows:read", "workflows:write", "executions:read"],
      });
      return;
    }

    if (method === "GET" && pathname === "/api/v1/executions") {
      snapshot.listExecutions += 1;
      const executions =
        snapshot.published && snapshot.publishedAt !== null
          ? [createFollowUpSuccessExecution(publishedAtMs)]
          : [];
      respond(res, 200, { data: executions, nextCursor: null });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/v1/executions/")) {
      snapshot.getExecution += 1;
      const rawId = pathname.slice("/api/v1/executions/".length);
      let executionId = "";
      try {
        executionId = decodeURIComponent(rawId);
      } catch {
        respond(res, 400, { message: "bad execution id" });
        return;
      }
      if (executionId === FAILURE_EXECUTION_ID) {
        respond(res, 200, createFailingExecutionFixture());
        return;
      }
      if (executionId === FOLLOWUP_EXECUTION_ID && snapshot.published) {
        respond(
          res,
          200,
          createFollowUpSuccessExecution(publishedAtMs),
        );
        return;
      }
      respond(res, 404, { message: "execution not found" });
      return;
    }

    if (method === "GET" && pathname.endsWith("/publication-status")) {
      const workflowId = workflowIdFromPath(
        pathname,
        "/publication-status",
      );
      if (workflowId !== WORKFLOW_ID) {
        respond(res, 404, { message: "workflow not found" });
        return;
      }
      snapshot.publicationStatus += 1;
      const active =
        snapshot.versions.publishedVersionId ?? snapshot.versions.active;
      respond(res, 200, {
        status: "published",
        versionId: active,
        liveVersionId: active,
        pendingVersionId: null,
        triggers: [],
      });
      return;
    }

    if (method === "POST" && pathname.endsWith("/publish")) {
      const workflowId = workflowIdFromPath(pathname, "/publish");
      if (workflowId !== WORKFLOW_ID) {
        respond(res, 404, { message: "workflow not found" });
        return;
      }
      const body = await readJsonBody(req);
      if (!body.ok) {
        respond(res, body.status, { message: "invalid body" });
        return;
      }
      const requestedVersion =
        typeof body.value.versionId === "string" &&
        body.value.versionId.trim() !== ""
          ? body.value.versionId.trim()
          : snapshot.versions.current;
      snapshot.publishWorkflow += 1;
      snapshot.versions.active = requestedVersion;
      snapshot.versions.publishedVersionId = requestedVersion;
      snapshot.published = true;
      publishedAtMs = Date.now();
      snapshot.publishedAt = new Date(publishedAtMs).toISOString();
      liveWorkflow = { ...liveWorkflow, active: true };
      respond(res, 200, {
        id: WORKFLOW_ID,
        name: liveWorkflow.name ?? WORKFLOW_NAME,
        active: true,
        activeVersionId: requestedVersion,
        versionId: requestedVersion,
      });
      return;
    }

    if (method === "GET" && pathname.includes("/versions/")) {
      const rawVersion = pathname.slice(pathname.lastIndexOf("/") + 1);
      if (rawVersion === "") {
        respond(res, 404, { message: "version not found" });
        return;
      }
      respond(res, 200, {
        ...currentWorkflow(),
        versionId: decodeURIComponent(rawVersion),
        workflowId: WORKFLOW_ID,
      });
      return;
    }

    if (method === "GET") {
      const workflowId = workflowIdFromPath(pathname);
      if (workflowId === WORKFLOW_ID) {
        snapshot.getWorkflow += 1;
        respond(res, 200, currentWorkflow());
        return;
      }
    }

    if (method === "PUT") {
      const workflowId = workflowIdFromPath(pathname);
      if (workflowId === WORKFLOW_ID) {
        const body = await readJsonBody(req);
        if (!body.ok) {
          respond(res, body.status, { message: "invalid body" });
          return;
        }
        snapshot.updateWorkflow += 1;
        versionCounter += 1;
        const nextVersion = `v${versionCounter}`;
        liveWorkflow = {
          ...liveWorkflow,
          ...body.value,
          id: WORKFLOW_ID,
          versionId: nextVersion,
          activeVersionId: snapshot.versions.active,
          versionCounter,
          updatedAt: new Date().toISOString(),
        };
        snapshot.versions.current = nextVersion;
        respond(res, 200, currentWorkflow());
        return;
      }
    }

    respond(res, 404, { message: "not found" });
  }

  let closePromise: Promise<void> | null = null;
  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      respond(res, 500, { message: "fake n8n error" });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;

  function close(): Promise<void> {
    if (closePromise === null) {
      closePromise = new Promise<void>((resolveClose) => {
        server.closeAllConnections();
        server.close(() => resolveClose());
      });
    }
    return closePromise;
  }

  return {
    url,
    stateUrl: `${url}/__e2e/state`,
    snapshot: () => JSON.parse(JSON.stringify(snapshot)) as FakeN8nSnapshot,
    close,
  };
}
