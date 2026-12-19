/**
 * Skeleton integration handler (issue #87): deterministic fail/retry behavior
 * driven by job data, and one idempotent side-effect row per idempotency key.
 */
import {
  extractIdempotencyKeyFromData,
  SKELETON_QUEUE,
} from "../../queue/contracts.js";
import type { QueueStore } from "../../queue/store.js";
import type { ConsumerHandler } from "./types.js";

function failTimesFrom(data: Record<string, unknown>): number {
  const value = data.failTimes;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function createSkeletonHandler(store: QueueStore): ConsumerHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const data = (job.data ?? {}) as Record<string, unknown>;
      const failForever = data.fail === true || data.shouldFail === true;
      const failTimes = failTimesFrom(data);
      if (failForever || job.retryCount < failTimes) {
        throw new Error(`skeleton handler failed (attempt ${job.retryCount + 1})`);
      }
      const idempotencyKey =
        extractIdempotencyKeyFromData(data) ?? job.singletonKey ?? job.id;
      await store.recordSideEffect({
        idempotencyKey,
        jobId: job.id,
        queueName: job.name || SKELETON_QUEUE,
        payload: data,
      });
    }
  };
}
