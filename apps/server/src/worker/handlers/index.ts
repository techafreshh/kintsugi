/** Consumer registry: one consumer per v2 queue, composed by the worker. */
import {
  CAPTURE_QUEUE,
  DEAD_LETTER_QUEUE,
  REPLAY_QUEUE,
  SKELETON_QUEUE,
  VERIFY_PROD_QUEUE,
} from "../../queue/contracts.js";
import type { QueueStore } from "../../queue/store.js";
import { createCaptureJobHandler } from "./capture.js";
import { createDeadLetterHandler } from "./dead-letter.js";
import { createReplayJobHandler } from "./replay.js";
import { createSkeletonHandler } from "./skeleton.js";
import { createVerifyProdJobHandler } from "./verify-prod.js";
import type { Consumer, ConsumerHandler, ConsumerOptions } from "./types.js";

const CONSUMER_OPTIONS: ConsumerOptions = {
  batchSize: 1,
  pollingIntervalSeconds: 0.5,
  includeMetadata: true,
};

export interface ConsumerDependencies {
  capture?: ConsumerHandler;
  replay?: ConsumerHandler;
  verifyProd?: ConsumerHandler;
}

export function createConsumers(
  store: QueueStore,
  deps: ConsumerDependencies = {},
): Consumer[] {
  const consumers: Consumer[] = [
    {
      queue: SKELETON_QUEUE,
      options: { ...CONSUMER_OPTIONS },
      handler: createSkeletonHandler(store),
    },
    {
      queue: DEAD_LETTER_QUEUE,
      options: { ...CONSUMER_OPTIONS },
      handler: createDeadLetterHandler(store),
    },
  ];
  if (deps.capture !== undefined) {
    consumers.push({
      queue: CAPTURE_QUEUE,
      options: { ...CONSUMER_OPTIONS },
      handler: deps.capture,
    });
  }
  if (deps.replay !== undefined) {
    consumers.push({
      queue: REPLAY_QUEUE,
      options: { ...CONSUMER_OPTIONS },
      handler: deps.replay,
    });
  }
  if (deps.verifyProd !== undefined) {
    consumers.push({
      queue: VERIFY_PROD_QUEUE,
      options: { ...CONSUMER_OPTIONS },
      handler: deps.verifyProd,
    });
  }
  return consumers;
}

export {
  createCaptureJobHandler,
  createDeadLetterHandler,
  createReplayJobHandler,
  createSkeletonHandler,
  createVerifyProdJobHandler,
};
export type {
  Consumer,
  ConsumerHandler,
  ConsumerOptions,
  JobData,
  MetadataJob,
} from "./types.js";
