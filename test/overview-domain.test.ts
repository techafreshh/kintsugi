import { describe, expect, it } from "vitest";
import {
  buildOverview,
  createOverviewService,
  FIX_READY_STATUSES,
  INBOX_LIMIT,
  INBOX_STATUSES,
  normalizeOverviewQuery,
  RECENT_LIMIT,
} from "../apps/server/src/overview/index.js";
import type {
  OverviewFailureRow,
  OverviewInstance,
  OverviewReplayRow,
  OverviewRepository,
} from "../apps/server/src/overview/index.js";

/**
 * Overview domain contracts (issue #412): window boundary inclusion,
 * fix-ready/verified/replay semantics, MTTR and top-workflow delegation,
 * recent/inbox limits and ordering, instance filtering, query validation,
 * and service repository delegation.
 */

const NOW = "2026-04-15T12:00:00.000Z";
const INSTANCE_A = "11111111-1111-4111-8111-111111111111";
const INSTANCE_B = "22222222-2222-4222-8222-222222222222";

function failure(
  overrides: Partial<OverviewFailureRow> = {},
): OverviewFailureRow {
  return {
    id: "failure-1",
    instanceId: INSTANCE_A,
    workflowId: "wf-alpha",
    workflowName: "Alpha Sync",
    status: "new",
    errorMessage: "boom",
    createdAt: "2026-04-15T11:00:00.000Z",
    updatedAt: "2026-04-15T11:05:00.000Z",
    mttrMs: null,
    ...overrides,
  };
}

function replay(
  overrides: Partial<OverviewReplayRow> = {},
): OverviewReplayRow {
  return {
    id: "replay-1",
    status: "passed",
    outcome: "passed",
    createdAt: "2026-04-15T11:00:00.000Z",
    instanceId: INSTANCE_A,
    ...overrides,
  };
}

function instance(
  overrides: Partial<OverviewInstance> = {},
): OverviewInstance {
  return {
    id: INSTANCE_A,
    label: "Production n8n",
    status: "active",
    healthStatus: "healthy",
    ...overrides,
  };
}

