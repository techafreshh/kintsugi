import { HEALTH_PATH, HEALTH_RESPONSE } from "@kintsugi/shared";
import type { Hono } from "hono";
import type { AppEnv } from "./types.js";

/**
 * Registers the v2 readiness probe. Deliberately touches no database or
 * external service so the API starts and answers even when Postgres is down.
 */
export function registerHealthRoute(app: Hono<AppEnv>): void {
  app.get(HEALTH_PATH, (c) => c.json(HEALTH_RESPONSE));
}
