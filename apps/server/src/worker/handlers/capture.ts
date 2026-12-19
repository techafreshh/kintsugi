/**
 * Capture queue consumer adapter (issue #92): thin pg-boss handler that
 * normalizes job data and delegates all behavior to the capture service.
 * Invalid job data and pipeline failures throw so the queue retries and can
 * dead-letter.
 */
import {
  parseCaptureJobData,
  type CaptureService,
} from "../../pipeline/capture.js";
import type { ConsumerHandler } from "./types.js";

export function createCaptureJobHandler(
  capture: CaptureService,
): ConsumerHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const input = parseCaptureJobData(job.data ?? {});
      await capture.capture(input);
    }
  };
}
