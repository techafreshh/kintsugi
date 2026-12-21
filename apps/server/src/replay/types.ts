/**
 * Replay service contracts (issue #97): persisted replay records, patch
 * context, repository/artifact/enqueuer ports, and service outcomes.
 * Framework-, SQL-, and HTTP-free.
 */
import type { ReplayAssertion } from "./assertions.js";
import type { ReplayOutcome, ReplayReport, ReplayReportInput } from "./report.js";
import type { ReplayStrategy } from "./strategy.js";

export interface ReplayRecord {
  id: string;
  tenantId: string;
  failureId: string | null;
  patchId: string | null;
  status: string;
  runnerType: string;
  assertions: ReplayAssertion[];
  outcome: ReplayOutcome | null;
  mockedCalls: number;
  violations: number;
  logsObjectKey: string | null;
  durationMs: number;
  startedAt: string | null;
  completedAt: string | null;
  result: unknown;
  createdAt: string;
}

export interface ReplayPatchContext {
  id: string;
  tenantId: string;
  failureId: string | null;
  instanceId?: string | null;
  workflowId?: string | null;
  status: string;
  approved: boolean;
  failureStatus: string | null;
  patch: unknown;
  failurePayload?: unknown;
  failureTimeline?: unknown;
  payloadObjectKey?: string | null;
  executionObjectKey?: string | null;
  workflowObjectKey?: string | null;
}

export interface ReplayArtifactReader {
  read(key: string): Promise<unknown | null> | unknown | null;
}

export interface ReplayInsertInput {
  tenantId: string;
  failureId: string | null;
  patchId: string;
  runnerType: ReplayStrategy;
  assertions: ReplayAssertion[];
  startedAt: string;
  result?: unknown;
}

export interface ReplayResultUpdateInput {
  tenantId: string;
  replayId: string;
  outcome: ReplayOutcome;
  assertions: ReplayAssertion[];
  mockedCalls: number;
  violations: number;
  logsObjectKey: string | null;
  durationMs: number;
  startedAt: string;
  completedAt: string;
  result: unknown;
}

export interface ReplayRepository {
  findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayPatchContext | null>;
  insertQueuedReplay(input: ReplayInsertInput): Promise<ReplayRecord>;
  recordResult(
    input: ReplayResultUpdateInput,
  ): Promise<ReplayRecord | null>;
  findReplay(tenantId: string, replayId: string): Promise<ReplayRecord | null>;
  findLatestReplayForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord | null>;
  listReplaysForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord[]>;
  deleteReplay(tenantId: string, replayId: string): Promise<void>;
}

export interface ReplayJob {
  tenantId: string;
  replayId: string;
  patchId: string;
  failureId: string | null;
  runnerType: ReplayStrategy;
  strategy?: ReplayStrategy;
  assertions?: ReplayAssertion[];
}

export interface ReplayEnqueuer {
  enqueue(job: ReplayJob): Promise<unknown>;
}

export interface ReplayArtifactInput {
  tenantId: string;
  id: string;
  data: string;
  contentType: string;
}

export interface ReplayArtifactWriter {
  store(input: ReplayArtifactInput): unknown;
  delete?(tenantId: string, id: string): unknown;
  read?(key: string): Promise<unknown | null> | unknown | null;
}

export interface ReplayRequestInput {
  tenantId: string;
  patchId: string;
  strategy?: unknown;
  runnerType?: unknown;
  runner_type?: unknown;
  assertions?: unknown;
  expectations?: unknown;
  body?: Record<string, unknown>;
}

export type ReplayRequestOutcome =
  | { status: "queued"; replay: ReplayRecord; replayId: string }
  | { status: "not_found" }
  | { status: "invalid_request"; error?: string }
  | { status: "invalid_strategy" }
  | { status: "evaluation_trigger_missing" }
  | { status: "invalid_status"; currentStatus: string }
  | { status: "approval_required" }
  | { status: "enqueue_failed" };

export interface ReplayPersistInput extends ReplayReportInput {
  tenantId: string;
  replayId?: string;
  replay_id?: string;
  patchId?: string;
  patch_id?: string;
  failureId?: string | null;
  failure_id?: string | null;
  [key: string]: unknown;
}

export type ReplayPersistOutcome =
  | {
      status: "persisted";
      replay: ReplayRecord;
      report: ReplayReport;
      replayId: string;
      replay_id: string;
      outcome: ReplayOutcome;
      runner_type: string;
      assertions: ReplayAssertion[];
      mocked_calls: number;
      violations: number;
      logs_object_key: string | null;
      duration_ms: number;
      started_at: string | null;
      completed_at: string | null;
    }
  | { status: "not_found" };

export type ReplayRunOutcome =
  | Extract<ReplayPersistOutcome, { status: "persisted" }>
  | { status: "already_completed"; replay: ReplayRecord }
  | { status: "not_found" };

export interface ReplayService {
  enqueue(input: ReplayRequestInput): Promise<ReplayRequestOutcome>;
  requestReplay(input: ReplayRequestInput): Promise<ReplayRequestOutcome>;
  persistResult(input: ReplayPersistInput): Promise<ReplayPersistOutcome>;
  persistReport(input: ReplayPersistInput): Promise<ReplayPersistOutcome>;
  recordResult(input: ReplayPersistInput): Promise<ReplayPersistOutcome>;
  run(job: ReplayJob | Record<string, unknown>): Promise<ReplayRunOutcome>;
  get(tenantId: string, replayId: string): Promise<ReplayRecord | null>;
  latestForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord | null>;
  listForPatch(tenantId: string, patchId: string): Promise<ReplayRecord[]>;
}
