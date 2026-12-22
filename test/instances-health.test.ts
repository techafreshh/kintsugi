import { describe, expect, it, vi } from "vitest";
import {
  buildWorkflowsProbeUrl,
  detectDeploymentType,
  probeInstance,
} from "../apps/server/src/instances/health.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const API_KEY = fixture(["probe", "-api-", "key-", "42"]);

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
