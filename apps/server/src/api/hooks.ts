/**
 * Public error-hook route (issue #90): `POST /hooks/:token` requires the
 * `x-kintsugi-secret` header, delegates capture to the capture service with a
 * lazy bounded body reader so authentication precedes body acquisition, and
 * maps domain results to compact JSON responses.
 */
import type { Context, Hono } from "hono";
import { DEFAULT_MAX_PAYLOAD_BYTES } from "../capture/config.js";
import type {
  CaptureBodyRead,
  WebhookCaptureResult,
  WebhookCaptureService,
} from "../capture/webhook.js";
import { clientAddress } from "./client-ip.js";
import type { AppEnv } from "./types.js";

function readHookSecret(c: Context<AppEnv>): string | null {
  const raw = c.req.header("x-kintsugi-secret");
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

async function readBoundedBody(
  c: Context<AppEnv>,
  maxBytes: number,
): Promise<CaptureBodyRead> {
  const declared = c.req.header("content-length");
  if (declared !== undefined) {
    const trimmed = declared.trim();
    if (/^\d+$/.test(trimmed)) {
      const length = Number(trimmed);
      if (Number.isSafeInteger(length) && length > maxBytes) {
        return { ok: false, status: "payload_too_large" };
      }
    }
  }

  const stream = c.req.raw.body;
  if (stream === null) return { ok: true, text: "" };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The body is already over the cap; cancellation is best-effort.
        }
        return { ok: false, status: "payload_too_large" };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Release is best-effort after cancellation.
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

function hookResponse(
  c: Context<AppEnv>,
  result: WebhookCaptureResult,
): Response {
  switch (result.status) {
    case "ok":
      return c.json(
        { ok: true, failure_id: result.failureId, created: result.created },
        200,
      );
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "unauthorized":
      return c.json({ error: "unauthorized" }, 401);
    case "invalid_request":
      return c.json({ error: "invalid_request" }, 400);
    case "payload_too_large":
      return c.json({ error: "payload_too_large" }, 413);
    case "rate_limited":
      c.header("Retry-After", String(result.retryAfterSeconds));
      return c.json({ error: "rate_limited" }, 429);
  }
}

export function registerHookRoutes(
  app: Hono<AppEnv>,
  capture: WebhookCaptureService,
): void {
  app.post("/hooks/:token", async (c) => {
    const token = c.req.param("token");
    const secret = readHookSecret(c);
    const result = await capture.capture({
      token,
      secret,
      clientIp: clientAddress(c),
      readBody: () =>
        readBoundedBody(
          c,
          capture.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES,
        ),
    });
    return hookResponse(c, result);
  });
}
