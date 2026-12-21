import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import {
  RunnerClientError,
  buildReplayReport,
  canonicalJson,
  createDefaultAssertions,
  createRunnerClient,
  createRunnerStrategies,
  createRunnerStrategy,
  loadRunnerClientConfig,
  normalizeRunnerJob,
  runnerJobDigest,
  signRunnerJobToken,
  verifyRunnerJobToken,
  type ReplayStrategyInput,
} from "../apps/server/src/replay/index.js";
import {
  verifyRunnerJobToken as verifyRunnerSideToken,
} from "../runner/src/token.js";
import { startRunnerServer } from "../runner/src/server.js";

const SECRET = "runner-test-secret-value";
const NOW = "2026-03-04T12:00:00.000Z";
const TENANT = "11111111-1111-4111-8111-111111111111";

function sampleJob(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: "job-1",
    replayId: "replay-1",
    tenantId: TENANT,
    patchId: "patch-1",
    failureId: "failure-1",
    runnerType: "runner",
    workflow: {
      nodes: [
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: { url: "https://api.example.test/items", method: "GET" },
        },
      ],
      connections: {},
    },
    payload: { id: 7 },
    cassette: [
      {
        request: { method: "GET", url: "https://api.example.test/items" },
        response: { status: 200, body: { ok: true } },
      },
    ],
    assertions: [{ name: "zero_live_outbound_calls" }],
    ...overrides,
  };
}

