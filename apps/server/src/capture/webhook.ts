/**
 * Error-hook capture use case (issue #90): authenticates a per-instance hook
 * before acquiring the request body, enforces payload size and rate limits,
 * parses the Error Trigger payload, claims an idempotent failure row on
 * `(instance_id, execution_id)`, writes the raw payload artifact, and enqueues
 * one capture job. Framework- and SQL-free: persistence, artifacts, and
 * enqueue arrive through ports.
 */
import { randomUUID } from "node:crypto";
import { hashWebhookToken } from "../security/crypto.js";
import {
  loadHookCaptureSettings,
  type HookCaptureSettings,
} from "./config.js";
import { intakeCapture, type CaptureRecurrenceLinker } from "./intake.js";
import { createHookRateLimiter } from "./rate-limit.js";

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

export type CaptureBodyRead =
  | { ok: true; text: string }
  | { ok: false; status: "payload_too_large" };

export interface CaptureInput {
  token: string;
  secret: string | null;
  rawBody?: string;
  readBody?: () => Promise<CaptureBodyRead>;
  clientIp?: string | null;
}

/** Post-durable claim audit metadata (issue #439). */
export interface CaptureClaimAudit {
  actor: string | null;
  action: string;
  payload: Record<string, unknown>;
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
  recordClaimAudit(tenantId: string, audit: CaptureClaimAudit): Promise<void>;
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
  linkRecurrence?: CaptureRecurrenceLinker;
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

function failureBucketKey(input: CaptureInput): string {
  const ip = input.clientIp?.trim();
  if (ip !== undefined && ip !== "" && ip !== "unknown") {
    return `ip:${ip}`;
  }
  return `token:${hashWebhookToken(input.token)}`;
}

export function createWebhookCaptureService(
  options: WebhookCaptureOptions,
): WebhookCaptureService {
  const settings =
    options.settings ?? loadHookCaptureSettings(options.env ?? process.env);
  const now = options.now ?? (() => Date.now());
  const generateId = options.generateId ?? (() => randomUUID());
  const rateLimiter = createHookRateLimiter({ settings, now });
  const {
    authenticateHook,
    repository,
    artifacts,
    enqueue,
    linkRecurrence,
  } = options;

  return {
    maxPayloadBytes: settings.maxPayloadBytes,

    async capture(input: CaptureInput): Promise<WebhookCaptureResult> {
      const auth = await authenticateHook({
        token: input.token,
        secret: input.secret,
      });
      if (auth.status !== "ok") {
        const failure = rateLimiter.consumeFailure(failureBucketKey(input));
        if (!failure.allowed) {
          return {
            status: "rate_limited",
            retryAfterSeconds: failure.retryAfterSeconds,
          };
        }
        return { status: auth.status };
      }
      const instance = auth.instance;

      const body: CaptureBodyRead =
        input.readBody !== undefined
          ? await input.readBody()
          : { ok: true, text: input.rawBody ?? "" };
      if (!body.ok) return { status: "payload_too_large" };
      const rawBody = body.text;
      if (Buffer.byteLength(rawBody, "utf8") > settings.maxPayloadBytes) {
        return { status: "payload_too_large" };
      }
      const rate = rateLimiter.consumeInstance(instance.id);
      if (!rate.allowed) {
        return {
          status: "rate_limited",
          retryAfterSeconds: rate.retryAfterSeconds,
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return { status: "invalid_request" };
      }
      if (!isRecord(parsed)) return { status: "invalid_request" };
      const executionId = extractExecutionId(parsed);
      if (executionId === null) return { status: "invalid_request" };

      const workflowId = extractWorkflowId(parsed);
      const errorMessage = extractErrorMessage(parsed);
      const intake = await intakeCapture(
        {
          repository,
          artifacts,
          enqueue,
          ...(linkRecurrence === undefined ? {} : { linkRecurrence }),
        },
        {
          tenantId: instance.tenantId,
          instanceId: instance.id,
          executionId,
          rawBody,
          payload: parsed,
          workflowId,
          errorMessage,
          generateId,
          audit: {
            actor: "webhook",
            action: "failure_captured",
            payload: {
              action: "capture_failure",
              event: "failure_captured",
              stage: "capture",
              actor: "webhook",
              source: "webhook",
            },
          },
        },
      );
      return { status: "ok", failureId: intake.failureId, created: intake.created };
    },
  };
}
