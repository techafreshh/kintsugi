import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDockerBackend } from "../runner/src/docker-backend.js";
import { normalizeRunnerJob } from "../runner/src/job.js";
import { createRunner } from "../runner/src/runner.js";
import {
  createCommandRunner,
  type CommandOptions,
  type CommandResult,
  type CommandRunner,
} from "../runner/src/command-runner.js";

const IMAGE = "n8nio/n8n:latest";
const SOCKET_NAME = ["docker", "sock"].join(".");

function localRunnerConfig(overrides: Record<string, unknown> = {}) {
  return {
    port: 0,
    host: "",
    tokenSecret: "sandbox-secret",
    backend: "docker" as const,
    dockerBin: "docker",
    n8nImage: IMAGE,
    cpuLimit: 2,
    memoryMb: 512,
    timeoutMs: 5000,
    pidsLimit: 64,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
    ...overrides,
  };
}

function jobFixture(): Record<string, unknown> {
  return {
    jobId: "sandbox-job-1",
    workflow: {
      nodes: [
        { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            url: "https://api.example.test/items",
            method: "GET",
            authentication: "genericCredentialType",
            genericAuthType: "httpHeaderAuth",
          },
          credentials: {
            httpHeaderAuth: { id: "real", name: "real", token: "REAL-SECRET" },
          },
        },
        {
          name: "Set",
          type: "n8n-nodes-base.set",
          parameters: { value: "={{ $json.id }}" },
        },
      ],
      connections: {
        Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
        HTTP: { main: [[{ node: "Set", type: "main", index: 0 }]] },
      },
    },
    payload: { id: 1 },
    cassette: [
      {
        request: { method: "GET", url: "https://api.example.test/items" },
        response: { status: 200, body: { id: 1 } },
      },
    ],
    assertions: [{ name: "failing_node_succeeds" }, { name: "timeout" }],
  };
}

interface RecordedCommand {
  command: string;
  args: string[];
  options?: CommandOptions;
}

interface FakeDockerOptions {
  preflightCode?: number;
  runCode?: number;
  executeCode?: number;
  throwOn?: string;
  timeoutOn?: string;
  timeoutAfterMs?: number;
  executeOutput?: string;
  reportOutput?: string;
  rmCode?: number;
}

function fakeDocker(options: FakeDockerOptions = {}) {
  const commands: RecordedCommand[] = [];
  const containerNames: string[] = [];
  const copiedFiles = new Map<string, string>();
  const runner: CommandRunner = {
    async run(command, args, opts): Promise<CommandResult> {
      commands.push({ command, args, options: opts });
      const joined = args.join(" ");
      if (options.throwOn !== undefined && joined.includes(options.throwOn)) {
        throw new Error(`boom during ${options.throwOn}`);
      }
      if (options.timeoutOn !== undefined && joined.includes(options.timeoutOn)) {
        if (options.timeoutAfterMs !== undefined && options.timeoutAfterMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, options.timeoutAfterMs));
        }
        return {
          code: null,
          stdout: "",
          stderr: "",
          timedOut: true,
          killed: true,
          error: "command timed out",
        };
      }
      if (args[0] === "info") {
        const code = options.preflightCode ?? 0;
        return { code, stdout: "27.0.0\n", stderr: "", timedOut: false, killed: false };
      }
      if (args[0] === "run") {
        const nameIndex = args.indexOf("--name");
        if (nameIndex >= 0 && args[nameIndex + 1]) containerNames.push(args[nameIndex + 1]!);
        const code = options.runCode ?? 0;
        return {
          code,
          stdout: code === 0 ? "container-id\n" : "",
          stderr: code === 0 ? "" : "daemon not available",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "cp") {
        const source = args[1] ?? "";
        const target = args[2] ?? "";
        try {
          copiedFiles.set(target, readFileSync(source, "utf8"));
        } catch {
          copiedFiles.set(target, "");
        }
        return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
      }
      if (args[0] === "rm" || (args[0] === "rm" && args[1] === "-f")) {
        const code = options.rmCode ?? 0;
        return {
          code,
          stdout: "",
          stderr: code === 0 ? "" : "rm failed",
          timedOut: false,
          killed: false,
        };
      }
      if (args[0] === "exec") {
        if (args[1] === "-i") {
          const shell = args[args.length - 1] ?? "";
          const target = /cat > (\/tmp\/\S+)/.exec(shell)?.[1];
          if (target !== undefined) {
            const input = opts?.input;
            copiedFiles.set(
              `${args[2]}:${target}`,
              Buffer.isBuffer(input) ? input.toString("utf8") : String(input ?? ""),
            );
            return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
          }
        }
        if (joined.includes("mock-proxy.cjs")) {
          return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
        }
        if (joined.includes("__health")) {
          return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
        }
        if (joined.includes("__report")) {
          return {
            code: 0,
            stdout:
              options.reportOutput ??
              JSON.stringify({
                mockedCalls: 1,
                mocked_calls: 1,
                violations: 0,
                calls: [{ method: "GET", url: "https://api.example.test/items", matched: true }],
                violationRecords: [],
              }),
            stderr: "",
            timedOut: false,
            killed: false,
          };
        }
        if (joined.includes("import:workflow")) {
          return { code: 0, stdout: "imported\n", stderr: "", timedOut: false, killed: false };
        }
        if (joined.includes("n8n execute")) {
          const code = options.executeCode ?? 0;
          return {
            code,
            stdout:
              options.executeOutput ??
              JSON.stringify({
                data: {
                  resultData: {
                    runData: {
                      HTTP: [
                        {
                          startTime: "2026-03-05T09:00:00.000Z",
                          stopTime: "2026-03-05T09:00:00.010Z",
                          data: { main: [[{ json: { id: 1 } }]] },
                        },
                      ],
                      Set: [
                        {
                          data: { main: [[{ json: { value: 1 } }]] },
                        },
                      ],
                    },
                  },
                },
              }),
            stderr: code === 0 ? "" : "workflow failed",
            timedOut: false,
            killed: false,
          };
        }
      }
      return { code: 0, stdout: "", stderr: "", timedOut: false, killed: false };
    },
  };
  return { runner, commands, containerNames, copiedFiles };
}

