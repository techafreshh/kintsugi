/**
 * Injectable command execution seam for the Docker backend: spawns a binary
 * without a shell, feeds optional stdin, enforces timeouts/abort signals, and
 * returns sanitized output/exit data instead of throwing on spawn failure.
 */
import { spawn } from "node:child_process";

export interface CommandOptions {
  input?: string | Buffer;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  maxOutputBytes?: number;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  killed: boolean;
  error?: string;
  spawnErrorCode?: string;
}

export interface CommandRunner {
  run(
    command: string,
    args: string[],
    options?: CommandOptions,
  ): Promise<CommandResult>;
}

export type CommandRunnerLike =
  | CommandRunner
  | ((command: string, args: string[], options?: CommandOptions) => Promise<CommandResult>);

const DEFAULT_OUTPUT_LIMIT = 2 * 1024 * 1024;

export function createCommandRunner(): CommandRunner {
  return {
    run(command, args, options = {}): Promise<CommandResult> {
      return new Promise((resolve) => {
        if (options.signal?.aborted === true) {
          resolve({
            code: null,
            stdout: "",
            stderr: "",
            timedOut: false,
            killed: true,
            error: "command aborted",
          });
          return;
        }
        let stdout = "";
        let stderr = "";
        let settled = false;
        let timedOut = false;
        let killed = false;
        const limit = options.maxOutputBytes ?? DEFAULT_OUTPUT_LIMIT;
        let child: ReturnType<typeof spawn>;
        try {
          child = spawn(command, args, {
            cwd: options.cwd,
            env: options.env ?? process.env,
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
          });
        } catch (error) {
          resolve({
            code: 127,
            stdout: "",
            stderr: "",
            timedOut: false,
            killed: false,
            error: error instanceof Error ? error.message : String(error),
            spawnErrorCode: "SPAWN_ERROR",
          });
          return;
        }
        let timer: NodeJS.Timeout | undefined;
        const finish = (result: CommandResult): void => {
          if (settled) return;
          settled = true;
          if (timer !== undefined) clearTimeout(timer);
          options.signal?.removeEventListener("abort", abortHandler);
          resolve(result);
        };
        const killChild = (): void => {
          killed = true;
          try {
            child.kill("SIGKILL");
          } catch {
            // The child may already have exited.
          }
        };
        const abortHandler = (): void => {
          killChild();
          finish({
            code: null,
            stdout,
            stderr,
            timedOut: false,
            killed: true,
            error: "command aborted",
          });
        };
        options.signal?.addEventListener("abort", abortHandler, { once: true });
        if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
          timer = setTimeout(() => {
            timedOut = true;
            killChild();
          }, options.timeoutMs);
        }
        // Fast-exiting children may close stdin before large staged input is
        // written; an unhandled EPIPE would crash the runner before cleanup.
        child.stdin?.on("error", () => undefined);
        child.stdout?.on("data", (chunk: Buffer) => {
          if (stdout.length < limit) stdout += chunk.toString("utf8").slice(0, limit - stdout.length);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          if (stderr.length < limit) stderr += chunk.toString("utf8").slice(0, limit - stderr.length);
        });
        child.on("error", (error: NodeJS.ErrnoException) => {
          finish({
            code: 127,
            stdout,
            stderr,
            timedOut,
            killed,
            error: error.message,
            spawnErrorCode: error.code,
          });
        });
        child.on("close", (code) => {
          finish({
            code,
            stdout,
            stderr,
            timedOut,
            killed,
            ...(timedOut ? { error: "command timed out" } : {}),
          });
        });
        if (options.input !== undefined) {
          try {
            child.stdin?.end(options.input);
          } catch {
            // Ignore broken-pipe races with fast-exiting commands.
          }
        } else {
          child.stdin?.end();
        }
      });
    },
  };
}

export const defaultCommandRunner: CommandRunner = createCommandRunner();
export const createNodeCommandRunner = createCommandRunner;

export function resolveCommandRunner(input?: CommandRunnerLike): CommandRunner {
  if (typeof input === "function") return { run: input };
  if (input !== undefined && typeof input.run === "function") return input;
  return defaultCommandRunner;
}
