import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canTransition,
  computeFailureFingerprint,
  createFailureService,
  evaluateTransition,
  extractLastNodeName,
  FAILURE_STATUSES,
  normalizeErrorClass,
  normalizeListStatusFilter,
  normalizeStatus,
  resolveErrorClass,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailureRecord,
  type FailureRepository,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../apps/server/src/failures/index.js";

const migrationSql = readFileSync(
  "apps/server/migrations/0008_failures_api.sql",
  "utf8",
);

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_FAILURE_ID = "55555555-5555-4555-8555-555555555555";

function makeFailure(overrides: Partial<FailureRecord> = {}): FailureRecord {
  return {
    id: FAILURE_ID,
    tenantId: TENANT_A,
    instanceId: "33333333-3333-4333-8333-333333333333",
    workflowId: "wf-1",
    executionId: "exec-1",
    status: "new",
    artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
    payloadObjectKey: null,
    timeline: [
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_in: 0,
        items_out: 1,
        error_message: "boom",
      },
      {
        name: "Never Runs",
        type: "n8n-nodes-base.set",
        status: "not_run",
        items_in: 1,
        items_out: 0,
        error_message: null,
      },
    ],
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    errorMessage: "boom",
    payload: { lastNodeExecuted: "HTTP Request" },
    captureCompletedAt: "2026-01-02T03:04:05.000Z",
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:06.000Z",
    ...overrides,
  };
}

function makeDetail(
  overrides: Partial<FailureDetailData> = {},
): FailureDetailData {
  const failure = makeFailure(overrides);
  return {
    ...failure,
    diagnosis: overrides.diagnosis ?? null,
    patches: overrides.patches ?? [],
    replays: overrides.replays ?? [],
    auditEvents: overrides.auditEvents ?? [],
  };
}

class FakeFailureRepository implements FailureRepository {
  readonly records = new Map<string, FailureDetailData>();
  readonly listCalls: Array<{ tenantId: string; filters: FailureListFilters }> = [];
  readonly transitions: StatusTransitionInput[] = [];
  listRows: FailureListRow[] = [];
  staleNext = false;

  add(detail: FailureDetailData): FailureDetailData {
    this.records.set(detail.id, detail);
    return detail;
  }

  async list(tenantId: string, filters: FailureListFilters): Promise<FailureListRow[]> {
    this.listCalls.push({ tenantId, filters });
    return this.listRows;
  }

