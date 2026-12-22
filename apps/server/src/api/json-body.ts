/**
 * Shared JSON-object request body parsing for API route handlers.
 * Blank bodies are reported as unsupplied (`value: {}`) so each route keeps its
 * own empty-body policy; malformed or non-object JSON is rejected.
 */
import type { Context } from "hono";
import type { AppEnv } from "./types.js";

export type JsonObjectBody =
  | { ok: true; supplied: boolean; value: Record<string, unknown> }
  | { ok: false };

export async function readJsonObjectBody(
  c: Context<AppEnv>,
): Promise<JsonObjectBody> {
  let text: string;
  try {
    text = await c.req.text();
  } catch {
    return { ok: false };
  }
  if (text.trim() === "") {
    return { ok: true, supplied: false, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return {
      ok: true,
      supplied: true,
      value: parsed as Record<string, unknown>,
    };
  } catch {
    return { ok: false };
  }
}
