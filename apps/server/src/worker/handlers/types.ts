/** Consumer contract: a queue name, pg-boss work options, and its handler. */
import type { JobWithMetadata, WorkOptions } from "pg-boss";

export type JobData = Record<string, unknown>;

export type MetadataJob = JobWithMetadata<JobData>;

export type ConsumerHandler = (jobs: MetadataJob[]) => Promise<unknown>;

export interface ConsumerOptions extends WorkOptions {
  includeMetadata: true;
}

export interface Consumer {
  queue: string;
  options: ConsumerOptions;
  handler: ConsumerHandler;
}
