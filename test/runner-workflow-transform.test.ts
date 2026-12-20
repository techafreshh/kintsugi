import { describe, expect, it } from "vitest";
import {
  rewriteWorkflowHttpUrls,
  transformWorkflow,
} from "../runner/src/workflow-transform.js";

const PROXY_BASE = "http://127.0.0.1:18080";

function proxied(url: string): string {
  return `${PROXY_BASE}/__proxy?url=${encodeURIComponent(url)}`;
}

describe("runner workflow HTTP URL rewrite", () => {
  it("rewrites only the request target and preserves nested body and payload objects through transformWorkflow", () => {
    const targetUrl = "https://api.example.test/hook";
    const jsonBody = {
      url: "https://callback.example.test/notify",
      endpoint: "https://internal.example.test/endpoint",
      nested: { uri: "https://nested.example.test/resource" },
    };
    const body = {
      url: "https://form.example.test/submit",
      callback: { endpoint: "https://cb.example.test/done" },
    };
    const bodyParameters = {
      parameters: [
        { name: "url", value: "https://param.example.test/url" },
        { name: "endpoint", value: "https://param.example.test/endpoint" },
      ],
    };
    const headerParameters = {
      parameters: [{ name: "x-url", value: "https://header.example.test/url" }],
    };
    const queryParameters = {
      parameters: [{ name: "uri", value: "https://query.example.test/uri" }],
    };
    const inputWorkflow = {
      nodes: [
        {
          name: "Send Hook",
          type: "n8n-nodes-base.httpRequest",
          typeVersion: 4,
          parameters: {
            method: "POST",
            url: targetUrl,
            jsonBody,
            body,
            bodyParameters,
            headerParameters,
            queryParameters,
            options: { redirect: { url: "https://redirect.example.test" } },
          },
        },
      ],
      connections: {},
    };
    const originalSnapshot = structuredClone(inputWorkflow);

    const { workflow } = transformWorkflow(inputWorkflow, { proxyBase: PROXY_BASE });

    const node = (workflow.nodes as Array<Record<string, unknown>>).find(
      (entry) => entry.name === "Send Hook",
    );
    expect(node).toBeDefined();
    const parameters = (node?.parameters ?? {}) as Record<string, unknown>;
    expect(parameters.url).toBe(proxied(targetUrl));
    expect(new URL(proxied(targetUrl)).searchParams.get("url")).toBe(targetUrl);
    expect(parameters.jsonBody).toEqual(jsonBody);
    expect(parameters.body).toEqual(body);
    expect(parameters.bodyParameters).toEqual(bodyParameters);
    expect(parameters.headerParameters).toEqual(headerParameters);
    expect(parameters.queryParameters).toEqual(queryParameters);
    expect(parameters.options).toEqual({ redirect: { url: "https://redirect.example.test" } });
    expect(inputWorkflow).toEqual(originalSnapshot);
  });

  it("rewrites top-level endpoint and requestUrl/uri aliases without touching nested values", () => {
    const graphqlWorkflow = {
      nodes: [
        {
          name: "Query API",
          type: "n8n-nodes-base.graphql",
          parameters: {
            endpoint: "https://graphql.example.test/graphql",
            body: { endpoint: "https://body.example.test/graphql", url: "https://body.example.test/url" },
          },
        },
      ],
      connections: {},
    };

    const graphqlResult = rewriteWorkflowHttpUrls(graphqlWorkflow, PROXY_BASE);
    const graphqlNode = (graphqlResult.nodes as Array<Record<string, unknown>>)[0];
    const graphqlParameters = graphqlNode?.parameters as Record<string, unknown>;
    expect(graphqlParameters.endpoint).toBe(
      proxied("https://graphql.example.test/graphql"),
    );
    expect(graphqlParameters.body).toEqual({
      endpoint: "https://body.example.test/graphql",
      url: "https://body.example.test/url",
    });

    const aliasWorkflow = {
      nodes: [
        {
          name: "Request Url Alias",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            requestUrl: "https://alias.example.test/request",
            body: { requestUrl: "https://body.example.test/request" },
          },
        },
        {
          name: "Uri Alias",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            uri: "https://alias.example.test/uri",
            body: { uri: "https://body.example.test/uri" },
          },
        },
      ],
      connections: {},
    };

    const aliasResult = rewriteWorkflowHttpUrls(aliasWorkflow, PROXY_BASE);
    const aliasNodes = aliasResult.nodes as Array<Record<string, unknown>>;
    expect((aliasNodes[0]?.parameters as Record<string, unknown>).requestUrl).toBe(
      proxied("https://alias.example.test/request"),
    );
    expect((aliasNodes[0]?.parameters as Record<string, unknown>).body).toEqual({
      requestUrl: "https://body.example.test/request",
    });
    expect((aliasNodes[1]?.parameters as Record<string, unknown>).uri).toBe(
      proxied("https://alias.example.test/uri"),
    );
    expect((aliasNodes[1]?.parameters as Record<string, unknown>).body).toEqual({
      uri: "https://body.example.test/uri",
    });
  });

  it("proxies expression URLs while preserving expressions inside body payloads", () => {
    const workflow = {
      nodes: [
        {
          name: "Dynamic Request",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            url: "={{ $json.url }}",
            body: {
              url: "={{ $json.callbackUrl }}",
              template: "{{ $json.id }}",
            },
          },
        },
      ],
      connections: {},
    };

    const result = rewriteWorkflowHttpUrls(workflow, PROXY_BASE);
    const parameters = ((result.nodes as Array<Record<string, unknown>>)[0]
      ?.parameters ?? {}) as Record<string, unknown>;
    expect(parameters.url).toBe(
      `={{ '${PROXY_BASE}/__proxy?url=' + encodeURIComponent($json.url) }}`,
    );
    expect(parameters.body).toEqual({
      url: "={{ $json.callbackUrl }}",
      template: "{{ $json.id }}",
    });
  });

  it("leaves non-HTTP nodes untouched", () => {
    const workflow = {
      nodes: [
        {
          name: "Set Values",
          type: "n8n-nodes-base.set",
          parameters: { url: "https://keep.example.test/url" },
        },
      ],
      connections: {},
    };

    const result = rewriteWorkflowHttpUrls(workflow, PROXY_BASE);
    const node = (result.nodes as Array<Record<string, unknown>>)[0];
    expect(node?.parameters).toEqual({ url: "https://keep.example.test/url" });
  });
});
