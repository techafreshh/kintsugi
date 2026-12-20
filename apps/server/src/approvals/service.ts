/**
 * Approval service composition (issue #101): wires approve/rollback use
 * cases plus send-back, dismiss, queue listing, and detail reads over the
 * injected repository/artifact/client/enqueuer ports.
 */
import { approvePatch } from "./approve.js";
import { rollbackPatch } from "./rollback.js";
import {
  SEND_BACK_ELIGIBLE,
  canonicalStatus,
  conflict,
  createArtifactReader,
  resolveApprovalContext,
  type ApprovalRuntime,
} from "./shared.js";
import type {
  ApprovalArtifactReader,
  ApprovalArtifactWriter,
  ApprovalClientResolver,
  ApprovalMutationOutcome,
  ApprovalPatchContext,
  ApprovalRepository,
  ApprovalService,
  ApprovalServiceInput,
  ApprovalVerifyEnqueuer,
} from "./types.js";

const DISMISS_BLOCKED = new Set(["published", "verified", "rolled_back"]);

export interface ApprovalServiceOptions {
  repository: ApprovalRepository;
  artifacts?: ApprovalArtifactWriter;
  artifactWriter?: ApprovalArtifactWriter;
  artifactReader?: ApprovalArtifactReader;
  artifactsReader?: ApprovalArtifactReader;
  resolveClient: ApprovalClientResolver;
  enqueueVerify?: ApprovalVerifyEnqueuer;
  now?: () => Date | string;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
}

export function createApprovalService(
  options: ApprovalServiceOptions,
): ApprovalService {
  const { repository } = options;
  const artifactWriter = options.artifacts ?? options.artifactWriter;
  const artifactReader = options.artifactReader ?? options.artifactsReader;
  const runtime: ApprovalRuntime = {
    repository,
    ...(artifactWriter === undefined ? {} : { artifactWriter }),
    ...(artifactReader === undefined ? {} : { artifactReader }),
    resolveClient: options.resolveClient,
    ...(options.enqueueVerify === undefined
      ? {}
      : { enqueueVerify: options.enqueueVerify }),
    clock: options.now ?? (() => new Date()),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.pollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: options.pollIntervalMs }),
    ...(options.maxPolls === undefined ? {} : { maxPolls: options.maxPolls }),
    readArtifact: createArtifactReader(artifactReader),
  };

  async function sendBack(
    input: ApprovalServiceInput & {
      message?: string | null;
      reason?: string | null;
    },
  ): Promise<ApprovalMutationOutcome> {
    const context = await resolveApprovalContext(
      repository,
      input.tenantId,
      input.patchId,
    );
    if (context === null) return { status: "not_found" };
    const status = canonicalStatus(context.status);
    if (!SEND_BACK_ELIGIBLE.has(status)) {
      return conflict(
        "invalid_status",
        `patch ${context.id} cannot be sent back from status ${context.status}`,
        { patchId: context.id, failureId: context.failureId, context },
      );
    }
    const result = await repository.markSentBack({
      tenantId: input.tenantId,
      patchId: context.id,
      actor: input.actor ?? "api",
      message: input.message ?? null,
      reason: input.reason ?? null,
    });
    if (result.status === "not_found") return { status: "not_found" };
    if (result.status === "invalid_status") {
      return conflict(
        "invalid_status",
        `patch ${context.id} cannot be sent back from status ${result.currentStatus}`,
        { patchId: context.id, failureId: context.failureId, context },
      );
    }
    return { status: "sent_back", context: result.context };
  }

  async function dismiss(
    input: ApprovalServiceInput & { reason?: string | null },
  ): Promise<ApprovalMutationOutcome> {
    const context = await resolveApprovalContext(
      repository,
      input.tenantId,
      input.patchId,
    );
    if (context === null) return { status: "not_found" };
    if (DISMISS_BLOCKED.has(canonicalStatus(context.status))) {
      return conflict(
        "invalid_status",
        `patch ${context.id} cannot be dismissed from status ${context.status}`,
        { patchId: context.id, failureId: context.failureId, context },
      );
    }
    const result = await repository.markDismissed({
      tenantId: input.tenantId,
      patchId: context.id,
      actor: input.actor ?? "api",
      reason: input.reason ?? null,
    });
    if (result.status === "not_found") return { status: "not_found" };
    if (result.status === "invalid_status") {
      return conflict(
        "invalid_status",
        `patch ${context.id} cannot be dismissed from status ${result.currentStatus}`,
        { patchId: context.id, failureId: context.failureId, context },
      );
    }
    return { status: "dismissed", context: result.context };
  }

  return {
    approve: (input) => approvePatch(runtime, input),
    rollback: (input) => rollbackPatch(runtime, input),
    sendBack,
    dismiss,
    list: (tenantId: string): Promise<ApprovalPatchContext[]> =>
      repository.listQueue(tenantId),
    get: (tenantId: string, id: string) =>
      resolveApprovalContext(repository, tenantId, id),
  };
}
