/**
 * Typed, rate-limit-aware n8n v2 client (issue #91). All requests send
 * `X-N8N-API-KEY`, responses are zod-validated, only HTTP 429 retries with
 * bounded backoff, and write calls can replay a caller-owned idempotency key.
 * The API key lives in a private field and never appears in logs, errors, or
 * serialization.
 */
import {
  computeRetryDelayMs,
  defaultSleep,
  parseRetryAfterMs,
  resolveRetryPolicy,
  type RetryPolicy,
} from "./retry.js";
import {
  N8nHttpError,
  N8nSchemaError,
  N8nTransportError,
  parseN8nErrorBody,
  redactSecret,
  truncate,
} from "./errors.js";
import {
  buildRelativePath,
  encodeId,
  normalizeBaseUrl,
  normalizeHeaderName,
  normalizeIdempotencyKey,
  readHeader,
  readResponseJson,
  readResponseText,
  validateTimeout,
  type AttemptOutcome,
  type ZodSchema,
} from "./transport.js";
import {
  executionSchema,
  executionsListSchema,
  publicationStatusSchema,
  publishWorkflowInputSchema,
  publishWorkflowResultSchema,
  testRunSchema,
  testRunsListSchema,
  workflowHistorySchema,
  workflowSchema,
  workflowVersionSchema,
  type Execution,
  type ExecutionsList,
  type PublicationStatus,
  type PublishWorkflowBody,
  type PublishWorkflowInput,
  type PublishWorkflowResult,
  type TestRun,
  type TestRunsList,
  type Workflow,
  type WorkflowHistory,
  type WorkflowUpdatePayload,
  type WorkflowVersion,
} from "./schemas.js";

export {
  N8nHttpError,
  N8nSchemaError,
  N8nTransportError,
  redactSecret,
  truncate,
} from "./errors.js";
export type { N8nSchemaIssue } from "./errors.js";
export type { RetryPolicy } from "./retry.js";

export interface N8nClientConfig {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  idempotencyHeader?: string;
  idempotencyKey?: string;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface GetExecutionOptions {
  ignoreDataSizeLimit?: boolean;
}

export interface WriteOptions {
  idempotencyKey?: string;
}

export interface UpdateWorkflowOptions extends WriteOptions {
  publishIfActive?: boolean;
}

export interface ListExecutionsOptions {
  workflowId?: string | number;
  status?: string;
  limit?: number;
  cursor?: string;
}

export interface WorkflowHistoryOptions {
  limit?: number;
  cursor?: string;
}

export interface ListTestRunsOptions {
  limit?: number;
  cursor?: string;
  status?: string;
}

class RequestTimeoutError extends Error {
  constructor() {
    super("request_timeout");
    this.name = "RequestTimeoutError";
  }
}

interface RequestInput<T> {
  method: string;
  path: string;
  query?: Array<[string, string]>;
  body?: unknown;
  write?: boolean;
  idempotencyKey?: string;
  schema: ZodSchema<T>;
}

export class N8nClient {
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #timeoutMs: number;
  readonly #retryPolicy: RetryPolicy;
  readonly #idempotencyHeader: string;
  readonly #defaultIdempotencyKey: string | undefined;
  readonly #fetchFn: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;

