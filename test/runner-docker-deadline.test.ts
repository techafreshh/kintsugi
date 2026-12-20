import { describe, expect, it } from "vitest";
import { createDockerBackend } from "../runner/src/docker-backend.js";
import { resolveJobLimits } from "../runner/src/config.js";
import { normalizeRunnerJob } from "../runner/src/job.js";
import { createRunner } from "../runner/src/runner.js";
import type {
  CommandOptions,
  CommandResult,
  CommandRunner,
} from "../runner/src/command-runner.js";

function localRunnerConfig(timeoutMs = 5_000) {
  return {
    port: 0,
    host: "",
    tokenSecret: "deadline-secret",
    backend: "docker" as const,
    dockerBin: "docker",
    n8nImage: "n8nio/n8n:latest",
    cpuLimit: 2,
    memoryMb: 512,
    timeoutMs,
    pidsLimit: 64,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
  };
}

function jobFixture() {
  return normalizeRunnerJob({
    jobId: "deadline-job",
    workflow: {
      nodes: [{ name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} }],
      connections: {},
    },
    payload: {},
    cassette: [],
    assertions: [],
  });
}

interface RecordedCommand {
  command: string;
  args: string[];
  options?: CommandOptions;
}

interface FakeDockerOptions {
  preflightDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const successfulExecute: CommandResult = {
  code: 0,
  stdout: JSON.stringify({ data: { resultData: { runData: {} } } }),
  stderr: "",
  timedOut: false,
  killed: false,
};

function fakeDocker(options: FakeDockerOptions = {}) {
  const commands: RecordedCommand[] = [];
  const runner: CommandRunner = {
    async run(command, args, opts): Promise<CommandResult> {
      commands.push({ command, args, options: opts });
      if (args[0] === "info") {
        const delayMs = options.preflightDelayMs ?? 0;
        if (delayMs > 0) await sleep(delayMs);
        return {
          code: 0,
          stdout: "docker info ok\n",
          stderr: "",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "run") {
        return {
          code: 0,
          stdout: "container-id\n",
          stderr: "",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "rm") {
        return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
      }
      if (args[0] === "exec") {
        const joined = args.join(" ");
        if (joined.includes("__report")) {
          return {
            code: 0,
            stdout: JSON.stringify({
              mockedCalls: 0,
              violations: 0,
              calls: [],
              violationRecords: [],
            }),
            stderr: "",
            timedOut: false,
            killed: false,
          };
        }
        if (joined.includes("n8n execute")) return successfulExecute;
        return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
      }
      return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
    },
  };
  return { runner, commands };
}

function backendFor(fake: ReturnType<typeof fakeDocker>, timeoutMs = 5_000) {
  const config = localRunnerConfig(timeoutMs);
  return {
    backend: createDockerBackend({ config, commandRunner: fake.runner }),
    limits: resolveJobLimits(config, undefined),
  };
}

function executeCalls(fake: ReturnType<typeof fakeDocker>): RecordedCommand[] {
  return fake.commands.filter((entry) => entry.args.join(" ").includes("n8n execute"));
}

describe("Docker backend deadline handling", () => {
  it("short-circuits and still cleans up when the supplied deadline is expired", async () => {
    const fake = fakeDocker();
    const { backend, limits } = backendFor(fake);
    const result = await backend.execute(jobFixture(), {
      limits,
      deadlineAt: Date.now() - 1,
    });

    expect(result.timedOut).toBe(true);
    expect(result.error).toBe("timeout");
    expect(fake.commands.some((entry) => entry.args[0] === "run")).toBe(false);
    expect(fake.commands.filter((entry) => entry.args[0] === "rm")).toHaveLength(1);
    expect(result.cleanup).toMatchObject({
      containerRemoved: true,
      containersRemoved: 1,
      tempFilesRemoved: true,
      complete: true,
    });
  });

  it("bounds command timeouts by a partially consumed supplied deadline", async () => {
    const fake = fakeDocker();
    const { backend, limits } = backendFor(fake, 5_000);
    const result = await backend.execute(jobFixture(), {
      limits,
      deadlineAt: Date.now() + 300,
    });

    expect(result.error ?? null).toBeNull();
    const calls = executeCalls(fake);
    expect(calls).toHaveLength(1);
    const timeoutMs = calls[0]?.options?.timeoutMs ?? 0;
    expect(timeoutMs).toBeGreaterThan(0);
    expect(timeoutMs).toBeLessThanOrEqual(300);
  });

  it("does not extend the timeout when the supplied deadline is later than the cap", async () => {
    const fake = fakeDocker();
    const { backend, limits } = backendFor(fake, 5_000);
    const result = await backend.execute(jobFixture(), {
      limits,
      deadlineAt: Date.now() + 60_000,
    });

    expect(result.error ?? null).toBeNull();
    const calls = executeCalls(fake);
    expect(calls).toHaveLength(1);
    const timeoutMs = calls[0]?.options?.timeoutMs ?? 0;
    expect(timeoutMs).toBeGreaterThan(0);
    expect(timeoutMs).toBeLessThanOrEqual(5_000);
  });

  it("falls back to the configured timeout for a non-finite supplied deadline", async () => {
    const fake = fakeDocker();
    const { backend, limits } = backendFor(fake, 4_000);
    const result = await backend.execute(jobFixture(), {
      limits,
      deadlineAt: Number.NaN,
    });

    expect(result.error ?? null).toBeNull();
    const calls = executeCalls(fake);
    expect(calls).toHaveLength(1);
    const timeoutMs = calls[0]?.options?.timeoutMs ?? 0;
    expect(timeoutMs).toBeGreaterThan(1_000);
    expect(timeoutMs).toBeLessThanOrEqual(4_000);
  });

  it("honors the runner deadline after auto-selection preflight consumes budget", async () => {
    const fake = fakeDocker({ preflightDelayMs: 300 });
    const runner = createRunner({
      config: { ...localRunnerConfig(2_000), backend: "auto" },
      commandRunner: fake.runner,
    });

    const report = await runner.run(jobFixture());

    expect(report.backend).toBe("docker");
    expect(report.error ?? null).toBeNull();
    expect(report.timedOut).toBe(false);
    expect(report.cleanup).toMatchObject({
      containerRemoved: true,
      tempFilesRemoved: true,
      complete: true,
    });
    const calls = executeCalls(fake);
    expect(calls).toHaveLength(1);
    const timeoutMs = calls[0]?.options?.timeoutMs ?? 0;
    expect(timeoutMs).toBeGreaterThan(0);
    expect(timeoutMs).toBeLessThan(2_000);
  });
});
