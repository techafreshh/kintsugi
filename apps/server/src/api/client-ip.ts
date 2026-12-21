/** Shared client-IP extraction for per-IP auth/account throttling. */
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { AppEnv } from "./types.js";

export function clientAddress(c: Context<AppEnv>): string {
  try {
    const address = getConnInfo(c).remote.address;
    if (typeof address === "string" && address !== "") {
      return address.startsWith("::ffff:")
        ? address.slice("::ffff:".length)
        : address;
    }
  } catch {
    // Direct app.request() calls have no Node socket binding.
  }
  return "unknown";
}
