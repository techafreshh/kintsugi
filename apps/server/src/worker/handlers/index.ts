/** Consumer registry: one consumer per v2 queue, composed by the worker. */
import { DEAD_LETTER_QUEUE, SKELETON_QUEUE } from "../../queue/contracts.js";
import type { QueueStore } from "../../queue/store.js";
import { createDeadLetterHandler } from "./dead-letter.js";
import { createSkeletonHandler } from "./skeleton.js";
import type { Consumer, ConsumerOptions } from "./types.js";

const CONSUMER_OPTIONS: ConsumerOptions = {
  batchSize: 1,
  pollingIntervalSeconds: 0.5,
  includeMetadata: true,
};

export function createConsumers(store: QueueStore): Consumer[] {
  return [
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
}

export { createDeadLetterHandler, createSkeletonHandler };
export type { Consumer, ConsumerHandler, ConsumerOptions, JobData, MetadataJob } from "./types.js";
