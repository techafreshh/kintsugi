/**
 * Public read-only demo routes (issue #109): `GET /api/demo` lists the demo
 * workspace failures and `GET /api/demo/failures/:id` returns one safe detail
 * preview. The session guard skips these exact paths; any non-GET method on
 * them is refused with `405 method_not_allowed`. Handlers only shape HTTP.
 */
import type { Context, Hono } from "hono";
import type { DemoService } from "../demo/types.js";
import type { AppEnv } from "./types.js";
import {
  serializeDemoFailureDetail,
  serializeDemoOverview,
} from "./demo-view.js";

function methodNotAllowed(c: Context<AppEnv>): Response {
  return c.json({ error: "method_not_allowed" }, 405);
}

export function registerDemoRoutes(
  app: Hono<AppEnv>,
  demo: DemoService,
): void {
  app.get("/api/demo", async (c) => {
    const outcome = await demo.overview();
    if (!outcome.ok) return c.json({ error: "not_found" }, 404);
    return c.json(serializeDemoOverview(outcome), 200);
  });

  app.get("/api/demo/failures/:id", async (c) => {
    const outcome = await demo.detail(c.req.param("id"));
    if (!outcome.ok) return c.json({ error: "not_found" }, 404);
    return c.json(serializeDemoFailureDetail(outcome.failure), 200);
  });

  app.all("/api/demo", methodNotAllowed);
  app.all("/api/demo/failures/:id", methodNotAllowed);
}
