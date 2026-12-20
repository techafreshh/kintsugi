/**
 * Shared approval-domain helpers (issue #101): canonical status handling,
 * eligibility sets, conflict/upstream outcome builders, replay gate, and
 * context/artifact lookups used by approve, rollback, and queue operations.
 */
import {
  isConflictStatus,
  toPublishConflict,
  toPublishUpstreamError,
} from "../publish/index.js";
import type {
  ApprovalArtifactReader,
  ApprovalArtifactWriter,
  ApprovalClientResolver,
  ApprovalConflictOutcome,
  ApprovalPatchContext,
  ApprovalRepository,
  ApprovalUpstreamOutcome,
  ApprovalVerifyEnqueuer,
} from "./types.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const APPROVE_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
]);
export const SEND_BACK_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
  "sent_back",
]);
export const ROLLBACK_ELIGIBLE = new Set(["published", "verified"]);

export function canonicalStatus(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function nowIso(now: (() => Date | string) | undefined): string {
  const value = (now ?? (() => new Date()))();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

export function conflict(
  code: string,
  message: string,
  extra: Partial<ApprovalConflictOutcome> = {},
): ApprovalConflictOutcome {
  return {
    status: "conflict",
    code,
    message,
    httpStatus: 409,
    ...extra,
  };
}

export function replayPassed(context: ApprovalPatchContext): boolean {
  const replay = context.latestReplay;
  if (replay === null) return false;
  const outcome =
    replay.outcome === null ? null : canonicalStatus(replay.outcome);
  const status = canonicalStatus(replay.status);
  if (outcome !== null) {
    return outcome === "passed" || outcome === "pass" || outcome === "success";
  }
  return status === "passed" || status === "pass" || status === "success";
}

export function fromUpstreamError(
  error: unknown,
  operation: string,
  context: ApprovalPatchContext,
): ApprovalConflictOutcome | ApprovalUpstreamOutcome {
  if (isConflictStatus(error)) {
    const mapped = toPublishConflict(error, operation as never);
    return conflict("publish_conflict", mapped.message, {
      reason: mapped.reason,
      detail: mapped.detail,
      operation,
      patchId: context.id,
      failureId: context.failureId,
      context,
    });
  }
  const mapped = toPublishUpstreamError(error, operation as never);
  return {
    status: "upstream_error",
    code: "publish_failed",
    message: mapped.message,
    httpStatus: mapped.httpStatus,
    reason: mapped.reason,
    detail: mapped.detail,
    patchId: context.id,
    failureId: context.failureId,
    context,
  };
}

export async function resolveApprovalContext(
  repository: ApprovalRepository,
  tenantId: string,
  id: string,
): Promise<ApprovalPatchContext | null> {
  if (!UUID_PATTERN.test(id)) return null;
  const direct = await repository.findPatchContext(tenantId, id);
  if (direct !== null) return direct;
  return repository.findByApprovalId(tenantId, id);
}

export interface ApprovalRuntime {
  repository: ApprovalRepository;
  artifactWriter?: ApprovalArtifactWriter;
  artifactReader?: ApprovalArtifactReader;
  resolveClient: ApprovalClientResolver;
  enqueueVerify?: ApprovalVerifyEnqueuer;
  clock: () => Date | string;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxPolls?: number;
  readArtifact: (key: string | null) => Promise<unknown | null>;
}

export function createArtifactReader(
  reader: ApprovalArtifactReader | undefined,
): (key: string | null) => Promise<unknown | null> {
  return async (key: string | null): Promise<unknown | null> => {
    if (reader === undefined || key === null || key.trim() === "") {
      return null;
    }
    try {
      const value = await Promise.resolve(reader.read(key));
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  };
}