describe("overview aggregation", () => {
  it("returns zero counters and empty slices for an empty tenant", () => {
    const overview = buildOverview({
      failures: [],
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(overview).toEqual({
      generatedAt: NOW,
      instanceId: null,
      counters: {
        failures24h: 0,
        failures7d: 0,
        fixReady: 0,
        replayPassed: 0,
        replayTotal: 0,
        verified: 0,
        mttrMinutes: 0,
        mttrMs: null,
      },
      topWorkflows: [],
      recent: [],
      inbox: [],
      instances: [],
    });
  });

  it("includes exact 24h and 7d boundaries and excludes anything older", () => {
    const failures = [
      failure({ id: "now", createdAt: NOW }),
      failure({ id: "exact-24h", createdAt: "2026-04-14T12:00:00.000Z" }),
      failure({
        id: "before-24h",
        createdAt: "2026-04-14T11:59:59.999Z",
      }),
      failure({ id: "exact-7d", createdAt: "2026-04-08T12:00:00.000Z" }),
      failure({
        id: "before-7d",
        createdAt: "2026-04-08T11:59:59.999Z",
      }),
      failure({ id: "unparseable", createdAt: "not-a-date" }),
    ];
    const overview = buildOverview({
      failures,
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(overview.counters.failures24h).toBe(2);
    expect(overview.counters.failures7d).toBe(4);
  });

  it("counts fix-ready, verified, replay-passed, and MTTR with documented semantics", () => {
    const failures = [
      failure({ id: "f1", status: "patched", mttrMs: 120_000 }),
      failure({
        id: "f2",
        status: "awaiting-approval",
        mttrMs: 240_000,
      }),
      failure({ id: "f3", status: "diagnosed", mttrMs: null }),
      failure({ id: "f4", status: "verified", mttrMs: null }),
      failure({ id: "f5", status: "published", mttrMs: -5 }),
      failure({ id: "f6", status: "promoted", mttrMs: null }),
      failure({ id: "f7", status: "dismissed", mttrMs: null }),
    ];
    const replays = [
      replay({ id: "r1", status: "passed", outcome: "passed" }),
      replay({ id: "r2", status: "failed", outcome: "failed" }),
      replay({ id: "r3", status: "error", outcome: null }),
      replay({ id: "r4", status: "passed", outcome: null }),
      replay({ id: "r5", status: "queued", outcome: null }),
      replay({ id: "r6", status: "pending", outcome: null }),
    ];
    const overview = buildOverview({
      failures,
      replays,
      instances: [],
      now: NOW,
    });
    expect(FIX_READY_STATUSES).toEqual(["patched", "awaiting_approval"]);
    expect(overview.counters).toEqual({
      failures24h: 7,
      failures7d: 7,
      fixReady: 2,
      replayPassed: 2,
      replayTotal: 4,
      verified: 1,
      mttrMinutes: 3,
      mttrMs: 180_000,
    });
  });

  it("keeps MTTR null when no failure has an effective duration", () => {
    const overview = buildOverview({
      failures: [failure({ status: "patched", mttrMs: null })],
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(overview.counters.mttrMs).toBeNull();
    expect(overview.counters.mttrMinutes).toBe(0);
  });

  it("ranks top workflows across filtered failures and delegates MTTR", () => {
    const failures = [
      failure({ id: "f1", workflowId: "wf-a", workflowName: "Alpha" }),
      failure({ id: "f2", workflowId: "wf-b", workflowName: null }),
      failure({ id: "f3", workflowId: "wf-b", workflowName: "Beta" }),
      failure({ id: "f4", workflowId: "wf-c", workflowName: "Gamma" }),
      failure({ id: "f5", workflowId: "wf-d", workflowName: null }),
      failure({ id: "f6", workflowId: "wf-e", workflowName: null }),
      failure({ id: "f7", workflowId: "wf-f", workflowName: null }),
      failure({ id: "f8", workflowId: "   ", workflowName: "Ignored" }),
    ];
    const overview = buildOverview({
      failures,
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(overview.topWorkflows).toEqual([
      { workflowId: "wf-b", name: "Beta", failures: 2 },
      { workflowId: "wf-a", name: "Alpha", failures: 1 },
      { workflowId: "wf-c", name: "Gamma", failures: 1 },
      { workflowId: "wf-d", name: "wf-d", failures: 1 },
      { workflowId: "wf-e", name: "wf-e", failures: 1 },
    ]);
  });

  it("caps recent at 10 newest-first and inbox at 5 actionable rows", () => {
    const failures: OverviewFailureRow[] = [];
    for (let index = 0; index < 12; index += 1) {
      const minute = String(index).padStart(2, "0");
      failures.push(
        failure({
          id: `f-${index}`,
          status: index % 2 === 0 ? "diagnosed" : "verified",
          createdAt: `2026-04-15T10:${minute}:00.000Z`,
        }),
      );
    }
    failures.push(
      failure({
        id: "f-failed",
        status: "replay_failed",
        createdAt: "2026-04-15T09:00:00.000Z",
      }),
      failure({
        id: "f-flagged",
        status: "flagged",
        createdAt: "2026-04-15T08:00:00.000Z",
      }),
    );
    const overview = buildOverview({
      failures,
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(RECENT_LIMIT).toBe(10);
    expect(INBOX_LIMIT).toBe(5);
    expect(overview.recent).toHaveLength(10);
    expect(overview.recent.map((item) => item.id)).toEqual(
      Array.from({ length: 10 }, (_, offset) => `f-${11 - offset}`),
    );
    expect(overview.inbox).toHaveLength(5);
    expect(overview.inbox.every((item) => {
      return INBOX_STATUSES.includes(
        item.status as (typeof INBOX_STATUSES)[number],
      );
    })).toBe(true);
    expect(overview.inbox.map((item) => item.id)).toEqual([
      "f-10",
      "f-8",
      "f-6",
      "f-4",
      "f-2",
    ]);
  });

  it("orders unparseable timestamps last and breaks ties by id", () => {
    const overview = buildOverview({
      failures: [
        failure({ id: "b", createdAt: "2026-04-15T10:00:00.000Z" }),
        failure({ id: "a", createdAt: "2026-04-15T10:00:00.000Z" }),
        failure({ id: "z-invalid", createdAt: "nope" }),
      ],
      replays: [],
      instances: [],
      now: NOW,
    });
    expect(overview.recent.map((item) => item.id)).toEqual(["a", "b", "z-invalid"]);
  });

  it("filters failures and replays by instance while returning every instance", () => {
    const failures = [
      failure({ id: "a", instanceId: INSTANCE_A, status: "patched" }),
      failure({ id: "b", instanceId: INSTANCE_B, status: "verified" }),
      failure({ id: "c", instanceId: null, status: "diagnosed" }),
    ];
    const replays = [
      replay({ id: "r-a", instanceId: INSTANCE_A, outcome: "passed" }),
      replay({ id: "r-b", instanceId: INSTANCE_B, outcome: "failed" }),
      replay({ id: "r-null", instanceId: null, outcome: "passed" }),
    ];
    const instances = [
      instance({ id: INSTANCE_A }),
      instance({ id: INSTANCE_B, label: "Staging n8n" }),
    ];
    const filtered = buildOverview({
      failures,
      replays,
      instances,
      instanceId: INSTANCE_A,
      now: NOW,
    });
    expect(filtered.instanceId).toBe(INSTANCE_A);
    expect(filtered.counters).toMatchObject({
      failures24h: 1,
      fixReady: 1,
      verified: 0,
      replayPassed: 1,
      replayTotal: 1,
    });
    expect(filtered.recent.map((item) => item.id)).toEqual(["a"]);
    expect(filtered.inbox.map((item) => item.id)).toEqual(["a"]);
    expect(filtered.topWorkflows).toHaveLength(1);
    expect(filtered.instances).toEqual(instances);

    const unfiltered = buildOverview({
      failures,
      replays,
      instances,
      now: NOW,
    });
    expect(unfiltered.instanceId).toBeNull();
    expect(unfiltered.recent.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(unfiltered.counters.replayTotal).toBe(3);
  });
});

describe("overview query normalization", () => {
  it("accepts instance and instance_id with trimmed UUID validation", () => {
    expect(normalizeOverviewQuery({})).toEqual({
      ok: true,
      instanceId: null,
    });
    expect(normalizeOverviewQuery({ instance: ` ${INSTANCE_A} ` })).toEqual({
      ok: true,
      instanceId: INSTANCE_A,
    });
    expect(normalizeOverviewQuery({ instance_id: INSTANCE_B })).toEqual({
      ok: true,
      instanceId: INSTANCE_B,
    });
    expect(normalizeOverviewQuery({ instance: "   " })).toEqual({
      ok: true,
      instanceId: null,
    });
  });

  it("lowercases mixed-case UUIDs so filters match canonical row ids", async () => {
    const upper = "33333333-3333-4333-8333-33333333333A";
    const lower = upper.toLowerCase();
    expect(normalizeOverviewQuery({ instance: upper })).toEqual({
      ok: true,
      instanceId: lower,
    });

    const repository: OverviewRepository = {
      async loadFailures() {
        return [failure({ id: "a", instanceId: lower, status: "patched" })];
      },
      async loadReplays() {
        return [replay({ id: "r-a", instanceId: lower, outcome: "passed" })];
      },
      async loadInstances() {
        return [instance({ id: lower })];
      },
    };
    const service = createOverviewService({ repository, now: () => NOW });
    const outcome = await service.get("tenant-1", { instance: upper });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.overview.instanceId).toBe(lower);
    expect(outcome.overview.recent.map((item) => item.id)).toEqual(["a"]);
    expect(outcome.overview.counters.fixReady).toBe(1);
  });

  it("rejects a malformed instance id as invalid_request", () => {
    expect(normalizeOverviewQuery({ instance: "not-a-uuid" })).toEqual({
      ok: false,
      error: "invalid_request",
    });
    expect(normalizeOverviewQuery({ instance_id: "123" })).toEqual({
      ok: false,
      error: "invalid_request",
    });
  });
});

describe("overview service", () => {
  it("loads tenant rows through the repository and composes with an injected clock", async () => {
    const calls: Array<{ method: string; tenantId: string }> = [];
    const repository: OverviewRepository = {
      async loadFailures(tenantId) {
        calls.push({ method: "loadFailures", tenantId });
        return [
          failure({ id: "f1", status: "patched", mttrMs: 60_000 }),
        ];
      },
      async loadReplays(tenantId) {
        calls.push({ method: "loadReplays", tenantId });
        return [replay({ id: "r1", outcome: "passed" })];
      },
      async loadInstances(tenantId) {
        calls.push({ method: "loadInstances", tenantId });
        return [instance()];
      },
    };
    const service = createOverviewService({
      repository,
      now: () => NOW,
    });
    const outcome = await service.get("tenant-1", {
      instance: INSTANCE_A,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.overview.generatedAt).toBe(NOW);
    expect(outcome.overview.counters).toMatchObject({
      failures24h: 1,
      fixReady: 1,
      replayPassed: 1,
      replayTotal: 1,
      mttrMinutes: 1,
    });
    expect(outcome.overview.instances).toHaveLength(1);
    expect(calls).toEqual([
      { method: "loadFailures", tenantId: "tenant-1" },
      { method: "loadReplays", tenantId: "tenant-1" },
      { method: "loadInstances", tenantId: "tenant-1" },
    ]);
  });

  it("returns invalid_request without touching the repository", async () => {
    let touched = false;
    const repository: OverviewRepository = {
      async loadFailures() {
        touched = true;
        return [];
      },
      async loadReplays() {
        touched = true;
        return [];
      },
      async loadInstances() {
        touched = true;
        return [];
      },
    };
    const service = createOverviewService({ repository, now: () => NOW });
    const outcome = await service.get("tenant-1", { instance: "bogus" });
    expect(outcome).toEqual({ ok: false, error: "invalid_request" });
    expect(touched).toBe(false);
  });
});
