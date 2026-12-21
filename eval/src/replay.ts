/**
 * Eval replay stage: runs the local fake runner (deterministic in-process
 * backend + loopback cassette mock proxy) against the patched workflow and
 * maps the raw runner report through the replay report builder.
 */
import { createRunner } from "../../runner/src/runner.js";
import {
  buildReplayReport,
  type ReplayOutcome,
} from "../../apps/server/src/replay/index.js";
import type { GoldenCase } from "./types.js";

export interface ReplayStageResult {
  outcome: ReplayOutcome;
  assertionsPassed: boolean;
  assertionsPassedCount: number;
  assertionsTotal: number;
  mockedCalls: number;
  violations: number;
  failedAssertions: string[];
  error: string | null;
}

export async function evaluateReplay(
  caseDef: GoldenCase,
  patchedWorkflow: Record<string, unknown> | null,
): Promise<ReplayStageResult> {
  const fixture = caseDef.fixture;
  const runner = createRunner({
    backend: "local",
    env: {},
    config: { backend: "local", timeoutMs: 10_000, maxBodyBytes: 1_048_576 },
  });
  const raw = await runner.run({
    jobId: `eval-${caseDef.id}`,
    replayId: `eval-${caseDef.id}`,
    runnerType: "runner",
    workflow: patchedWorkflow ?? fixture.workflow,
    payload: fixture.payload ?? {},
    cassette: fixture.cassette ?? [],
    assertions: caseDef.replay_assertions,
    failingNode: fixture.failingNode ?? null,
    limits: { timeoutMs: 10_000 },
  });
  const report = buildReplayReport(raw);
  const assertionsPassedCount = report.assertions.filter(
    (assertion) => assertion.passed === true,
  ).length;
  const assertionsTotal = report.assertions.length;
  return {
    outcome: report.outcome,
    assertionsPassed:
      assertionsTotal > 0 && assertionsPassedCount === assertionsTotal,
    assertionsPassedCount,
    assertionsTotal,
    mockedCalls: report.mockedCalls,
    violations: report.violations,
    failedAssertions: report.failedAssertions,
    error: report.error,
  };
}
