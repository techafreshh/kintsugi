/**
 * Replay report persistence helper (issue #97): builds the canonical report,
 * writes the redacted tenant-prefixed logs artifact, and persists the guarded
 * completed-result update. Separated from request/job orchestration so each
 * module owns one seam.
 */
import { buildArtifactKey } from "../artifacts/keys.js";
import {
  buildReplayReport,
  serializeReplayLogs,
  type ReplayReport,
  type ReplayReportInput,
} from "./report.js";
import type {
  ReplayArtifactWriter,
  ReplayPersistInput,
  ReplayPersistOutcome,
  ReplayRecord,
  ReplayRepository,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function nowIso(now: () => Date | string): string {
  const value = now();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

function reportFromRecord(record: ReplayRecord): ReplayReport {
  const resultRecord = isRecord(record.result) ? record.result : {};
  const input: ReplayReportInput = {
    ...resultRecord,
    outcome: record.outcome ?? resultRecord.outcome,
    assertions:
      record.assertions.length > 0 ? record.assertions : resultRecord.assertions,
    runnerType: record.runnerType,
    mockedCalls: record.mockedCalls,
    violations: record.violations,
    durationMs: record.durationMs,
    startedAt:
      record.startedAt ?? resultRecord.started_at ?? resultRecord.startedAt,
    completedAt:
      record.completedAt ?? resultRecord.completed_at ?? resultRecord.completedAt,
    logsObjectKey: record.logsObjectKey,
  };
  const report = buildReplayReport(input);
  if (record.outcome !== null) report.outcome = record.outcome;
  return report;
}

function mergePersistInput(
  input: ReplayPersistInput,
  target: ReplayRecord,
): ReplayPersistInput {
  const nested = isRecord(input.result) ? input.result : {};
  const merged: UnknownRecord = { ...nested };
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) merged[key] = value;
  }
  if (merged.runnerType === undefined && merged.runner_type === undefined) {
    merged.runnerType = target.runnerType;
  }
  if (merged.startedAt === undefined && merged.started_at === undefined) {
    merged.startedAt = target.startedAt ?? undefined;
  }
  if (merged.failureId === undefined && merged.failure_id === undefined) {
    merged.failureId = target.failureId ?? undefined;
  }
  if (merged.patchId === undefined && merged.patch_id === undefined) {
    merged.patchId = target.patchId ?? undefined;
  }
  return merged as ReplayPersistInput;
}

export interface ReplayReporterOptions {
  repository: ReplayRepository;
  artifactWriter?: ReplayArtifactWriter;
  now?: () => Date | string;
}

function persistedOutcome(
  replay: ReplayRecord,
  report: ReplayReport,
): ReplayPersistOutcome {
  return {
    status: "persisted",
    replay,
    report,
    replayId: replay.id,
    replay_id: replay.id,
    outcome: replay.outcome ?? report.outcome,
    runner_type: replay.runnerType,
    assertions: replay.assertions,
    mocked_calls: replay.mockedCalls,
    violations: replay.violations,
    logs_object_key: replay.logsObjectKey,
    duration_ms: replay.durationMs,
    started_at: replay.startedAt,
    completed_at: replay.completedAt,
  };
}

export interface ReplayReporter {
  persistResult(input: ReplayPersistInput): Promise<ReplayPersistOutcome>;
  reportFromRecord(record: ReplayRecord): ReplayReport;
}

export function createReplayReporter(
  options: ReplayReporterOptions,
): ReplayReporter {
  const { repository, artifactWriter } = options;
  const clock = options.now ?? (() => new Date());

  async function persistResult(
    rawInput: ReplayPersistInput,
  ): Promise<ReplayPersistOutcome> {
    const tenantId = nonEmptyString(rawInput.tenantId);
    if (tenantId === null) return { status: "not_found" };
    const explicitReplayId =
      nonEmptyString(rawInput.replayId) ?? nonEmptyString(rawInput.replay_id);
    const explicitPatchId =
      nonEmptyString(rawInput.patchId) ?? nonEmptyString(rawInput.patch_id);

    let target: ReplayRecord | null = null;
    if (explicitReplayId !== null) {
      target = await repository.findReplay(tenantId, explicitReplayId);
    } else if (explicitPatchId !== null) {
      target = await repository.findLatestReplayForPatch(tenantId, explicitPatchId);
    }
    if (target === null) return { status: "not_found" };
    if (target.outcome !== null) {
      return persistedOutcome(target, reportFromRecord(target));
    }

    const merged = mergePersistInput(rawInput, target);
    const now = nowIso(clock);
    const artifactId = `replay-${target.id}`;
    const logsObjectKey = buildArtifactKey(tenantId, artifactId);
    const report = buildReplayReport(merged, {
      now: () => now,
      startedAt: target.startedAt,
      completedAt: now,
      logsObjectKey,
      runnerType: target.runnerType,
    });
    const logPayload = serializeReplayLogs(report, {
      replayId: target.id,
      tenantId,
      patchId: target.patchId,
      failureId: target.failureId,
      result: merged.result ?? null,
    });
    if (artifactWriter !== undefined) {
      try {
        await artifactWriter.store({
          tenantId,
          id: artifactId,
          data: logPayload,
          contentType: "application/json",
        });
      } catch {
        // Keep the deterministic key recorded even when storage fails.
      }
    }

    const updated = await repository.recordResult({
      tenantId,
      replayId: target.id,
      outcome: report.outcome,
      assertions: report.assertions,
      mockedCalls: report.mockedCalls,
      violations: report.violations,
      logsObjectKey: report.logsObjectKey,
      durationMs: report.durationMs,
      startedAt: report.startedAt,
      completedAt: report.completedAt,
      result: report,
    });
    if (updated !== null) return persistedOutcome(updated, report);
    const current = await repository.findReplay(tenantId, target.id);
    if (current === null) return { status: "not_found" };
    return persistedOutcome(current, reportFromRecord(current));
  }

  return { persistResult, reportFromRecord };
}
