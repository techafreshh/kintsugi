/** Public in-process Prometheus counter registry surface for the API. */
export {
  createMetricsRegistry,
  type Counter,
  type MetricLabels,
  type MetricsRegistry,
} from "./registry.js";
