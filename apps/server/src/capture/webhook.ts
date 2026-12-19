/**
 * Error-hook capture use case (issue #90): authenticates a per-instance hook,
 * enforces payload size and rate limits, parses the Error Trigger payload,
 * claims an idempotent failure row on `(instance_id, execution_id)`, writes
 * the raw payload artifact, and enqueues one capture job. Framework- and
 * SQL-free: persistence, artifacts, and enqueue arrive through ports.
 */
import { randomUUID } from "node:crypto";
import { buildArtifactKey } from "../artifacts/keys.js";
import {
  loadHookCaptureSettings,
  type HookCaptureSettings,
} from "./config.js";

export interface CaptureHookInstance {
  id: string;
  tenantId: string;
}

export type CaptureHookAuthResult =
  | { status: "ok"; instance: CaptureHookInstance }
  | { status: "not_found" }
  | { status: "unauthorized" };

export type CaptureHookAuthenticator = (input: {
  token: string;
  secret: string | null;
}) => Promise<CaptureHookAuthResult>;

export interface CaptureInput {
  token: string;
  secret: string | null;
  rawBody: string;
}

export interface CaptureClaimInput {
  failureId: string;
  tenantId: string;
  instanceId: string;
  executionId: string;
  artifactKey: string;
  payload: Record<string, unknown>;
  workflowId: string | null;
  errorMessage: string | null;
}

export interface CaptureClaim {
  created: boolean;
  failureId: string;
}

export interface CaptureRepository {
  claim(input: CaptureClaimInput): Promise<CaptureClaim>;
  deleteFailure(tenantId: string, failureId: string): Promise<void>;
}

export interface CaptureArtifactInput {
  tenantId: string;
  id: string;
  data: string;
  contentType: string;
}

export interface CaptureArtifactWriter {
  store(input: CaptureArtifactInput): unknown;
  delete(tenantId: string, id: string): unknown;
}

export interface CaptureJob {
  failureId: string;
  tenantId: string;
  instanceId: string;
  executionId: string;
  artifactId: string;
  artifactKey: string;
  workflowId?: string;
}

export interface CaptureEnqueuer {
  enqueue(job: CaptureJob): Promise<unknown>;
}

export type WebhookCaptureResult =
  | { status: "ok"; failureId: string; created: boolean }
  | { status: "not_found" }
  | { status: "unauthorized" }
  | { status: "invalid_request" }
  | { status: "payload_too_large" }
  | { status: "rate_limited"; retryAfterSeconds: number };

export interface WebhookCaptureService {
  readonly maxPayloadBytes: number;
  capture(input: CaptureInput): Promise<WebhookCaptureResult>;
}

