/**
 * Shared state contract for the Playwright E2E stack: the state file written
 * by global setup and read by specs, typed fake-server snapshots, and small
 * JSON/polling helpers. No Playwright or product imports.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_STATE_PATH = resolve(
  fileURLToPath(new URL("../../e2e/artifacts/e2e-state.json", import.meta.url)),
);

export interface E2eState {
  baseUrl: string;
  gatewayOrigin: string;
  apiUrl: string;
  webUrl: string;
  fakeN8nUrl: string;
  fakeRunnerUrl: string;
  fakeN8nStateUrl: string;
  fakeRunnerStateUrl: string;
  login: {
    email: string;
    password: string;
    tenantSlug: string;
    tenantId: string;
    userId: string;
  };
  instance: {
    label: string;
    baseUrl: string;
    apiKey: string;
  };
  expected: {
    failureExecutionId: string;
    followupExecutionId: string;
    workflowId: string;
    failureClass: string;
    patchOp: string;
    patchStatus: string;
    verifiedStatus: string;
  };
  screenshotDir: string;
  artifactsDir: string;
  databaseName: string;
}

export interface FakeN8nSnapshot {
  probe: number;
  getExecution: number;
  getWorkflow: number;
  updateWorkflow: number;
  publishWorkflow: number;
  publicationStatus: number;
  listExecutions: number;
  invalidAuth: number;
  requests: Array<{ method: string; path: string }>;
  versions: {
    current: string;
    active: string;
    publishedVersionId: string | null;
  };
  published: boolean;
  publishedAt: string | null;
}

export interface FakeRunnerSnapshot {
  jobs: Array<{
    jobId: string | null;
    replayId: string | null;
    patchId: string | null;
    tenantId: string | null;
    runnerType: string | null;
    failingNode: string | null;
    tokenVerified: boolean;
    receivedAt: string;
  }>;
  invalidTokens: number;
  requests: Array<{ method: string; path: string }>;
}

export function statePath(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.KINTSUGI_E2E_STATE?.trim();
  return configured === undefined || configured === ""
    ? DEFAULT_STATE_PATH
    : resolve(configured);
}

export function writeE2eState(
  state: E2eState,
  filePath: string = statePath(),
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

export function readE2eState(filePath: string = statePath()): E2eState {
  if (!existsSync(filePath)) {
    throw new Error(
      `E2E state file not found at ${filePath}; run \`npm run e2e\` so global setup starts the stack.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`E2E state file ${filePath} is not valid JSON: ${message}`);
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    typeof (parsed as { baseUrl?: unknown }).baseUrl !== "string"
  ) {
    throw new Error(`E2E state file ${filePath} has an unexpected shape`);
  }
  return parsed as E2eState;
}

export interface PollOptions {
  timeoutMs?: number;
  intervalMs?: number;
  label?: string;
}

export async function pollUntil<T>(
  probe: () => Promise<T | null | undefined> | T | null | undefined,
  options: PollOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 100;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      const detail =
        lastError === undefined
          ? ""
          : ` Last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`;
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for ${options.label ?? "condition"}.${detail}`,
      );
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, intervalMs));
  }
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<{ status: number; ok: boolean; body: T }> {
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(10_000),
  });
  let body: unknown = null;
  try {
    body = (await response.json()) as unknown;
  } catch {
    body = null;
  }
  return {
    status: response.status,
    ok: response.ok,
    body: body as T,
  };
}

export async function fetchFakeState<T>(url: string): Promise<T> {
  const response = await fetchJson<T>(url);
  if (!response.ok) {
    throw new Error(`GET ${url} failed with HTTP ${response.status}`);
  }
  return response.body;
}

export function screenshotFile(dir: string, name: string): string {
  return join(dir, name);
}