function manualToken(payload: Record<string, unknown>, secret = SECRET): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = { alg: "HS256", typ: "JWT" };
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signature = createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${signature}`;
}

describe("runner token signing and verification", () => {
  it("roundtrips embedded job claims across server and runner verifiers", () => {
    const token = signRunnerJobToken(sampleJob(), {
      secret: SECRET,
      ttlSeconds: 60,
      now: NOW,
    });
    const serverResult = verifyRunnerJobToken(token, { secret: SECRET, now: NOW });
    expect(serverResult.ok).toBe(true);
    if (!serverResult.ok) throw new Error("expected ok");
    expect(serverResult.iat).toBe(Math.floor(Date.parse(NOW) / 1000));
    expect(serverResult.exp).toBe(serverResult.iat + 60);
    expect(serverResult.detached).toBe(false);
    expect(serverResult.job).toMatchObject({
      jobId: "job-1",
      workflow: { nodes: [{ name: "HTTP" }] },
    });
    const runnerResult = verifyRunnerSideToken(token, { secret: SECRET, now: NOW });
    expect(runnerResult.ok).toBe(true);
    if (runnerResult.ok) {
      expect(runnerResult.job).toMatchObject({ jobId: "job-1" });
    }
  });

  it("strips credentials and secret values before signing", () => {
    const secretValue = ["REAL", "CREDENTIAL", "VALUE"].join("-");
    const job = sampleJob({
      workflow: {
        nodes: [
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            credentials: {
              httpHeaderAuth: { id: "real-id", name: "real-name", token: secretValue },
            },
            parameters: { url: "https://api.example.test/items" },
          },
        ],
        connections: {},
      },
    });
    const token = signRunnerJobToken(job, { secret: SECRET, now: NOW });
    expect(token).not.toContain(secretValue);
    const payloadPart = token.split(".")[1] ?? "";
    const payload = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(JSON.stringify(payload)).not.toContain(secretValue);
    expect(JSON.stringify(payload)).not.toContain("real-id");
  });

  it("rejects tampered signatures, tampered payloads, and expired tokens", () => {
    const token = signRunnerJobToken(sampleJob(), {
      secret: SECRET,
      ttlSeconds: 60,
      now: NOW,
    });
    const parts = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(parts[1]!, "base64url").toString()), jobId: "evil" }),
    ).toString("base64url");
    const tamperedBodyToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    expect(verifyRunnerJobToken(tamperedBodyToken, { secret: SECRET, now: NOW })).toMatchObject({
      ok: false,
      reason: "invalid_signature",
    });

    const badSignature = `${parts[0]}.${parts[1]}.${"A".repeat(43)}`;
    expect(verifyRunnerJobToken(badSignature, { secret: SECRET, now: NOW })).toMatchObject({
      ok: false,
      reason: "invalid_signature",
    });
    expect(
      verifyRunnerSideToken(badSignature, { secret: SECRET, now: NOW }),
    ).toMatchObject({ ok: false, reason: "invalid_signature" });

    const expiredToken = signRunnerJobToken(sampleJob(), {
      secret: SECRET,
      ttlSeconds: 10,
      now: NOW,
    });
    const later = new Date(Date.parse(NOW) + 20_000);
    expect(verifyRunnerJobToken(expiredToken, { secret: SECRET, now: later })).toMatchObject({
      ok: false,
      reason: "expired",
    });
    expect(
      verifyRunnerSideToken(expiredToken, { secret: SECRET, now: later }),
    ).toMatchObject({ ok: false, reason: "expired" });

    const alreadyExpired = signRunnerJobToken(sampleJob(), {
      secret: SECRET,
      ttlSeconds: 0,
      now: NOW,
    });
    expect(verifyRunnerJobToken(alreadyExpired, { secret: SECRET, now: NOW })).toMatchObject({
      ok: false,
      reason: "expired",
    });
    expect(verifyRunnerSideToken(alreadyExpired, { secret: SECRET, now: NOW })).toMatchObject({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects missing/malformed tokens, missing exp, and wrong secret without leaking secrets", () => {
    expect(verifyRunnerJobToken("", { secret: SECRET })).toMatchObject({
      ok: false,
      reason: "missing_token",
      status: 401,
    });
    expect(verifyRunnerJobToken("not-a-token", { secret: SECRET })).toMatchObject({
      ok: false,
      reason: "malformed",
      status: 401,
    });
    const noExp = manualToken({ iat: Math.floor(Date.now() / 1000), jobId: "j" });
    expect(verifyRunnerJobToken(noExp, { secret: SECRET })).toMatchObject({
      ok: false,
      reason: "missing_exp",
      status: 401,
    });
    const token = signRunnerJobToken(sampleJob(), { secret: SECRET, now: NOW });
    const wrong = verifyRunnerJobToken(token, { secret: "wrong-secret", now: NOW });
    expect(wrong).toMatchObject({ ok: false, reason: "invalid_signature" });
    expect(JSON.stringify(wrong)).not.toContain(token);
    expect(() =>
      signRunnerJobToken(sampleJob(), { secret: "", env: {} }),
    ).toThrowError(/secret/i);
    try {
      signRunnerJobToken(sampleJob(), { secret: "", env: {} });
    } catch (error) {
      expect(error).toBeInstanceOf(RunnerClientError);
      expect((error as RunnerClientError).code).toBe("missing_secret");
    }
  });

  it("supports detached job tokens with canonical digest verification", () => {
    const job = sampleJob();
    const token = signRunnerJobToken(job, {
      secret: SECRET,
      detached: true,
      now: NOW,
    });
    const decoded = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(decoded.jobDigest).toBe(runnerJobDigest(normalizeRunnerJob(job)));
    expect(decoded).not.toHaveProperty("workflow");
    const verified = verifyRunnerJobToken(token, {
      secret: SECRET,
      job,
      now: NOW,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.detached).toBe(true);
      expect(verified.job.workflow).toBeTruthy();
    }
    expect(
      verifyRunnerSideToken(token, { secret: SECRET, job, now: NOW }),
    ).toMatchObject({ ok: true, detached: true });

    const tampered = sampleJob({ payload: { id: 999 } });
    expect(
      verifyRunnerJobToken(token, { secret: SECRET, job: tampered, now: NOW }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    expect(
      verifyRunnerSideToken(token, { secret: SECRET, job: tampered, now: NOW }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    expect(
      verifyRunnerJobToken(token, { secret: SECRET, now: NOW }),
    ).toMatchObject({ ok: false, reason: "missing_job", status: 400 });
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it("digests the exact credential-bearing detached job across both verifiers", () => {
    const secretValue = ["REAL", "HEADER", "SECRET"].join("-");
    const credentialJob = sampleJob({
      workflow: {
        nodes: [
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            credentials: {
              httpHeaderAuth: { id: "real-cred", name: "real", token: secretValue },
            },
            parameters: {
              url: "https://api.example.test/items",
              authentication: "genericCredentialType",
              genericAuthType: "httpHeaderAuth",
            },
          },
        ],
        connections: {},
      },
    });
    const token = signRunnerJobToken(credentialJob, {
      secret: SECRET,
      detached: true,
      ttlSeconds: 60,
      now: NOW,
    });
    expect(token).not.toContain(secretValue);
    const normalizedJob = normalizeRunnerJob(credentialJob);
    const serverVerified = verifyRunnerJobToken(token, {
      secret: SECRET,
      job: credentialJob,
      now: NOW,
    });
    expect(serverVerified).toMatchObject({ ok: true, detached: true });
    if (serverVerified.ok) {
      expect(serverVerified.job).toEqual(normalizedJob);
      expect(JSON.stringify(serverVerified.job)).not.toContain(secretValue);
      expect(JSON.stringify(serverVerified.job)).not.toContain("real-cred");
    }
    const runnerVerified = verifyRunnerSideToken(token, {
      secret: SECRET,
      job: normalizedJob,
      now: NOW,
    });
    expect(runnerVerified).toMatchObject({ ok: true, detached: true });
    expect(
      verifyRunnerSideToken(token, {
        secret: SECRET,
        job: credentialJob,
        now: NOW,
      }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    const decoded = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(decoded.jobDigest).toBe(runnerJobDigest(normalizedJob));
  });

  it("binds detached tokens to the returned candidate and strips reserved claims", () => {
    const job = sampleJob();
    const normalized = normalizeRunnerJob(job);
    const digest = runnerJobDigest(normalized);
    const iat = Math.floor(Date.parse(NOW) / 1000);
    const token = manualToken({
      job: normalized,
      jobDigest: digest,
      detached: true,
      iat,
      exp: iat + 60,
    });
    const evil = sampleJob({ payload: { id: 999 } });
    expect(
      verifyRunnerJobToken(token, { secret: SECRET, job: evil, now: NOW }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    expect(
      verifyRunnerSideToken(token, { secret: SECRET, job: evil, now: NOW }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    const serverWithoutBody = verifyRunnerJobToken(token, {
      secret: SECRET,
      now: NOW,
    });
    expect(serverWithoutBody).toMatchObject({ ok: true, detached: true });
    if (serverWithoutBody.ok) expect(serverWithoutBody.job).toEqual(normalized);
    const runnerWithoutBody = verifyRunnerSideToken(token, {
      secret: SECRET,
      now: NOW,
    });
    expect(runnerWithoutBody).toMatchObject({ ok: true, detached: true });
    if (runnerWithoutBody.ok) expect(runnerWithoutBody.job).toEqual(normalized);
    expect(
      verifyRunnerSideToken(token, {
        secret: SECRET,
        job: { job: normalized },
        now: NOW,
      }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });

    const signed = signRunnerJobToken(job, {
      secret: SECRET,
      detached: true,
      now: NOW,
      claims: {
        job: evil,
        jobDigest: "0".repeat(64),
        job_digest: "1".repeat(64),
        detached: false,
        customClaim: "kept",
      },
    });
    const payload = JSON.parse(
      Buffer.from(signed.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(payload).not.toHaveProperty("job");
    expect(payload.jobDigest).toBe(digest);
    expect(payload.detached).toBe(true);
    expect(payload.customClaim).toBe("kept");
    expect(
      verifyRunnerJobToken(signed, { secret: SECRET, job: evil, now: NOW }),
    ).toMatchObject({ ok: false, reason: "digest_mismatch" });
    expect(
      verifyRunnerSideToken(signed, { secret: SECRET, job: normalized, now: NOW }),
    ).toMatchObject({ ok: true, detached: true });
  });
});

describe("runner HTTP client", () => {
  it("loads env config with defaults and aliases", () => {
    const config = loadRunnerClientConfig({
      KINTSUGI_RUNNER_URL: "http://runner.local:8099/",
      KINTSUGI_RUNNER_TOKEN_SECRET: SECRET,
      KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "45",
      KINTSUGI_RUNNER_REQUEST_TIMEOUT_MS: "1500",
    });
    expect(config).toMatchObject({
      url: "http://runner.local:8099",
      baseUrl: "http://runner.local:8099",
      tokenSecret: SECRET,
      tokenTtlSeconds: 45,
      requestTimeoutMs: 1500,
    });
    expect(loadRunnerClientConfig({})).toMatchObject({
      url: "",
      tokenTtlSeconds: 300,
      requestTimeoutMs: 60000,
    });
    expect(
      loadRunnerClientConfig({ KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "0" }),
    ).toMatchObject({ tokenTtlSeconds: 0 });
    expect(
      loadRunnerClientConfig({ KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "-15" }),
    ).toMatchObject({ tokenTtlSeconds: -15 });
    expect(
      loadRunnerClientConfig({ KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "  " }),
    ).toMatchObject({ tokenTtlSeconds: 300 });
  });

  it("allows zero/negative TTL options and reads TTL from options.env", () => {
    const decode = (token: string): Record<string, unknown> =>
      JSON.parse(
        Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
      ) as Record<string, unknown>;
    const client = createRunnerClient({
      url: "http://runner.local",
      tokenSecret: SECRET,
      tokenTtlSeconds: 0,
      fetch: (async () => new Response("{\"outcome\":\"passed\"}", { status: 200 })) as typeof fetch,
      now: () => NOW,
    });
    const immediate = decode(client.signToken(sampleJob()));
    expect(Number(immediate.exp) - Number(immediate.iat)).toBe(0);

    const envToken = signRunnerJobToken(sampleJob(), {
      secret: SECRET,
      env: { KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "-7" },
      now: NOW,
    });
    const envPayload = decode(envToken);
    expect(Number(envPayload.exp) - Number(envPayload.iat)).toBe(-7);
    expect(
      verifyRunnerJobToken(envToken, { secret: SECRET, now: NOW }),
    ).toMatchObject({ ok: false, reason: "expired" });
  });

  it("signs and posts jobs with auth header and returns the report", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({ outcome: "passed", nodeResults: [{ name: "HTTP", status: "success" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const client = createRunnerClient({
      url: "http://runner.local:8099",
      tokenSecret: SECRET,
      fetch: fetchStub,
      now: () => NOW,
    });
    const report = await client.run(sampleJob());
    expect(report.outcome).toBe("passed");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://runner.local:8099/jobs");
    expect(calls[0]?.init.method).toBe("POST");
    const headers = calls[0]?.init.headers as Record<string, string>;
    const token = (headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    expect(token.split(".")).toHaveLength(3);
    expect(verifyRunnerSideToken(token, { secret: SECRET, now: NOW })).toMatchObject({
      ok: true,
    });
    const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ job: { jobId: "job-1" } });
    expect(String(calls[0]?.init.body)).not.toContain(SECRET);
  });

  it("dispatches jobs larger than the HTTP header limit with detached body tokens", async () => {
    const running = await startRunnerServer({
      config: {
        port: 0,
        host: "127.0.0.1",
        tokenSecret: SECRET,
        backend: "local",
        timeoutMs: 5000,
      },
    });
    try {
      const job = sampleJob({
        payload: { blob: "x".repeat(30_000) },
      });
      const client = createRunnerClient({
        url: running.url,
        tokenSecret: SECRET,
        headers: { Authorization: "Bearer stale-token" },
      });
      const report = await client.run(job);
      expect(report.outcome).toBe("passed");
      expect(report.mockedCalls).toBe(1);
      expect(JSON.stringify(report.nodeResults)).toContain("HTTP");
    } finally {
      await running.close();
    }
  });

  it("dispatches pre-signed detached tokens for raw credential-bearing alias jobs", async () => {
    const running = await startRunnerServer({
      config: {
        port: 0,
        host: "127.0.0.1",
        tokenSecret: SECRET,
        backend: "local",
        timeoutMs: 5000,
      },
    });
    try {
      const secretValue = ["REAL", "CREDENTIAL", "VALUE"].join("-");
      const rawJob = sampleJob({
        jobId: undefined,
        job_id: "job-alias",
        workflow: {
          nodes: [
            {
              name: "HTTP",
              type: "n8n-nodes-base.httpRequest",
              credentials: {
                httpHeaderAuth: { id: "real-cred", name: "real", token: secretValue },
              },
              parameters: {
                url: "https://api.example.test/items",
                method: "GET",
                authentication: "genericCredentialType",
              },
            },
          ],
          connections: {},
        },
      });
      const client = createRunnerClient({
        url: running.url,
        tokenSecret: SECRET,
      });
      const token = client.signToken(rawJob, { detached: true });
      expect(token).not.toContain(secretValue);
      const report = await client.run(rawJob, { token });
      expect(report.outcome).toBe("passed");
      expect(report.jobId).toBe("job-alias");
      expect(report.mockedCalls).toBe(1);
      expect(JSON.stringify(report)).not.toContain(secretValue);
    } finally {
      await running.close();
    }
  });

  it("bounds a stalled success body to the configured request timeout", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"outcome":');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") {
      server.close();
      throw new Error("expected a TCP listener address");
    }
    const client = createRunnerClient({
      url: `http://127.0.0.1:${address.port}`,
      tokenSecret: SECRET,
      requestTimeoutMs: 80,
    });
    const startedAt = Date.now();
    try {
      await expect(client.run(sampleJob())).rejects.toMatchObject({
        name: "RunnerClientError",
        code: "timeout",
        status: null,
      });
      expect(Date.now() - startedAt).toBeLessThan(1500);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  });

  it("maps stalled non-2xx body reads to a typed timeout", async () => {
    for (const status of [401, 500]) {
      const client = createRunnerClient({
        url: "http://runner.local",
        tokenSecret: SECRET,
        requestTimeoutMs: 30,
        fetch: (async () =>
          new Response(
            new ReadableStream<Uint8Array>({ start() {} }),
            { status },
          )) as typeof fetch,
      });
      await expect(client.run(sampleJob())).rejects.toMatchObject({
        name: "RunnerClientError",
        code: "timeout",
        status: null,
      });
    }
  });

  it("allows response bodies that complete within the timeout window", async () => {
    const client = createRunnerClient({
      url: "http://runner.local",
      tokenSecret: SECRET,
      requestTimeoutMs: 500,
      fetch: (async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              setTimeout(() => {
                controller.enqueue(
                  new TextEncoder().encode(JSON.stringify({ outcome: "passed" })),
                );
                controller.close();
              }, 30);
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    });
    const report = await client.run(sampleJob());
    expect(report.outcome).toBe("passed");
  });

  it("raises typed 401 and network errors without leaking the token or secret", async () => {
    const unauthorizedClient = createRunnerClient({
      url: "http://runner.local",
      tokenSecret: SECRET,
      fetch: (async () =>
        new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })) as typeof fetch,
      now: () => NOW,
    });
    await expect(unauthorizedClient.run(sampleJob())).rejects.toMatchObject({
      name: "RunnerClientError",
      code: "unauthorized",
      status: 401,
    });
    try {
      await unauthorizedClient.run(sampleJob());
    } catch (error) {
      expect(error).toBeInstanceOf(RunnerClientError);
      expect((error as Error).message).not.toContain(SECRET);
      expect((error as Error).message).not.toContain("Bearer");
    }

    const networkClient = createRunnerClient({
      url: "http://runner.local",
      tokenSecret: SECRET,
      fetch: (async () => {
        throw new Error("connect ECONNREFUSED");
      }) as typeof fetch,
      now: () => NOW,
    });
    await expect(networkClient.run(sampleJob())).rejects.toMatchObject({
      code: "network_error",
      status: null,
    });

    const timeoutClient = createRunnerClient({
      url: "http://runner.local",
      tokenSecret: SECRET,
      requestTimeoutMs: 10,
      fetch: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        })) as typeof fetch,
      now: () => NOW,
    });
    await expect(timeoutClient.run(sampleJob())).rejects.toMatchObject({
      code: "timeout",
    });
    const missingUrlFetch = (async () =>
      new Response("{}", { status: 200 })) as typeof fetch;
    await expect(
      createRunnerClient({ url: "", tokenSecret: SECRET, fetch: missingUrlFetch }).run(sampleJob()),
    ).rejects.toMatchObject({ code: "missing_url" });
  });
});

