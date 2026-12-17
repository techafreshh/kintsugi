import { Hono } from "hono";
import { registerHealthRoute } from "./api/health.js";

/**
 * Composes the v2 API: route registration plus explicit JSON fallbacks for
 * unknown routes and unexpected failures (mirrors `src/receiver/app.ts`).
 */
export function createApp(): Hono {
  const app = new Hono();
  registerHealthRoute(app);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError(() => Response.json({ error: "internal_error" }, { status: 500 }));
  return app;
}
