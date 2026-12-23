/**
 * Hono tracing middleware (issue #423): creates one HTTP server span per v2
 * request and attaches W3C trace headers to every response. Registered before
 * metrics so request/response counters stay unchanged.
 */
import type { Hono } from "hono";
import type { Logger } from "../logging/index.js";
import { startHttpTrace } from "../tracing/http.js";
import type { Telemetry } from "../tracing/index.js";
import type { AppEnv } from "./types.js";

export function registerTracing(
  app: Hono<AppEnv>,
  telemetry: Telemetry,
  logger?: Logger,
): void {
  app.use("*", async (c, next) => {
    const trace = startHttpTrace(
      telemetry,
      {
        method: c.req.method,
        path: c.req.path,
        headers: c.req.raw.headers,
      },
      logger,
    );
    for (const [name, value] of Object.entries(trace.responseHeaders)) {
      c.header(name, value);
    }
    const response = await trace.run(
      async () => {
        await next();
        return c.res;
      },
      (result) => {
        try {
          const status = result?.status ?? c.res?.status;
          return typeof status === "number" ? status : 200;
        } catch {
          return 500;
        }
      },
      {
        holdUntilBodyComplete: () => c.get("streamingResponse") === true,
      },
    );
    if (response !== c.res) {
      c.res = response;
    }
  });
}