describe("runner-backed replay strategy", () => {
  it("assembles workflow, payload, and execution cassette and maps the report", async () => {
    const capturedJobs: Array<Record<string, unknown>> = [];
    const client = {
      async run(job: Record<string, unknown>) {
        capturedJobs.push(job);
        return {
          outcome: "failed",
          assertions: [
            { name: "failing_node_succeeds", passed: true },
            { name: "zero_live_outbound_calls", passed: false },
          ],
          mockedCalls: 1,
          violations: 1,
          durationMs: 42,
          startedAt: "2026-03-04T12:00:00.000Z",
          completedAt: "2026-03-04T12:00:00.042Z",
          nodeResults: [{ name: "HTTP", status: "error", ok: false }],
          cleanup: { containersRemoved: 1, tempFilesRemoved: true, complete: true },
          backend: "local",
        };
      },
    };
    const workflow = {
      nodes: [
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: { url: "https://api.example.test/items", method: "GET" },
        },
      ],
      connections: {},
    };
    const artifacts: Record<string, unknown> = {
      "tenant/t/payload": {
        payload: { id: 42 },
        execution: {
          data: {
            resultData: {
              runData: {
                HTTP: [
                  {
                    data: {
                      main: [
                        [
                          {
                            json: {
                              statusCode: 200,
                              body: { ok: true },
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
        },
      },
    };
    const strategy = createRunnerStrategy({
      client,
      artifactReader: {
        read: (key: string) => artifacts[key] ?? null,
      },
      now: () => "2026-03-04T12:00:01.000Z",
    });
    const input: ReplayStrategyInput = {
      tenantId: TENANT,
      replayId: "replay-1",
      patchId: "patch-1",
      failureId: "failure-1",
      runnerType: "runner",
      patch: { patched_workflow: workflow },
      assertions: [{ name: "zero_live_outbound_calls" }],
      startedAt: "2026-03-04T12:00:00.000Z",
      payloadObjectKey: "tenant/t/payload",
    };
    const execution = await strategy.execute(input);
    expect(capturedJobs).toHaveLength(1);
    expect(capturedJobs[0]).toMatchObject({
      jobId: "replay-replay-1",
      tenantId: TENANT,
      workflow,
      payload: { id: 42 },
    });
    expect(Array.isArray(capturedJobs[0]?.cassette)).toBe(true);
    expect((capturedJobs[0]?.cassette as unknown[]).length).toBeGreaterThan(0);
    expect(execution).toMatchObject({
      outcome: "failed",
      mockedCalls: 1,
      violations: 1,
      durationMs: 42,
      backend: "local",
    });
    expect(execution.nodeResults).toEqual([
      { name: "HTTP", status: "error", ok: false },
    ]);
    expect(execution.logs).toBeTruthy();
    const strategies = createRunnerStrategies({ client });
    expect(strategies.map((entry) => entry.name)).toEqual([
      "runner",
      "test-run",
      "retry",
    ]);
  });

  it("treats an empty failure payload as absent and forwards the failing node", async () => {
    const capturedJobs: Array<Record<string, unknown>> = [];
    const strategy = createRunnerStrategy({
      client: {
        async run(job: Record<string, unknown>) {
          capturedJobs.push(job);
          return { outcome: "passed", nodeResults: [] };
        },
      },
      artifactReader: {
        read: (key: string) =>
          key === "tenant/t/payload"
            ? { payload: { from: "artifact", id: 5 } }
            : { nodes: [], connections: {} },
      },
    });
    await strategy.execute({
      tenantId: TENANT,
      replayId: "replay-2",
      patchId: "patch-2",
      failureId: "failure-2",
      runnerType: "runner",
      patch: { patched_workflow: { nodes: [], connections: {} } },
      assertions: [{ name: "failing_node_succeeds" }],
      startedAt: "2026-03-04T12:00:00.000Z",
      payloadObjectKey: "tenant/t/payload",
      failurePayload: {},
      patchContext: {
        payloadObjectKey: "tenant/t/payload",
        failurePayload: { failing_node: { name: "Map" } },
      },
    });
    expect(capturedJobs[0]).toMatchObject({
      payload: { from: "artifact", id: 5 },
      failingNode: "Map",
    });
  });

  it("forwards a direct object-shaped failingNode name", async () => {
    const capturedJobs: Array<Record<string, unknown>> = [];
    const strategy = createRunnerStrategy({
      client: {
        async run(job: Record<string, unknown>) {
          capturedJobs.push(job);
          return { outcome: "passed", nodeResults: [] };
        },
      },
    });
    await strategy.execute({
      tenantId: TENANT,
      replayId: "replay-4",
      patchId: "patch-4",
      failureId: "failure-4",
      runnerType: "runner",
      patch: { patched_workflow: { nodes: [], connections: {} } },
      assertions: [{ name: "failing_node_succeeds" }],
      startedAt: "2026-03-04T12:00:00.000Z",
      failingNode: { name: "Map" },
    });
    expect(capturedJobs[0]).toMatchObject({ failingNode: "Map" });
  });

  it("maps an assertionless passed report without inheriting queued assertions", async () => {
    const strategy = createRunnerStrategy({
      client: {
        async run() {
          return { outcome: "passed", nodeResults: [] };
        },
      },
    });
    const execution = await strategy.execute({
      tenantId: TENANT,
      replayId: "replay-5",
      patchId: "patch-5",
      failureId: "failure-5",
      runnerType: "runner",
      patch: { patched_workflow: { nodes: [], connections: {} } },
      assertions: createDefaultAssertions(),
      startedAt: "2026-03-04T12:00:00.000Z",
    });
    expect(execution.outcome).toBe("passed");
    expect(execution.assertions).toEqual([]);
    const report = buildReplayReport({
      ...(execution.result as Record<string, unknown>),
      ...execution,
    });
    expect(report.outcome).toBe("passed");
    expect(report.assertions).toEqual([]);
    expect(report.failedAssertions).toEqual([]);

    const failingStrategy = createRunnerStrategy({
      client: {
        async run() {
          return { outcome: "failed", nodeResults: [] };
        },
      },
    });
    const failed = await failingStrategy.execute({
      tenantId: TENANT,
      replayId: "replay-6",
      patchId: "patch-6",
      failureId: "failure-6",
      runnerType: "runner",
      patch: { patched_workflow: { nodes: [], connections: {} } },
      assertions: createDefaultAssertions(),
      startedAt: "2026-03-04T12:00:00.000Z",
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.assertions).toEqual([
      expect.objectContaining({ name: "runner_failed", passed: false }),
    ]);
  });

  it("forwards a direct string failingNode input", async () => {
    const capturedJobs: Array<Record<string, unknown>> = [];
    const strategy = createRunnerStrategy({
      client: {
        async run(job: Record<string, unknown>) {
          capturedJobs.push(job);
          return { outcome: "passed", nodeResults: [] };
        },
      },
    });
    await strategy.execute({
      tenantId: TENANT,
      replayId: "replay-3",
      patchId: "patch-3",
      failureId: "failure-3",
      runnerType: "runner",
      patch: { patched_workflow: { nodes: [], connections: {} } },
      assertions: [{ name: "failing_node_succeeds" }],
      startedAt: "2026-03-04T12:00:00.000Z",
      failingNode: "Set",
    });
    expect(capturedJobs[0]).toMatchObject({ failingNode: "Set" });
  });
});
