import { describe, expect, it } from "vitest";
import {
  createApprovalService,
  snapshotArtifactId,
  snapshotArtifactKey,
  type ApprovalArtifactInput,
  type ApprovalArtifactReader,
  type ApprovalArtifactWriter,
  type ApprovalPatchContext,
  type ApprovalRepository,
  type ApprovalVerifyJob,
} from "../apps/server/src/approvals/index.js";
import {
  DEFAULT_PUBLISH_POLL_INTERVAL_MS,
  DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
  loadPublishPollSettings,
  type PublishClient,
  type PublishConflictOutcome,
} from "../apps/server/src/publish/index.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const APPROVAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const WORKFLOW_ID = "wf-42";
const NOW = "2026-03-05T10:00:00.000Z";

function context(overrides: Partial<ApprovalPatchContext> = {}): ApprovalPatchContext {
  return {
    id: PATCH_ID,
    tenantId: TENANT,
    failureId: FAILURE_ID,
    instanceId: INSTANCE_ID,
    workflowId: WORKFLOW_ID,
    status: "patch_ready",
    failureStatus: "patched",
    patch: {
      patched_workflow: {
        name: "Orders",
        nodes: [
          {
            name: "Set",
            parameters: { value: "fixed" },
            credentials: { http: { apiKey: "secret" } },
          },
        ],
        connections: {},
      },
    },
    riskLevel: "low",
    failurePayload: { node: "Set" },
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    approvalId: null,
    approvalStatus: null,
    decidedBy: null,
    decidedAt: null,
    latestReplay: {
      id: "replay-1",
      status: "passed",
      outcome: "passed",
      createdAt: NOW,
    },
    snapshotArtifactKey: null,
    snapshotVersionId: null,
    publishedVersionId: null,
    publishedAt: null,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

class RecordingRepository implements ApprovalRepository {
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

class MemoryArtifacts implements ApprovalArtifactWriter, ApprovalArtifactReader {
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

class FakePublishClient implements PublishClient {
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

class FakeVerifyEnqueuer {
  readonly jobs: ApprovalVerifyJob[] = [];
  fail = false;

  async enqueue(job: ApprovalVerifyJob): Promise<unknown> {
    if (this.fail) throw new Error("queue down");
    this.jobs.push(job);
    return job.patchId;
  }
}

function harness(options: {
  context?: Partial<ApprovalPatchContext>;
  client?: FakePublishClient;
  artifacts?: MemoryArtifacts;
  repository?: RecordingRepository;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
} = {}) {
  const repository = options.repository ?? new RecordingRepository();
  repository.add(context(options.context));
  const client = options.client ?? new FakePublishClient();
  const artifacts = options.artifacts ?? new MemoryArtifacts();
  const timeline: string[] = [];
  repository.timeline = timeline;
  client.timeline = timeline;
  artifacts.timeline = timeline;
  const verify = new FakeVerifyEnqueuer();
  const service = createApprovalService({
    repository,
    artifacts,
    artifactReader: artifacts,
    resolveClient: () => client,
    enqueueVerify: verify,
    now: () => NOW,
    sleep: options.sleep ?? (async () => undefined),
    ...(options.pollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: options.pollIntervalMs }),
    ...(options.pollTimeoutMs === undefined
      ? {}
      : { pollTimeoutMs: options.pollTimeoutMs }),
    ...(options.maxPolls === undefined ? {} : { maxPolls: options.maxPolls }),
  });
  return { service, repository, client, artifacts, verify, timeline };
}

describe("approval service approve sequence", () => {
  it("stores the redacted snapshot and audit before any n8n write, then marks published", async () => {
    const { service, repository, client, artifacts, verify, timeline } = harness();
    const outcome = await service.approve({
      tenantId: TENANT,
      patchId: PATCH_ID,
      actor: "owner-1",
    });
    expect(outcome.status).toBe("published");
    if (outcome.status !== "published") return;
    expect(outcome.snapshotArtifactId).toBe(snapshotArtifactId(PATCH_ID));
    expect(outcome.snapshotArtifactKey).toBe(
      snapshotArtifactKey(TENANT, PATCH_ID),
    );
    expect(outcome.snapshotVersionId).toBe("v1");
    expect(outcome.publish.publishedVersionId).toBe("v2");
    expect(outcome.context.status).toBe("published");
    expect(outcome.context.failureStatus).toBe("published");

    // One shared timeline proves snapshot artifact + audit precede every n8n
    // write, not just that each side recorded events internally.
    const artifactIndex = timeline.indexOf(
      `artifact:store:${snapshotArtifactId(PATCH_ID)}`,
    );
    const snapshotIndex = timeline.indexOf("repo:recordSnapshot");
    const updateWriteIndex = timeline.indexOf("client:updateWorkflow");
    const publishWriteIndex = timeline.indexOf("client:publishWorkflow");
    const markIndex = timeline.indexOf("repo:markPublished");
    expect(artifactIndex).toBeGreaterThanOrEqual(0);
    expect(snapshotIndex).toBeGreaterThan(artifactIndex);
    expect(updateWriteIndex).toBeGreaterThan(snapshotIndex);
    expect(publishWriteIndex).toBeGreaterThan(updateWriteIndex);
    expect(markIndex).toBeGreaterThan(publishWriteIndex);
    expect(client.calls[0]).toBe("getWorkflow");
    expect(client.calls.indexOf("updateWorkflow")).toBeGreaterThan(0);

    const stored = artifacts.files.get(
      snapshotArtifactKey(TENANT, PATCH_ID),
    );
    expect(stored).toBeDefined();
    const doc = JSON.parse(stored!.data) as Record<string, unknown>;
    expect(doc.version_id).toBe("v1");
    expect(JSON.stringify(doc)).not.toContain("secret");
    expect(JSON.stringify(doc)).not.toContain('"credentials"');

    const update = client.requests.find((r) => r.method === "updateWorkflow");
    expect((update?.args[2] as Record<string, unknown>).publishIfActive).toBe(false);
    const publish = client.requests.find((r) => r.method === "publishWorkflow");
    expect((publish?.args[1] as Record<string, unknown>).versionId).toBe("v2");
    expect(verify.jobs).toHaveLength(1);
    expect(verify.jobs[0]).toMatchObject({
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedVersionId: "v2",
      publishedAt: NOW,
    });
  });

  it("PUTs the patched live workflow with credentials intact", async () => {
    const client = new FakePublishClient();
    client.liveWorkflow = {
      id: WORKFLOW_ID,
      name: "Orders",
      versionId: "v1",
      nodes: [
        {
          id: "n1",
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: { url: "https://old.example.com" },
          credentials: {
            httpHeaderAuth: { id: "cred-1", name: "API Key" },
          },
        },
      ],
      connections: {},
      settings: {},
    };
    const { service, artifacts } = harness({
      client,
      context: {
        patch: {
          ops: [
            {
              op: "set_parameter",
              path: "nodes.HTTP.parameters.url",
              value: "https://new.example.com",
            },
          ],
          // Stored planning output was redacted, so it has no credentials.
          patched_workflow: {
            name: "Orders",
            nodes: [
              {
                id: "n1",
                name: "HTTP",
                type: "n8n-nodes-base.httpRequest",
                parameters: { url: "https://new.example.com" },
              },
            ],
            connections: {},
          },
        },
      },
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("published");
    const update = client.requests.find((r) => r.method === "updateWorkflow");
    const body = update?.args[1] as { nodes: Array<Record<string, unknown>> };
    expect(body.nodes[0]?.parameters).toEqual({ url: "https://new.example.com" });
    expect(body.nodes[0]?.credentials).toEqual({
      httpHeaderAuth: { id: "cred-1", name: "API Key" },
    });
    const stored = artifacts.files.get(snapshotArtifactKey(TENANT, PATCH_ID));
    expect(JSON.stringify(JSON.parse(stored!.data))).not.toContain("cred-1");
  });

  it("merges live credentials into a redacted stored patch when ops cannot replay", async () => {
    const client = new FakePublishClient();
    client.liveWorkflow = {
      id: WORKFLOW_ID,
      name: "Orders",
      versionId: "v1",
      nodes: [
        {
          id: "n1",
          name: "Set",
          parameters: { value: "old" },
          credentials: { http: { id: "cred-2", name: "HTTP Auth" } },
        },
      ],
      connections: {},
      settings: {},
    };
    const { service } = harness({
      client,
      context: {
        patch: {
          // Unsatisfiable op forces the redacted stored workflow path.
          ops: [
            {
              op: "set_parameter",
              path: "nodes.Set.parameters.missing",
              value: "x",
            },
          ],
          patched_workflow: {
            name: "Orders",
            nodes: [
              { id: "n1", name: "Set", parameters: { value: "fixed" } },
            ],
            connections: {},
          },
        },
      },
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("published");
    const update = client.requests.find((r) => r.method === "updateWorkflow");
    const body = update?.args[1] as { nodes: Array<Record<string, unknown>> };
    expect(body.nodes[0]?.parameters).toEqual({ value: "fixed" });
    expect(body.nodes[0]?.credentials).toEqual({
      http: { id: "cred-2", name: "HTTP Auth" },
    });
  });

  it("rejects approval when the linked failure is dismissed, rejected, or rolled back", async () => {
    for (const failureStatus of ["dismissed", "rejected", "rolled_back"]) {
      const blocked = harness({ context: { failureStatus } });
      const outcome = await blocked.service.approve({
        tenantId: TENANT,
        patchId: PATCH_ID,
      });
      expect(outcome).toMatchObject({ status: "conflict", code: "invalid_status" });
      if (outcome.status === "conflict") {
        expect(outcome.message).toContain(failureStatus);
      }
      expect(blocked.client.calls).toHaveLength(0);
      expect(blocked.artifacts.events).toHaveLength(0);
    }
  });

  it("returns a conflict with the n8n message and reason on 409 and never marks published", async () => {
    const client = new FakePublishClient();
    client.publishError = Object.assign(new Error("n8n request failed"), {
      status: 409,
      detail: "workflow review pending",
      reason: "review_pending",
    });
    const { service, repository, artifacts } = harness({ client });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("conflict");
    if (outcome.status !== "conflict") return;
    expect(outcome.code).toBe("publish_conflict");
    expect(outcome.message).toContain("workflow review pending");
    expect(outcome.message).toContain("review_pending");
    expect(outcome.reason).toBe("review_pending");
    expect(repository.events).not.toContain("repo:markPublished");
    expect(repository.conflicts).toHaveLength(1);
    expect(repository.contexts.get(PATCH_ID)?.status).toBe("patch_ready");
    expect(artifacts.files.size).toBe(1);
  });

  it("maps publication-status failed to a 409-class conflict without publishing", async () => {
    const client = new FakePublishClient();
    client.publicationStatus = {
      status: "failed",
      errorMessage: "trigger activation failed",
    };
    const { service, repository } = harness({ client });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("conflict");
    if (outcome.status !== "conflict") return;
    expect(outcome.message).toContain("trigger activation failed");
    expect(repository.events).not.toContain("repo:markPublished");
  });

  it("rejects failed replays and ineligible statuses before touching n8n", async () => {
    const failedReplay = harness({
      context: {
        latestReplay: {
          id: "r",
          status: "failed",
          outcome: "failed",
          createdAt: NOW,
        },
      },
    });
    const replayOutcome = await failedReplay.service.approve({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(replayOutcome).toMatchObject({
      status: "conflict",
      code: "replay_not_passed",
    });
    expect(failedReplay.client.calls).toHaveLength(0);
    expect(failedReplay.artifacts.events).toHaveLength(0);

    const published = harness({ context: { status: "published" } });
    const statusOutcome = await published.service.approve({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(statusOutcome).toMatchObject({
      status: "conflict",
      code: "invalid_status",
    });
  });

  it("rejects approval when no replay exists without touching n8n or artifacts", async () => {
    const { service, client, artifacts } = harness({
      context: { latestReplay: null },
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome).toMatchObject({
      status: "conflict",
      code: "replay_not_passed",
    });
    expect(client.calls).toHaveLength(0);
    expect(artifacts.events).toHaveLength(0);
  });

  it("waits through in_progress publication status before marking published", async () => {
    const client = new FakePublishClient();
    client.publicationStatusSequence = [
      { status: "in_progress" },
      { status: "in_progress" },
      { status: "published", versionId: "v2" },
    ];
    const sleeps: number[] = [];
    const { service, repository, timeline } = harness({
      client,
      maxPolls: 3,
      pollIntervalMs: 5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("published");
    if (outcome.status !== "published") return;
    expect(outcome.publish.publicationStatus).toBe("published");
    expect(outcome.publish.publishedVersionId).toBe("v2");
    expect(repository.events).toContain("repo:markPublished");
    expect(
      timeline.filter((event) => event === "client:getPublicationStatus"),
    ).toHaveLength(3);
    expect(sleeps).toEqual([5, 5]);
  });

  it("persists published with in_progress publication status when polling budget expires", async () => {
    const client = new FakePublishClient();
    client.publicationStatus = { status: "in_progress" };
    let sleeps = 0;
    const { service, repository } = harness({
      client,
      pollIntervalMs: 10,
      pollTimeoutMs: 25,
      sleep: async () => {
        sleeps += 1;
      },
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("published");
    if (outcome.status !== "published") return;
    expect(outcome.publish.publicationStatus).toBe("in_progress");
    expect(outcome.context.status).toBe("published");
    expect(repository.events).toContain("repo:markPublished");
    expect(
      client.calls.filter((call) => call === "getPublicationStatus"),
    ).toHaveLength(3);
    expect(sleeps).toBe(2);
  });

  it("degrades unreadable publication status to unknown and still marks published", async () => {
    const client = new FakePublishClient();
    client.publicationStatusErrors = [
      Object.assign(new Error("n8n status 500"), { status: 500 }),
      Object.assign(new Error("n8n status 502"), { status: 502 }),
      Object.assign(new Error("n8n status 503"), { status: 503 }),
    ];
    const { service, repository } = harness({
      client,
      maxPolls: 3,
      pollIntervalMs: 1,
    });
    const outcome = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("published");
    if (outcome.status !== "published") return;
    expect(outcome.publish.publicationStatus).toBe("unknown");
    expect(repository.events).toContain("repo:markPublished");
  });

  it("preserves the original snapshot across an approve retry after a publish conflict", async () => {
    const client = new FakePublishClient();
    client.publishError = Object.assign(new Error("n8n conflict"), {
      status: 409,
      detail: "workflow review pending",
      reason: "review_pending",
    });
    const { service, repository, artifacts } = harness({ client });
    const first = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(first.status).toBe("conflict");
    expect(artifacts.events).toHaveLength(1);
    expect(repository.snapshots).toHaveLength(1);
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    const storedBefore = JSON.parse(artifacts.files.get(snapshotKey)!.data) as Record<string, unknown>;
    expect(storedBefore.version_id).toBe("v1");

    // The retry sees the already-patched n8n draft; it must not overwrite the
    // original pre-approval snapshot or snapshot version.
    client.liveWorkflow = {
      id: WORKFLOW_ID,
      name: "Orders",
      versionId: "v2",
      nodes: [{ id: "n1", name: "Set", parameters: { value: "fixed" } }],
      connections: {},
      settings: {},
    };
    client.publishError = null;
    client.publishResponse = { id: WORKFLOW_ID, versionId: "v3" };
    client.publicationStatus = { status: "published", versionId: "v3" };
    const retry = await service.approve({ tenantId: TENANT, patchId: PATCH_ID });
    expect(retry.status).toBe("published");
    if (retry.status !== "published") return;
    expect(retry.snapshotVersionId).toBe("v1");
    expect(retry.snapshotArtifactKey).toBe(snapshotKey);
    expect(artifacts.events).toHaveLength(1);
    const storedAfter = JSON.parse(artifacts.files.get(snapshotKey)!.data) as Record<string, unknown>;
    expect(storedAfter.version_id).toBe("v1");
    expect(repository.snapshots).toHaveLength(2);
    expect(repository.snapshots[1]).toMatchObject({ snapshotVersionId: "v1" });
  });

  it("accepts an approval id as the patch identifier", async () => {
    const { service, repository } = harness({
      context: { approvalId: APPROVAL_ID, approvalStatus: "pending" },
    });
    const outcome = await service.approve({
      tenantId: TENANT,
      patchId: APPROVAL_ID,
    });
    expect(outcome.status).toBe("published");
    expect(repository.snapshots).toHaveLength(1);
  });
});

describe("approval rollback, send-back, and dismiss", () => {
  it("republishes the snapshot version and marks rolled_back", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1",
        workflow: {
          name: "Orders",
          nodes: [{ name: "Set", parameters: { value: "old" } }],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.publishResponse = { id: WORKFLOW_ID, versionId: "v1" };
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1",
        publishedVersionId: "v2",
        publishedAt: NOW,
        verifiedAt: NOW,
        verifiedExecutionId: "exec-new",
        mttrMs: 3_720_000,
      },
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
      actor: "owner-1",
    });
    expect(outcome.status).toBe("rolled_back");
    if (outcome.status !== "rolled_back") return;
    expect(outcome.publish.restoredVersionId).toBe("v1");
    expect(outcome.context.status).toBe("rolled_back");
    expect(outcome.context.failureStatus).toBe("rolled_back");
    expect(outcome.context.verifiedAt).toBeNull();
    expect(outcome.context.mttrMs).toBeNull();
    expect(repository.events).toContain("repo:markRolledBack");
    const publish = client.requests.find((r) => r.method === "publishWorkflow");
    expect((publish?.args[1] as Record<string, unknown>).versionId).toBe("v1");
    // Publishing the stored snapshot version directly avoids PUTting the
    // redacted snapshot nodes (which would drop credentials).
    expect(
      client.requests.find((r) => r.method === "updateWorkflow"),
    ).toBeUndefined();
  });

  it("persists rolled_back with in_progress publication status when polling budget expires", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1",
        workflow: {
          name: "Orders",
          nodes: [{ name: "Set", parameters: { value: "old" } }],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.publishResponse = { id: WORKFLOW_ID, versionId: "v1" };
    client.publicationStatus = { status: "in_progress" };
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1",
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
      pollIntervalMs: 10,
      pollTimeoutMs: 20,
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(outcome.status).toBe("rolled_back");
    if (outcome.status !== "rolled_back") return;
    expect(outcome.publish.publicationStatus).toBe("in_progress");
    expect(outcome.context.status).toBe("rolled_back");
    expect(repository.events).toContain("repo:markRolledBack");
  });

  it("rejects a repeated rollback without touching n8n again", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1",
        workflow: {
          name: "Orders",
          nodes: [{ name: "Set", parameters: { value: "old" } }],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.publishResponse = { id: WORKFLOW_ID, versionId: "v1" };
    const { service, repository, timeline } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1",
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
    });
    const first = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
      actor: "owner-1",
    });
    expect(first.status).toBe("rolled_back");
    if (first.status !== "rolled_back") return;
    expect(first.context.status).toBe("rolled_back");
    expect(first.context.rolledBackAt).toBe(first.publish.rolledBackAt);
    expect(repository.contexts.get(PATCH_ID)?.status).toBe("rolled_back");
    expect(repository.contexts.get(PATCH_ID)?.rolledBackAt).toBe(
      first.publish.rolledBackAt,
    );
    const clientCallsAfterFirst = client.calls.length;
    const timelineAfterFirst = timeline.length;
    const eventsAfterFirst = [...repository.events];

    const second = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
      actor: "owner-1",
    });
    expect(second).toMatchObject({ status: "conflict", code: "invalid_status" });
    if (second.status !== "conflict") return;
    expect(second.context?.status).toBe("rolled_back");
    expect(second.context?.rolledBackAt).toBe(first.publish.rolledBackAt);
    expect(client.calls).toHaveLength(clientCallsAfterFirst);
    expect(timeline).toHaveLength(timelineAfterFirst);
    expect(repository.events).toEqual(eventsAfterFirst);
    expect(repository.contexts.get(PATCH_ID)?.rolledBackAt).toBe(
      first.publish.rolledBackAt,
    );
  });

  it("coalesces concurrent duplicate rollbacks into one publish and transition", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1",
        workflow: {
          name: "Orders",
          nodes: [{ name: "Set", parameters: { value: "old" } }],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.publishResponse = { id: WORKFLOW_ID, versionId: "v1" };
    let releasePublish!: () => void;
    client.publishGate = new Promise<void>((resolve) => {
      releasePublish = resolve;
    });
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1",
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
    });
    const input = { tenantId: TENANT, patchId: PATCH_ID, actor: "owner-1" };
    const first = service.rollback(input);
    for (
      let tick = 0;
      tick < 100 && !client.calls.includes("publishWorkflow");
      tick += 1
    ) {
      await Promise.resolve();
    }
    expect(client.calls).toContain("publishWorkflow");
    const second = service.rollback(input);
    releasePublish();
    const [firstOutcome, secondOutcome] = await Promise.all([first, second]);
    expect(firstOutcome.status).toBe("rolled_back");
    expect(secondOutcome.status).toBe("rolled_back");
    if (
      firstOutcome.status !== "rolled_back" ||
      secondOutcome.status !== "rolled_back"
    ) {
      return;
    }
    expect(secondOutcome.context.rolledBackAt).toBe(
      firstOutcome.context.rolledBackAt,
    );
    expect(secondOutcome.publish.rolledBackAt).toBe(
      firstOutcome.publish.rolledBackAt,
    );
    expect(
      client.calls.filter((call) => call === "publishWorkflow"),
    ).toHaveLength(1);
    expect(
      repository.events.filter((event) => event === "repo:markRolledBack"),
    ).toHaveLength(1);
  });

  it("fetches the unredacted snapshot version body before falling back to PUT", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1-gone",
        workflow: {
          name: "Orders",
          nodes: [
            {
              id: "n1",
              name: "Set",
              parameters: { value: "old", token: "[REDACTED]" },
            },
          ],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.liveWorkflow = {
      id: WORKFLOW_ID,
      name: "Orders",
      versionId: "v2",
      nodes: [
        {
          id: "n1",
          name: "Set",
          parameters: { value: "old" },
          credentials: { http: { id: "cred-9", name: "Orders API" } },
        },
      ],
      connections: {},
      settings: {},
    };
    client.versionWorkflow = {
      versionId: "v1-gone",
      workflowId: WORKFLOW_ID,
      name: "Orders",
      nodes: [
        {
          id: "n1",
          name: "Set",
          parameters: { value: "old", token: "real-secret" },
        },
      ],
      connections: {},
    };
    client.updateResponse = { id: WORKFLOW_ID, versionId: "v3-restored" };
    client.publicationStatus = { status: "published", versionId: "v3-restored" };
    let calls = 0;
    client.publishWorkflow = async (workflowId, input) => {
      calls += 1;
      client.requests.push({ method: "publishWorkflow", args: [workflowId, input] });
      if (calls === 1) {
        throw Object.assign(new Error("version not found"), {
          status: 404,
          detail: "version v1-gone not found",
        });
      }
      return { id: WORKFLOW_ID, versionId: "v3-restored" };
    };
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1-gone",
        publishedAt: NOW,
      },
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(outcome.status).toBe("rolled_back");
    if (outcome.status !== "rolled_back") return;
    // The fallback reports the actually republished version, not the missing
    // snapshot version.
    expect(outcome.publish.restoredVersionId).toBe("v3-restored");
    expect(outcome.publish.publishedVersionId).toBe("v3-restored");
    expect(repository.events).toContain("repo:markRolledBack");
    expect(calls).toBe(2);
    const fetched = client.requests.find((r) => r.method === "getWorkflowVersion");
    expect(fetched?.args).toEqual([WORKFLOW_ID, "v1-gone"]);
    const update = client.requests.find((r) => r.method === "updateWorkflow");
    expect(update).toBeDefined();
    expect((update?.args[2] as Record<string, unknown>).publishIfActive).toBe(false);
    const body = update?.args[1] as { nodes: Array<Record<string, unknown>> };
    // Unredacted version content survives; live credential bindings merge in.
    expect(body.nodes[0]?.parameters).toEqual({
      value: "old",
      token: "real-secret",
    });
    expect(body.nodes[0]?.credentials).toEqual({
      http: { id: "cred-9", name: "Orders API" },
    });
    expect(JSON.stringify(body)).not.toContain("[REDACTED]");
  });

  it("does not rewrite the workflow when snapshot publish fails for a non-version error", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1",
        workflow: {
          name: "Orders",
          nodes: [{ id: "n1", name: "Set", parameters: { value: "old" } }],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.versionWorkflow = {
      versionId: "v1",
      nodes: [{ id: "n1", name: "Set", parameters: { value: "old" } }],
      connections: {},
    };
    client.publishWorkflow = async (workflowId, input) => {
      client.requests.push({ method: "publishWorkflow", args: [workflowId, input] });
      throw Object.assign(new Error("n8n upstream exploded"), {
        status: 500,
        detail: "n8n upstream exploded",
      });
    };
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1",
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(outcome.status).toBe("upstream_error");
    if (outcome.status !== "upstream_error") return;
    expect(outcome.httpStatus).toBe(500);
    expect(outcome.message).toContain("n8n upstream exploded");
    expect(client.requests.some((r) => r.method === "getWorkflowVersion")).toBe(false);
    expect(client.requests.some((r) => r.method === "updateWorkflow")).toBe(false);
    expect(repository.events).not.toContain("repo:markRolledBack");
    expect(repository.failures).toHaveLength(1);
  });

  it("returns snapshot_version_unavailable without PUTting the redacted snapshot", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        version_id: "v1-gone",
        workflow: {
          name: "Orders",
          nodes: [
            { id: "n1", name: "Set", parameters: { token: "[REDACTED]" } },
          ],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    client.versionWorkflow = null;
    client.publishWorkflow = async (workflowId, input) => {
      client.requests.push({ method: "publishWorkflow", args: [workflowId, input] });
      throw Object.assign(new Error("version not found"), {
        status: 404,
        detail: "version v1-gone not found",
      });
    };
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: "v1-gone",
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(outcome.status).toBe("upstream_error");
    if (outcome.status !== "upstream_error") return;
    expect(outcome.httpStatus).toBe(502);
    expect(outcome.message).toContain("snapshot_version_unavailable");
    expect(client.requests.some((r) => r.method === "updateWorkflow")).toBe(false);
    expect(repository.events).not.toContain("repo:markRolledBack");
  });

  it("refuses to PUT a stored snapshot workflow when no snapshot version id exists", async () => {
    const artifacts = new MemoryArtifacts();
    const snapshotKey = snapshotArtifactKey(TENANT, PATCH_ID);
    artifacts.files.set(snapshotKey, {
      tenantId: TENANT,
      id: snapshotArtifactId(PATCH_ID),
      data: JSON.stringify({
        workflow: {
          name: "Orders",
          nodes: [
            { id: "n1", name: "Set", parameters: { token: "[REDACTED]" } },
          ],
          connections: {},
        },
      }),
    });
    const client = new FakePublishClient();
    const { service, repository } = harness({
      artifacts,
      client,
      context: {
        status: "published",
        failureStatus: "published",
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId: null,
        publishedVersionId: "v2",
        publishedAt: NOW,
      },
    });
    const outcome = await service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(outcome.status).toBe("upstream_error");
    if (outcome.status !== "upstream_error") return;
    expect(outcome.httpStatus).toBe(502);
    expect(outcome.message).toContain("snapshot_version_unavailable");
    expect(client.requests.some((r) => r.method === "updateWorkflow")).toBe(false);
    expect(repository.events).not.toContain("repo:markRolledBack");
  });

  it("rejects rollback when no snapshot is available and when not published", async () => {
    const missing = harness({
      context: { status: "published", snapshotArtifactKey: null, snapshotVersionId: null },
    });
    const missingOutcome = await missing.service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(missingOutcome).toMatchObject({
      status: "conflict",
      code: "snapshot_missing",
    });

    const pending = harness({ context: { status: "patch_ready" } });
    const pendingOutcome = await pending.service.rollback({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(pendingOutcome).toMatchObject({
      status: "conflict",
      code: "invalid_status",
    });
  });

  it("supports send-back and dismiss for pending patches and blocks terminal send-back", async () => {
    const pending = harness();
    const sent = await pending.service.sendBack({
      tenantId: TENANT,
      patchId: PATCH_ID,
      message: "needs tests",
    });
    expect(sent.status).toBe("sent_back");
    if (sent.status === "sent_back") {
      expect(sent.context.status).toBe("sent_back");
      expect(sent.context.failureStatus).toBe("diagnosed");
    }
    const dismissed = await pending.service.dismiss({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(dismissed.status).toBe("dismissed");
    if (dismissed.status === "dismissed") {
      expect(dismissed.context.status).toBe("dismissed");
      expect(dismissed.context.failureStatus).toBe("dismissed");
    }

    const terminal = harness({ context: { status: "published" } });
    const blocked = await terminal.service.sendBack({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(blocked.status).toBe("conflict");
    if (blocked.status === "conflict") {
      expect(blocked.code).toBe("invalid_status");
      expect(blocked.message).toContain("published");
    }
    for (const status of ["published", "verified", "rolled_back"]) {
      const guarded = harness({ context: { status } });
      const dismissedBlocked = await guarded.service.dismiss({
        tenantId: TENANT,
        patchId: PATCH_ID,
      });
      expect(dismissedBlocked.status).toBe("conflict");
      if (dismissedBlocked.status === "conflict") {
        expect(dismissedBlocked.code).toBe("invalid_status");
        expect(dismissedBlocked.message).toContain(status);
      }
    }
  });

  it("rejects pending patches idempotently and blocks terminal statuses", async () => {
    const pending = harness();
    const rejected = await pending.service.reject({
      tenantId: TENANT,
      patchId: PATCH_ID,
      actor: "owner-1",
      reason: "unsafe_change",
      message: "do not publish",
    });
    expect(rejected.status).toBe("rejected");
    if (rejected.status === "rejected") {
      expect(rejected.context.status).toBe("rejected");
      expect(rejected.context.failureStatus).toBe("rejected");
      expect(rejected.context.approvalStatus).toBe("rejected");
    }
    expect(pending.repository.rejectedInputs).toEqual([
      {
        tenantId: TENANT,
        patchId: PATCH_ID,
        actor: "owner-1",
        reason: "unsafe_change",
        message: "do not publish",
      },
    ]);
    expect(pending.client.calls).toHaveLength(0);
    expect(pending.repository.events).not.toContain("repo:recordSnapshot");

    const repeated = await pending.service.reject({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(repeated.status).toBe("rejected");
    if (repeated.status === "rejected") {
      expect(repeated.context.status).toBe("rejected");
    }
    expect(pending.repository.rejectedInputs).toHaveLength(2);

    for (const status of [
      "published",
      "verified",
      "rolled_back",
      "sent_back",
      "dismissed",
    ]) {
      const guarded = harness({ context: { status } });
      const blocked = await guarded.service.reject({
        tenantId: TENANT,
        patchId: PATCH_ID,
      });
      expect(blocked.status).toBe("conflict");
      if (blocked.status === "conflict") {
        expect(blocked.code).toBe("invalid_status");
        expect(blocked.message).toContain(status);
      }
      expect(guarded.repository.events).not.toContain("repo:markRejected");
      expect(guarded.client.calls).toHaveLength(0);
    }

    for (const status of [
      "patch_ready",
      "awaiting_approval",
      "approved",
      "patched",
    ]) {
      const eligible = harness({ context: { status } });
      const outcome = await eligible.service.reject({
        tenantId: TENANT,
        patchId: PATCH_ID,
      });
      expect(outcome.status, status).toBe("rejected");
    }

    const missing = harness();
    const notFound = await missing.service.reject({
      tenantId: TENANT,
      patchId: APPROVAL_ID,
    });
    expect(notFound.status).toBe("not_found");
  });
});

describe("publish poll settings", () => {
  it("uses defaults for missing, blank, and invalid env values", () => {
    const defaults = {
      pollIntervalMs: DEFAULT_PUBLISH_POLL_INTERVAL_MS,
      pollTimeoutMs: DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
    };
    expect(loadPublishPollSettings({})).toEqual(defaults);
    expect(
      loadPublishPollSettings({
        KINTSUGI_PUBLISH_POLL_INTERVAL_MS: "  ",
        KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "not-a-number",
      }),
    ).toEqual(defaults);
    expect(
      loadPublishPollSettings({
        KINTSUGI_PUBLISH_POLL_INTERVAL_MS: "0",
        KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "-5",
      }),
    ).toEqual(defaults);
  });

  it("parses positive numeric overrides", () => {
    expect(
      loadPublishPollSettings({
        KINTSUGI_PUBLISH_POLL_INTERVAL_MS: " 250 ",
        KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "4000",
      }),
    ).toEqual({ pollIntervalMs: 250, pollTimeoutMs: 4000 });
  });
});

export type { PublishConflictOutcome };
