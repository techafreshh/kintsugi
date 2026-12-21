import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createApprovalService,
  snapshotArtifactKey,
} from "../../src/approvals/index.js";
import { resolveDatabaseUrl } from "../../src/config.js";
import { createApprovalRepository } from "../../src/db/approval-repository.js";
import { createInstanceRepository } from "../../src/db/instance-repository.js";
import { tenantScope } from "../../src/db/tenant.js";
import { N8nClient } from "../../src/n8n/index.js";
import { createInstanceClientResolver } from "../../src/n8n/index.js";
import { runApprovePublish } from "../../src/publish/index.js";
import { isDatabaseReachable } from "./support/database.js";
import {
  RELIABILITY_API_KEY,
  startReliabilityStack,
  type ReliabilityStack,
} from "./support/stack.js";

/**
 * Idempotent publish reliability contract (issue #115): concurrent approve
 * requests and sequential same-key publish retries hit the fake n8n publish
 * endpoint with the same approval idempotency key and produce exactly one
 * effective publish plus one publish audit.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);
const liveDatabaseAvailable = await isDatabaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

interface SeedIds {
  failureId: string;
  patchId: string;
  replayId: string;
}

describeLive("idempotent publish against live Postgres and fake n8n", () => {
  let stack: ReliabilityStack | undefined;

  beforeAll(async () => {
    stack = await startReliabilityStack({
      prefix: "publish",
      baseDatabaseUrl,
      publishDelayMs: 300,
    });
  }, 60_000);

  afterAll(async () => {
    if (stack !== undefined) await stack.cleanup();
  }, 30_000);

  async function seedApprovalCandidate(label: string): Promise<SeedIds> {
    const s = stack!;
    const failureId = randomUUID();
    const patchId = randomUUID();
    const replayId = randomUUID();
    const workflowId = s.fakeN8n.workflowId;
    await tenantScope(s.appPool, s.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, instance_id, workflow_id, execution_id, status,
           payload, error_message
         ) VALUES (
           $1, $2, $3, $4, $5, 'patched', $6::jsonb, $7
         )`,
        [
          failureId,
          s.tenantId,
          s.instanceId,
          workflowId,
          `exec-${label}-${s.suffix}`,
          JSON.stringify({ workflow: { id: workflowId } }),
          "seed publish failure",
        ],
      );
      await client.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, status, risk_level, patch
         ) VALUES ($1, $2, $3, 'patch_ready', 'low', $4::jsonb)`,
        [
          patchId,
          s.tenantId,
          failureId,
          JSON.stringify({
            ops: [
              {
                op: "set_retry",
                nodeId: "HTTP Request",
                retries: 2,
                retryOnFail: true,
              },
            ],
          }),
        ],
      );
      await client.query(
        `INSERT INTO replays (
           id, tenant_id, failure_id, patch_id, status, outcome, runner_type
         ) VALUES ($1, $2, $3, $4, 'passed', 'passed', 'runner')`,
        [replayId, s.tenantId, failureId, patchId],
      );
    });
    return { failureId, patchId, replayId };
  }

  it("coalesces concurrent same-approval approve requests into one effective publish", async () => {
    const s = stack!;
    const repository = createApprovalRepository(s.appPool);
    const service = createApprovalService({
      repository,
      artifacts: {
        store: (input) => s.artifacts.store(input),
      },
      artifactReader: {
        read: (key) => s.artifacts.read(key),
      },
      resolveClient: createInstanceClientResolver({
        repository: createInstanceRepository(s.appPool),
        encryption: s.encryption,
        clientOptions: { maxRetries: 0, timeoutMs: 5_000 },
      }),
      pollIntervalMs: 5,
      pollTimeoutMs: 500,
      maxPolls: 20,
    });

    // Repeat the race to pin the snapshot capture against the publish PUT.
    for (let run = 0; run < 3; run += 1) {
      const seed = await seedApprovalCandidate(`concurrent-${run}`);
      const before = s.fakeN8n.snapshot();
      const expectedSnapshotVersion = before.currentVersionId;
      const outcomes = await Promise.all([
        service.approve({
          tenantId: s.tenantId,
          patchId: seed.patchId,
          actor: "owner-1",
        }),
        service.approve({
          tenantId: s.tenantId,
          patchId: seed.patchId,
          actor: "owner-1",
        }),
      ]);
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        "published",
        "published",
      ]);
      const publishedOutcome = outcomes.find(
        (outcome) => outcome.status === "published",
      );
      expect(publishedOutcome).toBeDefined();
      if (publishedOutcome?.status !== "published") return;

      const after = s.fakeN8n.snapshot();
      expect(after.effectivePublishes - before.effectivePublishes).toBe(1);
      expect(after.workflowUpdates - before.workflowUpdates).toBe(1);
      const published = after.requests.slice(before.requests.length);
      const publishCalls = published.filter(
        (request) =>
          request.method === "POST" && request.path.endsWith("/publish"),
      );
      expect(publishCalls).toHaveLength(1);
      expect(publishCalls[0]?.idempotencyKey).toBe(
        `approve-${seed.patchId}:publish`,
      );
      const updateCalls = published.filter(
        (request) => request.method === "PUT",
      );
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0]?.idempotencyKey).toBe(
        `approve-${seed.patchId}:update`,
      );

      const state = await tenantScope(s.appPool, s.tenantId).run(
        async (client) => {
          const patch = await client.query(
            `SELECT status, published_version_id, snapshot_version_id
             FROM patches
             WHERE id = $1`,
            [seed.patchId],
          );
          const failure = await client.query(
            `SELECT status FROM failures WHERE id = $1`,
            [seed.failureId],
          );
          const approval = await client.query(
            `SELECT status FROM approvals WHERE patch_id = $1`,
            [seed.patchId],
          );
          const audits = await client.query(
            `SELECT action, payload FROM audit_events
             WHERE payload->>'patch_id' = $1
             ORDER BY created_at ASC, id ASC`,
            [seed.patchId],
          );
          return {
            patch: patch.rows[0],
            failure: failure.rows[0],
            approval: approval.rows[0],
            audits: audits.rows,
          };
        },
      );
      expect(state.patch).toMatchObject({
        status: "published",
        snapshot_version_id: expectedSnapshotVersion,
        published_version_id: publishedOutcome.publish.publishedVersionId,
      });
      expect(state.failure).toMatchObject({ status: "published" });
      expect(state.approval).toMatchObject({ status: "published" });
      const approveAudits = state.audits.filter(
        (row) => String(row.action) === "approve",
      );
      expect(approveAudits).toHaveLength(1);
      const publishAudits = state.audits.filter(
        (row) => String(row.action) === "publish",
      );
      expect(publishAudits).toHaveLength(1);
      expect(publishAudits[0]?.payload).toMatchObject({
        patch_id: seed.patchId,
        to: "published",
        stage: "approval",
        publication_status: "published",
      });

      const snapshotIds = s.artifacts
        .list(s.tenantId)
        .map((item) => item.id)
        .filter((id) => id === `snapshot-${seed.patchId}`);
      expect(snapshotIds).toHaveLength(1);
      const snapshotRaw = s.artifacts.read(
        snapshotArtifactKey(s.tenantId, seed.patchId),
      );
      expect(snapshotRaw).not.toBeNull();
      const snapshotDocument = JSON.parse(
        snapshotRaw?.toString("utf8") ?? "{}",
      ) as Record<string, unknown>;
      expect(snapshotDocument.version_id).toBe(expectedSnapshotVersion);
    }
  }, 60_000);

  it("reuses the fake n8n idempotency cache for sequential same-key publish retries", async () => {
    const s = stack!;
    const client = new N8nClient({
      baseUrl: s.fakeN8n.url,
      apiKey: RELIABILITY_API_KEY,
      maxRetries: 0,
      timeoutMs: 5_000,
    });
    const workflowId = s.fakeN8n.workflowId;
    const liveWorkflow = await client.getWorkflow(workflowId);
    const patchedWorkflow: Record<string, unknown> = {
      ...liveWorkflow,
      name: "Reliability Orders Patched",
    };
    const idempotencyKey = `approve-sequential-${s.suffix}`;
    const before = s.fakeN8n.snapshot();
    const input = {
      client,
      workflowId,
      patchedWorkflow,
      liveWorkflow,
      idempotencyKey,
      pollIntervalMs: 2,
      pollTimeoutMs: 100,
      maxPolls: 5,
    };

    const first = await runApprovePublish(input);
    const second = await runApprovePublish(input);
    expect(first.status).toBe("published");
    expect(second.status).toBe("published");
    if (first.status !== "published" || second.status !== "published") return;
    expect(second.publishedVersionId).toBe(first.publishedVersionId);

    const after = s.fakeN8n.snapshot();
    expect(after.effectivePublishes - before.effectivePublishes).toBe(1);
    expect(after.workflowUpdates - before.workflowUpdates).toBe(1);
    expect(after.publishCacheHits - before.publishCacheHits).toBeGreaterThanOrEqual(
      1,
    );
    const calls = after.requests.slice(before.requests.length);
    const publishCalls = calls.filter(
      (request) =>
        request.method === "POST" && request.path.endsWith("/publish"),
    );
    expect(publishCalls).toHaveLength(2);
    for (const call of publishCalls) {
      expect(call.idempotencyKey).toBe(`${idempotencyKey}:publish`);
    }
  }, 60_000);
});
