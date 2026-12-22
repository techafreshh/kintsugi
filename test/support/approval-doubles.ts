import type {
  ApprovalArtifactInput,
  ApprovalArtifactReader,
  ApprovalArtifactWriter,
  ApprovalPatchContext,
  ApprovalRepository,
  ApprovalVerifyJob,
} from "../../apps/server/src/approvals/index.js";
import type { PublishClient } from "../../apps/server/src/publish/index.js";
import { APPROVAL_ID, WORKFLOW_ID } from "./approval-fixtures.js";

/**
 * In-memory approval/publish port doubles (issue #378): recording repository,
 * artifact store, fake publish client, and fake verify enqueuer.
 */

export class RecordingRepository implements ApprovalRepository {
  readonly events: string[] = [];
  timeline: string[] = [];
  readonly contexts = new Map<string, ApprovalPatchContext>();
  readonly conflicts: unknown[] = [];
  readonly failures: unknown[] = [];
  readonly snapshots: unknown[] = [];

  add(entry: ApprovalPatchContext): void {
    this.contexts.set(entry.id, entry);
  }

  async findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ApprovalPatchContext | null> {
    const found = this.contexts.get(patchId);
    return found === undefined || found.tenantId !== tenantId ? null : { ...found };
  }

  async findByApprovalId(
    tenantId: string,
    approvalId: string,
  ): Promise<ApprovalPatchContext | null> {
    for (const entry of this.contexts.values()) {
      if (entry.tenantId === tenantId && entry.approvalId === approvalId) {
        return { ...entry };
      }
    }
    return null;
  }

  async listQueue(tenantId: string): Promise<ApprovalPatchContext[]> {
    return [...this.contexts.values()]
      .filter((entry) => entry.tenantId === tenantId)
      .map((entry) => ({ ...entry }));
  }

