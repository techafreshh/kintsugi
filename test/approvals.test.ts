import { describe, expect, it } from "vitest";
import {
  snapshotArtifactId,
  snapshotArtifactKey,
} from "../apps/server/src/approvals/index.js";
import {
  DEFAULT_PUBLISH_POLL_INTERVAL_MS,
  DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
  loadPublishPollSettings,
  type PublishConflictOutcome,
} from "../apps/server/src/publish/index.js";
import {
  FakePublishClient,
  MemoryArtifacts,
} from "./support/approval-doubles.js";
import {
  APPROVAL_ID,
  FAILURE_ID,
  NOW,
  PATCH_ID,
  TENANT,
  WORKFLOW_ID,
} from "./support/approval-fixtures.js";
import { harness } from "./support/approval-harness.js";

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
          tenantId: TENANT,
          failureId: FAILURE_ID,
          patchId: PATCH_ID,
          status: "failed",
          runnerType: "runner",
          assertions: [],
          outcome: "failed",
          mockedCalls: 0,
          violations: 0,
          logsObjectKey: null,
          durationMs: 0,
          startedAt: null,
          completedAt: null,
          result: {},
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
