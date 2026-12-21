import { describe, expect, it } from "vitest";
import {
  computeMttrMs,
  createVerifyProdEnqueuer,
  createVerifyProdJobProcessor,
  createVerifyProdService,
  EXECUTION_PAGE_LIMIT,
  isVerificationWindowExpired,
  listAllExecutions,
  normalizeExecutionList,
  parseExecutionPage,
  parseVerifyProdJobData,
  selectVerificationExecution,
  type VerifyExecutionsClient,
  type VerifyProdContext,
  type VerifyProdRepository,
  type VerifyRecordOutcome,
  type VerifyVerifiedInput,
} from "../apps/server/src/verify-prod/index.js";
import { VERIFY_PROD_QUEUE, type JobQueue } from "../apps/server/src/queue/index.js";
import { createVerifyProdJobHandler } from "../apps/server/src/worker/handlers/verify-prod.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const WORKFLOW_ID = "wf-42";
const NOW = "2026-03-05T12:00:00.000Z";

function context(overrides: Partial<VerifyProdContext> = {}): VerifyProdContext {
  return {
    id: PATCH_ID,
    tenantId: TENANT,
    failureId: FAILURE_ID,
    instanceId: INSTANCE_ID,
    workflowId: WORKFLOW_ID,
    status: "published",
    failureStatus: "published",
    patch: {},
    failurePayload: {},
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    snapshotArtifactKey: `tenant/${TENANT}/snapshot-${PATCH_ID}`,
    snapshotVersionId: "v1",
    publishedVersionId: "v2",
    publishedAt: "2026-03-05T10:00:00.000Z",
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    failureExecutionId: "exec-failed-original",
    failureCreatedAt: "2026-03-05T09:00:00.000Z",
    createdAt: "2026-03-05T09:30:00.000Z",
    updatedAt: "2026-03-05T10:00:00.000Z",
    ...overrides,
  };
}

class MemoryVerifyRepository implements VerifyProdRepository {
  readonly contexts = new Map<string, VerifyProdContext>();
  readonly marks: VerifyVerifiedInput[] = [];
  readonly approvalAliases = new Map<string, string>();

  add(entry: VerifyProdContext): void {
    this.contexts.set(entry.id, entry);
  }

  async findContext(
    tenantId: string,
    patchId: string,
  ): Promise<VerifyProdContext | null> {
    const found = this.contexts.get(patchId);
    return found === undefined || found.tenantId !== tenantId ? null : { ...found };
  }

  async findContextByApprovalId(
    tenantId: string,
    approvalId: string,
  ): Promise<VerifyProdContext | null> {
    const patchId = this.approvalAliases.get(approvalId);
    if (patchId === undefined) return null;
    return this.findContext(tenantId, patchId);
  }

  async findLatestForFailure(
    tenantId: string,
    failureId: string,
  ): Promise<VerifyProdContext | null> {
    for (const entry of this.contexts.values()) {
      if (entry.tenantId === tenantId && entry.failureId === failureId) {
        return { ...entry };
      }
    }
    return null;
  }

  async markVerified(input: VerifyVerifiedInput): Promise<VerifyRecordOutcome> {
    this.marks.push(input);
    const current = this.contexts.get(input.patchId);
    if (current === undefined || current.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    if (current.status !== "published" && current.status !== "verified") {
      return { status: "invalid_status", currentStatus: current.status };
    }
    const updated: VerifyProdContext = {
      ...current,
      status: "verified",
      failureStatus: "verified",
      verifiedAt: input.verifiedAt,
      verifiedExecutionId: input.verifiedExecutionId,
      mttrMs: input.mttrMs,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: { ...updated } };
  }
}

interface FakeScriptStep {
  response?: unknown;
  error?: unknown;
}

class FakeExecutionsClient implements VerifyExecutionsClient {
  readonly calls: unknown[] = [];
  responses: unknown[] = [];
  errors: unknown[] = [];
  script: FakeScriptStep[] = [];

