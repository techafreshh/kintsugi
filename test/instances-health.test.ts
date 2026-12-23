import { describe, expect, it, vi } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import {
  buildWorkflowsProbeUrl,
  detectDeploymentType,
  probeInstance,
} from "../apps/server/src/instances/health.js";
import {
  createInstanceService,
  type InstanceRecord,
  type InstanceRepository,
  type RotateKeyRecord,
} from "../apps/server/src/instances/service.js";
import { loadEncryptionConfig } from "../apps/server/src/security/crypto.js";
import { runWithSpanContext } from "../apps/server/src/tracing/context.js";
import { createTelemetry } from "../apps/server/src/tracing/telemetry.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const API_KEY = fixture(["probe", "-api-", "key-", "42"]);
const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT_ID = "00f067aa0ba902b7";
const SPAN_ID = "b7ad6b7169203331";
const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION_TOKEN = "session-token-probe-trace";

class FakeProbeAuth implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token !== SESSION_TOKEN) return null;
    return { tenantId: TENANT_ID, userId: USER_ID, role: "owner" };
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

class MemoryProbeInstanceRepository implements InstanceRepository {
  rows = new Map<string, InstanceRecord>();

  async listByTenant(tenantId: string): Promise<InstanceRecord[]> {
    return [...this.rows.values()].filter((row) => row.tenantId === tenantId);
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<InstanceRecord | null> {
    const row = this.rows.get(id);
    return row !== undefined && row.tenantId === tenantId ? { ...row } : null;
  }

  async create(input: InstanceRecord): Promise<InstanceRecord> {
    this.rows.set(input.id, { ...input });
    return { ...input };
  }

  async updateRotatedKey(
    input: RotateKeyRecord,
  ): Promise<InstanceRecord | null> {
    const row = this.rows.get(input.id);
    if (
      row === undefined ||
      row.tenantId !== input.tenantId ||
      row.status !== "active"
    ) {
      return null;
    }
    const updated: InstanceRecord = {
      ...row,
      apiKeyEncrypted: input.apiKeyEncrypted,
      encryptionKeyId: input.encryptionKeyId,
      webhookSecretHash: input.webhookSecretHash,
      updatedAt: input.updatedAt,
    };
    this.rows.set(input.id, updated);
    return { ...updated };
  }

  async disconnect(
    tenantId: string,
    id: string,
    at: Date,
  ): Promise<InstanceRecord | null> {
    const row = this.rows.get(id);
    if (row === undefined || row.tenantId !== tenantId) return null;
    const updated: InstanceRecord = {
      ...row,
      status: "disconnected",
      webhookTokenHash: null,
      webhookSecretHash: null,
      disconnectedAt: at,
      updatedAt: at,
    };
    this.rows.set(id, updated);
    return { ...updated };
  }

  async findActiveByWebhookTokenHash(
    tokenHash: string,
  ): Promise<InstanceRecord | null> {
    for (const row of this.rows.values()) {
      if (row.status === "active" && row.webhookTokenHash === tokenHash) {
        return { ...row };
      }
    }
    return null;
  }
}

describe("deployment type and probe URL", () => {
  it("classifies *.n8n.cloud as cloud and other hosts as self_hosted", () => {
    expect(detectDeploymentType("https://acme.app.n8n.cloud")).toBe("cloud");
    expect(detectDeploymentType("https://n8n.cloud/")).toBe("cloud");
    expect(detectDeploymentType("http://127.0.0.1:5678")).toBe("self_hosted");
    expect(detectDeploymentType("https://n8n.example.com")).toBe("self_hosted");
    expect(detectDeploymentType("not a url")).toBe("self_hosted");
  });

  it("builds the bounded authenticated workflows probe URL", () => {
    expect(buildWorkflowsProbeUrl("https://acme.app.n8n.cloud/")).toBe(
      "https://acme.app.n8n.cloud/api/v1/workflows?limit=1",
    );
    expect(buildWorkflowsProbeUrl("  http://127.0.0.1:5678/prefix// ")).toBe(
      "http://127.0.0.1:5678/prefix/api/v1/workflows?limit=1",
    );
    expect(() => buildWorkflowsProbeUrl("ftp://example.test")).toThrow(
      /unsupported_protocol/,
    );
  });
});

describe("probeInstance", () => {
  it("sends GET /api/v1/workflows?limit=1 with the n8n API key and reads scopes", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({ data: [], scopes: ["workflow:read", "workflow:write"] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await probeInstance({
      baseUrl: "http://127.0.0.1:5678/",
      apiKey: API_KEY,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: true,
      deploymentType: "self_hosted",
      scopes: ["workflow:read", "workflow:write"],
      httpStatus: 200,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:5678/api/v1/workflows?limit=1");
    expect(calls[0]?.init.method).toBe("GET");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["X-N8N-API-KEY"]).toBe(API_KEY);
    expect(headers.Accept).toBe("application/json");
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it("parses scopes from the x-n8n-scopes header and preserves empty scope sets", async () => {
    const withHeader = await probeInstance({
      baseUrl: "https://acme.app.n8n.cloud",
      apiKey: API_KEY,
      fetchFn: (async () =>
        new Response('{"scopes":["workflow:write"]}', {
          status: 200,
          headers: { "x-n8n-scopes": "workflow:read, workflow:execute" },
        })) as unknown as typeof fetch,
    });
    expect(withHeader.ok).toBe(true);
    expect(withHeader.deploymentType).toBe("cloud");
    expect(withHeader.scopes).toEqual(["workflow:read", "workflow:execute"]);

    const explicitEmpty = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      fetchFn: (async () =>
        new Response('{"data":[],"scopes":[]}', { status: 200 })) as unknown as typeof fetch,
    });
    expect(explicitEmpty.ok).toBe(true);
    expect(explicitEmpty.scopes).toEqual([]);

    const absent = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      fetchFn: (async () => new Response('{"data":[]}', { status: 200 })) as unknown as typeof fetch,
    });
    expect(absent.ok).toBe(true);
    expect(absent.scopes).toEqual([]);
  });

  it("returns ok:false without leaking the key on non-2xx, network errors, and timeout", async () => {
    const rejected = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      fetchFn: (async () => new Response("denied", { status: 401 })) as unknown as typeof fetch,
    });
    expect(rejected).toEqual({
      ok: false,
      deploymentType: "self_hosted",
      scopes: [],
      httpStatus: 401,
    });

    const failed = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      fetchFn: (async () => {
        throw new Error(`connection refused for ${API_KEY}`);
      }) as unknown as typeof fetch,
    });
    expect(failed.ok).toBe(false);
    expect(failed.httpStatus).toBeNull();
    expect(JSON.stringify(failed)).not.toContain(API_KEY);