describe("Docker sandbox backend", () => {
  it("launches an ephemeral isolated container with caps, dummy credentials, and cleanup", async () => {
    const fake = fakeDocker();
    const backend = createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: fake.runner,
    });
    const job = normalizeRunnerJob(jobFixture());
    const result = await backend.execute(job);
    expect(result.error ?? null).toBeNull();
    expect(result.backend).toBe("docker");
    expect(result.nodeResults.map((node) => (node as { name: string }).name)).toEqual([
      "HTTP",
      "Set",
    ]);
    expect(result.mockedCalls).toBe(1);
    expect(result.violations).toBe(0);
    expect(result.cleanup).toMatchObject({ complete: true, containersRemoved: 1 });

    const run = fake.commands.find((entry) => entry.args[0] === "run");
    expect(run).toBeDefined();
    const args = run?.args ?? [];
    const joined = args.join(" ");
    expect(args).toContain("--network");
    expect(args[args.indexOf("--network") + 1]).toBe("none");
    expect(args).toContain("--read-only");
    expect(args).toContain("--tmpfs");
    expect(joined).toContain("/tmp:rw");
    expect(joined).toContain("/home/node/.n8n:rw");
    expect(args).toContain("--cpus");
    expect(args[args.indexOf("--cpus") + 1]).toBe("2");
    expect(args).toContain("--memory");
    expect(args[args.indexOf("--memory") + 1]).toBe("512m");
    expect(args).toContain("--pids-limit");
    expect(args[args.indexOf("--pids-limit") + 1]).toBe("64");
    expect(args).toContain("--cap-drop");
    expect(args[args.indexOf("--cap-drop") + 1]).toBe("ALL");
    expect(args).toContain("--security-opt");
    expect(args[args.indexOf("--security-opt") + 1]).toBe("no-new-privileges");
    expect(args).toContain("--user");
    expect(args).toContain(IMAGE);
    expect(args).toContain("--rm");
    expect(args).not.toContain("-v");
    expect(args).not.toContain("--volume");
    expect(args).not.toContain("--mount");
    expect(joined).not.toContain(SOCKET_NAME);
    expect(joined).toContain("N8N_ENCRYPTION_KEY=kintsugi-ephemeral-dummy-encryption-key");
    expect(joined).toContain("N8N_BASIC_AUTH_PASSWORD=kintsugi-dummy-password");
    expect(joined).toContain("NO_PROXY=127.0.0.1,localhost");
    expect(joined).not.toContain("REAL-SECRET");

    const rm = fake.commands.find((entry) => entry.args[0] === "rm" && entry.args[1] === "-f");
    expect(rm).toBeDefined();
    expect(fake.containerNames).toHaveLength(1);
    expect(rm?.args[2]).toBe(fake.containerNames[0]);
    expect(rm?.args).toEqual(["rm", "-f", fake.containerNames[0]]);

    const workflowKey = [...fake.copiedFiles.keys()].find((key) =>
      key.endsWith("/tmp/workflow.json"),
    );
    expect(workflowKey).toBeDefined();
    const workflowText = fake.copiedFiles.get(workflowKey ?? "") ?? "";
    expect(workflowText).toContain("http://127.0.0.1:18080/__proxy?url=");
    expect(workflowText).not.toContain("REAL-SECRET");
    expect(workflowText).not.toContain("kintsugi-dummy-credential");
    expect(workflowText).not.toContain("httpHeaderAuth");
    const stagedWorkflow = JSON.parse(workflowText) as {
      nodes: Array<{ name: string; credentials?: unknown; parameters?: Record<string, unknown> }>;
    };
    const authenticatedNode = stagedWorkflow.nodes.find((node) => node.name === "HTTP");
    expect(authenticatedNode).toBeDefined();
    expect(authenticatedNode).not.toHaveProperty("credentials");
    expect(authenticatedNode?.parameters?.authentication).toBe("none");
    expect(authenticatedNode?.parameters).not.toHaveProperty("genericAuthType");

    // Files must be streamed via `docker exec -i` stdin; `docker cp` cannot
    // write into the container's tmpfs mounts.
    expect(fake.commands.some((entry) => entry.args[0] === "cp")).toBe(false);
    const staged = fake.commands.filter(
      (entry) => entry.args[0] === "exec" && entry.args[1] === "-i",
    );
    expect(staged.map((entry) => entry.args[entry.args.length - 1])).toEqual(
      expect.arrayContaining([
        "cat > /tmp/workflow.json",
        "cat > /tmp/cassette.json",
        "cat > /tmp/mock-proxy.cjs",
      ]),
    );
    for (const entry of staged) {
      expect(entry.options?.input).toBeDefined();
    }
  });

  it("survives EPIPE when a staged child exits before consuming stdin", async () => {
    const runner = createCommandRunner();
    const result = await runner.run(process.execPath, ["-e", "process.exit(0)"], {
      input: Buffer.alloc(2 * 1024 * 1024, "x"),
    });
    expect(result.code).toBe(0);
    expect(result.error).toBeUndefined();
  });

  it("cleans up on thrown command errors and timeouts", async () => {
    const thrown = fakeDocker({ throwOn: "n8n execute" });
    const thrownBackend = createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: thrown.runner,
    });
    const thrownResult = await thrownBackend.execute(normalizeRunnerJob(jobFixture()));
    expect(thrownResult.error).toBeTruthy();
    expect(
      thrown.commands.some((entry) => entry.args[0] === "rm" && entry.args[1] === "-f"),
    ).toBe(true);
    expect(thrownResult.cleanup).toMatchObject({ complete: true });

    const timedOut = fakeDocker({ timeoutOn: "n8n execute" });
    const timeoutBackend = createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: timedOut.runner,
    });
    const timeoutResult = await timeoutBackend.execute(normalizeRunnerJob(jobFixture()));
    expect(timeoutResult.timedOut).toBe(true);
    expect(timeoutResult.error).toBe("timeout");
    expect(
      timedOut.commands.some((entry) => entry.args[0] === "rm" && entry.args[1] === "-f"),
    ).toBe(true);
    expect(timeoutResult.cleanup).toMatchObject({ complete: true });

    const failedRun = fakeDocker({ runCode: 1 });
    const failedBackend = createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: failedRun.runner,
    });
    const failedResult = await failedBackend.execute(normalizeRunnerJob(jobFixture()));
    expect(failedResult.error).toMatch(/docker run failed/);
    expect(failedResult.infrastructureError).toBe(true);
    expect(
      failedRun.commands.some((entry) => entry.args[0] === "rm" && entry.args[1] === "-f"),
    ).toBe(true);
  });

  it("keeps proxy violations on execution failure, invalid output, and timeout", async () => {
    const proxyReport = JSON.stringify({
      mockedCalls: 1,
      mocked_calls: 1,
      violations: 2,
      calls: [
        { method: "GET", url: "https://api.example.test/items", matched: true },
        { method: "GET", url: "https://live.example.test/egress", matched: false },
      ],
      violationRecords: [
        { reason: "unmatched_request", url: "https://live.example.test/egress", status: 599 },
        { reason: "unmatched_request", url: "https://live.example.test/egress", status: 599 },
      ],
    });
    const failure = fakeDocker({
      executeCode: 1,
      executeOutput: "n8n crashed",
      reportOutput: proxyReport,
    });
    const failureResult = await createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: failure.runner,
    }).execute(normalizeRunnerJob(jobFixture()));
    expect(failureResult.error).toContain("workflow_execution_failed");
    expect(failureResult.violations).toBe(2);
    expect(failureResult.mockedCalls).toBe(1);
    expect(failureResult.violationRecords).toHaveLength(2);

    const invalid = fakeDocker({
      executeCode: 0,
      executeOutput: "not json",
      reportOutput: proxyReport,
    });
    const invalidResult = await createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: invalid.runner,
    }).execute(normalizeRunnerJob(jobFixture()));
    expect(invalidResult.error).toBe("invalid_execution_output");
    expect(invalidResult.violations).toBe(2);
    expect(invalidResult.violationRecords).toHaveLength(2);

    const timedOut = fakeDocker({
      timeoutOn: "n8n execute",
      reportOutput: proxyReport,
    });
    const timeoutResult = await createDockerBackend({
      config: localRunnerConfig(),
      commandRunner: timedOut.runner,
    }).execute(normalizeRunnerJob(jobFixture()));
    expect(timeoutResult.timedOut).toBe(true);
    expect(timeoutResult.error).toBe("timeout");
    expect(timeoutResult.violations).toBe(2);
    expect(timeoutResult.violationRecords).toHaveLength(2);
  });

  it("keeps proxy metrics when execution exhausts the real job deadline", async () => {
    const proxyReport = JSON.stringify({
      mockedCalls: 1,
      violations: 1,
      calls: [
        { method: "GET", url: "https://live.example.test/egress", matched: false },
      ],
      violationRecords: [
        { reason: "unmatched_request", url: "https://live.example.test/egress", status: 599 },
      ],
    });
    const timedOut = fakeDocker({
      timeoutOn: "n8n execute",
      timeoutAfterMs: 40,
      reportOutput: proxyReport,
    });
    const result = await createDockerBackend({
      config: localRunnerConfig({ timeoutMs: 25 }),
      commandRunner: timedOut.runner,
    }).execute(normalizeRunnerJob(jobFixture()));
    expect(result.timedOut).toBe(true);
    expect(result.violations).toBe(1);
    expect(result.violationRecords).toHaveLength(1);
    const reportCommand = timedOut.commands.find((entry) =>
      entry.args.join(" ").includes("__report"),
    );
    expect(reportCommand?.options?.timeoutMs).toBeGreaterThan(1_000);
  });

  it("auto falls back to local only when Docker preflight is unavailable", async () => {
    const unavailable = fakeDocker({ preflightCode: 1 });
    const runner = createRunner({
      config: localRunnerConfig({ backend: "auto" }),
      commandRunner: unavailable.runner,
      now: () => "2026-03-05T09:00:00.000Z",
    });
    const report = await runner.run(jobFixture());
    expect(report.outcome).toBe("passed");
    expect(report.backend).toBe("local");
    expect(unavailable.commands.some((entry) => entry.args[0] === "info")).toBe(true);
    expect(unavailable.commands.some((entry) => entry.args[0] === "run")).toBe(false);

    const available = fakeDocker();
    const dockerRunner = createRunner({
      config: localRunnerConfig({ backend: "auto" }),
      commandRunner: available.runner,
      now: () => "2026-03-05T09:00:00.000Z",
    });
    const dockerReport = await dockerRunner.run(jobFixture());
    expect(dockerReport.backend).toBe("docker");
    expect(available.commands.some((entry) => entry.args[0] === "run")).toBe(true);

    const explicitFail = fakeDocker({ runCode: 1 });
    const explicitRunner = createRunner({
      config: localRunnerConfig({ backend: "docker" }),
      commandRunner: explicitFail.runner,
      now: () => "2026-03-05T09:00:00.000Z",
    });
    const explicitReport = await explicitRunner.run(jobFixture());
    expect(explicitReport.outcome).toBe("error");
    expect(explicitReport.backend).toBe("docker");
    expect(explicitFail.commands.some((entry) => entry.args[0] === "rm")).toBe(true);
  });
});