  async listExecutions(options?: unknown): Promise<unknown> {
    this.calls.push(options);
    if (this.script.length > 0) {
      const step = this.script.shift()!;
      if (step.error !== undefined) throw step.error;
      return step.response ?? { data: [] };
    }
    const error = this.errors.shift();
    if (error !== undefined) throw error;
    return this.responses.shift() ?? { data: [] };
  }
}

function harness(overrides: Partial<VerifyProdContext> = {}) {
  const repository = new MemoryVerifyRepository();
  repository.add(context(overrides));
  const client = new FakeExecutionsClient();
  const service = createVerifyProdService({
    repository,
    resolveClient: () => client,
    now: () => NOW,
  });
  return { service, repository, client };
}

describe("verify-prod selection and MTTR rules", () => {
  it("normalizes standard and aliased execution list payloads", () => {
    expect(
      normalizeExecutionList({
        data: [
          {
            id: 7,
            workflowId: "wf-42",
            status: "SUCCESS",
            startedAt: "2026-03-05T10:01:00.000Z",
            stoppedAt: "2026-03-05T10:01:05.000Z",
          },
        ],
      }),
    ).toEqual([
      {
        id: "7",
        workflowId: "wf-42",
        status: "success",
        finished: null,
        startedAt: "2026-03-05T10:01:00.000Z",
        stoppedAt: "2026-03-05T10:01:05.000Z",
      },
    ]);
    expect(normalizeExecutionList([{ id: "1", status: "error" }])).toHaveLength(1);
    expect(
      normalizeExecutionList({ executions: [{ id: "2", status: "success" }] }),
    ).toHaveLength(1);
    expect(normalizeExecutionList({ data: [{ status: "success" }] })).toEqual([]);
  });

  it("selects the earliest successful post-publish execution and ignores the original failure", () => {
    const executions = normalizeExecutionList({
      data: [
        {
          id: "exec-failed-original",
          workflowId: "wf-42",
          status: "success",
          stoppedAt: "2026-03-05T10:00:10.000Z",
        },
        {
          id: "old-success",
          workflowId: "wf-42",
          status: "success",
          stoppedAt: "2026-03-05T09:00:00.000Z",
        },
        {
          id: "post-late",
          workflowId: "wf-42",
          status: "success",
          stoppedAt: "2026-03-05T10:05:00.000Z",
        },
        {
          id: "post-early",
          workflowId: "wf-42",
          status: "success",
          stoppedAt: "2026-03-05T10:02:00.000Z",
        },
        {
          id: "post-failed",
          workflowId: "wf-42",
          status: "error",
          stoppedAt: "2026-03-05T10:01:00.000Z",
        },
        {
          id: "other-wf",
          workflowId: "wf-other",
          status: "success",
          stoppedAt: "2026-03-05T10:00:30.000Z",
        },
      ],
    });
    const selected = selectVerificationExecution(executions, {
      workflowId: "wf-42",
      publishedAt: "2026-03-05T10:00:00.000Z",
      failureExecutionId: "exec-failed-original",
    });
    expect(selected?.execution.id).toBe("post-early");
    expect(selected?.verifiedAt).toBe("2026-03-05T10:02:00.000Z");

    const olderOnly = selectVerificationExecution(
      normalizeExecutionList([
        { id: "old", status: "success", stoppedAt: "2026-03-05T08:00:00.000Z" },
      ]),
      { publishedAt: "2026-03-05T10:00:00.000Z" },
    );
    expect(olderOnly).toBeNull();

    const untimed = selectVerificationExecution(
      normalizeExecutionList([
        { id: "old", status: "success", stoppedAt: "2026-03-05T08:00:00.000Z" },
        { id: "untimed", status: "success" },
      ]),
      { publishedAt: "2026-03-05T10:00:00.000Z" },
    );
    expect(untimed?.execution.id).toBe("untimed");
  });

  it("parses cursor pages and tolerates snake_case cursor aliases", () => {
    expect(
      parseExecutionPage({
        data: [{ id: "1", status: "success" }],
        nextCursor: "page-2",
      }),
    ).toEqual({
      executions: [
        {
          id: "1",
          workflowId: null,
          status: "success",
          finished: null,
          startedAt: null,
          stoppedAt: null,
        },
      ],
      nextCursor: "page-2",
    });
    expect(
      parseExecutionPage({
        executions: [{ id: "2", status: "error" }],
        next_cursor: "snake-2",
      }).nextCursor,
    ).toBe("snake-2");
    expect(parseExecutionPage({ data: [], nextCursor: "" }).nextCursor).toBeNull();
    expect(parseExecutionPage([{ id: "3", status: "error" }]).nextCursor).toBeNull();
  });

  it("bounds traversal with a page cap", async () => {
    const calls: unknown[] = [];
    const client: VerifyExecutionsClient = {
      async listExecutions(options) {
        calls.push(options);
        return { data: [], nextCursor: `page-${calls.length + 1}` };
      },
    };
    await listAllExecutions(client, { status: "success" }, { maxPages: 3 });
    expect(calls).toHaveLength(3);
    expect(calls).toEqual([
      { status: "success", limit: 100 },
      { status: "success", limit: 100, cursor: "page-2" },
      { status: "success", limit: 100, cursor: "page-3" },
    ]);
  });

  it("computes MTTR from failure creation with fallbacks and clamps at zero", () => {
    expect(
      computeMttrMs({
        failureCreatedAt: "2026-03-05T09:00:00.000Z",
        verifiedAt: "2026-03-05T10:02:00.000Z",
      }),
    ).toBe(3_720_000);
    expect(
      computeMttrMs({
        failureCreatedAt: null,
        publishedAt: "2026-03-05T10:00:00.000Z",
        verifiedAt: "2026-03-05T10:02:00.000Z",
      }),
    ).toBe(120_000);
    expect(
      computeMttrMs({
        failureCreatedAt: "2026-03-05T11:00:00.000Z",
        verifiedAt: "2026-03-05T10:02:00.000Z",
      }),
    ).toBe(0);
    expect(computeMttrMs({ verifiedAt: "bogus" })).toBe(0);
  });

  it("enforces the 24h verification window", () => {
    expect(
      isVerificationWindowExpired("2026-03-05T10:00:00.000Z", NOW),
    ).toBe(false);
    expect(
      isVerificationWindowExpired("2026-03-04T11:59:59.000Z", NOW),
    ).toBe(true);
    expect(isVerificationWindowExpired(null, NOW)).toBe(false);
  });
});

describe("verify-prod service", () => {

  it("marks verified and records MTTR on the first successful post-publish execution", async () => {
    const { service, repository, client } = harness();
    client.responses.push({
      data: [
        {
          id: "exec-failed-original",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T10:00:05.000Z",
        },
        {
          id: "exec-new",
          workflowId: WORKFLOW_ID,
          status: "success",
          startedAt: "2026-03-05T10:01:00.000Z",
          stoppedAt: "2026-03-05T10:02:00.000Z",
        },
      ],
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("verified");
    if (outcome.status !== "verified") return;
    expect(outcome.verifiedExecutionId).toBe("exec-new");
    expect(outcome.executionId).toBe("exec-new");
    expect(outcome.mttrMs).toBe(3_720_000);
    expect(outcome.mttrSeconds).toBe(3720);
    expect(outcome.context.status).toBe("verified");
    expect(outcome.context.failureStatus).toBe("verified");
    expect(outcome.verifiedAt).toBe("2026-03-05T10:02:00.000Z");
    expect(repository.marks).toHaveLength(1);
    expect(repository.marks[0]).toMatchObject({
      patchId: PATCH_ID,
      verifiedExecutionId: "exec-new",
      mttrMs: 3_720_000,
    });
    expect(client.calls[0]).toEqual({
      workflowId: WORKFLOW_ID,
      status: "success",
      limit: EXECUTION_PAGE_LIMIT,
    });
  });

  it("follows nextCursor and verifies against the earliest success across pages", async () => {
    const { service, repository, client } = harness();
    client.responses.push({
      data: [
        {
          id: "exec-later",
          workflowId: WORKFLOW_ID,
          status: "success",
          startedAt: "2026-03-05T10:03:00.000Z",
          stoppedAt: "2026-03-05T10:04:00.000Z",
        },
      ],
      nextCursor: "page-2",
    });
    client.responses.push({
      data: [
        {
          id: "exec-earlier",
          workflowId: WORKFLOW_ID,
          status: "success",
          startedAt: "2026-03-05T10:01:00.000Z",
          stoppedAt: "2026-03-05T10:02:00.000Z",
        },
      ],
      nextCursor: null,
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("verified");
    if (outcome.status !== "verified") return;
    expect(outcome.verifiedExecutionId).toBe("exec-earlier");
    expect(outcome.verifiedAt).toBe("2026-03-05T10:02:00.000Z");
    expect(outcome.mttrMs).toBe(3_720_000);
    expect(repository.marks[0]?.verifiedExecutionId).toBe("exec-earlier");
    expect(client.calls).toEqual([
      { workflowId: WORKFLOW_ID, status: "success", limit: 100 },
      { workflowId: WORKFLOW_ID, status: "success", limit: 100, cursor: "page-2" },
    ]);
  });

  it("returns pending only after traversing every page", async () => {
    const { service, repository, client } = harness();
    client.responses.push({
      data: [
        {
          id: "stale-1",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T09:00:00.000Z",
        },
      ],
      nextCursor: "page-2",
    });
    client.responses.push({
      data: [{ id: "exec-err", status: "error" }],
      nextCursor: "page-3",
    });
    client.responses.push({ data: [], nextCursor: null });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("pending");
    expect(repository.marks).toHaveLength(0);
    expect(client.calls).toHaveLength(3);
    expect(client.calls[2]).toEqual({
      workflowId: WORKFLOW_ID,
      status: "success",
      limit: 100,
      cursor: "page-3",
    });
  });

  it("returns pending without changing status when no success exists yet", async () => {
    const { service, repository, client } = harness();
    client.responses.push({ data: [{ id: "exec-err", status: "error" }] });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("pending");
    if (outcome.status !== "pending") return;
    expect(outcome.expired).toBe(false);
    expect(outcome.context.status).toBe("published");
    expect(repository.marks).toHaveLength(0);
  });

  it("ignores successes that finished before publication", async () => {
    const { service, repository, client } = harness();
    client.responses.push({
      data: [
        {
          id: "stale-success",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T09:59:59.000Z",
        },
      ],
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("pending");
    expect(repository.marks).toHaveLength(0);
  });

  it("resolves approval ids to their patch when polling", async () => {
    const { service, repository, client } = harness();
    const approvalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    repository.approvalAliases.set(approvalId, PATCH_ID);
    client.responses.push({
      data: [
        {
          id: "exec-new",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T10:02:00.000Z",
        },
      ],
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: approvalId });
    expect(outcome.status).toBe("verified");
    expect(repository.marks[0]?.patchId).toBe(PATCH_ID);
  });

  it("returns pending/expired after the 24h window without calling n8n", async () => {
    const { service, client } = harness({
      publishedAt: "2026-03-03T10:00:00.000Z",
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("pending");
    if (outcome.status !== "pending") return;
    expect(outcome.expired).toBe(true);
    expect(client.calls).toHaveLength(0);
  });

  it("falls back to unfiltered listExecutions when filtered queries are rejected", async () => {
    const { service, repository, client } = harness();
    client.errors.push(Object.assign(new Error("unsupported filter"), { status: 400 }));
    client.responses.push({
      data: [
        {
          id: "exec-fallback",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T10:05:00.000Z",
        },
      ],
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("verified");
    expect(client.calls).toEqual([
      { workflowId: WORKFLOW_ID, status: "success", limit: 100 },
      { limit: 100 },
    ]);
    expect(repository.marks[0]?.verifiedExecutionId).toBe("exec-fallback");
  });

  it("paginates the unfiltered fallback and selects the earliest success", async () => {
    const { service, client } = harness();
    client.errors.push(Object.assign(new Error("unsupported filter"), { status: 400 }));
    client.responses.push({
      data: [
        {
          id: "exec-unfiltered-later",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T10:09:00.000Z",
        },
      ],
      nextCursor: "fallback-2",
    });
    client.responses.push({
      data: [
        {
          id: "exec-unfiltered-earlier",
          workflowId: WORKFLOW_ID,
          status: "success",
          stoppedAt: "2026-03-05T10:04:00.000Z",
        },
      ],
      nextCursor: null,
    });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("verified");
    if (outcome.status !== "verified") return;
    expect(outcome.verifiedExecutionId).toBe("exec-unfiltered-earlier");
    expect(outcome.mttrMs).toBe(3_840_000);
    expect(client.calls).toEqual([
      { workflowId: WORKFLOW_ID, status: "success", limit: 100 },
      { limit: 100 },
      { limit: 100, cursor: "fallback-2" },
    ]);
  });

  it("restarts fallback from the first page when filtered pagination fails mid-walk", async () => {
    const { service, client } = harness();
    client.script.push(
      {
        response: {
          data: [
            {
              id: "exec-filtered-later",
              workflowId: WORKFLOW_ID,
              status: "success",
              stoppedAt: "2026-03-05T10:09:00.000Z",
            },
          ],
          nextCursor: "filtered-2",
        },
      },
      { error: Object.assign(new Error("page failed"), { status: 502 }) },
      {
        response: {
          data: [
            {
              id: "exec-fallback-earlier",
              workflowId: WORKFLOW_ID,
              status: "success",
              stoppedAt: "2026-03-05T10:03:00.000Z",
            },
          ],
          nextCursor: null,
        },
      },
    );
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("verified");
    if (outcome.status !== "verified") return;
    expect(outcome.verifiedExecutionId).toBe("exec-fallback-earlier");
    expect(client.calls).toEqual([
      { workflowId: WORKFLOW_ID, status: "success", limit: 100 },
      { workflowId: WORKFLOW_ID, status: "success", limit: 100, cursor: "filtered-2" },
      { limit: 100 },
    ]);
  });

  it("surfaces upstream_error when paginated fallback also fails", async () => {
    const { service, client } = harness();
    client.errors.push(new Error("filtered failed"));
    client.errors.push(
      Object.assign(new Error("fallback failed"), { status: 503, detail: "busy" }),
    );
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome).toMatchObject({
      status: "upstream_error",
      message: "fallback failed",
      detail: "busy",
      httpStatus: 503,
    });
    expect(client.calls).toHaveLength(2);
  });

  it("stops traversal on repeated or empty cursors", async () => {
    const { service, client } = harness();
    client.responses.push({ data: [], nextCursor: "loop" });
    client.responses.push({ data: [], nextCursor: "loop" });
    const outcome = await service.poll({ tenantId: TENANT, patchId: PATCH_ID });
    expect(outcome.status).toBe("pending");
    expect(client.calls).toHaveLength(2);

    const emptyCursor = harness();
    emptyCursor.client.responses.push({ data: [], nextCursor: "   " });
    const emptyOutcome = await emptyCursor.service.poll({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(emptyOutcome.status).toBe("pending");
    expect(emptyCursor.client.calls).toHaveLength(1);

    const absentCursor = harness();
    absentCursor.client.responses.push({ data: [] });
    const absentOutcome = await absentCursor.service.poll({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(absentOutcome.status).toBe("pending");
    expect(absentCursor.client.calls).toHaveLength(1);
  });

  it("rejects non-published patches and is idempotent once verified", async () => {
    const notPublished = harness({ status: "patch_ready", failureStatus: "patched" });
    const conflict = await notPublished.service.poll({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(conflict).toMatchObject({ status: "conflict", code: "invalid_status" });
    expect(notPublished.client.calls).toHaveLength(0);

    const rolledBack = harness({
      status: "rolled_back",
      failureStatus: "rolled_back",
      verifiedAt: "2026-03-05T10:02:00.000Z",
      mttrMs: 3_720_000,
    });
    const afterRollback = await rolledBack.service.poll({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(afterRollback).toMatchObject({
      status: "conflict",
      code: "invalid_status",
    });
    expect(rolledBack.client.calls).toHaveLength(0);

    const verified = harness({
      status: "verified",
      failureStatus: "verified",
      verifiedAt: "2026-03-05T10:02:00.000Z",
      verifiedExecutionId: "exec-new",
      mttrMs: 3_720_000,
    });
    const repeated = await verified.service.poll({
      tenantId: TENANT,
      patchId: PATCH_ID,
    });
    expect(repeated.status).toBe("verified");
    if (repeated.status === "verified") {
      expect(repeated.alreadyVerified).toBe(true);
      expect(repeated.mttrMs).toBe(3_720_000);
    }
    expect(verified.client.calls).toHaveLength(0);
    expect(verified.repository.marks).toHaveLength(0);
  });

  it("reads verification state through getState", async () => {
    const pending = harness();
    const state = await pending.service.getState(TENANT, PATCH_ID);
    expect(state.status).toBe("pending");
    const missing = await pending.service.getState(TENANT, FAILURE_ID);
    expect(missing.status).toBe("not_found");
  });
});

describe("verify-prod durable handler and enqueuer", () => {
  it("parses camelCase and snake_case job data and rejects incomplete jobs", () => {
    expect(
      parseVerifyProdJobData({
        tenant_id: TENANT,
        patch_id: PATCH_ID,
        failure_id: FAILURE_ID,
        published_version_id: "v2",
      }),
    ).toEqual({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedVersionId: "v2",
      publishedAt: null,
    });
    expect(() => parseVerifyProdJobData({ tenantId: TENANT })).toThrow(
      /patchId or failureId/,
    );
    expect(() => parseVerifyProdJobData({ patchId: PATCH_ID })).toThrow(
      /tenantId/,
    );
  });

  it("processes jobs and delegates to the verify service", async () => {
    const { service, repository, client } = harness();
    client.responses.push({
      data: [{ id: "exec-new", status: "success", stoppedAt: "2026-03-05T10:02:00.000Z" }],
    });
    const process = createVerifyProdJobProcessor(service);
    const outcome = await process({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
    });
    expect(outcome.status).toBe("verified");
    expect(repository.marks).toHaveLength(1);

    const handler = createVerifyProdJobHandler(service);
    const calls: unknown[] = [];
    const serviceStub = {
      async poll(input: unknown) {
        calls.push(input);
        return { status: "pending" as const };
      },
      async getState() {
        return { status: "not_found" as const };
      },
    };
    const consumer = createVerifyProdJobHandler(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobHandler>[0],
    );
    await consumer([
      {
        data: { tenantId: TENANT, patchId: PATCH_ID },
      } as never,
    ]);
    expect(calls).toEqual([
      { tenantId: TENANT, patchId: PATCH_ID, failureId: null },
    ]);
    expect(handler).toBeTypeOf("function");
  });

  it("reschedules a pending job with bounded backoff and stops once expired", async () => {
    const scheduled: Array<Record<string, unknown>> = [];
    const pendingOutcome = {
      status: "pending" as const,
      context: context({ publishedAt: "2026-03-05T10:00:00.000Z" }),
      expired: false,
      message: "no success yet",
    };
    const serviceStub = {
      async poll() {
        return pendingOutcome;
      },
      async getState() {
        return { status: "not_found" as const };
      },
    };
    const process = createVerifyProdJobProcessor(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-05T11:00:00.000Z",
        pollIntervalSeconds: 30,
      },
    );
    const outcome = await process({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
    });
    expect(outcome.status).toBe("pending");
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      attempt: 1,
      delaySeconds: 30,
    });

    const nearDeadline = await createVerifyProdJobProcessor(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-06T09:59:45.000Z",
        pollIntervalSeconds: 30,
      },
    )({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      attempt: 4,
    });
    expect(nearDeadline.status).toBe("pending");
    expect(scheduled[1]).toMatchObject({ attempt: 5, delaySeconds: 15 });

    const expired = await createVerifyProdJobProcessor(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-06T10:00:01.000Z",
        pollIntervalSeconds: 30,
      },
    )({ tenantId: TENANT, patchId: PATCH_ID, failureId: FAILURE_ID });
    expect(expired.status).toBe("pending");
    expect(scheduled).toHaveLength(2);
  });

  it("reschedules verification on upstream_error and stops outside the window", async () => {
    const scheduled: Array<Record<string, unknown>> = [];
    const errorOutcome = {
      status: "upstream_error" as const,
      message: "n8n execution list failed",
      context: context({ publishedAt: "2026-03-05T10:00:00.000Z" }),
    };
    const serviceStub = {
      async poll() {
        return errorOutcome;
      },
      async getState() {
        return { status: "not_found" as const };
      },
    };
    const process = createVerifyProdJobProcessor(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-05T11:00:00.000Z",
        pollIntervalSeconds: 30,
      },
    );
    const outcome = await process({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      attempt: 3,
    });
    expect(outcome.status).toBe("upstream_error");
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedVersionId: "v2",
      publishedAt: "2026-03-05T10:00:00.000Z",
      attempt: 4,
      delaySeconds: 30,
    });

    await createVerifyProdJobProcessor(
      serviceStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-06T10:00:01.000Z",
        pollIntervalSeconds: 30,
      },
    )({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      attempt: 3,
    });
    expect(scheduled).toHaveLength(1);

    const noTimestampStub = {
      async poll() {
        return {
          status: "upstream_error" as const,
          message: "failed",
          context: { ...errorOutcome.context, publishedAt: null },
        };
      },
      async getState() {
        return { status: "not_found" as const };
      },
    };
    await createVerifyProdJobProcessor(
      noTimestampStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-05T11:00:00.000Z",
        pollIntervalSeconds: 30,
      },
    )({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      attempt: 3,
    });
    expect(scheduled).toHaveLength(1);

    const noContextStub = {
      async poll() {
        return { status: "upstream_error" as const, message: "failed" };
      },
      async getState() {
        return { status: "not_found" as const };
      },
    };
    await createVerifyProdJobProcessor(
      noContextStub as unknown as Parameters<typeof createVerifyProdJobProcessor>[0],
      {
        enqueue: (job) => {
          scheduled.push(job as unknown as Record<string, unknown>);
        },
        now: () => "2026-03-05T11:00:00.000Z",
        pollIntervalSeconds: 30,
      },
    )({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedAt: "2026-03-05T10:30:00.000Z",
      attempt: 1,
    });
    expect(scheduled).toHaveLength(2);
    expect(scheduled[1]).toMatchObject({
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedAt: "2026-03-05T10:30:00.000Z",
      attempt: 2,
      delaySeconds: 30,
    });
  });

  it("enqueues verify-prod jobs with an idempotency key", async () => {
    const enqueued: Array<Record<string, unknown>> = [];
    const queue = {
      async start() {},
      async enqueue(input: Record<string, unknown>) {
        enqueued.push(input);
        return "job-1";
      },
    } as unknown as JobQueue;
    const enqueuer = createVerifyProdEnqueuer(queue);
    await enqueuer.enqueue({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedVersionId: "v2",
      publishedAt: NOW,
    });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: VERIFY_PROD_QUEUE,
      stage: "verify-prod",
      attempt: 0,
      idempotencyKey: `${FAILURE_ID}:verify-prod:v2`,
      data: {
        tenantId: TENANT,
        patchId: PATCH_ID,
        failureId: FAILURE_ID,
        publishedVersionId: "v2",
      },
    });
    expect(enqueued[0]?.startAfter).toBeUndefined();

    await enqueuer.enqueue({
      tenantId: TENANT,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      publishedVersionId: "v2",
      publishedAt: NOW,
      attempt: 2,
      delaySeconds: 30,
    });
    expect(enqueued[1]).toMatchObject({
      idempotencyKey: `${FAILURE_ID}:verify-prod:v2:2`,
      attempt: 2,
      startAfter: "30 seconds",
      data: { attempt: 2 },
    });
  });
});