  async recordSnapshot(
    input: Parameters<ApprovalRepository["recordSnapshot"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:recordSnapshot");
    this.timeline.push("repo:recordSnapshot");
    this.snapshots.push(input);
    const current = this.contexts.get(input.patchId);
    if (current === undefined || current.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    const updated: ApprovalPatchContext = {
      ...current,
      approvalId: current.approvalId ?? APPROVAL_ID,
      approvalStatus: "pending",
      snapshotArtifactKey: input.snapshotArtifactKey,
      snapshotVersionId: input.snapshotVersionId,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }

  async recordPublishConflict(
    input: Parameters<ApprovalRepository["recordPublishConflict"]>[0],
  ): Promise<void> {
    this.events.push("repo:recordPublishConflict");
    this.timeline.push("repo:recordPublishConflict");
    this.conflicts.push(input);
  }

  async recordPublishFailure(
    input: Parameters<ApprovalRepository["recordPublishFailure"]>[0],
  ): Promise<void> {
    this.events.push("repo:recordPublishFailure");
    this.timeline.push("repo:recordPublishFailure");
    this.failures.push(input);
  }

  async markPublished(
    input: Parameters<ApprovalRepository["markPublished"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:markPublished");
    this.timeline.push("repo:markPublished");
    const current = this.contexts.get(input.patchId);
    if (current === undefined) return { status: "not_found" };
    const updated: ApprovalPatchContext = {
      ...current,
      status: "published",
      failureStatus: "published",
      approvalStatus: "published",
      decidedBy: input.actor,
      decidedAt: input.publishedAt,
      publishedVersionId: input.publishedVersionId,
      publishedAt: input.publishedAt,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }

  async markRolledBack(
    input: Parameters<ApprovalRepository["markRolledBack"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:markRolledBack");
    this.timeline.push("repo:markRolledBack");
    const current = this.contexts.get(input.patchId);
    if (current === undefined) return { status: "not_found" };
    const updated: ApprovalPatchContext = {
      ...current,
      status: "rolled_back",
      failureStatus: "rolled_back",
      approvalStatus: "rolled_back",
      restoredVersionId: input.restoredVersionId,
      publishedVersionId: input.publishedVersionId,
      rolledBackAt: input.rolledBackAt,
      verifiedAt: null,
      verifiedExecutionId: null,
      mttrMs: null,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }

  async markSentBack(
    input: Parameters<ApprovalRepository["markSentBack"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:markSentBack");
    this.timeline.push("repo:markSentBack");
    const current = this.contexts.get(input.patchId);
    if (current === undefined) return { status: "not_found" };
    const failureStatus =
      current.failureStatus === "patched" ||
      current.failureStatus === "patching" ||
      current.failureStatus === "awaiting_approval"
        ? "diagnosed"
        : current.failureStatus;
    const updated: ApprovalPatchContext = {
      ...current,
      status: "sent_back",
      failureStatus,
      approvalStatus: "sent_back",
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }

  async markDismissed(
    input: Parameters<ApprovalRepository["markDismissed"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:markDismissed");
    this.timeline.push("repo:markDismissed");
    const current = this.contexts.get(input.patchId);
    if (current === undefined) return { status: "not_found" };
    const updated: ApprovalPatchContext = {
      ...current,
      status: "dismissed",
      failureStatus: "dismissed",
      approvalStatus: "dismissed",
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }

  readonly rejectedInputs: unknown[] = [];

  async markRejected(
    input: Parameters<ApprovalRepository["markRejected"]>[0],
  ): Promise<
    | { status: "ok"; context: ApprovalPatchContext }
    | { status: "not_found" }
    | { status: "invalid_status"; currentStatus: string }
  > {
    this.events.push("repo:markRejected");
    this.timeline.push("repo:markRejected");
    this.rejectedInputs.push(input);
    const current = this.contexts.get(input.patchId);
    if (current === undefined) return { status: "not_found" };
    if (current.status === "rejected") {
      return { status: "ok", context: { ...current } };
    }
    const updated: ApprovalPatchContext = {
      ...current,
      status: "rejected",
      failureStatus: "rejected",
      approvalStatus: "rejected",
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }
}

export class MemoryArtifacts implements ApprovalArtifactWriter, ApprovalArtifactReader {
  readonly files = new Map<string, { tenantId: string; id: string; data: string }>();
  readonly events: string[] = [];
  timeline: string[] = [];

  store(input: ApprovalArtifactInput): unknown {
    this.events.push(`artifact:store:${input.id}`);
    this.timeline.push(`artifact:store:${input.id}`);
    this.files.set(`tenant/${input.tenantId}/${input.id}`, {
      tenantId: input.tenantId,
      id: input.id,
      data: input.data,
    });
    return { key: `tenant/${input.tenantId}/${input.id}` };
  }

  read(key: string): unknown {
    const found = this.files.get(key);
    if (found === undefined) return null;
    return JSON.parse(found.data) as unknown;
  }
}

export class FakePublishClient implements PublishClient {
  readonly calls: string[] = [];
  readonly requests: Array<{ method: string; args: unknown[] }> = [];
  timeline: string[] = [];
  updateResponse: unknown = { id: WORKFLOW_ID, versionId: "v2" };
  publishResponse: unknown = { id: WORKFLOW_ID, versionId: "v2" };
  publicationStatus: unknown = { status: "published", versionId: "v2" };
  publicationStatusSequence: unknown[] = [];
  publicationStatusErrors: unknown[] = [];
  publishError: unknown = null;
  publishGate: Promise<void> | null = null;
  versionWorkflow: unknown = null;
  liveWorkflow: unknown = {
    id: WORKFLOW_ID,
    name: "Orders",
    versionId: "v1",
    nodes: [{ name: "Set", parameters: { value: "old" } }],
    connections: {},
    settings: {},
  };

  async getWorkflow(workflowId: string | number): Promise<unknown> {
    this.calls.push("getWorkflow");
    this.timeline.push("client:getWorkflow");
    this.requests.push({ method: "getWorkflow", args: [workflowId] });
    return this.liveWorkflow;
  }

  async updateWorkflow(
    workflowId: string | number,
    workflow: Record<string, unknown>,
    options?: { idempotencyKey?: string; publishIfActive?: boolean },
  ): Promise<unknown> {
    this.calls.push("updateWorkflow");
    this.timeline.push("client:updateWorkflow");
    this.requests.push({ method: "updateWorkflow", args: [workflowId, workflow, options] });
    return this.updateResponse;
  }

  async publishWorkflow(
    workflowId: string | number,
    input: unknown,
    options?: { idempotencyKey?: string },
  ): Promise<unknown> {
    this.calls.push("publishWorkflow");
    this.timeline.push("client:publishWorkflow");
    this.requests.push({ method: "publishWorkflow", args: [workflowId, input, options] });
    if (this.publishGate !== null) await this.publishGate;
    if (this.publishError !== null) throw this.publishError;
    return this.publishResponse;
  }

  async getPublicationStatus(workflowId: string | number): Promise<unknown> {
    this.calls.push("getPublicationStatus");
    this.timeline.push("client:getPublicationStatus");
    this.requests.push({ method: "getPublicationStatus", args: [workflowId] });
    const error = this.publicationStatusErrors.shift();
    if (error !== undefined) throw error;
    if (this.publicationStatusSequence.length > 0) {
      return this.publicationStatusSequence.shift();
    }
    return this.publicationStatus;
  }

  async getWorkflowVersion(
    workflowId: string | number,
    versionId: string | number,
  ): Promise<unknown> {
    this.calls.push("getWorkflowVersion");
    this.timeline.push("client:getWorkflowVersion");
    this.requests.push({
      method: "getWorkflowVersion",
      args: [workflowId, versionId],
    });
    return this.versionWorkflow;
  }
}

export class FakeVerifyEnqueuer {
  readonly jobs: ApprovalVerifyJob[] = [];
  fail = false;

  async enqueue(job: ApprovalVerifyJob): Promise<unknown> {
    if (this.fail) throw new Error("queue down");
    this.jobs.push(job);
    return job.patchId;
  }
}
