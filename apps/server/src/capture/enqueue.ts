/**
 * Capture queue adapter (issue #90): starts the durable queue once and
 * enqueues each capture job under the shared `failure_id:stage:attempt`
 * idempotency key. Queue wiring lives under `src/queue/`.
 */
import type { JobQueue } from "../queue/index.js";
import { CAPTURE_QUEUE } from "../queue/contracts.js";
import type { CaptureEnqueuer, CaptureJob } from "./webhook.js";

export function createCaptureEnqueuer(queue: JobQueue): CaptureEnqueuer {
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
    async enqueue(job: CaptureJob): Promise<void> {
      await ensureStarted();
      const data: Record<string, unknown> = {
        failureId: job.failureId,
        tenantId: job.tenantId,
        instanceId: job.instanceId,
        executionId: job.executionId,
        artifactId: job.artifactId,
        artifactKey: job.artifactKey,
      };
      if (job.workflowId !== undefined) data.workflowId = job.workflowId;
      await queue.enqueue({
        queue: CAPTURE_QUEUE,
        failureId: job.failureId,
        stage: "capture",
        attempt: 0,
        data,
      });
    },
  };
}
