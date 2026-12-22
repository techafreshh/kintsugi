import { describe, expect, it } from "vitest";
import {
  buildTopWorkflows,
  buildWeeklyReport,
  computeReplayAccuracy,
  createReportsService,
  currentWeek,
  FIXED_STATUSES,
  isoWeekFor,
  isoWeekKey,
  isoWeekStartDate,
  parseTimestampMs,
  roundMinutes,
  roundRate,
  serializeWeeklyCsv,
  WEEKLY_CSV_HEADER,
} from "../apps/server/src/reports/index.js";
import type {
  ReportFailureRow,
  ReportReplayRow,
  ReportsRepository,
} from "../apps/server/src/reports/index.js";

/**
 * Reports domain contracts (issue #111): ISO-week boundaries, pure metric
 * aggregation rules, CSV serialization, and service repository delegation.
 */

const NOW = "2026-03-11T15:00:00.000Z"; // Wednesday of 2026-W11

function failure(
  overrides: Partial<ReportFailureRow> = {},
): ReportFailureRow {
  return {
    id: "failure-1",
    workflowId: "wf-alpha",
    workflowName: "Alpha Sync",
    status: "verified",
    createdAt: "2026-03-11T10:00:00.000Z",
    mttrMs: 120_000,
    ...overrides,
  };
}

function replay(
  overrides: Partial<ReportReplayRow> = {},
): ReportReplayRow {
  return {
    id: "replay-1",
    status: "passed",
    outcome: "passed",
    createdAt: "2026-03-11T10:00:00.000Z",
    ...overrides,
  };
}

describe("ISO week helpers", () => {
  it("labels weeks with Monday starts across year boundaries", () => {
    expect(isoWeekFor("2026-03-11T15:00:00.000Z")).toEqual({
      week: "2026-W11",
      weekStart: "2026-03-09",
    });
    expect(isoWeekFor("2025-12-29T00:00:00.000Z")).toEqual({
      week: "2026-W01",
      weekStart: "2025-12-29",
    });
    expect(isoWeekFor("2026-01-01T12:00:00.000Z")).toEqual({
      week: "2026-W01",
      weekStart: "2025-12-29",
    });
    expect(isoWeekFor("2021-01-01T00:00:00.000Z")).toEqual({
      week: "2020-W53",
      weekStart: "2020-12-28",
    });
    expect(isoWeekFor("2024-12-30T08:00:00.000Z")).toEqual({
      week: "2025-W01",
      weekStart: "2024-12-30",
    });
  });

  it("exposes key/start helpers and rejects invalid timestamps", () => {
    expect(isoWeekKey("2026-03-11T15:00:00Z")).toBe("2026-W11");
    expect(isoWeekStartDate("2026-03-11T15:00:00Z")).toBe("2026-03-09");
    expect(isoWeekKey("not-a-date")).toBeNull();
    expect(isoWeekStartDate("")).toBeNull();
    expect(parseTimestampMs("2026-03-11T15:00:00Z")).toBe(
      Date.parse("2026-03-11T15:00:00Z"),
    );
    expect(parseTimestampMs(new Date(NOW))).toBe(Date.parse(NOW));
    expect(parseTimestampMs("nope")).toBeNull();
    expect(currentWeek(NOW)).toEqual({
      week: "2026-W11",
      weekStart: "2026-03-09",
    });
    expect(() => currentWeek("bogus")).toThrow();
  });
});