  async findDetail(
    tenantId: string,
    failureId: string,
  ): Promise<FailureDetailData | null> {
    const record = this.records.get(failureId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return record;
  }

  async applyStatusTransition(
    input: StatusTransitionInput,
  ): Promise<StatusTransitionResult> {
    this.transitions.push(input);
    if (this.staleNext) {
      this.staleNext = false;
      return { status: "stale", currentStatus: "diagnosing" };
    }
    const current = this.records.get(input.failureId);
    if (current === undefined || current.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    const updated: FailureDetailData = {
      ...current,
      status: input.nextStatus,
      updatedAt: "2026-01-03T00:00:00.000Z",
    };
    this.records.set(input.failureId, updated);
    return { status: "ok", failure: updated };
  }
}

describe("failure API migration contract", () => {
  it("widens workflow_id to text, drops the FK, and adds filter/detail indexes", () => {
    expect(migrationSql).toMatch(
      /ALTER TABLE failures DROP CONSTRAINT IF EXISTS failures_workflow_id_fkey;/i,
    );
    expect(migrationSql).toMatch(
      /ALTER COLUMN workflow_id TYPE text USING workflow_id::text/i,
    );
    for (const index of [
      "failures_tenant_status_created_idx",
      "failures_tenant_instance_idx",
      "failures_tenant_workflow_idx",
      "diagnoses_failure_created_idx",
      "patches_failure_created_idx",
      "replays_failure_created_idx",
      "audit_events_failure_created_idx",
    ]) {
      expect(migrationSql, index).toContain(`CREATE INDEX IF NOT EXISTS ${index}`);
    }
    expect(migrationSql).not.toMatch(/CREATE TABLE/i);
  });
});

describe("failure lifecycle state machine", () => {
  it("normalizes status and stage aliases", () => {
    expect(normalizeStatus("awaiting-approval")).toBe("awaiting_approval");
    expect(normalizeStatus("Awaiting Approval")).toBe("awaiting_approval");
    expect(normalizeStatus("awaitingApproval")).toBe("awaiting_approval");
    expect(normalizeStatus("DISMISSED")).toBe("dismissed");
    expect(normalizeStatus("published")).toBe("published");
    expect(normalizeStatus("rolled-back")).toBe("rolled_back");
    expect(normalizeStatus("rolledBack")).toBe("rolled_back");
    expect(normalizeStatus("replay_failed")).toBe("replay_failed");
    expect(normalizeStatus("Replay Failed")).toBe("replay_failed");
    expect(normalizeStatus("replayFailed")).toBe("replay_failed");
    expect(normalizeStatus("replayfailed")).toBe("replay_failed");
    expect(normalizeStatus("REPLAYFAILED")).toBe("replay_failed");
    expect(FAILURE_STATUSES).toContain("replay_failed");
    expect(new Set(FAILURE_STATUSES).size).toBe(FAILURE_STATUSES.length);
    for (const pill of [
      "patch_ready",
      "replaying",
      "replay_passed",
      "publishing",
      "PATCH_READY",
      "replay_passed",
    ]) {
      expect(normalizeStatus(pill), pill).toBeNull();
    }
    expect(normalizeStatus("bogus")).toBeNull();
    expect(normalizeStatus(42)).toBeNull();
  });

  it("maps list filter tokens onto persisted failure status groups", () => {
    const mapping: Array<[string, string[] | null]> = [
      ["new", ["new", "received"]],
      ["received", ["new", "received"]],
      ["diagnosing", ["diagnosing"]],
      ["diagnosed", ["diagnosed"]],
      ["patch_ready", ["patched", "patching"]],
      ["patched", ["patched", "patching"]],
      ["patching", ["patched", "patching"]],
      ["replaying", ["verifying"]],
      ["verifying", ["verifying"]],
      ["replay_failed", ["replay_failed", "failed"]],
      ["replayFailed", ["replay_failed", "failed"]],
      ["failed", ["replay_failed", "failed"]],
      ["awaiting-approval", ["awaiting_approval", "flagged"]],
      ["awaiting_approval", ["awaiting_approval", "flagged"]],
      ["flagged", ["awaiting_approval", "flagged"]],
      ["published", ["published", "promoted"]],
      ["promoted", ["published", "promoted"]],
      ["verified", ["verified"]],
      ["rolled_back", ["rolled_back", "reverted"]],
      ["reverted", ["rolled_back", "reverted"]],
      ["dismissed", ["dismissed", "rejected"]],
      ["rejected", ["dismissed", "rejected"]],
      ["replay_passed", null],
      ["publishing", null],
      ["bogus", null],
      ["   ", null],
    ];
    for (const [input, expected] of mapping) {
      expect(normalizeListStatusFilter(input), input).toEqual(expected);
    }
    expect(normalizeListStatusFilter(42)).toBeNull();
  });

  it("allows every owned edge with its stage", () => {
    const cases: Array<[string, string, string]> = [
      ["new", "diagnosing", "capture"],
      ["received", "diagnosing", "capture"],
      ["diagnosing", "diagnosed", "diagnosis"],
      ["diagnosing", "failed", "diagnosis"],
      ["diagnosed", "patching", "patch"],
      ["patching", "patched", "patch"],
      ["patched", "verifying", "verify"],
      ["verifying", "verified", "verify"],
      ["verifying", "failed", "verify"],
      ["verified", "awaiting_approval", "promotion"],
      ["verified", "promoted", "promotion"],
      ["awaiting_approval", "promoted", "approval"],
      ["awaiting_approval", "rejected", "approval"],
      ["patched", "published", "approval"],
      ["awaiting_approval", "published", "approval"],
      ["verified", "published", "approval"],
      ["published", "verified", "verify"],
      ["published", "rolled_back", "revert"],
      ["verified", "rolled_back", "revert"],
      ["promoted", "reverted", "revert"],
      ["new", "failed", "pipeline"],
      ["patched", "failed", "pipeline"],
      ["failed", "dismissed", "api"],
      ["replay_failed", "dismissed", "api"],
    ];
    for (const [from, to, stage] of cases) {
      const evaluation = evaluateTransition(from, to);
      expect(evaluation, `${from}->${to}`).toMatchObject({
        ok: true,
        from,
        to,
        stage,
      });
      expect(canTransition(from, to, stage), `${from}->${to} stage`).toBe(true);
    }
  });

  it("rejects missing or wrong-stage edges with a conflict", () => {
    expect(evaluateTransition("verified", "diagnosing")).toEqual({
      ok: false,
      code: "invalid_transition",
      from: "verified",
      to: "diagnosing",
    });
    expect(evaluateTransition("verified", "diagnosing", "diagnosis")).toEqual({
      ok: false,
      code: "invalid_transition",
      from: "verified",
      to: "diagnosing",
    });
    expect(evaluateTransition("new", "diagnosing", "diagnosis")).toEqual({
      ok: false,
      code: "stage_not_owner",
      from: "new",
      to: "diagnosing",
    });
    expect(evaluateTransition("failed", "dismissed", "capture")).toEqual({
      ok: false,
      code: "stage_not_owner",
      from: "failed",
      to: "dismissed",
    });
    for (const status of ["published", "verified", "rolled_back"]) {
      expect(evaluateTransition(status, "dismissed")).toEqual({
        ok: false,
        code: "invalid_transition",
        from: status,
        to: "dismissed",
      });
      expect(
        evaluateTransition(status, "dismissed", "api").ok,
        `${status}->dismissed must stay blocked`,
      ).toBe(false);
    }
    expect(evaluateTransition("replay_failed", "dismissed", "capture")).toEqual({
      ok: false,
      code: "stage_not_owner",
      from: "replay_failed",
      to: "dismissed",
    });
    expect(evaluateTransition("new", "replay_failed")).toEqual({
      ok: false,
      code: "invalid_transition",
      from: "new",
      to: "replay_failed",
    });
    expect(evaluateTransition("replay_failed", "diagnosing")).toEqual({
      ok: false,
      code: "invalid_transition",
      from: "replay_failed",
      to: "diagnosing",
    });
    expect(evaluateTransition("replay_failed", "failed")).toEqual({
      ok: false,
      code: "invalid_transition",
      from: "replay_failed",
      to: "failed",
    });
    expect(evaluateTransition("new", "dismissed", "user")).toMatchObject({
      ok: true,
      stage: "api",
    });
    expect(evaluateTransition("rejected", "promoted").ok).toBe(false);
    expect(evaluateTransition("dismissed", "new").ok).toBe(false);
    expect(evaluateTransition("new", "bogus").ok).toBe(false);
    expect(canTransition("verified", "diagnosing")).toBe(false);
  });
});

describe("failure fingerprinting", () => {
  it("normalizes error classes so spellings match and hashes deterministically", () => {
    expect(normalizeErrorClass("TimeoutError")).toBe("timeouterror");
    expect(normalizeErrorClass("timeout_error")).toBe("timeouterror");
    expect(normalizeErrorClass("Timeout Error")).toBe("timeouterror");
    expect(normalizeErrorClass("ETIMEDOUT: socket hang up")).toBe(
      "etimedoutsockethangup",
    );

    const base = computeFailureFingerprint({
      workflowId: "wf-1",
      lastNode: "HTTP Request",
      errorClass: "TimeoutError",
    });
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(
      computeFailureFingerprint({
        workflowId: "wf-1",
        lastNode: "HTTP Request",
        errorClass: "timeout_error",
      }),
    ).toBe(base);
    expect(
      computeFailureFingerprint({
        workflowId: "wf-2",
        lastNode: "HTTP Request",
        errorClass: "TimeoutError",
      }),
    ).not.toBe(base);
    expect(
      computeFailureFingerprint({
        workflowId: "wf-1",
        lastNode: "Set Values",
        errorClass: "TimeoutError",
      }),
    ).not.toBe(base);
    expect(
      computeFailureFingerprint({
        workflowId: "wf-1",
        lastNode: "HTTP Request",
        errorClass: "ConnectionError",
      }),
    ).not.toBe(base);
  });

  it("selects the last executed timeline node and falls back to payload metadata", () => {
    const timeline = [
      {
        name: "First",
        type: "unknown",
        status: "success",
        items_in: 0,
        items_out: 1,
        error_message: null,
      },
      {
        name: "Second",
        type: "unknown",
        status: "error",
        items_in: 1,
        items_out: 0,
        error_message: "boom",
      },
      {
        name: "Third",
        type: "unknown",
        status: "not_run",
        items_in: 0,
        items_out: 0,
        error_message: null,
      },
    ];
    expect(extractLastNodeName(timeline, {})).toBe("Second");
    expect(
      extractLastNodeName(
        timeline.map((node) => ({ ...node, status: "not_run" })),
        {},
      ),
    ).toBe("Third");
    expect(extractLastNodeName(null, { lastNodeExecuted: "Hook Node" })).toBe(
      "Hook Node",
    );
    expect(extractLastNodeName([], { lastNode: "Fallback" })).toBe("Fallback");
    expect(extractLastNodeName([], {})).toBeNull();
  });

  it("prefers diagnosis class, then payload error class, then the error message", () => {
    expect(
      resolveErrorClass("TimeoutError", { failure_class: "Other" }, "message"),
    ).toBe("TimeoutError");
    expect(
      resolveErrorClass(null, { failure_class: "RateLimitError" }, "message"),
    ).toBe("RateLimitError");
    expect(
      resolveErrorClass(null, { error: { name: "AuthError" } }, "message"),
    ).toBe("AuthError");
    expect(resolveErrorClass(null, {}, "plain message")).toBe("plain message");
    expect(resolveErrorClass(null, {}, null)).toBeNull();
  });
});

describe("failure service use cases", () => {
  it("normalizes list filters and returns empty for unknown status or bad instance UUID", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });

    const emptyStatus = await service.list(TENANT_A, { status: "bogus" });
    expect(emptyStatus).toEqual({ ok: true, failures: [] });
    expect(await service.list(TENANT_A, { status: "replay_passed" })).toEqual({
      ok: true,
      failures: [],
    });
    expect(await service.list(TENANT_A, { status: "publishing" })).toEqual({
      ok: true,
      failures: [],
    });
    expect(repository.listCalls).toHaveLength(0);

    const emptyInstance = await service.list(TENANT_A, {
      instance: "not-a-uuid",
    });
    expect(emptyInstance).toEqual({ ok: true, failures: [] });
    expect(repository.listCalls).toHaveLength(0);

    expect(await service.list(TENANT_A, { from: "nope" })).toEqual({
      ok: false,
      error: "invalid_request",
    });

    await service.list(TENANT_A, {
      status: "awaiting-approval",
      instance_id: "33333333-3333-4333-8333-333333333333",
      workflow_id: "wf-1",
      created_after: "2026-01-01T00:00:00Z",
      created_before: "2026-01-31",
    });
    expect(repository.listCalls[0]).toEqual({
      tenantId: TENANT_A,
      filters: {
        statuses: ["awaiting_approval", "flagged"],
        instanceId: "33333333-3333-4333-8333-333333333333",
        workflowId: "wf-1",
        from: "2026-01-01T00:00:00.000Z",
        to: "2026-01-31T23:59:59.999Z",
      },
    });

    await service.list(TENANT_A, { status: "replay_failed" });
    expect(repository.listCalls[1]).toEqual({
      tenantId: TENANT_A,
      filters: {
        statuses: ["replay_failed", "failed"],
        instanceId: null,
        workflowId: null,
        from: null,
        to: null,
      },
    });

    await service.list(TENANT_A, { status: "replayFailed" });
    expect(repository.listCalls[2]).toEqual({
      tenantId: TENANT_A,
      filters: {
        statuses: ["replay_failed", "failed"],
        instanceId: null,
        workflowId: null,
        from: null,
        to: null,
      },
    });

    await service.list(TENANT_A, { status: "patch_ready" });
    expect(repository.listCalls[3]).toEqual({
      tenantId: TENANT_A,
      filters: {
        statuses: ["patched", "patching"],
        instanceId: null,
        workflowId: null,
        from: null,
        to: null,
      },
    });

    await service.list(TENANT_A, { status: "patched" });
    expect(repository.listCalls[4]?.filters.statuses).toEqual([
      "patched",
      "patching",
    ]);

    await service.list(TENANT_A, { status: "replaying" });
    expect(repository.listCalls[5]).toEqual({
      tenantId: TENANT_A,
      filters: {
        statuses: ["verifying"],
        instanceId: null,
        workflowId: null,
        from: null,
        to: null,
      },
    });

    await service.list(TENANT_A, { status: "rejected" });
    expect(repository.listCalls[6]?.filters.statuses).toEqual([
      "dismissed",
      "rejected",
    ]);

    await service.list(TENANT_A, { status: "dismissed" });
    expect(repository.listCalls[7]?.filters.statuses).toEqual([
      "dismissed",
      "rejected",
    ]);

    await service.list(TENANT_A, { status: "failed" });
    expect(repository.listCalls[8]?.filters.statuses).toEqual([
      "replay_failed",
      "failed",
    ]);

    await service.list(TENANT_A, { status: "patching" });
    expect(repository.listCalls[9]?.filters.statuses).toEqual([
      "patched",
      "patching",
    ]);

    await service.list(TENANT_A, { status: "received" });
    expect(repository.listCalls[10]?.filters.statuses).toEqual([
      "new",
      "received",
    ]);
  });

