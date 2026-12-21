import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArtifactStore } from "../../src/artifacts/index.js";
import { resolveDatabaseUrl } from "../../src/config.js";
import { tenantScope } from "../../src/db/tenant.js";
import { CAPTURE_QUEUE } from "../../src/queue/index.js";
import { isDatabaseReachable } from "./support/database.js";
import {
  startReliabilityStack,
  waitFor,
  type ReliabilityStack,
} from "./support/stack.js";
import {
  startWorkerProcess,
  type ReliabilityWorker,
} from "./support/worker-process.js";

/**
 * Worker-kill chaos contract (issue #115): a real worker child is SIGKILLed
 * while a capture job is in flight against a held fake-n8n execution fetch;
 * a restarted worker expires and retries the durable job, completes the
 * failure capture, and leaves exactly one deterministic timeline artifact
 * and one capture transition audit.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);
const liveDatabaseAvailable = await isDatabaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

describeLive("capture job survives worker SIGKILL and restart", () => {
  let stack: ReliabilityStack | undefined;
  const workers: ReliabilityWorker[] = [];

  beforeAll(async () => {
    stack = await startReliabilityStack({
      prefix: "crash",
      baseDatabaseUrl,
    });
  }, 60_000);

  afterAll(async () => {
    for (const worker of workers) {
      await worker.stop().catch(() => undefined);
    }
    if (stack !== undefined) await stack.cleanup();
  }, 30_000);

  it("resumes the killed capture job with one timeline artifact", async () => {
    const s = stack!;
    s.fakeN8n.holdNextExecution();
    const worker1 = await startWorkerProcess(s.workerEnv);
    workers.push(worker1);

    const executionId = `exec-crash-${s.suffix}`;
    const body = JSON.stringify({
      execution_id: executionId,
      workflow: { id: s.fakeN8n.workflowId },
      error_message: "Request failed with status code 401",
      execution: {
        id: executionId,
        error: { message: "Request failed with status code 401" },
      },
    });
    const posted = await s.postHook(body);
    expect(posted.status).toBe(200);
    const postedBody = (await posted.json()) as Record<string, unknown>;
    expect(postedBody).toMatchObject({ ok: true, created: true });
    const failureId = String(postedBody.failure_id);
    const idempotencyKey = `${failureId}:capture:0`;

    const heldExecutionId = await s.fakeN8n.waitForExecutionHold(20_000);
    expect(heldExecutionId).toBe(executionId);
    const activeJob = await waitFor(
      async () => {
        const result = await s.adminPool.query(
          `SELECT id, state FROM pgboss.job
           WHERE name = $1 AND singleton_key = $2`,
          [CAPTURE_QUEUE, idempotencyKey],
        );
        const row = result.rows[0];
        return row?.state === "active" ? row : null;
      },
      "capture job active before kill",
      20_000,
    );
    expect(String(activeJob.id)).not.toBe("");

    await worker1.kill();
    expect(worker1.isRunning()).toBe(false);
    s.fakeN8n.releaseHeldExecutions();

    const worker2 = await startWorkerProcess(s.workerEnv);
    workers.push(worker2);

    const failure = await waitFor(
      async () => {
        const row = await tenantScope(s.appPool, s.tenantId).run(
          async (client) => {
            const result = await client.query(
              `SELECT id, status, capture_completed_at, timeline,
                      timeline_object_key, payload_object_key,
                      execution_object_key, workflow_object_key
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
      "capture completion after restart",
      30_000,
    );
    expect(failure.timeline_object_key).toBe(
      `tenant/${s.tenantId}/${failureId}-timeline`,
    );
    expect(Array.isArray(failure.timeline)).toBe(true);
    expect((failure.timeline as unknown[]).length).toBeGreaterThan(0);

    const completedJob = await waitFor(
      async () => {
        const result = await s.adminPool.query(
          `SELECT id, state, retry_count FROM pgboss.job
           WHERE name = $1 AND singleton_key = $2`,
          [CAPTURE_QUEUE, idempotencyKey],
        );
        const row = result.rows[0];
        return row?.state === "completed" ? row : null;
      },
      "capture job completion",
      30_000,
    );
    expect(Number(completedJob.retry_count)).toBeGreaterThanOrEqual(1);

    const artifacts = new ArtifactStore({ root: s.artifactsRoot });
    const listed = artifacts.list(s.tenantId);
    const ids = listed.map((item) => item.id);
    expect(ids.filter((id) => id === `${failureId}-timeline`)).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
    const timelineArtifact = artifacts.read(
      s.tenantId,
      `${failureId}-timeline`,
    );
    expect(timelineArtifact).not.toBeNull();
    const parsedTimeline = JSON.parse(
      timelineArtifact!.toString("utf8"),
    ) as unknown;
    expect(Array.isArray(parsedTimeline)).toBe(true);
    expect((parsedTimeline as unknown[]).length).toBeGreaterThan(0);
    expect(artifacts.exists(s.tenantId, `${failureId}-execution`)).toBe(true);
    expect(artifacts.exists(s.tenantId, `${failureId}-payload`)).toBe(true);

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

    const snapshot = s.fakeN8n.snapshot();
    expect(snapshot.heldExecutionFetches).toBe(1);
    expect(snapshot.executionFetches).toBeGreaterThanOrEqual(2);
  }, 90_000);
});
