/**
 * Replay use case (issue #97): validates queued replay requests, executes the
 * injected strategy port for a replay job, and exposes report reads. Report
 * persistence and logs artifacts are composed through `replay/persist.ts`.
 * Framework-, SQL-, HTTP-, and filesystem-free.
 */
import {
  createDefaultAssertions,
  normalizeReplayAssertions,
  type ReplayAssertion,
} from "./assertions.js";
import { createReplayReporter } from "./persist.js";
import { redactJson } from "../security/redact.js";
import { checkTestRunPreflight } from "./test-run-workflow.js";
import {
  normalizeReplayStrategy,
  resolveReplayStrategyPort,
  selectReplayStrategy,
  type ReplayStrategy,
  type ReplayStrategyExecution,
  type ReplayStrategyPort,
  type ReplayStrategyRegistry,
} from "./strategy.js";
import type {
  ReplayArtifactReader,
  ReplayArtifactWriter,
  ReplayEnqueuer,
  ReplayJob,
  ReplayPersistInput,
  ReplayPersistOutcome,
  ReplayRecord,
  ReplayRepository,
  ReplayRequestInput,
  ReplayRequestOutcome,
  ReplayRunOutcome,
  ReplayService,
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

function canonicalStatus(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) return record[key];
  }
  return undefined;
}

export interface ReplayServiceOptions {
  repository: ReplayRepository;
  artifacts?: ReplayArtifactWriter;
  artifactWriter?: ReplayArtifactWriter;
  artifactReader?: ReplayArtifactReader;
  enqueue?: ReplayEnqueuer;
  enqueuer?: ReplayEnqueuer;
  strategies?: ReplayStrategyRegistry;
  strategy?: ReplayStrategyPort;
  now?: () => Date | string;
}

function requiredJobString(
  data: UnknownRecord,
  keys: readonly string[],
  label: string,
): string {
  const value = firstDefined(data, keys);
  const text = nonEmptyString(value);
  if (text === null) throw new Error(`replay job missing ${label}`);
  return text;
}

/** Parses pg-boss replay job data (camelCase or snake_case aliases). */
export function parseReplayJobData(data: unknown): ReplayJob {
  if (!isRecord(data)) throw new Error("replay job data must be an object");
  const tenantId = requiredJobString(data, ["tenantId", "tenant_id"], "tenantId");
  const replayId = requiredJobString(data, ["replayId", "replay_id"], "replayId");
  const patchId = requiredJobString(data, ["patchId", "patch_id"], "patchId");
  const failureId = nonEmptyString(
    firstDefined(data, ["failureId", "failure_id"]),
  );
  const rawStrategy = firstDefined(data, ["runnerType", "runner_type", "strategy"]);
  const strategy =
    rawStrategy === undefined || rawStrategy === null || rawStrategy === ""
      ? "runner"
      : normalizeReplayStrategy(rawStrategy);
  if (strategy === null) throw new Error("replay job has invalid strategy");
  const rawAssertions = firstDefined(data, ["assertions"]);
  const assertions =
    rawAssertions === undefined ? undefined : normalizeReplayAssertions(rawAssertions);
  return {
    tenantId,
    replayId,
    patchId,
    failureId,
    runnerType: strategy,
    strategy,
    ...(assertions === undefined ? {} : { assertions }),
  };
}

function normalizeRequestedAssertions(input: ReplayRequestInput):
  | { ok: true; assertions: ReplayAssertion[] }
  | { ok: false } {
  const raw =
    input.assertions !== undefined
      ? input.assertions
      : input.expectations !== undefined
        ? input.expectations
        : input.body !== undefined
          ? firstDefined(input.body, ["assertions", "expectations"])
          : undefined;
  if (raw === undefined || raw === null) {
    return { ok: true, assertions: createDefaultAssertions() };
  }
  if (!Array.isArray(raw)) return { ok: false };
  const assertions = normalizeReplayAssertions(raw);
  return {
    ok: true,
    assertions: assertions.length > 0 ? assertions : createDefaultAssertions(),
  };
}