export interface WebhookCaptureOptions {
  authenticateHook: CaptureHookAuthenticator;
  repository: CaptureRepository;
  artifacts: CaptureArtifactWriter;
  enqueue: CaptureEnqueuer;
  settings?: HookCaptureSettings;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  generateId?: () => string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeId(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function directExecutionId(record: UnknownRecord): string | null {
  for (const key of ["execution_id", "executionId"] as const) {
    const id = normalizeId(record[key]);
    if (id !== null) return id;
  }
  return null;
}

/** Extracts a normalized execution id from flat or nested Error Trigger shapes. */
export function extractExecutionId(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const flat = directExecutionId(payload);
  if (flat !== null) return flat;

  const execution = payload.execution;
  if (isRecord(execution)) {
    const id = normalizeId(execution.id) ?? directExecutionId(execution);
    if (id !== null) return id;
  }

  for (const key of ["body", "data"] as const) {
    const nested = payload[key];
    if (!isRecord(nested)) continue;
    const id =
      directExecutionId(nested) ??
      (isRecord(nested.execution) ? normalizeId(nested.execution.id) : null);
    if (id !== null) return id;
  }

  return normalizeId(payload.id);
}

function workflowIdOf(record: UnknownRecord): string | null {
  const flat = normalizeId(record.workflow_id) ?? normalizeId(record.workflowId);
  if (flat !== null) return flat;
  const workflow = record.workflow;
  if (isRecord(workflow)) return normalizeId(workflow.id);
  return null;
}

/** Extracts an optional workflow id for the capture job. */
export function extractWorkflowId(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const top = workflowIdOf(payload);
  if (top !== null) return top;
  for (const key of ["body", "data"] as const) {
    const nested = payload[key];
    if (!isRecord(nested)) continue;
    const id = workflowIdOf(nested);
    if (id !== null) return id;
  }
  return null;
}

function errorMessageOf(record: UnknownRecord): string | null {
  for (const key of ["error_message", "errorMessage"] as const) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const execution = record.execution;
  if (isRecord(execution) && isRecord(execution.error)) {
    const message = execution.error.message;
    if (typeof message === "string" && message.trim() !== "") {
      return message.trim();
    }
  }
  const error = record.error;
  if (typeof error === "string" && error.trim() !== "") return error.trim();
  if (isRecord(error)) {
    const message = error.message;
    if (typeof message === "string" && message.trim() !== "") {
      return message.trim();
    }
  }
  return null;
}

function extractErrorMessage(payload: UnknownRecord): string | null {
  const top = errorMessageOf(payload);
  if (top !== null) return top;
  for (const key of ["body", "data"] as const) {
    const nested = payload[key];
    if (!isRecord(nested)) continue;
    const message = errorMessageOf(nested);
    if (message !== null) return message;
  }
  return null;
}

interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function createWebhookCaptureService(
  options: WebhookCaptureOptions,
): WebhookCaptureService {
  const settings =
    options.settings ?? loadHookCaptureSettings(options.env ?? process.env);
  const now = options.now ?? (() => Date.now());
  const generateId = options.generateId ?? (() => randomUUID());
  const windows = new Map<string, { start: number; count: number }>();
  const { authenticateHook, repository, artifacts, enqueue } = options;

  function consumeRateLimit(key: string): RateLimitDecision {
    const current = now();
    let window = windows.get(key);
    if (
      window === undefined ||
      current - window.start >= settings.rateWindowMs ||
      current < window.start
    ) {
      window = { start: current, count: 0 };
      windows.set(key, window);
    }
    if (window.count >= settings.rateLimit) {
      const remaining = window.start + settings.rateWindowMs - current;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(remaining / 1000)),
      };
    }
    window.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return {
    maxPayloadBytes: settings.maxPayloadBytes,

    async capture(input: CaptureInput): Promise<WebhookCaptureResult> {
      const auth = await authenticateHook({
        token: input.token,
        secret: input.secret,
      });
      if (auth.status !== "ok") return { status: auth.status };
      const instance = auth.instance;

      if (Buffer.byteLength(input.rawBody, "utf8") > settings.maxPayloadBytes) {
        return { status: "payload_too_large" };
      }
      const rate = consumeRateLimit(instance.id);
      if (!rate.allowed) {
        return {
          status: "rate_limited",
          retryAfterSeconds: rate.retryAfterSeconds,
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(input.rawBody);
      } catch {
        return { status: "invalid_request" };
      }
      if (!isRecord(parsed)) return { status: "invalid_request" };
      const executionId = extractExecutionId(parsed);
      if (executionId === null) return { status: "invalid_request" };

      const failureId = generateId();
      const artifactKey = buildArtifactKey(instance.tenantId, failureId);
      const workflowId = extractWorkflowId(parsed);
      const errorMessage = extractErrorMessage(parsed);
      const claim = await repository.claim({
        failureId,
        tenantId: instance.tenantId,
        instanceId: instance.id,
        executionId,
        artifactKey,
        payload: parsed,
        workflowId,
        errorMessage,
      });
      if (!claim.created) {
        return { status: "ok", failureId: claim.failureId, created: false };
      }

      const job: CaptureJob = {
        failureId: claim.failureId,
        tenantId: instance.tenantId,
        instanceId: instance.id,
        executionId,
        artifactId: claim.failureId,
        artifactKey,
        ...(workflowId === null ? {} : { workflowId }),
      };
      try {
        artifacts.store({
          tenantId: instance.tenantId,
          id: claim.failureId,
          data: input.rawBody,
          contentType: "application/json",
        });
        await enqueue.enqueue(job);
      } catch (error) {
        try {
          artifacts.delete(instance.tenantId, claim.failureId);
        } catch {
          // Best-effort compensation; keep the original failure.
        }
        try {
          await repository.deleteFailure(instance.tenantId, claim.failureId);
        } catch {
          // Best-effort compensation; keep the original failure.
        }
        throw error;
      }

      return { status: "ok", failureId: claim.failureId, created: true };
    },
  };
}
