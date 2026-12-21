/**
 * Post-publish verification use case (issue #101): loads the patch/failure
 * context, enforces the 24h window, resolves the tenant n8n client, polls
 * executions (with unfiltered fallback), selects the first post-publish
 * success, and records verified status + MTTR through the repository.
 */
import {
  computeMttrMs,
  isVerificationWindowExpired,
  selectVerificationExecution,
  DEFAULT_WINDOW_MS,
} from "./select.js";
import { listAllExecutions } from "./pagination.js";
import type {
  VerifyClientResolver,
  VerifyProdContext,
  VerifyProdOutcome,
  VerifyExecutionSummary,
  VerifyProdRepository,
  VerifyProdService,
} from "./types.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalStatus(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function nowIso(now: (() => Date | string) | undefined): string {
  const value = (now ?? (() => new Date()))();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim() !== "") return error.trim();
  return "n8n execution list request failed";
}

function errorDetail(error: unknown): string | null {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    for (const key of ["detail", "message"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
    const nested = record.body;
    if (typeof nested === "object" && nested !== null) {
      const body = nested as Record<string, unknown>;
      if (typeof body.message === "string" && body.message.trim() !== "") {
        return body.message.trim();
      }
    }
  }
  return null;
}

function errorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode", "status_code"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  const match = errorMessage(error).match(/(?:HTTP|\bstatus(?:Code)?[\s:=]+)\s*(\d{3})/i);
  return match === null ? null : Number(match[1]);
}

function verifiedOutcome(
  context: VerifyProdContext,
  options: {
    verifiedAt: string;
    verifiedExecutionId: string;
    mttrMs: number;
    alreadyVerified: boolean;
  },
): VerifyProdOutcome {
  const mttrSeconds = Math.round(options.mttrMs / 1000);
  return {
    status: "verified",
    context,
    verifiedAt: options.verifiedAt,
    verifiedExecutionId: options.verifiedExecutionId,
    executionId: options.verifiedExecutionId,
    mttrMs: options.mttrMs,
    mttrSeconds,
    alreadyVerified: options.alreadyVerified,
    message: options.alreadyVerified
      ? "patch was already verified"
      : "post-publish execution succeeded; patch verified",
  };
}

function pendingOutcome(
  context: VerifyProdContext,
  expired: boolean,
): VerifyProdOutcome {
  return {
    status: "pending",
    context,
    expired,
    message: expired
      ? "verification window (24h) expired without a successful execution"
      : "no successful post-publish execution yet",
  };
}

export interface VerifyProdServiceOptions {
  repository: VerifyProdRepository;
  resolveClient: VerifyClientResolver;
  now?: () => Date | string;
  windowMs?: number;
}