describe("runner auto-fallback failure containment", () => {
  it("returns a canonical sanitized error report when local fallback throws", async () => {
    const failed = fakeDocker({ runCode: 1 });
    const runner = createRunner({
      config: localRunnerConfig({ backend: "auto" }),
      commandRunner: failed.runner,
      localBackend: {
        name: "local",
        execute: async () => {
          throw new Error("local fallback sandbox-secret exploded");
        },
      },
      now: () => "2026-03-05T09:00:00.000Z",
    });
    const report = await runner.run(jobFixture());
    expect(report.outcome).toBe("error");
    expect(report.backend).toBe("local");
    expect(report.error).toContain("[secret]");
    expect(report.error).not.toContain("sandbox-secret");
    const logs = report.logs as Record<string, unknown>;
    expect(logs.fallback_from).toBe("docker");
    expect(typeof logs.docker_error).toBe("string");
    expect((logs.docker_error as string).length).toBeGreaterThan(0);
    expect((report.cleanup as Record<string, unknown>).complete).toBe(true);
  });

  it("contains hostile non-Error throws from Docker and the local fallback", async () => {
    const runner = createRunner({
      config: localRunnerConfig({ backend: "auto" }),
      dockerBackend: {
        name: "docker",
        preflight: async () => true,
        execute: async () => {
          throw new Error("docker exploded");
        },
      },
      localBackend: {
        name: "local",
        execute: async () => {
          throw Object.create(null) as Error;
        },
      },
    });
    const report = await runner.run(jobFixture());
    expect(report.outcome).toBe("error");
    expect(report.backend).toBe("local");
    expect(report.error).toBe("runner_error");
    const logs = report.logs as Record<string, unknown>;
    expect(logs.fallback_from).toBe("docker");
    expect(logs.docker_error).toContain("docker exploded");
  });

  it("does not retry or claim Docker fallback when auto preflights straight to local", async () => {
    const unavailable = fakeDocker({ preflightCode: 1 });
    let localCalls = 0;
    const runner = createRunner({
      config: localRunnerConfig({ backend: "auto" }),
      commandRunner: unavailable.runner,
      localBackend: {
        name: "local",
        execute: async () => {
          localCalls += 1;
          throw new Error("local only exploded");
        },
      },
      now: () => "2026-03-05T09:00:00.000Z",
    });
    const report = await runner.run(jobFixture());
    expect(report.outcome).toBe("error");
    expect(report.backend).toBe("local");
    expect(localCalls).toBe(1);
    const logs = report.logs as Record<string, unknown>;
    expect(logs.fallback_from).toBeUndefined();
  });
});

