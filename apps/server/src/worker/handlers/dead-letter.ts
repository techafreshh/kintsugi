/**
 * Dead-letter consumer (issue #87): maps a pg-boss dead-letter job and its
 * source metadata into one durable `dead_letter_jobs` record per failed job.
 */
import { extractIdempotencyKeyFromData } from "../../queue/contracts.js";
import type { QueueStore } from "../../queue/store.js";
import type { ConsumerHandler } from "./types.js";

function errorText(output: unknown): string | null {
  if (output === null || output === undefined) return null;
  if (typeof output === "string") return output;
  if (typeof output === "object") {
    const record = output as Record<string, unknown>;
    if (typeof record.message === "string" && record.message !== "") {
      return record.message;
    }
    if (record.value !== undefined) {
      const nested = errorText(record.value);
      if (nested !== null) return nested;
    }
  }
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

export function createDeadLetterHandler(store: QueueStore): ConsumerHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const data = (job.data ?? {}) as Record<string, unknown>;
      const sourceRetryCount =
        typeof job.sourceRetryCount === "number" ? job.sourceRetryCount : null;
      const retryCount = sourceRetryCount ?? job.retryCount ?? 0;
      const failureCount = retryCount + 1;
      const jobName =
        typeof job.sourceName === "string" && job.sourceName !== ""
          ? job.sourceName
          : job.name;
      const idempotencyKey =
        extractIdempotencyKeyFromData(data) ?? job.singletonKey ?? null;
      await store.recordDeadLetter({
        jobId: job.sourceId ?? job.id,
        jobName,
        idempotencyKey,
        failureCount,
        retryCount,
        error: errorText(job.sourceOutput),
        payload: data,
      });
    }
  };
}