function strategyFromExecution(
  execution: ReplayStrategyExecution,
): ReplayStrategyExecution {
  if (!isRecord(execution.result)) return execution;
  return {
    ...(execution.result as Record<string, unknown>),
    ...execution,
  };
}

function requestStrategyFromInput(input: ReplayRequestInput): unknown {
  const direct = firstDefined(input as unknown as UnknownRecord, [
    "strategy",
    "runnerType",
    "runner_type",
  ]);
  if (direct !== undefined) return direct;
  if (input.body !== undefined) {
    return firstDefined(input.body, ["strategy", "runnerType", "runner_type"]);
  }
  return undefined;
}

export function createReplayService(options: ReplayServiceOptions): ReplayService {
  const { repository } = options;
  const artifactWriter = options.artifacts ?? options.artifactWriter;
  const artifactReader: ReplayArtifactReader | undefined =
    options.artifactReader ??
    (artifactWriter !== undefined && typeof artifactWriter.read === "function"
      ? { read: (key: string) => artifactWriter.read!(key) }
      : undefined);
  const enqueuer = options.enqueue ?? options.enqueuer;
  const clock = options.now ?? (() => new Date());
  const reporter = createReplayReporter({
    repository,
    artifactWriter,
    now: clock,
  });

  const persistResult = (
    input: ReplayPersistInput,
  ): Promise<ReplayPersistOutcome> => reporter.persistResult(input);

  async function enqueue(input: ReplayRequestInput): Promise<ReplayRequestOutcome> {
    const requestedStrategy = requestStrategyFromInput(input);
    const absentStrategy =
      requestedStrategy === undefined ||
      requestedStrategy === null ||
      (typeof requestedStrategy === "string" && requestedStrategy.trim() === "");
    const normalizedRequested = absentStrategy
      ? "runner"
      : normalizeReplayStrategy(requestedStrategy);
    if (normalizedRequested === null) return { status: "invalid_strategy" };

    const assertionResult = normalizeRequestedAssertions(input);
    if (!assertionResult.ok) {
      return { status: "invalid_request", error: "assertions" };
    }

    const context = await repository.findPatchContext(
      input.tenantId,
      input.patchId,
    );
    if (context === null) return { status: "not_found" };

    const patchStatus = canonicalStatus(context.status);
    if (patchStatus !== "patch_ready") {
      return { status: "invalid_status", currentStatus: context.status };
    }

    const selection = selectReplayStrategy(normalizedRequested, {
      approved: context.approved,
    });
    if (!selection.ok) {
      return selection.error === "approval_required"
        ? { status: "approval_required" }
        : { status: "invalid_strategy" };
    }

    if (selection.strategy === "test-run") {
      const preflight = await checkTestRunPreflight(
        { patch: context.patch, patchContext: context },
        artifactReader,
      );
      if (preflight.resolved && !preflight.ok) {
        return { status: "evaluation_trigger_missing" };
      }
    }

    const startedAt = nowIso(clock);
    const assertions = redactJson(assertionResult.assertions) as ReplayAssertion[];
    const replay = await repository.insertQueuedReplay({
      tenantId: input.tenantId,
      failureId: context.failureId,
      patchId: input.patchId,
      runnerType: selection.strategy,
      assertions,
      startedAt,
      result: {
        status: "queued",
        runner_type: selection.strategy,
        strategy: selection.strategy,
        assertions,
        outcome: null,
        started_at: startedAt,
      },
    });

    if (enqueuer !== undefined) {
      try {
        await enqueuer.enqueue({
          tenantId: input.tenantId,
          replayId: replay.id,
          patchId: input.patchId,
          failureId: context.failureId,
          runnerType: selection.strategy,
          strategy: selection.strategy,
          assertions,
        });
      } catch {
        try {
          await repository.deleteReplay(input.tenantId, replay.id);
        } catch {
          // Compensation is best effort; the enqueue failure still wins.
        }
        return { status: "enqueue_failed" };
      }
    }
    return { status: "queued", replay, replayId: replay.id };
  }

  async function run(
    job: ReplayJob | Record<string, unknown>,
  ): Promise<ReplayRunOutcome> {
    const jobRecord: UnknownRecord = isRecord(job) ? job : {};
    const parsed: ReplayJob =
      isRecord(jobRecord.data) &&
      firstDefined(jobRecord, ["replayId", "replay_id"]) === undefined
        ? parseReplayJobData(jobRecord.data)
        : parseReplayJobData(job);

    const existing = await repository.findReplay(parsed.tenantId, parsed.replayId);
    if (existing === null) return { status: "not_found" };
    if (existing.outcome !== null) {
      return { status: "already_completed", replay: existing };
    }

    const strategyName = parsed.runnerType;
    const strategy = resolveReplayStrategyPort(
      options.strategies,
      strategyName,
      options.strategy,
    );
    if (strategy === null) {
      const persisted = await persistResult({
        tenantId: parsed.tenantId,
        replayId: parsed.replayId,
        patchId: parsed.patchId,
        outcome: "error",
        error: "replay_strategy_unavailable",
        logs: {
          error: "replay_strategy_unavailable",
          runner_type: strategyName,
        },
      });
      if (persisted.status !== "persisted") return persisted;
      return persisted;
    }

    const context = await repository.findPatchContext(
      parsed.tenantId,
      parsed.patchId,
    );
    const startedAt = existing.startedAt ?? nowIso(clock);
    const startedMs = Date.now();
    try {
      const execution = await strategy.execute({
        tenantId: parsed.tenantId,
        replayId: existing.id,
        patchId: parsed.patchId,
        failureId: existing.failureId ?? parsed.failureId,
        runnerType: strategyName,
        instanceId: context?.instanceId ?? null,
        workflowId: context?.workflowId ?? null,
        patch: context?.patch ?? null,
        assertions: existing.assertions,
        startedAt,
        failureStatus: context?.failureStatus ?? null,
        artifactReader,
        patchContext: context,
        failurePayload: context?.failurePayload,
        payloadObjectKey: context?.payloadObjectKey ?? null,
        executionObjectKey: context?.executionObjectKey ?? null,
        workflowObjectKey: context?.workflowObjectKey ?? null,
      });
      const merged = strategyFromExecution(execution);
      const elapsed = Math.max(0, Date.now() - startedMs);
      const completedAt = nowIso(clock);
      if (
        merged.durationMs === undefined &&
        merged.duration_ms === undefined
      ) {
        merged.durationMs = elapsed;
      }
      if (
        merged.completedAt === undefined &&
        merged.completed_at === undefined
      ) {
        merged.completedAt = completedAt;
      }
      const persisted = await persistResult({
        ...merged,
        tenantId: parsed.tenantId,
        replayId: parsed.replayId,
        patchId: parsed.patchId,
        startedAt: merged.startedAt ?? merged.started_at ?? startedAt,
      });
      if (persisted.status !== "persisted") return persisted;
      return persisted;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const persisted = await persistResult({
        tenantId: parsed.tenantId,
        replayId: parsed.replayId,
        patchId: parsed.patchId,
        outcome: "error",
        error: message,
        durationMs: Math.max(0, Date.now() - startedMs),
        startedAt,
        completedAt: nowIso(clock),
        logs: { error: message, runner_type: strategyName },
      });
      if (persisted.status !== "persisted") return persisted;
      return persisted;
    }
  }

  return {
    enqueue,
    requestReplay: enqueue,
    persistResult,
    persistReport: persistResult,
    recordResult: persistResult,
    run,
    get: (tenantId: string, replayId: string) =>
      repository.findReplay(tenantId, replayId),
    latestForPatch: (tenantId: string, patchId: string) =>
      repository.findLatestReplayForPatch(tenantId, patchId),
    listForPatch: (tenantId: string, patchId: string) =>
      repository.listReplaysForPatch(tenantId, patchId),
  };
}
