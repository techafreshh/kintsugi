/**
 * Ephemeral Docker n8n sandbox backend (issue #99): runs one isolated
 * `--network none`, read-only n8n container with dummy credentials, resource
 * caps, loopback mock proxy, copied workflow/cassette, and guaranteed
 * `rm -f` cleanup on every success, failure, parse error, or timeout path.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import type {
  BackendExecutionResult,
  RunnerBackend,
  RunnerBackendContext,
} from "./backend.js";
import {
  resolveJobLimits,
  type RunnerConfig,
  type RunnerLimits,
} from "./config.js";
import {
  resolveCommandRunner,
  type CommandOptions,
  type CommandResult,
  type CommandRunnerLike,
} from "./command-runner.js";
import {
  extractExecutionError,
  extractNodeResults,
  parseJsonPayload,
  proxyReportFrom,
} from "./execution-output.js";
import type { NormalizedRunnerJob } from "./job.js";
import { transformWorkflow } from "./workflow-transform.js";

type UnknownRecord = Record<string, unknown>;

// Bounded grace budget for draining mock-proxy metrics after the job deadline,
// mirroring cleanup: a real execute timeout must not shrink report collection.
const PROXY_REPORT_TIMEOUT_MS = 2_000;

export interface DockerBackendOptions {
  config?: Partial<RunnerConfig>;
  env?: NodeJS.ProcessEnv;
  commandRunner?: CommandRunnerLike;
  runner?: CommandRunnerLike;
  exec?: CommandRunnerLike;
  runCommand?: CommandRunnerLike;
  dockerBin?: string;
  n8nImage?: string;
  assetPath?: string;
  now?: () => number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findAsset(custom?: string): string | null {
  const candidates = [
    ...(custom !== undefined ? [custom] : []),
    fileURLToPath(new URL("../assets/mock-proxy.cjs", import.meta.url)),
    fileURLToPath(new URL("./assets/mock-proxy.cjs", import.meta.url)),
    join(process.cwd(), "runner", "assets", "mock-proxy.cjs"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function failedCode(result: CommandResult): boolean {
  return result.code !== 0;
}

function isContainerAbsent(result: CommandResult): boolean {
  if (result.code === 0) return false;
  const detail = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`.toLowerCase();
  return detail.includes("no such container") || detail.includes("no such object");
}

function sanitizeOutput(value: string, limit = 600): string {
  const trimmed = value.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}...` : trimmed;
}

function buildDummyEnvArgs(proxyPort: number): string[] {
  const env: Record<string, string> = {
    N8N_ENCRYPTION_KEY: "kintsugi-ephemeral-dummy-encryption-key",
    N8N_BASIC_AUTH_ACTIVE: "true",
    N8N_BASIC_AUTH_USER: "kintsugi-runner",
    N8N_BASIC_AUTH_PASSWORD: "kintsugi-dummy-password",
    N8N_USER_MANAGEMENT_DISABLED: "true",
    N8N_API_KEY: "kintsugi-dummy-api-key",
    N8N_API_AUTH_TOKEN: "kintsugi-dummy-api-key",
    N8N_DIAGNOSTICS_ENABLED: "false",
    N8N_VERSION_NOTIFICATIONS_ENABLED: "false",
    N8N_HIRING_BANNER_ENABLED: "false",
    N8N_PERSONALIZATION_ENABLED: "false",
    N8N_SECURE_COOKIE: "false",
    HTTP_PROXY: `http://127.0.0.1:${proxyPort}`,
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
    ALL_PROXY: `http://127.0.0.1:${proxyPort}`,
    http_proxy: `http://127.0.0.1:${proxyPort}`,
    https_proxy: `http://127.0.0.1:${proxyPort}`,
    all_proxy: `http://127.0.0.1:${proxyPort}`,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    TZ: "UTC",
  };
  const args: string[] = [];
  for (const [key, value] of Object.entries(env)) args.push("-e", `${key}=${value}`);
  return args;
}

function buildDockerRunArgs(
  containerName: string,
  jobId: string,
  image: string,
  limits: RunnerLimits,
  proxyPort: number,
): string[] {
  const label = jobId.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 64) || "job";
  return [
    "run",
    "-d",
    "--rm",
    "--name",
    containerName,
    "--label",
    "kintsugi.runner=true",
    "--label",
    `kintsugi.job=${label}`,
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,size=64m,mode=1777",
    "--tmpfs",
    "/home/node/.n8n:rw,nosuid,size=128m,mode=1777",
    "--cpus",
    String(limits.cpuLimit),
    "--memory",
    `${limits.memoryMb}m`,
    "--memory-swap",
    `${limits.memoryMb}m`,
    "--pids-limit",
    String(limits.pidsLimit),
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    "1000:1000",
    ...buildDummyEnvArgs(proxyPort),
    "--entrypoint",
    "sh",
    image,
    "-c",
    "trap 'exit 0' TERM INT; sleep 3600 & wait $!",
  ];
}

function dockerNodeInline(script: string): string {
  return `node -e ${JSON.stringify(script)}`;
}

export function createDockerBackend(
  options: DockerBackendOptions = {},
): RunnerBackend {
  const baseDefaults: RunnerConfig = {
    port: 8099,
    host: "",
    tokenSecret: "",
    backend: "docker",
    dockerBin: "docker",
    n8nImage: "n8nio/n8n:latest",
    cpuLimit: 1,
    memoryMb: 512,
    timeoutMs: 30_000,
    pidsLimit: 128,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
    ...options.config,
  };
  const config: RunnerConfig = {
    ...baseDefaults,
    dockerBin: options.dockerBin ?? baseDefaults.dockerBin,
    n8nImage: options.n8nImage ?? baseDefaults.n8nImage,
  };
  const commandRunner = resolveCommandRunner(
    options.commandRunner ?? options.runner ?? options.exec ?? options.runCommand,
  );
  const dockerBin = config.dockerBin;
  const proxyPort = config.proxyPort;

  async function invoke(
    args: string[],
    commandOptions: CommandOptions = {},
  ): Promise<CommandResult> {
    try {
      const result = await commandRunner.run(dockerBin, args, commandOptions);
      if (result === undefined || result === null) {
        return {
          code: 0,
          stdout: "",
          stderr: "",
          timedOut: false,
          killed: false,
        };
      }
      return {
        ...result,
        stdout: typeof result.stdout === "string" ? result.stdout : "",
        stderr: typeof result.stderr === "string" ? result.stderr : "",
        timedOut: result.timedOut === true,
        killed: result.killed === true,
      };
    } catch (error) {
      return {
        code: 127,
        stdout: "",
        stderr: "",
        timedOut: false,
        killed: false,
        error: error instanceof Error ? error.message : String(error),
        spawnErrorCode: "COMMAND_THREW",
      };
    }
  }

  return {
    name: "docker",
    async preflight(): Promise<boolean> {
      try {
        const result = await invoke(["info"], { timeoutMs: 3_000 });
        return result.code === 0 && !result.timedOut;
      } catch {
        return false;
      }
    },
    async execute(
      job: NormalizedRunnerJob,
      context: RunnerBackendContext = {
        limits: resolveJobLimits(config, job.limits),
      },
    ): Promise<BackendExecutionResult> {
      const limits = context.limits ?? resolveJobLimits(config, job.limits);
      const startedAt = Date.now();
      const suppliedDeadline = context.deadlineAt;
      const deadlineAt =
        typeof suppliedDeadline === "number" && Number.isFinite(suppliedDeadline)
          ? Math.min(suppliedDeadline, startedAt + limits.timeoutMs)
          : startedAt + limits.timeoutMs;
      const tempDir = mkdtempSync(join(tmpdir(), "kintsugi-runner-"));
      const containerName = `kintsugi-n8n-${process.pid}-${randomBytes(4).toString("hex")}`;
      const commands: Array<{ args: string[]; code: number | null; timedOut: boolean }> = [];
      let result: BackendExecutionResult | null = null;
      let phase = "setup";
      const invokeTimed = async (
        args: string[],
        phaseLimitMs: number,
        extra: Pick<CommandOptions, "input"> = {},
      ): Promise<CommandResult> => {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) {
          const timedOutResult: CommandResult = {
            code: null,
            stdout: "",
            stderr: "",
            timedOut: true,
            killed: false,
            error: "runner timeout",
          };
          commands.push({ args, code: null, timedOut: true });
          return timedOutResult;
        }
        const resultCommand = await invoke(args, {
          ...(extra.input !== undefined ? { input: extra.input } : {}),
          timeoutMs: Math.max(1, Math.min(phaseLimitMs, remaining)),
          signal: context.signal,
        });
        commands.push({
          args,
          code: resultCommand.code,
          timedOut: resultCommand.timedOut,
        });
        return resultCommand;
      };
      const collectProxyReport = async () => {
        const reportArgs = [
          "exec",
          containerName,
          "sh",
          "-c",
          dockerNodeInline(
            "require('node:http').get('http://127.0.0.1:" +
              proxyPort +
              "/__report',r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{process.stdout.write(d);process.exit(0)})}).on('error',()=>process.exit(1))",
          ),
        ];
        const reportResult = await invoke(reportArgs, {
          timeoutMs: PROXY_REPORT_TIMEOUT_MS,
          signal: context.signal,
        });
        commands.push({
          args: reportArgs,
          code: reportResult.code,
          timedOut: reportResult.timedOut,
        });
        return proxyReportFrom(
          reportResult.code === 0 ? parseJsonPayload(reportResult.stdout) : null,
        );
      };
      const finishWith = (
        partial: Partial<BackendExecutionResult> & { error: string },
      ): BackendExecutionResult => ({
        backend: "docker",
        nodeResults: [],
        mockedCalls: 0,
        violations: 0,
        calls: [],
        violationRecords: [],
        caps: { ...limits },
        ...partial,
      });
      let cleanup: UnknownRecord = {
        containerName,
        containersRemoved: 0,
        containerRemoved: false,
        tempFilesRemoved: false,
        complete: false,
      };
      let runAttempted = false;
      let runFailedBeforeCreate = false;
      try {
        const workflowId = `kintsugi-replay-${containerName.slice(-8)}`;
        const transformed = transformWorkflow(job.workflow, {
          payload: job.payload,
          proxyBase: `http://127.0.0.1:${proxyPort}`,
          workflowId,
        });
        const asset = findAsset(options.assetPath);
        if (asset === null) {
          throw new Error("runner mock-proxy asset is missing");
        }
        const workflowPath = join(tempDir, "workflow.json");
        const cassettePath = join(tempDir, "cassette.json");
        const proxyPath = join(tempDir, "mock-proxy.cjs");
        writeFileSync(workflowPath, JSON.stringify(transformed.workflow), { mode: 0o644 });
        writeFileSync(cassettePath, JSON.stringify(job.cassette ?? []), { mode: 0o644 });
        writeFileSync(proxyPath, readFileSync(asset));

        phase = "run";
        const runArgs = buildDockerRunArgs(
          containerName,
          job.jobId,
          config.n8nImage,
          limits,
          proxyPort,
        );
        runAttempted = true;
        const runResult = await invokeTimed(
          runArgs,
          Math.max(1, limits.timeoutMs),
        );
        const runTimedOut = runResult.timedOut;
        if (failedCode(runResult)) {
          if (!runTimedOut) runFailedBeforeCreate = true;
          const spawnUnavailable =
            runResult.spawnErrorCode === "ENOENT" || runResult.code === 127;
          result = finishWith({
            error: runTimedOut
              ? "timeout"
              : spawnUnavailable
                ? "docker unavailable"
                : `docker run failed: ${sanitizeOutput(runResult.stderr || runResult.error || "")}`,
            timedOut: runTimedOut,
            infrastructureError: !runTimedOut,
            logs: { commands },
          });
          phase = "cleanup";
        }

        if (result === null) {
          phase = "copy";
          // Docker cp cannot write into a tmpfs mount (the copy lands hidden
          // under the mount); stream staged bytes through exec stdin instead.
          for (const [source, target] of [
            [workflowPath, "/tmp/workflow.json"],
            [cassettePath, "/tmp/cassette.json"],
            [proxyPath, "/tmp/mock-proxy.cjs"],
          ] as const) {
            const stagingResult = await invokeTimed(
              ["exec", "-i", containerName, "sh", "-c", `cat > ${target}`],
              Math.max(1, Math.min(10_000, limits.timeoutMs)),
              { input: readFileSync(source) },
            );
            if (failedCode(stagingResult) || stagingResult.timedOut) {
              result = finishWith({
                error: stagingResult.timedOut
                  ? "timeout"
                  : `file staging failed: ${sanitizeOutput(stagingResult.stderr || stagingResult.error || "")}`,
                timedOut: stagingResult.timedOut,
                infrastructureError: !stagingResult.timedOut,
                logs: { commands },
              });
              break;
            }
          }
        }

        if (result === null) {
          phase = "proxy";
          const proxyStart = await invokeTimed(
            [
              "exec",
              "-d",
              containerName,
              "sh",
              "-c",
              `KINTSUGI_CASSETTE=/tmp/cassette.json KINTSUGI_PROXY_PORT=${proxyPort} node /tmp/mock-proxy.cjs >/tmp/proxy.log 2>&1`,
            ],
            Math.max(1, Math.min(10_000, limits.timeoutMs)),
          );
          if (failedCode(proxyStart) || proxyStart.timedOut) {
            result = finishWith({
              error: proxyStart.timedOut
                ? "timeout"
                : `proxy start failed: ${sanitizeOutput(proxyStart.stderr || proxyStart.error || "")}`,
              timedOut: proxyStart.timedOut,
              logs: { commands },
            });
          } else {
            let ready = false;
            const healthScript =
              "require('node:http').get('http://127.0.0.1:" +
              proxyPort +
              "/__health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))";
            for (let attempt = 0; attempt < 20; attempt += 1) {
              if (Date.now() >= deadlineAt && !ready) break;
              const health = await invokeTimed(
                ["exec", containerName, "sh", "-c", dockerNodeInline(healthScript)],
                Math.max(1, Math.min(2_000, Math.max(1, deadlineAt - Date.now()))),
              );
              if (health.code === 0) {
                ready = true;
                break;
              }
              if (health.spawnErrorCode === "ENOENT") break;
              await sleep(Math.min(100, Math.max(1, deadlineAt - Date.now())));
            }
            if (!ready) {
              result = finishWith({
                error: Date.now() >= deadlineAt ? "timeout" : "proxy_unavailable",
                timedOut: Date.now() >= deadlineAt,
                logs: { commands },
              });
            }
          }
        }

        if (result === null) {
          phase = "import";
          const importResult = await invokeTimed(
            [
              "exec",
              containerName,
              "n8n",
              "import:workflow",
              `--input=/tmp/workflow.json`,
            ],
            Math.max(1, Math.min(10_000, Math.max(1, deadlineAt - Date.now()))),
          );
          if (importResult.timedOut || failedCode(importResult)) {
            result = finishWith({
              error: importResult.timedOut
                ? "timeout"
                : `workflow_import_failed: ${sanitizeOutput(importResult.stderr || importResult.stdout || importResult.error || "")}`,
              timedOut: importResult.timedOut,
              infrastructureError:
                importResult.spawnErrorCode === "ENOENT" || importResult.code === 127,
              logs: { commands },
            });
          }
        }

        if (result === null) {
          phase = "execute";
          const executeResult = await invokeTimed(
            [
              "exec",
              containerName,
              "n8n",
              "execute",
              "--id",
              workflowId,
              "--rawOutput",
            ],
            Math.max(1, Math.max(1, deadlineAt - Date.now())),
          );
          // Always collect proxy metrics, including timeout and parse/exit
          // failures, so already-recorded 599 violations are never dropped.
          const proxyReport = await collectProxyReport();
          const proxyMetrics = {
            mockedCalls: proxyReport.mockedCalls,
            violations: proxyReport.violations,
            calls: proxyReport.calls,
            violationRecords: proxyReport.violationRecords,
          };
          const executeLogs = { commands, proxy_report: proxyReport };
          if (executeResult.timedOut) {
            result = finishWith({
              error: "timeout",
              timedOut: true,
              ...proxyMetrics,
              logs: executeLogs,
            });
          } else {
            const parsed = parseJsonPayload(executeResult.stdout);
            const nodeResults = extractNodeResults(parsed);
            const executionError = extractExecutionError(parsed);
            const stderrError =
              failedCode(executeResult) && nodeResults.length === 0
                ? `workflow_execution_failed: ${sanitizeOutput(executeResult.stderr || executeResult.error || executeResult.stdout || "")}`
                : null;
            if (parsed === null && failedCode(executeResult)) {
              result = finishWith({
                error: stderrError ?? "workflow_execution_failed",
                logs: executeLogs,
                nodeResults: [],
                ...proxyMetrics,
              });
            } else if (parsed === null && !failedCode(executeResult)) {
              result = finishWith({
                error: "invalid_execution_output",
                logs: executeLogs,
                nodeResults: [],
                ...proxyMetrics,
              });
            } else {
              const failedNode = nodeResults.some(
                (entry) => entry.status === "error" || entry.ok === false,
              );
              const workflowFailed =
                failedNode || executionError !== null || failedCode(executeResult);
              const errorMessage =
                nodeResults.length === 0 && failedCode(executeResult)
                  ? stderrError
                  : null;
              const lastOutput = nodeResults.length > 0
                ? nodeResults[nodeResults.length - 1]?.output
                : null;
              result = {
                backend: "docker",
                nodeResults,
                logs: {
                  node_results: nodeResults,
                  ...executeLogs,
                },
                ...proxyMetrics,
                error: errorMessage,
                timedOut: false,
                workflowFailed,
                output: lastOutput,
                caps: { ...limits },
                cleanup,
              };
            }
          }
        }
      } catch (error) {
        result = finishWith({
          error: error instanceof Error ? error.message : String(error),
          infrastructureError: true,
          logs: { commands, phase },
        });
      } finally {
        const removal = await invoke(["rm", "-f", containerName], {
          timeoutMs: Math.min(5_000, Math.max(1_000, limits.timeoutMs)),
        });
        const removed = removal.code === 0;
        const containerClean =
          removed || isContainerAbsent(removal) || !runAttempted || runFailedBeforeCreate;
        let tempFilesRemoved = false;
        try {
          rmSync(tempDir, { recursive: true, force: true });
          tempFilesRemoved = true;
        } catch {
          tempFilesRemoved = false;
        }
        cleanup = {
          containerName,
          containersRemoved: removed ? 1 : 0,
          containerRemoved: removed,
          tempFilesRemoved,
          complete: containerClean && tempFilesRemoved,
        };
        if (result !== null) result.cleanup = cleanup;
      }
      if (result === null) {
        result = finishWith({
          error: "runner_error",
          logs: { commands, phase },
        });
        result.cleanup = cleanup;
      }
      if (result.logs === undefined) result.logs = { commands, phase };
      return result;
    },
  };
}

export const createDockerRunnerBackend = createDockerBackend;
