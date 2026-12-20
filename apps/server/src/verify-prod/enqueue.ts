/**
 * Durable verify-prod queue adapter (issue #101): starts the shared queue
 * once and enqueues verification jobs under a per-publication idempotency key.
 */
import type { JobQueue } from "../queue/index.js";
import { VERIFY_PROD_QUEUE } from "../queue/contracts.js";
import type { VerifyProdEnqueuer, VerifyProdJob } from "./types.js";

export function createVerifyProdEnqueuer(queue: JobQueue): VerifyProdEnqueuer {
  let startPromise: Promise<void> | null = null;

  function ensureStarted(): Promise<void> {
    if (startPromise === null) {
      startPromise = queue.start().catch((error: unknown) => {
        startPromise = null;
        throw error;
      });
    }
    return startPromise;
  }

  return {
    async enqueue(job: VerifyProdJob): Promise<void> {
      await ensureStarted();
      const failureKey = job.failureId ?? job.patchId ?? "unknown";
      const publicationKey =
        job.publishedVersionId ?? job.publishedAt ?? "0";
      const idempotencyKey = `${failureKey}:verify-prod:${publicationKey}`;
      const data: Record<string, unknown> = {
        tenantId: job.tenantId,
        patchId: job.patchId,
        failureId: job.failureId,
        publishedVersionId: job.publishedVersionId,
        publishedAt: job.publishedAt,
      };
      const jobId = await queue.enqueue({
        queue: VERIFY_PROD_QUEUE,
        failureId: failureKey,
        stage: "verify-prod",
        attempt: 0,
        idempotencyKey,
        data,
      });
      if (jobId === null) {
        throw new Error(
          `verify-prod job for ${job.patchId ?? failureKey} was not enqueued`,
        );
      }
    },
  };
}
