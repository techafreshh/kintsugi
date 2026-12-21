import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArtifactStore } from "../../src/artifacts/index.js";
import { resolveDatabaseUrl } from "../../src/config.js";
import { tenantScope } from "../../src/db/tenant.js";
import { CAPTURE_QUEUE } from "../../src/queue/index.js";
import { isDatabaseReachable } from "./support/database.js";
import {
  sleep,
  startReliabilityStack,
  waitFor,
  type ReliabilityStack,
} from "./support/stack.js";
import {
  startWorkerProcess,
  type ReliabilityWorker,
} from "./support/worker-process.js";

/**
 * Duplicate-webhook reliability contract (issue #115): concurrent and
 * sequential deliveries of the same execution id claim the one failure row,
 * enqueue one capture job, and leave one artifact set with `created:false` on
 * every duplicate response.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);
const liveDatabaseAvailable = await isDatabaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

describeLive("duplicate webhook delivery against live Postgres", () => {
  let stack: ReliabilityStack | undefined;
  const workers: ReliabilityWorker[] = [];

  beforeAll(async () => {
    stack = await startReliabilityStack({
      prefix: "dup",
      baseDatabaseUrl,
    });
  }, 60_000);

  afterAll(async () => {
    for (const worker of workers) {
      await worker.stop().catch(() => undefined);
    }
    if (stack !== undefined) await stack.cleanup();
  }, 30_000);

  it("returns created:false and keeps one failure, job, and artifact set", async () => {
    const s = stack!;
    const worker = await startWorkerProcess(s.workerEnv);
    workers.push(worker);

    const executionId = `exec-dup-${s.suffix}`;
    const body = JSON.stringify({
      execution_id: executionId,
      workflow: { id: s.fakeN8n.workflowId },
      error_message: "Request failed with status code 401",
      execution: {
        id: executionId,
        error: { message: "Request failed with status code 401" },
      },
    });

    const [firstResponse, secondResponse] = await Promise.all([
      s.postHook(body),
      s.postHook(body),
    ]);
    expect([firstResponse.status, secondResponse.status]).toEqual([200, 200]);
    const first = (await firstResponse.json()) as Record<string, unknown>;
    const second = (await secondResponse.json()) as Record<string, unknown>;
    expect([first.created, second.created].filter(Boolean)).toHaveLength(1);
    expect([first.created, second.created]).toContain(false);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(first.failure_id).toBe(second.failure_id);
    const failureId = String(first.failure_id);
    const idempotencyKey = `${failureId}:capture:0`;

    await waitFor(
      async () => {
        const row = await tenantScope(s.appPool, s.tenantId).run(
          async (client) => {
            const result = await client.query(
              `SELECT capture_completed_at, timeline_object_key, timeline
               FROM failures
               WHERE id = $1`,
              [failureId],
            );
            return result.rows[0] ?? null;
          },
        );
        return row?.capture_completed_at !== null &&
          row?.capture_completed_at !== undefined
          ? row
          : null;
      },
      "capture completion for duplicate delivery",
      30_000,
    );
    await waitFor(
      async () => {
        const result = await s.adminPool.query(
          `SELECT id, state FROM pgboss.job
           WHERE name = $1 AND singleton_key = $2`,
          [CAPTURE_QUEUE, idempotencyKey],
        );
        const row = result.rows[0];
        return row?.state === "completed" ? row : null;
      },
      "capture job completion for duplicate delivery",
      30_000,
    );

    const failureCount = await tenantScope(s.appPool, s.tenantId).run(
      async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM failures
           WHERE instance_id = $1 AND execution_id = $2`,
          [s.instanceId, executionId],
        );
        return Number(result.rows[0]?.count ?? 0);
      },
    );
    expect(failureCount).toBe(1);

    const ledger = await s.adminPool.query(
      `SELECT queue_name, job_id
       FROM queue_idempotency
       WHERE idempotency_key = $1`,
      [idempotencyKey],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]?.queue_name).toBe(CAPTURE_QUEUE);
    const jobId = String(ledger.rows[0]?.job_id);
    const jobs = await s.adminPool.query(
      `SELECT id, state, singleton_key
       FROM pgboss.job
       WHERE singleton_key = $1`,
      [idempotencyKey],
    );
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]).toMatchObject({
      id: jobId,
      state: "completed",
      singleton_key: idempotencyKey,
    });

    const artifacts = new ArtifactStore({ root: s.artifactsRoot });
    const artifactIdsBefore = artifacts
      .list(s.tenantId)
      .map((item) => item.id)
      .sort();
    expect(
      artifactIdsBefore.filter((id) => id === `${failureId}-timeline`),
    ).toHaveLength(1);

    const captureAuditCount = await tenantScope(s.appPool, s.tenantId).run(
      async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM audit_events
           WHERE action = 'status_transition'
             AND payload->>'failure_id' = $1
             AND payload->>'stage' = 'capture'`,
          [failureId],
        );
        return Number(result.rows[0]?.count ?? 0);
      },
    );
    expect(captureAuditCount).toBe(1);

    const fetchesBeforeDuplicate = s.fakeN8n.snapshot().executionFetches;
    const thirdResponse = await s.postHook(body);
    expect(thirdResponse.status).toBe(200);
    expect(await thirdResponse.json()).toEqual({
      ok: true,
      failure_id: failureId,
      created: false,
    });
    await sleep(200);

    expect(
      await tenantScope(s.appPool, s.tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM failures
           WHERE instance_id = $1 AND execution_id = $2`,
          [s.instanceId, executionId],
        );
        return Number(result.rows[0]?.count ?? 0);
      }),
    ).toBe(1);
    expect(
      await s.adminPool.query(
        `SELECT count(*)::int AS count
         FROM pgboss.job
         WHERE singleton_key = $1`,
        [idempotencyKey],
      ),
    ).toMatchObject({ rows: [{ count: 1 }] });
    expect(
      artifacts
        .list(s.tenantId)
        .map((item) => item.id)
        .sort(),
    ).toEqual(artifactIdsBefore);
    expect(s.fakeN8n.snapshot().executionFetches).toBe(fetchesBeforeDuplicate);
  }, 60_000);
});
