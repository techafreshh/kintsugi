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
import type { DiagnosisService } from "../../pipeline/diagnose.js";
import type { PatchPlanService } from "../../pipeline/patch-plan.js";
import type { ConsumerHandler } from "./types.js";

export function createCaptureJobHandler(
  capture: CaptureService,
  diagnosis?: DiagnosisService,
  patchPlanning?: PatchPlanService,
): ConsumerHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const input = parseCaptureJobData(job.data ?? {});
      const outcome = await capture.capture(input);
      const captured =
        outcome.status === "captured" || outcome.status === "already_captured";
      if (diagnosis !== undefined && captured) {
        const diagnosed = await diagnosis.diagnose({
          tenantId: input.tenantId,
          failureId: input.failureId,
        });
        const conclusive =
          diagnosed.status === "diagnosed" ||
          diagnosed.status === "already_diagnosed";
        if (patchPlanning !== undefined && conclusive) {
          await patchPlanning.plan({
            tenantId: input.tenantId,
            failureId: input.failureId,
          });
        }
      }
    }
  };
}
