/**
 * Verify-prod queue consumer adapter (issue #101): thin pg-boss handler that
 * delegates job parsing and polling to the verify-prod domain handler.
 */
import {
  createVerifyProdJobProcessor,
  type VerifyProdJobProcessorOptions,
  type VerifyProdService,
} from "../../verify-prod/index.js";
import type { ConsumerHandler } from "./types.js";

export function createVerifyProdJobHandler(
  verifyProd: VerifyProdService,
  options: VerifyProdJobProcessorOptions = {},
): ConsumerHandler {
  const process = createVerifyProdJobProcessor(verifyProd, options);
  return async (jobs) => {
    for (const job of jobs) {
      await process(job.data ?? {});
    }
  };
}
