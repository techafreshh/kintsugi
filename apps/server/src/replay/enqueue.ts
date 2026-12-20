/**
 * Replay queue adapter (issue #97): starts the durable queue once and
 * enqueues each replay job under the shared `failure_id:stage:attempt`
 * idempotency key. Queue wiring lives under `src/queue/`.
 */
import type { JobQueue } from "../queue/index.js";
import { REPLAY_QUEUE } from "../queue/contracts.js";
import type { ReplayEnqueuer, ReplayJob } from "./types.js";

export function createReplayEnqueuer(queue: JobQueue): ReplayEnqueuer {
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
    async enqueue(job: ReplayJob): Promise<void> {
      await ensureStarted();
      const failureKey = job.failureId ?? job.patchId;
      const data: Record<string, unknown> = {
        tenantId: job.tenantId,
        replayId: job.replayId,
        patchId: job.patchId,
        failureId: job.failureId,
        runnerType: job.runnerType,
        strategy: job.strategy ?? job.runnerType,
        assertions: job.assertions ?? [],
      };
      await queue.enqueue({
        queue: REPLAY_QUEUE,
        failureId: failureKey,
        stage: "replay",
        attempt: 0,
        data,
      });
    },
  };
}
