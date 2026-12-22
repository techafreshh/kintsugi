/**
 * Async-local active span context (issue #423): keeps request and job spans
 * visible to structured logs and outbound W3C trace propagation.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  formatTraceparent,
  normalizeTracestate,
  TRACEPARENT_HEADER,
  TRACESTATE_HEADER,
} from "@kintsugi/shared";

export interface ActiveSpanContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
  tracestate?: string;
  name?: string;
}

const storage = new AsyncLocalStorage<ActiveSpanContext>();

export function runWithSpanContext<T>(
  context: ActiveSpanContext,
  fn: () => T,
): T {
  return storage.run(context, fn);
}

export function currentSpanContext(): ActiveSpanContext | undefined {
  return storage.getStore();
}

/** W3C trace headers for an outbound request made inside an active span. */
export function outgoingTraceHeaders(): Record<string, string> {
  const context = currentSpanContext();
  if (context === undefined) return {};
  const headers: Record<string, string> = {
    [TRACEPARENT_HEADER]: formatTraceparent({
      traceId: context.traceId,
      spanId: context.spanId,
      traceFlags: context.traceFlags,
    }),
  };
  const tracestate = normalizeTracestate(context.tracestate);
  if (tracestate !== undefined) headers[TRACESTATE_HEADER] = tracestate;
  return headers;
}
