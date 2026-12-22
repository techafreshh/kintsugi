import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import {
  serializeFailureDetail,
  serializeFailureListEntry,
} from "../apps/server/src/api/failure-view.js";
import {
  createFailureService,
  type FailureDetailData,
  type FailureDetailEntry,
  type FailureListEntry,
  type FailureListFilters,
  type FailureListRow,
  type FailureRecord,
  type FailureRepository,
  type RollbackProposal,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN_A = "recurrence-api-session";
const FAILURE_ID = "44444444-4444-4444-8444-444444444441";
const PRIOR_ID = "44444444-4444-4444-8444-444444444440";
const ORIGINAL_ID = "44444444-4444-4444-8444-444444444439";
const PATCH_ID = "77777777-7777-4777-8777-777777777771";
const FINGERPRINT = "a".repeat(64);

function proposal(): RollbackProposal {
  return {
    status: "proposed",
    action: "rollback",
    reason: "recurrence",
    failure_id: FAILURE_ID,
    prior_failure_id: PRIOR_ID,
    original_failure_id: ORIGINAL_ID,
    linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
    target_failure_id: ORIGINAL_ID,
    prior_failure_status: "patched",
    patch_id: PATCH_ID,
    target_patch_id: PATCH_ID,
    prior_patch_id: PATCH_ID,
    prior_patch_status: "published",
    fingerprint: FINGERPRINT,
    rollback_endpoint: `/api/patches/${PATCH_ID}/rollback`,
    proposed_at: "2026-05-01T12:00:00.000Z",
    created_at: "2026-05-01T12:00:00.000Z",
    requires_approval: true,
    message: "Recurring failure matches a prior repair; rollback is proposed.",
  };
}

function failureRecord(overrides: Partial<FailureRecord> = {}): FailureRecord {
  return {
    id: FAILURE_ID,
    tenantId: TENANT_A,
    instanceId: null,
    workflowId: "wf-accept-001",
    executionId: "exec-1",
    status: "new",
    artifactKey: null,
    payloadObjectKey: null,
    timeline: null,
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    errorMessage: "429 Too Many Requests",
    payload: { lastNodeExecuted: "HTTP Request" },
    captureCompletedAt: null,
    fingerprint: FINGERPRINT,
    priorFailureId: PRIOR_ID,
    rollbackProposal: proposal(),
    rollbackProposedAt: "2026-05-01T12:00:00.000Z",
    createdAt: "2026-05-01T11:00:00.000Z",
    updatedAt: "2026-05-01T12:00:00.000Z",
    ...overrides,
  };
}

describe("failure recurrence serialization", () => {
  it("exposes link aliases, prior summary, rollback proposal, and nested recurrence on detail", () => {
    const entry: FailureDetailEntry = {
      failure: failureRecord(),
      fingerprint: FINGERPRINT,
      diagnosis: null,
      patches: [],
      replays: [],
      auditEvents: [],
      traces: [],
    };
    const serialized = serializeFailureDetail(entry);
    expect(serialized).toMatchObject({
      id: FAILURE_ID,
      fingerprint: FINGERPRINT,
      prior_failure_id: PRIOR_ID,
      linked_failure_id: PRIOR_ID,
      recurrence_of: PRIOR_ID,
      previous_failure_id: PRIOR_ID,
      original_failure_id: ORIGINAL_ID,
      first_failure_id: ORIGINAL_ID,
      root_failure_id: ORIGINAL_ID,
      linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
      prior_failure: {
        id: PRIOR_ID,
        status: "patched",
        patch_id: PATCH_ID,
        patch_status: "published",
        fingerprint: FINGERPRINT,
      },
      rollback_proposal: proposal(),
      rollback_proposed: true,
      rollback_proposed_at: "2026-05-01T12:00:00.000Z",
      rollback_patch_id: PATCH_ID,
      rollback_target_patch_id: PATCH_ID,
      recurrence: {
        prior_failure_id: PRIOR_ID,
        linked_failure_id: PRIOR_ID,
        recurrence_of: PRIOR_ID,
        previous_failure_id: PRIOR_ID,
        original_failure_id: ORIGINAL_ID,
        first_failure_id: ORIGINAL_ID,
        root_failure_id: ORIGINAL_ID,
        linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
        fingerprint: FINGERPRINT,
        rollback_proposed: true,
        rollback_proposed_at: "2026-05-01T12:00:00.000Z",
        rollback_patch_id: PATCH_ID,
        rollback_target_patch_id: PATCH_ID,
        rollback_proposal: proposal(),
      },
    });
  });

  it("prefers live prior failure and patch state over the stored proposal snapshot", () => {
    const record = failureRecord({
      priorFailureState: { status: "verified", patchStatus: "rolled_back" },
    });
    const detail = serializeFailureDetail({
      failure: record,
      fingerprint: FINGERPRINT,
      diagnosis: null,
      patches: [],
      replays: [],
      auditEvents: [],
      traces: [],
    });
    const liveProposal: RollbackProposal = {
      ...proposal(),
      prior_failure_status: "verified",
      prior_patch_status: "rolled_back",
    };
    expect(detail).toMatchObject({
      prior_failure: {
        id: PRIOR_ID,
        status: "verified",
        patch_id: PATCH_ID,
        patch_status: "rolled_back",
        fingerprint: FINGERPRINT,
      },
      rollback_proposal: liveProposal,
      recurrence: {
        prior_failure: {
          id: PRIOR_ID,
          status: "verified",
          patch_id: PATCH_ID,
          patch_status: "rolled_back",
          fingerprint: FINGERPRINT,
        },
        rollback_proposal: liveProposal,
      },
    });
    expect(
      (detail.rollback_proposal as RollbackProposal).prior_failure_status,
    ).toBe("verified");
    expect(
      (detail.rollback_proposal as RollbackProposal).prior_patch_status,
    ).toBe("rolled_back");

    const listEntry = serializeFailureListEntry({
      failure: record,
      fingerprint: FINGERPRINT,
    });
    expect(listEntry.prior_failure).toMatchObject({
      id: PRIOR_ID,
      status: "verified",
      patch_status: "rolled_back",
    });
    expect(listEntry.recurrence.prior_failure).toMatchObject({
      id: PRIOR_ID,
      status: "verified",
      patch_status: "rolled_back",
    });
    expect(listEntry.rollback_proposal).toEqual(liveProposal);
    expect(listEntry.recurrence.rollback_proposal).toEqual(liveProposal);
  });

  it("suppresses an orphaned rollback proposal when prior failure id is null", () => {
    const orphan = failureRecord({
      priorFailureId: null,
      rollbackProposal: proposal(),
      rollbackProposedAt: "2026-05-01T12:00:00.000Z",
    });
    const cleared = {
      prior_failure_id: null,
      linked_failure_id: null,
      recurrence_of: null,
      previous_failure_id: null,
      original_failure_id: null,
      first_failure_id: null,
      root_failure_id: null,
      linked_failure_ids: [],
      prior_failure: null,
      rollback_proposal: null,
      rollback_proposed: false,
      rollback_proposed_at: null,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
    };

    const listEntry = serializeFailureListEntry({
      failure: orphan,
      fingerprint: FINGERPRINT,
    });
    expect(listEntry).toMatchObject(cleared);
    expect(listEntry.recurrence).toMatchObject(cleared);

    const detail = serializeFailureDetail({
      failure: orphan,
      fingerprint: FINGERPRINT,
      diagnosis: null,
      patches: [],
      replays: [],
      auditEvents: [],
      traces: [],
    });
    expect(detail).toMatchObject(cleared);
    expect(detail.recurrence).toMatchObject(cleared);
  });

  it("exposes the same recurrence fields on list entries and safe defaults when absent", () => {
    const linked: FailureListEntry = {
      failure: failureRecord(),
      fingerprint: FINGERPRINT,
    };
    const serialized = serializeFailureListEntry(linked);
    expect(serialized.prior_failure_id).toBe(PRIOR_ID);
    expect(serialized.rollback_proposed).toBe(true);
    expect(serialized.rollback_patch_id).toBe(PATCH_ID);
    expect(serialized.recurrence.prior_failure_id).toBe(PRIOR_ID);

    const plain = serializeFailureListEntry({
      failure: failureRecord({
        priorFailureId: undefined,
        rollbackProposal: undefined,
        rollbackProposedAt: undefined,
        fingerprint: undefined,
      }),
      fingerprint: FINGERPRINT,
    });
    expect(plain).toMatchObject({
      prior_failure_id: null,
      linked_failure_id: null,
      original_failure_id: null,
      linked_failure_ids: [],
      prior_failure: null,
      rollback_proposal: null,
      rollback_proposed: false,
      rollback_proposed_at: null,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      recurrence: {
        prior_failure_id: null,
        original_failure_id: null,
        linked_failure_ids: [],
        rollback_proposed: false,
        rollback_proposal: null,
      },
    });
  });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }
  async verifySession(token: string): Promise<AuthContext | null> {
    if (token !== TOKEN_A) return null;
    return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
  }
  async logout(_token: string, _tenantId: string): Promise<void> {}
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook(): Promise<HookAuthResult> {
    return { status: "not_found" };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

class MemoryFailureRepository implements FailureRepository {
  constructor(private readonly record: FailureDetailData) {}
  async list(_tenantId: string, _filters: FailureListFilters): Promise<FailureListRow[]> {
    const { diagnosis, patches, replays, auditEvents, ...failure } = this.record;
    void diagnosis;
    void patches;
    void replays;
    void auditEvents;
    return [{ ...failure, latestDiagnosisClass: null }];
  }
  async findDetail(tenantId: string, failureId: string): Promise<FailureDetailData | null> {
    if (tenantId !== TENANT_A || failureId !== this.record.id) return null;
    return this.record;
  }
  async applyStatusTransition(
    _input: StatusTransitionInput,
  ): Promise<StatusTransitionResult> {
    return { status: "not_found" };
  }
}

const root = mkdtempSync(join(tmpdir(), "kintsugi-recurrence-api-"));
const artifactRoot = mkdtempSync(join(tmpdir(), "kintsugi-recurrence-store-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(artifactRoot, { recursive: true, force: true });
});

describe("failure recurrence HTTP payloads", () => {
  it("returns recurrence links and rollback fields from list and detail routes", async () => {
    const record: FailureDetailData = {
      ...failureRecord(),
      diagnosis: null,
      patches: [],
      replays: [],
      auditEvents: [],
      traces: [],
    };
    const app = createApp({
      auth: new FakeAuthService(),
      artifacts: new ArtifactStore({ root: artifactRoot }),
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({
        repository: new MemoryFailureRepository(record),
      }),
    });
    const headers = { cookie: `kintsugi_session=${TOKEN_A}` };

    const list = await app.request("/api/failures", { headers });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(listBody.failures[0]).toMatchObject({
      id: FAILURE_ID,
      prior_failure_id: PRIOR_ID,
      linked_failure_id: PRIOR_ID,
      recurrence_of: PRIOR_ID,
      rollback_proposed: true,
      rollback_patch_id: PATCH_ID,
      rollback_target_patch_id: PATCH_ID,
      prior_failure: {
        id: PRIOR_ID,
        status: "patched",
        patch_id: PATCH_ID,
        patch_status: "published",
      },
      rollback_proposal: proposal(),
    });
    expect(listBody.failures[0]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);

    const detail = await app.request(`/api/failures/${FAILURE_ID}`, { headers });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody).toMatchObject({
      id: FAILURE_ID,
      prior_failure_id: PRIOR_ID,
      original_failure_id: ORIGINAL_ID,
      linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
      rollback_proposed: true,
      rollback_proposed_at: "2026-05-01T12:00:00.000Z",
      rollback_proposal: proposal(),
    });
    expect(detailBody.recurrence).toMatchObject({
      prior_failure_id: PRIOR_ID,
      original_failure_id: ORIGINAL_ID,
      rollback_proposed: true,
      rollback_patch_id: PATCH_ID,
    });
  });

  it("returns a coherent cleared recurrence for an orphaned rollback proposal", async () => {
    const orphanRecord: FailureDetailData = {
      ...failureRecord({
        priorFailureId: null,
        rollbackProposal: proposal(),
        rollbackProposedAt: "2026-05-01T12:00:00.000Z",
      }),
      diagnosis: null,
      patches: [],
      replays: [],
      auditEvents: [],
      traces: [],
    };
    const app = createApp({
      auth: new FakeAuthService(),
      artifacts: new ArtifactStore({ root: artifactRoot }),
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({
        repository: new MemoryFailureRepository(orphanRecord),
      }),
    });
    const headers = { cookie: `kintsugi_session=${TOKEN_A}` };
    const cleared = {
      prior_failure_id: null,
      linked_failure_id: null,
      recurrence_of: null,
      previous_failure_id: null,
      original_failure_id: null,
      first_failure_id: null,
      root_failure_id: null,
      linked_failure_ids: [],
      prior_failure: null,
      rollback_proposal: null,
      rollback_proposed: false,
      rollback_proposed_at: null,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
    };

    const list = await app.request("/api/failures", { headers });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(listBody.failures[0]).toMatchObject(cleared);
    expect(listBody.failures[0]?.recurrence).toMatchObject(cleared);

    const detail = await app.request(`/api/failures/${FAILURE_ID}`, { headers });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody).toMatchObject(cleared);
    expect(detailBody.recurrence).toMatchObject(cleared);
  });
});
