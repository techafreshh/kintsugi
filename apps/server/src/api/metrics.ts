import {
  METRICS_PATH,
  PROMETHEUS_CONTENT_TYPE,
} from "@kintsugi/shared";
import type { Hono } from "hono";
import type { MetricsRegistry } from "../metrics/index.js";
import type { AppEnv } from "./types.js";

/**
 * Installs request/response counter middleware and the public Prometheus
 * scrape route. Registered before `/api/*` auth so every request is counted.
 */
export function registerMetrics(
  app: Hono<AppEnv>,
  metrics: MetricsRegistry,
): void {
  const requests = metrics.counter(
    "kintsugi_http_requests_total",
    "Total HTTP requests received by the Kintsugi API.",
  );
  const responses = metrics.counter(
    "kintsugi_http_responses_total",
    "Total HTTP responses sent by the Kintsugi API by status code.",
  );
  app.use("*", async (c, next) => {
    requests.inc({ method: c.req.method.toUpperCase() });
    try {
      await next();
    } finally {
      let status = "500";
      try {
        const response = c.res;
        if (response !== undefined && typeof response.status === "number") {
          status = String(response.status);
        }
      } catch {
        // Fall back to the 500 status label when no response is available.
      }
      responses.inc({ status });
    }
  });
  app.get(METRICS_PATH, (c) => {
    c.header("Content-Type", PROMETHEUS_CONTENT_TYPE);
    c.header("Cache-Control", "no-store");
    return c.body(metrics.render(), 200);
  });
}