describe("weekly aggregation", () => {
  it("returns zero-filled metrics for an empty tenant", () => {
    expect(
      buildWeeklyReport({ failures: [], replays: [], now: NOW }),
    ).toEqual({
      week: "2026-W11",
      weekStart: "2026-03-09",
      failures: 0,
      fixed: 0,
      fixRate: 0,
      mttrMinutes: 0,
      mttrMs: null,
      replayAccuracy: 0,
      replayPassed: 0,
      replayTotal: 0,
      topWorkflows: [],
      weeks: [],
    });
  });

  it("computes fix rate over canonical fixed statuses and rounds to 4 decimals", () => {
    const failures = [
      failure({ id: "f1", status: "verified" }),
      failure({ id: "f2", status: "published" }),
      failure({ id: "f3", status: "promoted" }),
      failure({ id: "f4", status: "patched" }),
      failure({ id: "f5", status: "dismissed" }),
      failure({ id: "f6", status: "rolled_back" }),
    ];
    const report = buildWeeklyReport({ failures, replays: [], now: NOW });
    expect(FIXED_STATUSES).toEqual(["verified", "published", "promoted"]);
    expect(report.failures).toBe(6);
    expect(report.fixed).toBe(3);
    expect(report.fixRate).toBe(0.5);
    expect(roundRate(2 / 3)).toBe(0.6667);
  });

  it("averages finite MTTR values in minutes and ignores invalid values", () => {
    const failures = [
      failure({ id: "f1", mttrMs: 120_000 }),
      failure({ id: "f2", mttrMs: 240_000 }),
      failure({ id: "f3", mttrMs: null }),
      failure({ id: "f4", mttrMs: -5 }),
    ];
    const report = buildWeeklyReport({ failures, replays: [], now: NOW });
    expect(report.mttrMs).toBe(180_000);
    expect(report.mttrMinutes).toBe(3);
    expect(roundMinutes(100_000 / 60_000)).toBe(1.67);
  });

  it("ranks up to five recurring workflows with deterministic ties and fallbacks", () => {
    const failures = [
      failure({ id: "f1", workflowId: "wf-b", workflowName: "" }),
      failure({ id: "f2", workflowId: "wf-a", workflowName: "Alpha" }),
      failure({ id: "f3", workflowId: "wf-a", workflowName: "Alpha Renamed" }),
      failure({ id: "f4", workflowId: "wf-c", workflowName: null }),
      failure({ id: "f5", workflowId: "wf-d", workflowName: "Delta" }),
      failure({ id: "f6", workflowId: "wf-e", workflowName: null }),
      failure({ id: "f7", workflowId: "wf-f", workflowName: null }),
      failure({ id: "f8", workflowId: "   ", workflowName: "Ignored" }),
      failure({ id: "f9", workflowId: null, workflowName: null }),
      failure({ id: "f10", workflowId: "wf-b", workflowName: null }),
    ];
    expect(buildTopWorkflows(failures)).toEqual([
      { workflowId: "wf-a", name: "Alpha", failures: 2 },
      { workflowId: "wf-b", name: "wf-b", failures: 2 },
      { workflowId: "wf-c", name: "wf-c", failures: 1 },
      { workflowId: "wf-d", name: "Delta", failures: 1 },
      { workflowId: "wf-e", name: "wf-e", failures: 1 },
    ]);
  });

  it("computes replay accuracy while ignoring queued/pending rows", () => {
    const replays = [
      replay({ id: "r1", outcome: "passed", status: "passed" }),
      replay({ id: "r2", outcome: "failed", status: "failed" }),
      replay({ id: "r3", outcome: "error", status: "error" }),
      replay({ id: "r4", outcome: null, status: "passed" }),
      replay({ id: "r5", outcome: null, status: "queued" }),
      replay({ id: "r6", outcome: null, status: "pending" }),
    ];
    expect(computeReplayAccuracy(replays)).toEqual({
      accuracy: 0.5,
      passed: 2,
      total: 4,
    });
    const report = buildWeeklyReport({ failures: [], replays, now: NOW });
    expect(report.replayAccuracy).toBe(0.5);
    expect(report.replayPassed).toBe(2);
    expect(report.replayTotal).toBe(4);
  });

  it("buckets Sunday failures in the prior week while current week rolls over Monday UTC", () => {
    const report = buildWeeklyReport({
      failures: [
        {
          id: "boundary-before",
          workflowId: "wf-boundary",
          workflowName: "Boundary Flow",
          status: "new",
          createdAt: "2026-03-08T23:59:59.000Z",
          mttrMs: null,
        },
      ],
      replays: [],
      now: "2026-03-09T00:00:01.000Z",
    });
    expect(report.week).toBe("2026-W11");
    expect(report.weekStart).toBe("2026-03-09");
    expect(report.weeks).toEqual([
      {
        week: "2026-W10",
        weekStart: "2026-03-02",
        failures: 1,
        fixed: 0,
        fixRate: 0,
        mttrMinutes: 0,
        mttrMs: null,
      },
    ]);
    expect(serializeWeeklyCsv(report)).toBe(
      "week,failures,fix_rate,mttr_minutes\n2026-W10,1,0,0\n",
    );
  });

  it("buckets failures by ISO week newest-first with per-week fix rate and MTTR", () => {
    const failures = [
      failure({
        id: "old",
        status: "verified",
        createdAt: "2026-03-04T10:00:00.000Z",
        mttrMs: 120_000,
      }),
      failure({
        id: "new-1",
        status: "patched",
        createdAt: "2026-03-11T09:00:00.000Z",
        mttrMs: 180_000,
      }),
      failure({
        id: "new-2",
        status: "published",
        createdAt: "2026-03-12T09:00:00.000Z",
        mttrMs: 240_000,
      }),
      failure({
        id: "rollover",
        status: "new",
        createdAt: "2025-12-29T09:00:00.000Z",
        mttrMs: null,
      }),
      failure({
        id: "invalid-date",
        status: "verified",
        createdAt: "not-a-date",
        mttrMs: null,
      }),
    ];
    const report = buildWeeklyReport({ failures, replays: [], now: NOW });
    expect(report.failures).toBe(5);
    expect(report.fixed).toBe(3);
    expect(report.weeks).toEqual([
      {
        week: "2026-W11",
        weekStart: "2026-03-09",
        failures: 2,
        fixed: 1,
        fixRate: 0.5,
        mttrMinutes: 3.5,
        mttrMs: 210_000,
      },
      {
        week: "2026-W10",
        weekStart: "2026-03-02",
        failures: 1,
        fixed: 1,
        fixRate: 1,
        mttrMinutes: 2,
        mttrMs: 120_000,
      },
      {
        week: "2026-W01",
        weekStart: "2025-12-29",
        failures: 1,
        fixed: 0,
        fixRate: 0,
        mttrMinutes: 0,
        mttrMs: null,
      },
    ]);
  });
});

