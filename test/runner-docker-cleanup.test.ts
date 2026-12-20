import { describe, expect, it } from "vitest";
import { createDockerBackend } from "../runner/src/docker-backend.js";
import { normalizeRunnerJob } from "../runner/src/job.js";
import type {
  CommandOptions,
  CommandResult,
  CommandRunner,
} from "../runner/src/command-runner.js";

function localRunnerConfig() {
  return {
    port: 0,
    host: "",
    tokenSecret: "cleanup-secret",
    backend: "docker" as const,
    dockerBin: "docker",
    n8nImage: "n8nio/n8n:latest",
    cpuLimit: 2,
    memoryMb: 512,
    timeoutMs: 5000,
    pidsLimit: 64,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
  };
}

function jobFixture() {
  return normalizeRunnerJob({
    jobId: "cleanup-job",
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
  runCode?: number;
  rmCode?: number;
  rmStderr?: string;
}

function fakeDocker(options: FakeDockerOptions = {}) {
  const commands: RecordedCommand[] = [];
  const runner: CommandRunner = {
    async run(command, args, opts): Promise<CommandResult> {
      commands.push({ command, args, options: opts });
      if (args[0] === "run") {
        const code = options.runCode ?? 0;
        return {
          code,
          stdout: code === 0 ? "container-id\n" : "",
          stderr: code === 0 ? "" : "docker run failed",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "rm") {
        const code = options.rmCode ?? 0;
        return {
          code,
          stdout: "",
          stderr: code === 0 ? "" : (options.rmStderr ?? "rm failed"),
          timedOut: false,
          killed: false,
        };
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
        if (joined.includes("n8n execute")) {
          return {
            code: 0,
            stdout: JSON.stringify({ data: { resultData: { runData: {} } } }),
            stderr: "",
            timedOut: false,
            killed: false,
          };
        }
        return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
      }
      return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
    },
  };
  return { runner, commands };
}

function backendFor(fake: ReturnType<typeof fakeDocker>) {
  return createDockerBackend({
    config: localRunnerConfig(),
    commandRunner: fake.runner,
  });
}

function rmCalls(fake: ReturnType<typeof fakeDocker>): RecordedCommand[] {
  return fake.commands.filter((entry) => entry.args[0] === "rm");
}

describe("Docker backend cleanup accounting", () => {
  it("reports complete cleanup when docker run fails before creating a container", async () => {
    for (const rmStderr of [
      "Error response from daemon: No such container: kintsugi-n8n-test",
      "rm failed",
    ]) {
      const fake = fakeDocker({ runCode: 1, rmCode: 1, rmStderr });
      const result = await backendFor(fake).execute(jobFixture());

      expect(result.error).toMatch(/docker run failed/);
      expect(result.cleanup).toMatchObject({
        containerRemoved: false,
        containersRemoved: 0,
        tempFilesRemoved: true,
        complete: true,
      });
      const removal = rmCalls(fake);
      expect(removal).toHaveLength(1);
      expect(removal[0]?.args).toEqual(["rm", "-f", result.cleanup?.containerName]);
    }
  });

  it("reports complete cleanup when the container was already auto-removed", async () => {
    const fake = fakeDocker({
      runCode: 0,
      rmCode: 1,
      rmStderr: "Error response from daemon: No such container: kintsugi-n8n-test",
    });
    const result = await backendFor(fake).execute(jobFixture());

    expect(result.cleanup).toMatchObject({
      containerRemoved: false,
      containersRemoved: 0,
      tempFilesRemoved: true,
      complete: true,
    });
    expect(rmCalls(fake)).toHaveLength(1);
  });

  it("reports complete cleanup and one removed container when rm succeeds", async () => {
    const fake = fakeDocker({ runCode: 0, rmCode: 0 });
    const result = await backendFor(fake).execute(jobFixture());

    expect(result.cleanup).toMatchObject({
      containerRemoved: true,
      containersRemoved: 1,
      tempFilesRemoved: true,
      complete: true,
    });
    expect(rmCalls(fake)).toHaveLength(1);
  });

  it("reports incomplete cleanup when rm genuinely fails after a container ran", async () => {
    const fake = fakeDocker({
      runCode: 0,
      rmCode: 1,
      rmStderr: "permission denied while trying to remove container",
    });
    const result = await backendFor(fake).execute(jobFixture());

    expect(result.cleanup).toMatchObject({
      containerRemoved: false,
      containersRemoved: 0,
      tempFilesRemoved: true,
      complete: false,
    });
    expect(rmCalls(fake)).toHaveLength(1);
  });
});
