/**
 * Worker consumer tracing (issue #423): wraps each queue handler in one
 * consumer span carrying the active trace context into job processing.
 */
import { runWithSpanContext } from "../tracing/context.js";
import type { Telemetry } from "../tracing/telemetry.js";
import type { Consumer, MetadataJob } from "./handlers/types.js";

export function traceConsumers(
  consumers: Consumer[],
  telemetry: Telemetry,
): Consumer[] {
  return consumers.map((consumer) => ({
    ...consumer,
    handler: traceConsumerHandler(consumer.queue, consumer.handler, telemetry),
  }));
}

export function traceConsumerHandler(
  queue: string,
  handler: (jobs: MetadataJob[]) => Promise<unknown>,
  telemetry: Telemetry,
): (jobs: MetadataJob[]) => Promise<unknown> {
  return async (jobs: MetadataJob[]): Promise<unknown> => {
    const count = Array.isArray(jobs) ? jobs.length : 0;
    const span = telemetry.startSpan({
      name: `process ${queue}`,
      kind: "consumer",
      attributes: {
        "messaging.system": "pg-boss",
        "messaging.destination.name": queue,
        "messaging.batch.message_count": count,
      },
    });
    try {
      return await runWithSpanContext(span.context, () => handler(jobs));
    } catch (error) {
      span.setStatus("error", "handler_failed");
      throw error;
    } finally {
      span.end();
    }
  };
}
