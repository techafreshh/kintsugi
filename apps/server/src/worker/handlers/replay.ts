/**
 * Replay queue consumer adapter (issue #97): thin pg-boss handler that parses
 * replay job data and delegates execution/report persistence to the replay
 * service. Malformed job data and repository failures throw so the queue can
 * retry or dead-letter.
 */
import {
  parseReplayJobData,
  type ReplayService,
} from "../../replay/index.js";
import type { ConsumerHandler } from "./types.js";

export function createReplayJobHandler(
  replay: ReplayService,
): ConsumerHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const input = parseReplayJobData(job.data ?? {});
      await replay.run(input);
    }
  };
}
