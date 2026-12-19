import { Hono } from "hono";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { registerHealthRoute } from "./api/health.js";

/**
 * Composes the v2 API: route registration plus explicit JSON fallbacks for
 * unknown routes and unexpected failures (mirrors `src/receiver/app.ts`).
 */
export function createApp(): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    await next();
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
  });
  registerHealthRoute(app);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_err, c) => {
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
    return c.json({ error: "internal_error" }, 500);
  });
  return app;
}