export function createVerifyProdService(
  options: VerifyProdServiceOptions,
): VerifyProdService {
  const { repository } = options;
  const clock = options.now ?? (() => new Date());
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;

  function isAlreadyVerified(context: VerifyProdContext): boolean {
    if (canonicalStatus(context.status) === "rolled_back") return false;
    return (
      canonicalStatus(context.status) === "verified" ||
      canonicalStatus(context.failureStatus) === "verified" ||
      context.verifiedAt !== null
    );
  }

  async function resolveContextById(
    tenantId: string,
    id: string,
  ): Promise<VerifyProdContext | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const direct = await repository.findContext(tenantId, id);
    if (direct !== null) return direct;
    if (repository.findContextByApprovalId === undefined) return null;
    return repository.findContextByApprovalId(tenantId, id);
  }

  async function poll(input: {
    tenantId: string;
    patchId?: string | null;
    failureId?: string | null;
  }): Promise<VerifyProdOutcome> {
    let context: VerifyProdContext | null = null;
    if (typeof input.patchId === "string") {
      context = await resolveContextById(input.tenantId, input.patchId);
    }
    if (
      context === null &&
      typeof input.failureId === "string" &&
      UUID_PATTERN.test(input.failureId)
    ) {
      context = await repository.findLatestForFailure(
        input.tenantId,
        input.failureId,
      );
    }
    if (context === null) return { status: "not_found" };

    if (isAlreadyVerified(context)) {
      const verifiedAt = context.verifiedAt ?? nowIso(clock);
      return verifiedOutcome(context, {
        verifiedAt,
        verifiedExecutionId: context.verifiedExecutionId ?? "",
        mttrMs: context.mttrMs ?? 0,
        alreadyVerified: true,
      });
    }
    const patchStatus = canonicalStatus(context.status);
    if (patchStatus !== "published") {
      return {
        status: "conflict",
        code: "invalid_status",
        message: `patch ${context.id} is not published (status: ${context.status})`,
        currentStatus: context.status,
        context,
      };
    }
    const now = nowIso(clock);
    if (isVerificationWindowExpired(context.publishedAt, now, windowMs)) {
      return pendingOutcome(context, true);
    }
    if (context.instanceId === null) {
      return {
        status: "conflict",
        code: "instance_unavailable",
        message: "patch has no n8n instance configured for verification",
        context,
      };
    }
    if (context.workflowId === null) {
      return {
        status: "conflict",
        code: "workflow_unavailable",
        message: "patch has no n8n workflow id configured for verification",
        context,
      };
    }
    const client = await Promise.resolve(
      options.resolveClient({
        tenantId: input.tenantId,
        instanceId: context.instanceId,
      }),
    );
    if (client === null || client === undefined) {
      return {
        status: "conflict",
        code: "instance_unavailable",
        message: "n8n instance credentials are unavailable for verification",
        context,
      };
    }

    let executions: VerifyExecutionSummary[];
    try {
      executions = await listAllExecutions(client, {
        workflowId: context.workflowId,
        status: "success",
      });
    } catch {
      try {
        executions = await listAllExecutions(client);
      } catch (fallbackError) {
        return {
          status: "upstream_error",
          message: errorMessage(fallbackError),
          detail: errorDetail(fallbackError),
          httpStatus: errorStatus(fallbackError),
          context,
        };
      }
    }
    const selected = selectVerificationExecution(executions, {
      workflowId: context.workflowId,
      publishedAt: context.publishedAt,
      failureExecutionId: context.failureExecutionId,
    });
    if (selected === null) {
      return pendingOutcome(context, false);
    }
    const verifiedAt = selected.verifiedAt ?? now;
    const mttrMs = computeMttrMs({
      failureCreatedAt: context.failureCreatedAt,
      publishedAt: context.publishedAt,
      verifiedAt,
    });
    const marked = await repository.markVerified({
      tenantId: input.tenantId,
      patchId: context.id,
      verifiedAt,
      verifiedExecutionId: selected.execution.id,
      mttrMs,
      actor: "verify-prod",
    });
    if (marked.status === "not_found") return { status: "not_found" };
    if (marked.status === "invalid_status") {
      return {
        status: "conflict",
        code: "invalid_status",
        message: `patch ${context.id} cannot be verified from status ${marked.currentStatus}`,
        currentStatus: marked.currentStatus,
        context,
      };
    }
    return verifiedOutcome(marked.context, {
      verifiedAt,
      verifiedExecutionId: selected.execution.id,
      mttrMs,
      alreadyVerified: false,
    });
  }

  async function getState(
    tenantId: string,
    patchId: string,
  ): Promise<VerifyProdOutcome> {
    const context = await resolveContextById(tenantId, patchId);
    if (context === null) return { status: "not_found" };
    if (isAlreadyVerified(context)) {
      return verifiedOutcome(context, {
        verifiedAt: context.verifiedAt ?? nowIso(clock),
        verifiedExecutionId: context.verifiedExecutionId ?? "",
        mttrMs: context.mttrMs ?? 0,
        alreadyVerified: true,
      });
    }
    const patchStatus = canonicalStatus(context.status);
    if (patchStatus !== "published") {
      return {
        status: "conflict",
        code: "invalid_status",
        message: `patch ${context.id} is not published (status: ${context.status})`,
        currentStatus: context.status,
        context,
      };
    }
    return pendingOutcome(
      context,
      isVerificationWindowExpired(context.publishedAt, nowIso(clock), windowMs),
    );
  }

  return { poll, getState };
}
