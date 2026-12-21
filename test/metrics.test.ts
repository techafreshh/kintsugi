import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PROMETHEUS_CONTENT_TYPE,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import { createMetricsRegistry } from "../apps/server/src/metrics/index.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function sampleValue(body: string, sample: string): number {
  const line = body
    .split("\n")
    .find((entry) => entry.startsWith(`${sample} `));
  if (line === undefined) throw new Error(`missing sample ${sample}`);
  return Number(line.slice(sample.length + 1));
}

describe("in-process Prometheus counter registry", () => {
  it("renders HELP/TYPE and deterministic sorted sample lines", () => {
    const first = createMetricsRegistry();
    const zFirst = first.counter("z_metric", "z help");
    zFirst.inc(undefined, 3);
    const aFirst = first.counter("a_metric", "a help");
    aFirst.inc({ method: "POST" });
    aFirst.inc({ status: "200", method: "GET" }, 2);

    const second = createMetricsRegistry();
    second.counter("a_metric", "a help").inc({ method: "GET", status: "200" }, 2);
    second.counter("a_metric", "ignored help").inc({ method: "POST" });
    second.counter("z_metric", "z help").inc(undefined, 3);

    const expected = [
      "# HELP a_metric a help",
      "# TYPE a_metric counter",
      'a_metric{method="GET",status="200"} 2',
      'a_metric{method="POST"} 1',
      "# HELP z_metric z help",
      "# TYPE z_metric counter",
      "z_metric 3",
      "",
    ].join("\n");
    expect(first.render()).toBe(expected);
    expect(second.render()).toBe(expected);
  });

  it("emits nothing for families with no samples", () => {
    const registry = createMetricsRegistry();
    registry.counter("idle_total", "idle counter");
    expect(registry.render()).toBe("");
  });

  it("escapes help and label values and returns 0 for unknown series", () => {
    const registry = createMetricsRegistry();
    const counter = registry.counter(
      "escape_metric",
      "line1\nline2\\end",
    );
    expect(counter.value({ path: "missing" })).toBe(0);
    counter.inc({ path: 'a"b\\c\nd' });
    const rendered = registry.render();
    expect(rendered).toContain("# HELP escape_metric line1\\nline2\\\\end");
    expect(rendered).toContain(
      'escape_metric{path="a\\"b\\\\c\\nd"} 1',
    );
    expect(rendered.endsWith("\n")).toBe(true);
  });

  it("reuses the first registered handle and help text", () => {
    const registry = createMetricsRegistry();
    const first = registry.counter("shared_total", "first help");
    const second = registry.counter("shared_total", "second help");
    expect(second).toBe(first);
    second.inc();
    const rendered = registry.render();
    expect(rendered).toContain("# HELP shared_total first help");
    expect(rendered).not.toContain("second help");
    expect(rendered).toContain("shared_total 1");
  });

  it("rejects invalid names and invalid increment amounts", () => {
    const registry = createMetricsRegistry();
    for (const name of ["", "1bad", "bad-name", "bad name", "bad.name"]) {
      expect(() => registry.counter(name, "help"), name).toThrow();
    }
    const counter = registry.counter("valid_total", "help");
    const invalidLabels: Array<Record<string, string>> = [
      { "bad-label": "x" },
      { "bad name": "x" },
    ];
    for (const labels of invalidLabels) {
      expect(() => counter.inc(labels), JSON.stringify(labels)).toThrow();
      expect(() => counter.value(labels), JSON.stringify(labels)).toThrow();
    }
    expect(() => counter.inc(undefined, -1)).toThrow();
    expect(() => counter.inc(undefined, Number.NaN)).toThrow();
    expect(() => counter.inc(undefined, Number.POSITIVE_INFINITY)).toThrow();
    expect(counter.value()).toBe(0);
  });

  it("keeps the metrics domain free of HTTP, SQL, and Node I/O imports", () => {
    const dir = resolve(REPO_ROOT, "apps/server/src/metrics");
    const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(resolve(dir, file), "utf8");
      expect(source, file).not.toMatch(/from\s+["']hono/);
      expect(source, file).not.toMatch(/from\s+["']pg/);
      expect(source, file).not.toMatch(/from\s+["']node:/);
    }
  });
});

describe("GET /metrics", () => {
  it("returns Prometheus text with no-store cache headers and counts itself", async () => {
    const app = createApp();
    const response = await app.request("/metrics");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(PROMETHEUS_CONTENT_TYPE);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body.endsWith("\n")).toBe(true);
    expect(body).toContain(
      "# HELP kintsugi_http_requests_total Total HTTP requests received by the Kintsugi API.",
    );
    expect(body).toContain("# TYPE kintsugi_http_requests_total counter");
    expect(body).toContain('kintsugi_http_requests_total{method="GET"} 1');
    expect(body).not.toContain('"error"');
  });

  it("counts methods and response statuses across public routes without a session", async () => {
    const app = createApp();
    const health = await app.request("/healthz");
    expect(health.status).toBe(200);
    const missing = await app.request("/nope");
    expect(missing.status).toBe(404);

    const response = await app.request("/metrics");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(sampleValue(body, 'kintsugi_http_requests_total{method="GET"}')).toBe(3);
    expect(
      sampleValue(body, 'kintsugi_http_responses_total{status="200"}'),
    ).toBe(1);
    expect(
      sampleValue(body, 'kintsugi_http_responses_total{status="404"}'),
    ).toBe(1);
  });

  it("isolates counters between app instances", async () => {
    const first = createApp();
    const second = createApp();
    await first.request("/healthz");
    await first.request("/healthz");

    const firstBody = await (await first.request("/metrics")).text();
    expect(sampleValue(firstBody, 'kintsugi_http_requests_total{method="GET"}')).toBe(3);

    const secondBody = await (await second.request("/metrics")).text();
    expect(sampleValue(secondBody, 'kintsugi_http_requests_total{method="GET"}')).toBe(1);
  });

  it("answers only GET and leaves non-GET scrapes on the JSON 404 fallback", async () => {
    const app = createApp();
    const response = await app.request("/metrics", { method: "POST" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