describe("weekly CSV serialization", () => {
  it("starts with the exact stable header and emits newest-first week rows", () => {
    expect(WEEKLY_CSV_HEADER).toBe("week,failures,fix_rate,mttr_minutes");
    const report = buildWeeklyReport({
      failures: [
        failure({
          id: "f1",
          status: "verified",
          createdAt: "2026-03-04T10:00:00.000Z",
          mttrMs: 120_000,
        }),
        failure({
          id: "f2",
          status: "new",
          createdAt: "2026-03-11T10:00:00.000Z",
          mttrMs: 240_000,
        }),
        failure({
          id: "f3",
          status: "verified",
          createdAt: "2026-03-11T11:00:00.000Z",
          mttrMs: null,
        }),
      ],
      replays: [],
      now: NOW,
    });
    const csv = serializeWeeklyCsv(report);
    expect(csv.split("\n")[0]).toBe("week,failures,fix_rate,mttr_minutes");
    expect(csv).toBe(
      "week,failures,fix_rate,mttr_minutes\n" +
        "2026-W11,2,0.5,4\n" +
        "2026-W10,1,1,2\n",
    );
  });

  it("emits one zero current-week row when there are no failures", () => {
    const report = buildWeeklyReport({ failures: [], replays: [], now: NOW });
    expect(serializeWeeklyCsv(report)).toBe(
      "week,failures,fix_rate,mttr_minutes\n2026-W11,0,0,0\n",
    );
  });
});

describe("reports service", () => {
  it("loads failures and replays per tenant and composes weekly and CSV", async () => {
    const calls: Array<{ method: string; tenantId: string }> = [];
    const repository: ReportsRepository = {
      async loadFailures(tenantId) {
        calls.push({ method: "loadFailures", tenantId });
        return [
          failure({
            id: "svc-f1",
            workflowId: "wf-svc",
            workflowName: "Service Flow",
            status: "published",
            createdAt: "2026-03-10T10:00:00.000Z",
            mttrMs: 300_000,
          }),
        ];
      },
      async loadReplays(tenantId) {
        calls.push({ method: "loadReplays", tenantId });
        return [replay({ id: "svc-r1", outcome: "passed" })];
      },
    };
    const service = createReportsService({ repository, now: () => NOW });
    const report = await service.weekly("tenant-a");
    expect(report.failures).toBe(1);
    expect(report.fixed).toBe(1);
    expect(report.fixRate).toBe(1);
    expect(report.mttrMinutes).toBe(5);
    expect(report.replayAccuracy).toBe(1);
    expect(report.topWorkflows[0]).toEqual({
      workflowId: "wf-svc",
      name: "Service Flow",
      failures: 1,
    });
    expect(report.week).toBe("2026-W11");

    const csv = await service.weeklyCsv("tenant-a");
    expect(csv).toBe(
      "week,failures,fix_rate,mttr_minutes\n2026-W11,1,1,5\n",
    );
    expect(calls).toEqual([
      { method: "loadFailures", tenantId: "tenant-a" },
      { method: "loadReplays", tenantId: "tenant-a" },
      { method: "loadFailures", tenantId: "tenant-a" },
      { method: "loadReplays", tenantId: "tenant-a" },
    ]);
  });
});
