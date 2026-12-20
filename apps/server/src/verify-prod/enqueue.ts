/**
 * Durable verify-prod queue adapter (issue #101): starts the shared queue
 * once and enqueues verification jobs under a per-publication idempotency key.
 */
import type { JobQueue } from "../queue/index.js";
import { VERIFY_PROD_QUEUE } from "../queue/contracts.js";
import type { VerifyProdEnqueuer, VerifyProdJob } from "./types.js";

const DEFAULT_POLL_INTERVAL_SECONDS = 30;

export function loadVerifyProdPollIntervalSeconds(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.KINTSUGI_VERIFY_PROD_POLL_INTERVAL_SECONDS?.trim() ?? "";
  if (raw === "") return DEFAULT_POLL_INTERVAL_SECONDS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_POLL_INTERVAL_SECONDS;
  }
  return parsed;
}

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
      const attempt =
        typeof job.attempt === "number" &&
        Number.isInteger(job.attempt) &&
        job.attempt > 0
          ? job.attempt
          : 0;
      const baseKey = `${failureKey}:verify-prod:${publicationKey}`;
      const idempotencyKey =
        attempt === 0 ? baseKey : `${baseKey}:${attempt}`;
      const data: Record<string, unknown> = {
        tenantId: job.tenantId,
        patchId: job.patchId,
        failureId: job.failureId,
        publishedVersionId: job.publishedVersionId,
        publishedAt: job.publishedAt,
        attempt,
      };
      const delaySeconds =
        typeof job.delaySeconds === "number" &&
        Number.isFinite(job.delaySeconds) &&
        job.delaySeconds > 0
          ? Math.max(1, Math.ceil(job.delaySeconds))
          : null;
      const jobId = await queue.enqueue({
        queue: VERIFY_PROD_QUEUE,
        failureId: failureKey,
        stage: "verify-prod",
        attempt,
        idempotencyKey,
        ...(delaySeconds === null
          ? {}
          : { startAfter: `${delaySeconds} seconds` }),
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