  it("enriches list and detail entries with deterministic fingerprints", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    const timeline = [
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_in: 0,
        items_out: 1,
        error_message: "boom",
      },
    ];
    repository.listRows = [
      {
        ...makeFailure({
          timeline,
          errorMessage: "boom",
          payload: { lastNodeExecuted: "HTTP Request" },
        }),
        latestDiagnosisClass: "TimeoutError",
      },
    ];
    const list = await service.list(TENANT_A, { status: "new" });
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("expected list ok");
    const expected = computeFailureFingerprint({
      workflowId: "wf-1",
      lastNode: "HTTP Request",
      errorClass: "TimeoutError",
    });
    expect(list.failures[0]?.fingerprint).toBe(expected);
    expect(list.failures[0]?.failure).not.toHaveProperty("latestDiagnosisClass");

    repository.add(
      makeDetail({
        timeline,
        diagnosis: {
          id: "66666666-6666-4666-8666-666666666666",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          failureClass: "Timeout Error",
          summary: "timed out",
          confidence: 0.9,
          createdAt: "2026-01-03T00:00:00.000Z",
        },
      }),
    );
    const detail = await service.detail(TENANT_A, FAILURE_ID);
    expect(detail.ok).toBe(true);
    if (!detail.ok) throw new Error("expected detail ok");
    expect(detail.failure.fingerprint).toBe(expected);
    expect(detail.failure.diagnosis?.failureClass).toBe("Timeout Error");
  });

  it("scrubs legacy secret quotes from diagnosis evidence on detail reads without mutating rows", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    const secret = "legacy-secret-key-1234567890abcdef";
    const stored = makeDetail({
      diagnosis: {
        id: "66666666-6666-4666-8666-666666666666",
        tenantId: TENANT_A,
        failureId: FAILURE_ID,
        failureClass: "credential_or_permission",
        summary: "HTTP 401",
        confidence: 0.96,
        createdAt: "2026-01-03T00:00:00.000Z",
        evidence: [
          {
            kind: "node_error",
            node: "Map",
            path: "body",
            quote: `HTTP 401: invalid api_key=${secret}`,
          },
        ],
      },
    });
    repository.add(stored);
    const detail = await service.detail(TENANT_A, FAILURE_ID);
    expect(detail.ok).toBe(true);
    if (!detail.ok) throw new Error("expected detail ok");
    const evidence = detail.failure.diagnosis?.evidence ?? [];
    const serialized = JSON.stringify(evidence);
    expect(serialized).toContain("[REDACTED]");
    expect(serialized).not.toContain(secret);
    expect(stored.diagnosis?.evidence?.[0]?.quote).toContain(secret);
  });

  it("returns not_found for malformed, unknown, and cross-tenant detail ids", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    repository.add(makeDetail());
    expect(await service.detail(TENANT_A, "not-a-uuid")).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await service.detail(TENANT_A, OTHER_FAILURE_ID)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await service.detail(TENANT_B, FAILURE_ID)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("dismisses once with the api stage and is idempotent once dismissed", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    repository.add(makeDetail());

    const dismissed = await service.dismiss(TENANT_A, FAILURE_ID);
    expect(dismissed.ok).toBe(true);
    if (!dismissed.ok) throw new Error("expected dismiss ok");
    expect(dismissed.failure.failure.status).toBe("dismissed");
    expect(repository.transitions).toEqual([
      {
        tenantId: TENANT_A,
        failureId: FAILURE_ID,
        expectedStatus: "new",
        nextStatus: "dismissed",
        stage: "api",
      },
    ]);

    const again = await service.dismiss(TENANT_A, FAILURE_ID);
    expect(again.ok).toBe(true);
    expect(repository.transitions).toHaveLength(1);
    expect(await service.dismiss(TENANT_A, "bad-id")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("dismisses replay_failed failures through the api stage", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    repository.add(makeDetail({ status: "replay_failed" }));

    const outcome = await service.dismiss(TENANT_A, FAILURE_ID);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected dismiss ok");
    expect(outcome.failure.failure.status).toBe("dismissed");
    expect(repository.transitions).toEqual([
      {
        tenantId: TENANT_A,
        failureId: FAILURE_ID,
        expectedStatus: "replay_failed",
        nextStatus: "dismissed",
        stage: "api",
      },
    ]);
  });

  it("blocks dismissing published, verified, or rolled_back failures", async () => {
    for (const status of ["published", "verified", "rolled_back"]) {
      const repository = new FakeFailureRepository();
      const service = createFailureService({ repository });
      repository.add(makeDetail({ status }));
      const outcome = await service.dismiss(TENANT_A, FAILURE_ID);
      expect(outcome, status).toEqual({
        ok: false,
        error: "conflict",
        code: "invalid_transition",
        from: status,
        to: "dismissed",
      });
      expect(repository.transitions).toHaveLength(0);
    }
  });

  it("guards transitions by edge and stage and normalizes the transition body", async () => {
    const repository = new FakeFailureRepository();
    const service = createFailureService({ repository });
    repository.add(makeDetail({ status: "verified" }));

    const rejected = await service.transition(TENANT_A, FAILURE_ID, {
      status: "diagnosing",
    });
    expect(rejected).toEqual({
      ok: false,
      error: "conflict",
      code: "invalid_transition",
      from: "verified",
      to: "diagnosing",
    });
    expect(repository.transitions).toHaveLength(0);

    expect(
      await service.transition(TENANT_A, FAILURE_ID, { to: "" }),
    ).toEqual({ ok: false, error: "invalid_request" });
    expect(
      await service.transition(TENANT_A, FAILURE_ID, { status: 42 }),
    ).toEqual({ ok: false, error: "invalid_request" });

    repository.add(makeDetail({ id: OTHER_FAILURE_ID, status: "new" }));
    const wrongStage = await service.transition(TENANT_A, OTHER_FAILURE_ID, {
      to: "diagnosing",
      stage: "diagnosis",
    });
    expect(wrongStage).toEqual({
      ok: false,
      error: "conflict",
      code: "stage_not_owner",
      from: "new",
      to: "diagnosing",
    });

    const allowed = await service.transition(TENANT_A, OTHER_FAILURE_ID, {
      next_status: "diagnosing",
      stage: "capture",
    });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) throw new Error("expected transition ok");
    expect(allowed.failure.failure.status).toBe("diagnosing");
    expect(repository.transitions).toHaveLength(1);
    expect(repository.transitions[0]).toMatchObject({
      nextStatus: "diagnosing",
      stage: "capture",
    });

    repository.staleNext = true;
    const stale = await service.transition(TENANT_A, OTHER_FAILURE_ID, {
      status: "diagnosing",
    });
    expect(stale).toMatchObject({
      ok: false,
      error: "conflict",
      code: "invalid_transition",
    });
  });
});