    const timedOut = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      timeoutMs: 20,
      fetchFn: ((_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        })) as unknown as typeof fetch,
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.httpStatus).toBeNull();
  });

  it("propagates active W3C trace context alongside auth headers", async () => {
    let sentHeaders: Record<string, string> = {};
    const result = await runWithSpanContext(
      {
        traceId: TRACE_ID,
        spanId: SPAN_ID,
        traceFlags: "01",
        tracestate: "vendor=abc",
      },
      async () =>
        probeInstance({
          baseUrl: "http://127.0.0.1:5678",
          apiKey: API_KEY,
          fetchFn: (async (
            _url: string | URL | Request,
            init?: RequestInit,
          ) => {
            sentHeaders = { ...(init?.headers as Record<string, string>) };
            return new Response('{"data":[]}', { status: 200 });
          }) as typeof fetch,
        }),
    );

    expect(result.ok).toBe(true);
    expect(sentHeaders).toMatchObject({
      Accept: "application/json",
      "X-N8N-API-KEY": API_KEY,
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      tracestate: "vendor=abc",
    });
    expect(Object.keys(sentHeaders)).not.toContain("undefined");
  });

  it("sends no trace headers outside an active span", async () => {
    let sentHeaders: Record<string, string> = {};
    const result = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: API_KEY,
      fetchFn: (async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        sentHeaders = { ...(init?.headers as Record<string, string>) };
        return new Response('{"data":[]}', { status: 200 });
      }) as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(sentHeaders).toMatchObject({
      Accept: "application/json",
      "X-N8N-API-KEY": API_KEY,
    });
    expect(sentHeaders.traceparent).toBeUndefined();
    expect(sentHeaders.tracestate).toBeUndefined();
  });

  it("propagates the traced onboarding request context into the probe", async () => {
    const probeCalls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        probeCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({ data: [], scopes: ["workflow:read"] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );
    vi.stubGlobal("fetch", fetchFn as unknown as typeof fetch);
    try {
      const repository = new MemoryProbeInstanceRepository();
      const encryption = loadEncryptionConfig({
        KINTSUGI_ENCRYPTION_KEY: "a".repeat(64),
        KINTSUGI_ENCRYPTION_KEY_ID: "probe-trace-test",
      });
      const instances = createInstanceService({ repository, encryption });
      const app = createApp({
        auth: new FakeProbeAuth(),
        instances,
        telemetry: createTelemetry({ env: {}, serviceName: "api" }),
        publicUrl: null,
      });

      const response = await app.request("/api/instances", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `kintsugi_session=${SESSION_TOKEN}`,
          traceparent: `00-${TRACE_ID}-${PARENT_ID}-01`,
          tracestate: "vendor=abc",
        },
        body: JSON.stringify({
          label: "Traced n8n",
          base_url: "http://127.0.0.1:5678",
          api_key: API_KEY,
        }),
      });

      expect(response.status).toBe(201);
      const bodyText = await response.text();
      expect(bodyText).not.toContain(API_KEY);
      expect(probeCalls).toHaveLength(1);
      const sentHeaders = probeCalls[0]?.init.headers as Record<string, string>;
      const responseTraceparent = response.headers.get("traceparent");
      const spanId = response.headers.get("x-span-id");
      expect(spanId).toBeTruthy();
      expect(responseTraceparent).toBe(`00-${TRACE_ID}-${spanId}-01`);
      expect(sentHeaders).toMatchObject({
        Accept: "application/json",
        "X-N8N-API-KEY": API_KEY,
        traceparent: responseTraceparent,
        tracestate: "vendor=abc",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not call fetch for invalid base URLs or empty API keys", async () => {
    const fetchFn = vi.fn(async () => new Response("{}"));
    expect(
      await probeInstance({
        baseUrl: "ftp://example.test",
        apiKey: API_KEY,
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await probeInstance({
        baseUrl: "http://127.0.0.1:5678",
        apiKey: "",
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).toMatchObject({ ok: false });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
