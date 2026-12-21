/**
 * Loopback customer-runner fake for the E2E vertical slice. It verifies the
 * HS256 signed replay job token (embedded or detached digest) from the shared
 * secret, records one job, and returns a passing report with all five standard
 * assertions evaluated true, zero violations, and one mocked call.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { EXPECTED_ASSERTION_NAMES } from "./fixture-data.js";
import type { FakeRunnerSnapshot } from "./state.js";

type UnknownRecord = Record<string, unknown>;

const MAX_BODY_BYTES = 2_000_000;

export interface FakeRunner {
  readonly url: string;
  readonly stateUrl: string;
  snapshot(): FakeRunnerSnapshot;
  close(): Promise<void>;
}

export interface FakeRunnerOptions {
  secret: string;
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
): Promise<{ ok: true; value: UnknownRecord } | { ok: false; status: number }> {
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
  if (text === "") return { ok: false, status: 400 };
  try {
    const parsed = JSON.parse(text) as unknown;
    return isRecord(parsed)
      ? { ok: true, value: parsed }
      : { ok: false, status: 400 };
  } catch {
    return { ok: false, status: 400 };
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((entry) => (entry === undefined ? "null" : canonicalJson(entry)))
      .join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as UnknownRecord;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return "null";
}

function digestJob(job: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(job), "utf8")
    .digest("hex");
}

function decodePart(part: string): string | null {
  try {
    return Buffer.from(part, "base64url").toString("utf8");
  } catch {
    return null;
  }
}

interface VerifiedToken {
  ok: true;
  payload: UnknownRecord;
}

interface RejectedToken {
  ok: false;
  reason: string;
}

function verifyToken(
  token: string,
  secret: string,
  bodyJob: UnknownRecord | null,
): VerifiedToken | RejectedToken {
  if (token.trim() === "") return { ok: false, reason: "missing_token" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (
    encodedHeader === undefined ||
    encodedPayload === undefined ||
    encodedSignature === undefined ||
    encodedHeader === "" ||
    encodedPayload === "" ||
    encodedSignature === ""
  ) {
    return { ok: false, reason: "malformed" };
  }
  const headerText = decodePart(encodedHeader);
  const payloadText = decodePart(encodedPayload);
  if (headerText === null || payloadText === null) {
    return { ok: false, reason: "malformed" };
  }
  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(headerText) as unknown;
    payload = JSON.parse(payloadText) as unknown;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isRecord(header) || header.alg !== "HS256") {
    return { ok: false, reason: "unsupported_alg" };
  }
  if (!isRecord(payload)) return { ok: false, reason: "malformed" };

  const expectedSignature = createHmac("sha256", secret)
    .update(`${encodedHeader}.${encodedPayload}`, "utf8")
    .digest();
  let providedSignature: Buffer;
  try {
    providedSignature = Buffer.from(encodedSignature, "base64url");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    return { ok: false, reason: "invalid_signature" };
  }

  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp)) {
    return { ok: false, reason: "missing_exp" };
  }
  if (Math.floor(Date.now() / 1000) >= exp) {
    return { ok: false, reason: "expired" };
  }

  const digestValue =
    typeof payload.jobDigest === "string"
      ? payload.jobDigest
      : typeof payload.job_digest === "string"
        ? payload.job_digest
        : null;
  if (digestValue !== null) {
    if (bodyJob === null) return { ok: false, reason: "missing_job" };
    if (digestJob(bodyJob) !== digestValue.trim().toLowerCase()) {
      return { ok: false, reason: "digest_mismatch" };
    }
    return { ok: true, payload };
  }
  if (!isRecord(payload.job)) return { ok: false, reason: "missing_job" };
  if (bodyJob !== null && canonicalJson(payload.job) !== canonicalJson(bodyJob)) {
    return { ok: false, reason: "digest_mismatch" };
  }
  return { ok: true, payload };
}

function passingAssertions(input: unknown): Array<Record<string, unknown>> {
  const source =
    Array.isArray(input) && input.length > 0 ? input : [...EXPECTED_ASSERTION_NAMES];
  return source.map((entry, index) => {
    if (typeof entry === "string") {
      return { name: entry, type: entry, passed: true };
    }
    if (!isRecord(entry)) {
      const name = EXPECTED_ASSERTION_NAMES[index] ?? `assertion_${index + 1}`;
      return { name, type: name, passed: true };
    }
    const name =
      typeof entry.name === "string" && entry.name.trim() !== ""
        ? entry.name.trim()
        : typeof entry.type === "string" && entry.type.trim() !== ""
          ? entry.type.trim()
          : (EXPECTED_ASSERTION_NAMES[index] ?? `assertion_${index + 1}`);
    const type =
      typeof entry.type === "string" && entry.type.trim() !== ""
        ? entry.type.trim()
        : name;
    return { name, type, passed: true };
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export async function startFakeRunner(
  options: FakeRunnerOptions,
): Promise<FakeRunner> {
  const secret = options.secret;
  const snapshot: FakeRunnerSnapshot = {
    jobs: [],
    invalidTokens: 0,
    requests: [],
  };

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      respond(res, 400, { error: "bad_request" });
      return;
    }

    if (pathname === "/__e2e/state") {
      respond(res, 200, snapshot);
      return;
    }
    snapshot.requests.push({ method, path: pathname });

    if (method === "GET" && pathname === "/healthz") {
      respond(res, 200, { ok: true });
      return;
    }
    if (
      method === "POST" &&
      (pathname === "/jobs" || pathname === "/run" || pathname === "/replay")
    ) {
      const body = await readJsonBody(req);
      if (!body.ok) {
        respond(res, body.status, { error: "invalid_request" });
        return;
      }
      const bodyJob = isRecord(body.value.job) ? body.value.job : null;
      const bodyToken = stringOrNull(body.value.token);
      const authHeader = req.headers.authorization;
      const bearer =
        typeof authHeader === "string" && /^Bearer\s+/i.test(authHeader)
          ? authHeader.replace(/^Bearer\s+/i, "").trim()
          : null;
      const token = bodyToken ?? bearer ?? "";
      const verified = verifyToken(token, secret, bodyJob);
      if (!verified.ok) {
        snapshot.invalidTokens += 1;
        respond(res, 401, { error: "unauthorized", reason: verified.reason });
        return;
      }
      const job = bodyJob ?? (isRecord(verified.payload.job) ? verified.payload.job : {});
      snapshot.jobs.push({
        jobId: stringOrNull(job.jobId) ?? stringOrNull(job.job_id),
        replayId: stringOrNull(job.replayId) ?? stringOrNull(job.replay_id),
        patchId: stringOrNull(job.patchId) ?? stringOrNull(job.patch_id),
        tenantId: stringOrNull(job.tenantId) ?? stringOrNull(job.tenant_id),
        runnerType: stringOrNull(job.runnerType) ?? stringOrNull(job.runner_type),
        failingNode:
          stringOrNull(job.failingNode) ?? stringOrNull(job.failing_node),
        tokenVerified: true,
        receivedAt: new Date().toISOString(),
      });
      const now = Date.now();
      const assertions = passingAssertions(job.assertions);
      respond(res, 200, {
        outcome: "passed",
        assertions,
        mockedCalls: 1,
        mocked_calls: 1,
        violations: 0,
        durationMs: 42,
        duration_ms: 42,
        startedAt: new Date(now - 42).toISOString(),
        completedAt: new Date(now).toISOString(),
        backend: "fake-runner",
        logs: {
          backend: "fake-runner",
          operation: "replay",
          assertions,
        },
      });
      return;
    }
    respond(res, 404, { error: "not_found" });
  }

  let closePromise: Promise<void> | null = null;
  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      respond(res, 500, { error: "fake_runner_error" });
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
    snapshot: () => JSON.parse(JSON.stringify(snapshot)) as FakeRunnerSnapshot,
    close,
  };
}
