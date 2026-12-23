/**
 * n8n request header assembly (issue #423): keeps API-key/idempotency header
 * rules in one seam and propagates active W3C trace context outbound.
 */
import { outgoingTraceHeaders } from "../tracing/context.js";

export interface N8nHeadersInput {
  apiKey: string;
  bodyText?: string;
  idempotencyHeader?: string;
  idempotencyKey?: string;
}

export function buildN8nHeaders(input: N8nHeadersInput): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-N8N-API-KEY": input.apiKey,
  };
  if (input.bodyText !== undefined) headers["Content-Type"] = "application/json";
  if (input.idempotencyKey !== undefined && input.idempotencyHeader !== undefined) {
    headers[input.idempotencyHeader] = input.idempotencyKey;
  }
  for (const [name, value] of Object.entries(outgoingTraceHeaders())) {
    headers[name] = value;
  }
  return headers;
}
