import { describe, expect, it } from "vitest";
import { createApprovalRepository } from "../apps/server/src/db/approval-repository.js";
import { createVerifyProdRepository } from "../apps/server/src/db/verify-prod-repository.js";
import type {
  TenantClient,
  TenantPool,
} from "../apps/server/src/db/tenant-context.js";
import type { ApprovalPatchContext } from "../apps/server/src/approvals/types.js";
import type { VerifyProdContext } from "../apps/server/src/verify-prod/types.js";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const FAILURE_ID = "44444444-4444-4444-8444-444444444481";
const PATCH_ID = "99999999-9999-4999-8999-999999999981";
const APPROVAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const INSTANCE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const DIAGNOSIS_ID = "77777777-7777-4777-8777-777777777781";
const REPLAY_ID = "88888888-8888-4888-8888-888888888881";

interface RecordedQuery {
  text: string;
  params: unknown[];
}

type QueryHandler = (
  text: string,
  params: unknown[],
) => Array<Record<string, unknown>>;

function normalizeSql(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function createRecordingPool(handler: QueryHandler): {
  pool: TenantPool;
  queries: RecordedQuery[];
} {
  const queries: RecordedQuery[] = [];
  const pool: TenantPool = {
    async connect() {
      const client: TenantClient & { release(): void } = {
        async query(text: string, params?: unknown[]) {
          const normalized = normalizeSql(text);
          const bound = params ?? [];
          queries.push({ text: normalized, params: bound });
          return { rows: handler(normalized, bound) };
        },
        release() {},
      };
      return client;
    },
  };
  return { pool, queries };
}

function contextQueries(queries: RecordedQuery[]): RecordedQuery[] {
  return queries.filter((query) =>
    query.text.startsWith("SELECT p.id AS patch_id"),
  );
}

function expectNarrowVerifySql(text: string): void {
  const lower = text.toLowerCase();
  expect(lower).toContain("p.status as patch_status");
  expect(lower).toContain("f.payload as failure_payload");
  expect(lower).toContain("a.id as approval_id");
  expect(lower).toContain("left join failures f on f.id = p.failure_id");
  expect(lower).not.toContain("diagnosis_row");
  expect(lower).not.toContain("replay_row");
  expect(lower).not.toContain("to_jsonb");
  expect(lower).not.toContain("diagnoses");
  expect(lower).not.toContain("replays");
}

const NARROW_ROW: Record<string, unknown> = {
  patch_id: PATCH_ID,
  tenant_id: TENANT_ID,
  failure_id: FAILURE_ID,
  patch_status: "verified",
  patch: JSON.stringify({ ops: [] }),
  risk_level: "low",
  snapshot_artifact_key: `tenant/${TENANT_ID}/snapshot-${PATCH_ID}`,
  snapshot_version_id: "v1",
  published_version_id: "v2",
  published_at: "2026-03-05T10:05:00.000Z",
  rolled_back_at: null,
  restored_version_id: null,
  verified_at: "2026-03-05T10:12:00.000Z",
  verified_execution_id: "exec-new",
  mttr_ms: "4320000",
  patch_created_at: "2026-03-05T09:10:00.000Z",
  patch_updated_at: "2026-03-05T10:12:00.000Z",
  failure_status: "verified",
  failure_payload: JSON.stringify({ node: "Set" }),
  instance_id: INSTANCE_ID,
  workflow_id: "wf-0041",
  failure_execution_id: "exec-old",
  payload_object_key: `tenant/${TENANT_ID}/payload.json`,
  execution_object_key: `tenant/${TENANT_ID}/execution.json`,
  workflow_object_key: `tenant/${TENANT_ID}/workflow.json`,
  failure_created_at: "2026-03-05T09:00:00.000Z",
  approval_id: APPROVAL_ID,
  approval_status: "verified",
  approval_decided_by: "owner-1",
  approval_decided_at: "2026-03-05T10:05:00.000Z",
};

function expectMappedVerifyContext(context: VerifyProdContext | null): void {
  expect(context).toEqual({
    id: PATCH_ID,
    tenantId: TENANT_ID,
    failureId: FAILURE_ID,
    instanceId: INSTANCE_ID,
    workflowId: "wf-0041",
    status: "verified",
    failureStatus: "verified",
    patch: { ops: [] },
    failurePayload: { node: "Set" },
    payloadObjectKey: `tenant/${TENANT_ID}/payload.json`,
    executionObjectKey: `tenant/${TENANT_ID}/execution.json`,
    workflowObjectKey: `tenant/${TENANT_ID}/workflow.json`,
    snapshotArtifactKey: `tenant/${TENANT_ID}/snapshot-${PATCH_ID}`,
    snapshotVersionId: "v1",
    publishedVersionId: "v2",
    publishedAt: "2026-03-05T10:05:00.000Z",
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: "2026-03-05T10:12:00.000Z",
    verifiedExecutionId: "exec-new",
    mttrMs: 4_320_000,
    failureExecutionId: "exec-old",
    failureCreatedAt: "2026-03-05T09:00:00.000Z",
    createdAt: "2026-03-05T09:10:00.000Z",
    updatedAt: "2026-03-05T10:12:00.000Z",
  });
}

describe("verify context projection", () => {
  it("reads patch context without diagnosis or replay JSON", async () => {
    const { pool, queries } = createRecordingPool((text) =>
      text.startsWith("SELECT p.id AS patch_id") ? [NARROW_ROW] : [],
    );
    const repository = createVerifyProdRepository(pool);

    const context = await repository.findContext(TENANT_ID, PATCH_ID);

    expectMappedVerifyContext(context);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.params).toEqual([PATCH_ID]);
    expect(selected[0]?.text).toContain("WHERE p.id = $1 LIMIT 1");
    expectNarrowVerifySql(selected[0]!.text);
  });

  it("reads approval-id context through the narrow projection", async () => {
    const { pool, queries } = createRecordingPool((text) =>
      text.startsWith("SELECT p.id AS patch_id") ? [NARROW_ROW] : [],
    );
    const repository = createVerifyProdRepository(pool);
    expect(repository.findContextByApprovalId).toBeDefined();
    if (repository.findContextByApprovalId === undefined) return;

    const context = await repository.findContextByApprovalId(
      TENANT_ID,
      APPROVAL_ID,
    );

    expectMappedVerifyContext(context);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.params).toEqual([APPROVAL_ID]);
    expect(selected[0]?.text).toContain("WHERE a.id = $1 LIMIT 1");
    expectNarrowVerifySql(selected[0]!.text);
  });

  it("reads latest failure context through the narrow projection", async () => {
    const { pool, queries } = createRecordingPool((text) =>
      text.startsWith("SELECT p.id AS patch_id") ? [NARROW_ROW] : [],
    );
    const repository = createVerifyProdRepository(pool);

    const context = await repository.findLatestForFailure(
      TENANT_ID,
      FAILURE_ID,
    );

    expectMappedVerifyContext(context);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.params).toEqual([FAILURE_ID]);
    expect(selected[0]?.text).toContain(
      "WHERE p.failure_id = $1 ORDER BY p.created_at DESC, p.id DESC LIMIT 1",
    );
    expectNarrowVerifySql(selected[0]!.text);
  });

  it("refreshes already-verified contexts through the narrow projection", async () => {
    const { pool, queries } = createRecordingPool((text) => {
      if (text.startsWith("SELECT id, failure_id, status FROM patches")) {
        return [{ id: PATCH_ID, failure_id: FAILURE_ID, status: "verified" }];
      }
      if (text.startsWith("SELECT p.id AS patch_id")) return [NARROW_ROW];
      return [];
    });
    const repository = createVerifyProdRepository(pool);

    const outcome = await repository.markVerified({
      tenantId: TENANT_ID,
      patchId: PATCH_ID,
      verifiedAt: "2026-03-05T10:12:00.000Z",
      verifiedExecutionId: "exec-new",
      mttrMs: 4_320_000,
    });

    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expectMappedVerifyContext(outcome.context);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expectNarrowVerifySql(selected[0]!.text);
  });
});

