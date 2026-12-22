import { describe, expect, it } from "vitest";
import {
  snapshotArtifactId,
  snapshotArtifactKey,
} from "../apps/server/src/approvals/index.js";
import {
  FakePublishClient,
  MemoryArtifacts,
} from "./support/approval-doubles.js";
import {
  APPROVAL_ID,
  NOW,
  PATCH_ID,
  TENANT,
  WORKFLOW_ID,
} from "./support/approval-fixtures.js";
import { harness } from "./support/approval-harness.js";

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
