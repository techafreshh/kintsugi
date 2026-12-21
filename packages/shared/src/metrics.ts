/**
 * Pinned Prometheus scrape contract shared by the v2 API route and the
 * standalone web export proxy: `GET /metrics` answers classic Prometheus text.
 */
export const METRICS_PATH = "/metrics";

export const PROMETHEUS_CONTENT_TYPE =
  "text/plain; version=0.0.4; charset=utf-8";
