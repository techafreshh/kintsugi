/**
 * Embedded local runner client (issue #414): adapts the runner package's
 * deterministic loopback-only local backend to the replay strategy client
 * port so the default `runner` strategy works without an external runner URL.
 * Framework-, SQL-, HTTP-, filesystem-, and container-runtime-free.
 */
import { createRunner } from "@kintsugi/runner";
import type { RunnerStrategyClient } from "./runner-strategy.js";

export interface LocalRunnerClientOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => Date | number | string;
}

export function createLocalRunnerClient(
  options: LocalRunnerClientOptions = {},
): RunnerStrategyClient {
  const runner = createRunner({
    backend: "local",
    env: options.env ?? process.env,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  return {
    async run(job: Record<string, unknown>): Promise<unknown> {
      return runner.run(job);
    },
  };
}
