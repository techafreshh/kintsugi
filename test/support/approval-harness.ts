import {
  createApprovalService,
  type ApprovalPatchContext,
} from "../../apps/server/src/approvals/index.js";
import {
  FakePublishClient,
  FakeVerifyEnqueuer,
  MemoryArtifacts,
  RecordingRepository,
} from "./approval-doubles.js";
import { context, NOW } from "./approval-fixtures.js";

/**
 * Shared approval test harness (issue #378): composes createApprovalService
 * over the recording doubles and one shared event timeline.
 */

export function harness(options: {
  context?: Partial<ApprovalPatchContext>;
  client?: FakePublishClient;
  artifacts?: MemoryArtifacts;
  repository?: RecordingRepository;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
} = {}) {
  const repository = options.repository ?? new RecordingRepository();
  repository.add(context(options.context));
  const client = options.client ?? new FakePublishClient();
  const artifacts = options.artifacts ?? new MemoryArtifacts();
  const timeline: string[] = [];
  repository.timeline = timeline;
  client.timeline = timeline;
  artifacts.timeline = timeline;
  const verify = new FakeVerifyEnqueuer();
  const service = createApprovalService({
    repository,
    artifacts,
    artifactReader: artifacts,
    resolveClient: () => client,
    enqueueVerify: verify,
    now: () => NOW,
    sleep: options.sleep ?? (async () => undefined),
    ...(options.pollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: options.pollIntervalMs }),
    ...(options.pollTimeoutMs === undefined
      ? {}
      : { pollTimeoutMs: options.pollTimeoutMs }),
    ...(options.maxPolls === undefined ? {} : { maxPolls: options.maxPolls }),
  });
  return { service, repository, client, artifacts, verify, timeline };
}