describe("no-socket and runner Dockerfile static contracts", () => {
  const socketPath = ["", "var", "run", ["docker", "sock"].join(".")].join("/");

  it("no Kintsugi-hosted code references or mounts the host container socket", () => {
    const serverFiles = [
      "apps/server/src/replay/local-runner-client.ts",
      "apps/server/src/replay/runner-client.ts",
      "apps/server/src/replay/runner-token.ts",
      "apps/server/src/replay/runner-strategy.ts",
      "apps/server/src/worker/main.ts",
      "Dockerfile",
      "docker-compose.yml",
      "runner/Dockerfile",
    ];
    for (const file of serverFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, `${file} must not reference the host socket`).not.toContain(socketPath);
      expect(text, `${file} must not mount the socket`).not.toContain(SOCKET_NAME);
      expect(text).not.toMatch(/docker-socket/i);
    }
    const runnerSources = [
      "runner/src/docker-backend.ts",
      "runner/src/command-runner.ts",
      "runner/src/runner.ts",
    ];
    for (const file of runnerSources) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toContain(socketPath);
      expect(text).not.toContain(SOCKET_NAME);
    }
    const serverReplay = [
      "apps/server/src/replay/local-runner-client.ts",
      "apps/server/src/replay/runner-client.ts",
      "apps/server/src/replay/runner-token.ts",
      "apps/server/src/replay/runner-strategy.ts",
    ];
    for (const file of serverReplay) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/from\s+["']node:(?:child_process|fs|http|net)/);
      expect(text).not.toMatch(/from\s+["'](?:hono|pg|pg-boss)/);
    }
  });

  it("runner Dockerfile pins node 22.23.4, ships the docker CLI, and runs non-root", () => {
    const dockerfile = readFileSync("runner/Dockerfile", "utf8");
    const nodeTags = [...dockerfile.matchAll(/^FROM node:(\S+)/gm)].map((match) => match[1] as string);
    expect(nodeTags).toEqual(["22.23.4", "22.23.4-slim"]);
    expect(dockerfile).toContain("docker-cli");
    expect(dockerfile).toContain("COPY --from=docker-cli");
    expect(dockerfile).toMatch(/^USER (?:node|runner)$/m);
    expect(dockerfile).toContain('ENTRYPOINT ["node", "/app/dist/main.js"]');
    expect(dockerfile).toContain('CMD ["serve"]');
    expect(dockerfile).not.toMatch(/--mount|--volume|\bvolumes:/);
    expect(dockerfile).not.toMatch(/node:(?:2[3-9]|[3-9]\d)/);
  });
});