  constructor(config: N8nClientConfig) {
    if (typeof config !== "object" || config === null) {
      throw new TypeError("config must be an object");
    }
    this.#baseUrl = normalizeBaseUrl(config.baseUrl);
    if (
      typeof config.apiKey !== "string" ||
      config.apiKey.trim() === ""
    ) {
      throw new TypeError("apiKey must be a non-empty string");
    }
    this.#apiKey = config.apiKey;
    this.#timeoutMs = validateTimeout(config.timeoutMs);
    this.#retryPolicy = resolveRetryPolicy({
      maxRetries: config.maxRetries,
      baseDelayMs: config.retryBaseDelayMs,
      maxDelayMs: config.retryMaxDelayMs,
    });
    this.#idempotencyHeader = normalizeHeaderName(config.idempotencyHeader);
    this.#defaultIdempotencyKey = normalizeIdempotencyKey(
      config.idempotencyKey,
      "idempotencyKey",
    );
    const fetchFn = config.fetchFn ?? globalThis.fetch;
    if (typeof fetchFn !== "function") {
      throw new TypeError("fetchFn must be a function");
    }
    this.#fetchFn = fetchFn;
    const sleep = config.sleep ?? defaultSleep;
    if (typeof sleep !== "function") {
      throw new TypeError("sleep must be a function");
    }
    this.#sleep = sleep;
    const now = config.now ?? Date.now;
    if (typeof now !== "function") {
      throw new TypeError("now must be a function");
    }
    this.#now = now;
  }

  /** Safe serialization: never includes the API key. */
  toJSON(): { baseUrl: string } {
    return { baseUrl: redactSecret(this.#baseUrl, this.#apiKey) };
  }

  async getExecution(
    executionId: string | number,
    options?: boolean | GetExecutionOptions,
  ): Promise<Execution> {
    const encoded = encodeId(executionId, "executionId");
    const ignore =
      typeof options === "boolean"
        ? options
        : options?.ignoreDataSizeLimit === true;
    const query: Array<[string, string]> = [["includeData", "true"]];
    if (ignore) query.push(["ignoreDataSizeLimit", "true"]);
    return this.#request({
      method: "GET",
      path: `/api/v1/executions/${encoded}`,
      query,
      schema: executionSchema,
    });
  }

  async getWorkflow(workflowId: string | number): Promise<Workflow> {
    const encoded = encodeId(workflowId, "workflowId");
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encoded}`,
      schema: workflowSchema,
    });
  }

  async updateWorkflow(
    workflowId: string | number,
    workflow: WorkflowUpdatePayload,
    options?: UpdateWorkflowOptions,
  ): Promise<Workflow> {
    const encoded = encodeId(workflowId, "workflowId");
    if (
      typeof workflow !== "object" ||
      workflow === null ||
      Array.isArray(workflow)
    ) {
      throw new TypeError("workflow update body must be an object");
    }
    const query: Array<[string, string]> = [];
    if (options?.publishIfActive !== undefined) {
      query.push(["publishIfActive", String(options.publishIfActive)]);
    }
    return this.#request({
      method: "PUT",
      path: `/api/v1/workflows/${encoded}`,
      query,
      body: workflow,
      write: true,
      idempotencyKey: options?.idempotencyKey,
      schema: workflowSchema,
    });
  }

  async listExecutions(
    options: ListExecutionsOptions = {},
  ): Promise<ExecutionsList> {
    const query: Array<[string, string]> = [];
    if (options.workflowId !== undefined) {
      const workflowId =
        typeof options.workflowId === "number"
          ? String(options.workflowId)
          : options.workflowId.trim();
      if (workflowId === "") {
        throw new TypeError("execution workflowId must be non-empty");
      }
      query.push(["workflowId", workflowId]);
    }
    if (options.status !== undefined) {
      const status = options.status.trim();
      if (status === "") {
        throw new TypeError("execution status must be a non-empty string");
      }
      query.push(["status", status]);
    }
    if (options.limit !== undefined) {
      if (
        typeof options.limit !== "number" ||
        !Number.isInteger(options.limit) ||
        options.limit <= 0
      ) {
        throw new TypeError("execution limit must be a positive integer");
      }
      query.push(["limit", String(options.limit)]);
    }
    if (options.cursor !== undefined) {
      if (typeof options.cursor !== "string" || options.cursor === "") {
        throw new TypeError("execution cursor must be a non-empty string");
      }
      query.push(["cursor", options.cursor]);
    }
    return this.#request({
      method: "GET",
      path: `/api/v1/executions`,
      query,
      schema: executionsListSchema,
    });
  }

  async publishWorkflow(
    workflowId: string | number,
    input: string | PublishWorkflowInput,
    options?: WriteOptions,
  ): Promise<PublishWorkflowResult> {
    const encoded = encodeId(workflowId, "workflowId");
    const rawInput = typeof input === "string" ? { versionId: input } : input;
    if (
      typeof rawInput !== "object" ||
      rawInput === null ||
      Array.isArray(rawInput)
    ) {
      throw new TypeError(
        "publishWorkflow requires a versionId or publish input object",
      );
    }
    const parsed = publishWorkflowInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((issue) => `${issue.path.map(String).join(".") || "$"}: ${issue.message}`)
        .join("; ");
      throw new TypeError(`invalid publishWorkflow input: ${truncate(summary)}`);
    }
    const body: PublishWorkflowBody = { versionId: parsed.data.versionId };
    if (parsed.data.name !== undefined) body.name = parsed.data.name;
    if (parsed.data.description !== undefined) {
      body.description = parsed.data.description;
    }
    return this.#request({
      method: "POST",
      path: `/api/v1/workflows/${encoded}/publish`,
      body,
      write: true,
      idempotencyKey:
        options?.idempotencyKey ?? parsed.data.idempotencyKey,
      schema: publishWorkflowResultSchema,
    });
  }

  async getPublicationStatus(
    workflowId: string | number,
  ): Promise<PublicationStatus> {
    const encoded = encodeId(workflowId, "workflowId");
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encoded}/publication-status`,
      schema: publicationStatusSchema,
    });
  }

  async getWorkflowHistory(
    workflowId: string | number,
    options: WorkflowHistoryOptions = {},
  ): Promise<WorkflowHistory> {
    const encoded = encodeId(workflowId, "workflowId");
    const query: Array<[string, string]> = [];
    if (options.limit !== undefined) {
      if (
        typeof options.limit !== "number" ||
        !Number.isInteger(options.limit) ||
        options.limit <= 0
      ) {
        throw new TypeError("history limit must be a positive integer");
      }
      query.push(["limit", String(options.limit)]);
    }
    if (options.cursor !== undefined) {
      if (typeof options.cursor !== "string" || options.cursor === "") {
        throw new TypeError("history cursor must be a non-empty string");
      }
      query.push(["cursor", options.cursor]);
    }
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encoded}/history`,
      query,
      schema: workflowHistorySchema,
    });
  }

  async getWorkflowVersion(
    workflowId: string | number,
    versionId: string | number,
  ): Promise<WorkflowVersion> {
    const encodedWorkflow = encodeId(workflowId, "workflowId");
    const encodedVersion = encodeId(versionId, "versionId");
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encodedWorkflow}/versions/${encodedVersion}`,
      schema: workflowVersionSchema,
    });
  }

  async createTestRun(
    workflowId: string | number,
    input: Record<string, unknown> = {},
    options?: WriteOptions,
  ): Promise<TestRun> {
    const encoded = encodeId(workflowId, "workflowId");
    if (
      typeof input !== "object" ||
      input === null ||
      Array.isArray(input)
    ) {
      throw new TypeError("test run body must be an object");
    }
    return this.#request({
      method: "POST",
      path: `/api/v1/workflows/${encoded}/test-runs`,
      body: input,
      write: true,
      idempotencyKey: options?.idempotencyKey,
      schema: testRunSchema,
    });
  }

  async getTestRun(
    workflowId: string | number,
    runId: string | number,
  ): Promise<TestRun> {
    const encodedWorkflow = encodeId(workflowId, "workflowId");
    const encodedRun = encodeId(runId, "runId");
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encodedWorkflow}/test-runs/${encodedRun}`,
      schema: testRunSchema,
    });
  }

  async listTestRuns(
    workflowId: string | number,
    options: ListTestRunsOptions = {},
  ): Promise<TestRunsList> {
    const encoded = encodeId(workflowId, "workflowId");
    const query: Array<[string, string]> = [];
    if (options.limit !== undefined) {
      if (
        typeof options.limit !== "number" ||
        !Number.isInteger(options.limit) ||
        options.limit <= 0
      ) {
        throw new TypeError("test run limit must be a positive integer");
      }
      query.push(["limit", String(options.limit)]);
    }
    if (options.cursor !== undefined) {
      if (typeof options.cursor !== "string" || options.cursor === "") {
        throw new TypeError("test run cursor must be a non-empty string");
      }
      query.push(["cursor", options.cursor]);
    }
    if (options.status !== undefined) {
      if (typeof options.status !== "string" || options.status.trim() === "") {
        throw new TypeError("test run status must be a non-empty string");
      }
      query.push(["status", options.status.trim()]);
    }
    return this.#request({
      method: "GET",
      path: `/api/v1/workflows/${encoded}/test-runs`,
      query,
      schema: testRunsListSchema,
    });
  }

  async getCurrentVersion(
    workflowId: string | number,
  ): Promise<WorkflowVersion> {
    const workflow = await this.getWorkflow(workflowId);
    if (
      typeof workflow.versionId !== "string" ||
      workflow.versionId.trim() === ""
    ) {
      const encoded = encodeId(workflowId, "workflowId");
      throw new N8nSchemaError({
        method: "GET",
        path: redactSecret(`/api/v1/workflows/${encoded}`, this.#apiKey),
        issues: [
          {
            path: "versionId",
            message: "Required non-empty workflow versionId",
          },
        ],
      });
    }
    return this.getWorkflowVersion(workflowId, workflow.versionId);
  }

  async #withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    method: string,
    path: string,
    attempts: number,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new RequestTimeoutError());
        controller.abort();
      }, this.#timeoutMs);
    });
    try {
      return await Promise.race([operation(controller.signal), timeout]);
    } catch (error) {
      if (timedOut || error instanceof RequestTimeoutError) {
        throw new N8nTransportError({
          method,
          path,
          attempts,
          reason: "timeout",
        });
      }
      const raw = error instanceof Error ? error.message : String(error);
      const detail = truncate(redactSecret(raw, this.#apiKey));
      throw new N8nTransportError({
        method,
        path,
        attempts,
        reason: "network",
        detail,
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async #request<T>(input: RequestInput<T>): Promise<T> {
    const relativePath = buildRelativePath(input.path, input.query);
    const safePath = redactSecret(relativePath, this.#apiKey);
    const url = `${this.#baseUrl}${relativePath}`;
    const bodyText =
      input.body === undefined ? undefined : JSON.stringify(input.body);
    const idempotencyKey = input.write
      ? normalizeIdempotencyKey(input.idempotencyKey, "idempotencyKey") ??
        this.#defaultIdempotencyKey
      : undefined;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-N8N-API-KEY": this.#apiKey,
    };
    if (bodyText !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey !== undefined) {
      headers[this.#idempotencyHeader] = idempotencyKey;
    }
    const maxAttempts = this.#retryPolicy.maxRetries + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const attempts = attempt + 1;
      const outcome = await this.#withTimeout<AttemptOutcome>(
        async (signal) => {
          const response = await this.#fetchFn(url, {
            method: input.method,
            headers,
            body: bodyText,
            signal,
          });
          const status =
            typeof response.status === "number" ? response.status : 0;
          const ok =
            typeof response.ok === "boolean"
              ? response.ok
              : status >= 200 && status < 300;
          if (status === 429 || !ok) {
            const bodyText = await readResponseText(response);
            return {
              kind: "http",
              status,
              ok,
              retryAfter: readHeader(response.headers, "retry-after"),
              bodyText,
            };
          }
          const parsed = await readResponseJson(response);
          if (!parsed.ok) return { kind: "invalid-json", status };
          return { kind: "json", status, value: parsed.value };
        },
        input.method,
        safePath,
        attempts,
      );
      if (outcome.kind === "http") {
        if (outcome.status === 429 && attempt < maxAttempts - 1) {
          const retryAfterMs = parseRetryAfterMs(
            outcome.retryAfter,
            this.#now(),
          );
          const delayMs = computeRetryDelayMs(
            attempt,
            this.#retryPolicy,
            retryAfterMs,
          );
          await this.#sleep(delayMs);
          continue;
        }
        const parsed = parseN8nErrorBody(outcome.bodyText, this.#apiKey);
        throw new N8nHttpError({
          status: outcome.status,
          method: input.method,
          path: safePath,
          attempts,
          detail: parsed.detail,
          reason: parsed.reason,
        });
      }
      if (outcome.kind === "invalid-json") {
        throw new N8nSchemaError({
          method: input.method,
          path: safePath,
          issues: [{ path: "$", message: "response body is not valid JSON" }],
          summary: "invalid JSON body",
        });
      }
      const result = input.schema.safeParse(outcome.value);
      if (!result.success) {
        const issues = result.error.issues.map((issue) => ({
          path:
            issue.path.length > 0
              ? redactSecret(issue.path.map(String).join("."), this.#apiKey)
              : "$",
          message: redactSecret(issue.message, this.#apiKey),
        }));
        throw new N8nSchemaError({
          method: input.method,
          path: safePath,
          issues,
        });
      }
      return result.data;
    }
    throw new N8nHttpError({
      status: 429,
      method: input.method,
      path: safePath,
      attempts: maxAttempts,
    });
  }
}
