import { describe, expect, it } from "vitest";
import { createDockerBackend } from "../runner/src/docker-backend.js";
import { normalizeRunnerJob } from "../runner/src/job.js";
import type {
  CommandOptions,
  CommandResult,
  CommandRunner,
} from "../runner/src/command-runner.js";

function localRunnerConfig(timeoutMs = 5_000) {
  return {
    port: 0,
    host: "",
    tokenSecret: "proxy-report-secret",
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
    jobId: "proxy-report-job",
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

const reportMetrics = {
  mockedCalls: 1,
  violations: 1,
  calls: [{ method: "GET", url: "https://api.example.com/orders" }],
  violationRecords: [
    { method: "POST", url: "https://unmatched.example.com/webhook", status: 599 },
  ],
};

const successfulExecute: CommandResult = {
  code: 0,
  stdout: JSON.stringify({ data: { resultData: { runData: {} } } }),
  stderr: "",
  timedOut: false,
  killed: false,
};

const timedOutResult: CommandResult = {
  code: null,
  stdout: "",
  stderr: "",
  timedOut: true,
  killed: true,
  error: "command timed out",
};

interface FakeDockerOptions {
  timeoutMs?: number;
  executeDelayMs?: number;
  executeResult?: CommandResult;
  reportResult?: CommandResult;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fakeDocker(options: FakeDockerOptions = {}) {
  const commands: RecordedCommand[] = [];
  const runner: CommandRunner = {
    async run(command, args, opts): Promise<CommandResult> {
      commands.push({ command, args, options: opts });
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
        return {
          code: 0,
          stdout: "",
          stderr: "",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "exec") {
        const joined = args.join(" ");
        if (joined.includes("__report")) {
          if (options.reportResult) return options.reportResult;
          // Mirrors the real command runner: a tiny post-timeout drain budget
          // kills the report before the loopback proxy can answer.
          if ((opts?.timeoutMs ?? Number.POSITIVE_INFINITY) < 1_000) {
            return timedOutResult;
          }
          return {
            code: 0,
            stdout: JSON.stringify(reportMetrics),
            stderr: "",
            timedOut: false,
            killed: false,
          };
        }
        if (joined.includes("n8n execute")) {
          const delayMs = options.executeDelayMs ?? 0;
          if (delayMs > 0) await sleep(delayMs);
          if (
            delayMs > 0 &&
            (opts?.timeoutMs ?? Number.POSITIVE_INFINITY) <= delayMs
          ) {
            return timedOutResult;
          }
          return options.executeResult ?? successfulExecute;
        }
        return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
      }
      return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
    },
  };
  return { runner, commands };
}

function backendFor(fake: ReturnType<typeof fakeDocker>, timeoutMs = 5_000) {
  return createDockerBackend({
    config: localRunnerConfig(timeoutMs),
    commandRunner: fake.runner,
  });
}

function reportCalls(fake: ReturnType<typeof fakeDocker>): RecordedCommand[] {
  return fake.commands.filter((entry) => entry.args.join(" ").includes("__report"));
}

describe("Docker backend proxy report drain", () => {
  it("keeps recorded proxy metrics after a real execute deadline timeout", async () => {
    const fake = fakeDocker({ executeDelayMs: 150 });
    const result = await backendFor(fake, 100).execute(jobFixture());

    expect(result.timedOut).toBe(true);
    expect(result.error).toBe("timeout");
    expect(result.violations).toBe(1);
    expect(result.mockedCalls).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.violationRecords).toHaveLength(1);
    expect(result.calls).toEqual(reportMetrics.calls);
    expect(result.violationRecords).toEqual(reportMetrics.violationRecords);
    expect(result.logs).toMatchObject({
      proxy_report: reportMetrics,
    });

    const reports = reportCalls(fake);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.options?.timeoutMs).toBeGreaterThan(1_000);
    expect(reports[0]?.options?.timeoutMs).toBeLessThanOrEqual(2_000);
    expect(reports[0]?.options?.timeoutMs).toBe(2_000);

    expect(fake.commands.filter((entry) => entry.args[0] === "rm")).toHaveLength(1);
    expect(result.cleanup).toMatchObject({
      containerRemoved: true,
      containersRemoved: 1,
      tempFilesRemoved: true,
      complete: true,
    });
  });

  it.each([
    {
      name: "exit-code failure",
      executeResult: {
        code: 1,
        stdout: "",
        stderr: "n8n failed",
        timedOut: false,
        killed: false,
      } satisfies CommandResult,
      error: /workflow_execution_failed/,
    },
    {
      name: "invalid execution output",
      executeResult: {
        code: 0,
        stdout: "not json",
        stderr: "",
        timedOut: false,
        killed: false,
      } satisfies CommandResult,
      error: /^invalid_execution_output$/,
    },
  ])("retains non-zero proxy metrics on $name", async ({ executeResult, error }) => {
    const fake = fakeDocker({ executeResult });
    const result = await backendFor(fake).execute(jobFixture());

    expect(result.error).toMatch(error);
    expect(result.violations).toBe(1);
    expect(result.mockedCalls).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.violationRecords).toHaveLength(1);
    expect(result.cleanup?.complete).toBe(true);
    expect(reportCalls(fake)[0]?.options?.timeoutMs).toBe(2_000);
  });

  it("degrades to zero metrics with complete cleanup when report collection fails", async () => {
    const fake = fakeDocker({
      executeDelayMs: 150,
      reportResult: timedOutResult,
    });
    const result = await backendFor(fake, 100).execute(jobFixture());

    expect(result.timedOut).toBe(true);
    expect(result.error).toBe("timeout");
    expect(result.mockedCalls).toBe(0);
    expect(result.violations).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.violationRecords).toEqual([]);
    expect(reportCalls(fake)[0]?.options?.timeoutMs).toBe(2_000);
    expect(reportCalls(fake)[0]?.args.join(" ")).toContain("__report");
    expect(fake.commands.filter((entry) => entry.args[0] === "rm")).toHaveLength(1);
    expect(result.cleanup).toMatchObject({
      tempFilesRemoved: true,
      complete: true,
    });
  });

  it("honors a supplied job deadline instead of extending the cap", async () => {
    const fake = fakeDocker();
    const result = await backendFor(fake, 5_000).execute(jobFixture(), {
      limits: {
        cpuLimit: 2,
        memoryMb: 512,
        timeoutMs: 5_000,
        pidsLimit: 64,
        cpu_limit: 2,
        memory_mb: 512,
        timeout_ms: 5_000,
        pids_limit: 64,
      },
      deadlineAt: Date.now() - 10,
    });

    expect(result.timedOut).toBe(true);
    expect(result.error).toBe("timeout");
    expect(fake.commands.some((entry) => entry.args[0] === "run")).toBe(false);
    expect(fake.commands.filter((entry) => entry.args[0] === "rm")).toHaveLength(1);
  });

  it("treats a failed report command as zero metrics after a completed execution", async () => {
    const fake = fakeDocker({
      reportResult: {
        code: 1,
        stdout: "",
        stderr: "report unavailable",
        timedOut: false,
        killed: false,
      },
    });
    const result = await backendFor(fake).execute(jobFixture());

    expect(result.error ?? null).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.mockedCalls).toBe(0);
    expect(result.violations).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.violationRecords).toEqual([]);
    expect(result.cleanup?.complete).toBe(true);
    expect(reportCalls(fake)[0]?.options?.timeoutMs).toBe(2_000);
  });
});