describe("approval context projection", () => {
  const DIAGNOSIS_ROW = {
    id: DIAGNOSIS_ID,
    tenant_id: TENANT_ID,
    failure_id: FAILURE_ID,
    failure_class: "rate_limit",
    summary: "HTTP 429",
    root_cause: "Upstream rate limited",
    confidence: 0.9,
    rule_hits: ["http_429"],
    evidence: [
      {
        kind: "node_error",
        node: "HTTP Request",
        path: "nodes.HTTP Request.retryOnFail",
        quote: "HTTP 429 Too Many Requests",
      },
    ],
    model: "rules",
    mode: "rules",
    affected_nodes: ["HTTP Request"],
    recommended_fix: "Retry with backoff",
    complex: false,
    created_at: "2026-03-05T09:05:00.000Z",
  };
  const REPLAY_ROW = {
    id: REPLAY_ID,
    tenant_id: TENANT_ID,
    failure_id: FAILURE_ID,
    patch_id: PATCH_ID,
    status: "passed",
    runner_type: "runner",
    assertions: [
      {
        name: "failing_node_succeeds",
        type: "failing_node_succeeds",
        passed: true,
        message: "HTTP Request recovered",
      },
    ],
    outcome: "passed",
    mocked_calls: 1,
    violations: 0,
    logs_object_key: null,
    duration_ms: 120,
    started_at: null,
    completed_at: null,
    result: {},
    created_at: "2026-03-05T09:15:00.000Z",
  };
  const FULL_ROW: Record<string, unknown> = {
    ...NARROW_ROW,
    diagnosis_row: DIAGNOSIS_ROW,
    replay_row: REPLAY_ROW,
  };

  function expectFullApprovalSql(text: string): void {
    const lower = text.toLowerCase();
    expect(lower).toContain("dg.diagnosis_row as diagnosis_row");
    expect(lower).toContain("rp.replay_row as replay_row");
    expect(lower).toContain("select to_jsonb(d) as diagnosis_row");
    expect(lower).toContain("from diagnoses d");
    expect(lower).toContain("select to_jsonb(r) as replay_row");
    expect(lower).toContain("from replays r");
  }

  function expectMappedApprovalContext(
    context: ApprovalPatchContext | null,
  ): void {
    expect(context?.id).toBe(PATCH_ID);
    expect(context?.diagnosis).toMatchObject({
      id: DIAGNOSIS_ID,
      failureClass: "rate_limit",
      rootCause: "Upstream rate limited",
      ruleHits: ["http_429"],
    });
    expect(context?.latestReplay).toMatchObject({
      id: REPLAY_ID,
      status: "passed",
      outcome: "passed",
      runnerType: "runner",
      mockedCalls: 1,
      violations: 0,
      durationMs: 120,
      assertions: [
        {
          name: "failing_node_succeeds",
          type: "failing_node_succeeds",
          passed: true,
          message: "HTTP Request recovered",
        },
      ],
    });
  }

  it("keeps materializing diagnosis and replay JSON for approval detail reads", async () => {
    const { pool, queries } = createRecordingPool((text) =>
      text.startsWith("SELECT p.id AS patch_id") ? [FULL_ROW] : [],
    );
    const repository = createApprovalRepository(pool);

    const context = await repository.findPatchContext(TENANT_ID, PATCH_ID);

    expectMappedApprovalContext(context);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.params).toEqual([PATCH_ID]);
    expect(selected[0]?.text).toContain("WHERE p.id = $1 LIMIT 1");
    expectFullApprovalSql(selected[0]!.text);
  });

  it("keeps materializing diagnosis and replay JSON for approval queue reads", async () => {
    const { pool, queries } = createRecordingPool((text) =>
      text.startsWith("SELECT p.id AS patch_id") ? [FULL_ROW] : [],
    );
    const repository = createApprovalRepository(pool);

    const queue = await repository.listQueue(TENANT_ID);

    expect(queue).toHaveLength(1);
    expectMappedApprovalContext(queue[0] ?? null);
    const selected = contextQueries(queries);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.params).toEqual([]);
    expect(selected[0]?.text).toContain(
      "ORDER BY p.created_at DESC, p.id DESC LIMIT 100",
    );
    expectFullApprovalSql(selected[0]!.text);
  });
});
