import { describe, expect, it } from "vitest";
import {
  fetchWeeklyCsv,
  fetchWeeklyReport,
  WEEKLY_CSV_API_PATH,
  WEEKLY_CSV_FILENAME,
  WEEKLY_REPORT_API_PATH,
} from "../apps/web/features/reports/client.js";
import {
  formatCount,
  formatFailuresDetail,
  formatMinutes,
  formatRatePercent,
  formatReplayDetail,
  formatWeekLabel,
  formatWeekStart,
} from "../apps/web/features/reports/format.js";
import {
  apiMessageFrom,
  parseWeeklyReportPayload,
} from "../apps/web/features/reports/parse.js";
import { isActiveNavPath } from "../apps/web/features/shell/nav.js";

/**
 * Behavior tests for issue #111 reports parsing, formatting, same-origin
 * transport, CSV download transport, and nav active-path rules.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function serverReport(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ok: true,
    week: "2026-W11",
    week_start: "2026-03-09",
    failures: 4,
    total_failures: 4,
    fixed_failures: 3,
    fixed: 3,
    fix_rate: 0.75,
    fix_rate_percent: 75,
    mttr_minutes: 2.5,
    mttr_ms: 150_000,
    replay_accuracy: 0.5,
    replay_accuracy_percent: 50,
    replay_passed: 1,
    replay_total: 2,
    top_workflows: [
      {
        workflow_id: "wf-a",
        workflowId: "wf-a",
        name: "Alpha Sync",
        failures: 3,
        count: 3,
      },
    ],
    weeks: [
      {
        week: "2026-W11",
        week_start: "2026-03-09",
        failures: 3,
        fixed_failures: 2,
        fix_rate: 0.6667,
        fix_rate_percent: 66.67,
        mttr_minutes: 2.5,
      },
    ],
    ...overrides,
  };
}

describe("weekly report payload parsing", () => {
  it("normalizes server snake_case fields and supports camelCase aliases", () => {
    expect(parseWeeklyReportPayload(serverReport())).toEqual({
      week: "2026-W11",
      weekStart: "2026-03-09",
      failures: 4,
      fixed: 3,
      fixRate: 0.75,
      fixRatePercent: 75,
      mttrMinutes: 2.5,
      mttrMs: 150_000,
      replayAccuracy: 0.5,
      replayAccuracyPercent: 50,
      replayPassed: 1,
      replayTotal: 2,
      topWorkflows: [
        { workflowId: "wf-a", name: "Alpha Sync", failures: 3 },
      ],
      weeks: [
        {
          week: "2026-W11",
          weekStart: "2026-03-09",
          failures: 3,
          fixed: 2,
          fixRate: 0.6667,
          fixRatePercent: 66.67,
          mttrMinutes: 2.5,
        },
      ],
    });

    const camel = parseWeeklyReportPayload({
      report: {
        week: "2026-W12",
        weekStart: "2026-03-16",
        totalFailures: "5",
        fixedFailures: "2",
        fixRatePercent: "40",
        mttrMinutes: "1.5",
        mttrMs: "90000",
        replayAccuracy: "0.75",
        replayPassed: "3",
        replayTotal: "4",
        topWorkflows: [
          "wf-bare",
          { workflowId: "wf-2", name: "Two", count: "4" },
        ],
        weeks: [
          {
            week: "2026-W12",
            weekStart: "2026-03-16",
            totalFailures: 5,
            fixedFailures: 2,
            fixRate: "0.4",
            mttrMinutes: "1.5",
          },
        ],
      },
    });
    expect(camel).toEqual({
      week: "2026-W12",
      weekStart: "2026-03-16",
      failures: 5,
      fixed: 2,
      fixRate: 0.4,
      fixRatePercent: 40,
      mttrMinutes: 1.5,
      mttrMs: 90_000,
      replayAccuracy: 0.75,
      replayAccuracyPercent: 75,
      replayPassed: 3,
      replayTotal: 4,
      topWorkflows: [
        { workflowId: "wf-bare", name: "wf-bare", failures: 0 },
        { workflowId: "wf-2", name: "Two", failures: 4 },
      ],
      weeks: [
        {
          week: "2026-W12",
          weekStart: "2026-03-16",
          failures: 5,
          fixed: 2,
          fixRate: 0.4,
          fixRatePercent: 40,
          mttrMinutes: 1.5,
        },
      ],
    });
  });

  it("defaults missing fields to zero/empty and accepts wrapped weekly data", () => {
    expect(parseWeeklyReportPayload({ ok: true })).toEqual({
      week: "",
      weekStart: null,
      failures: 0,
      fixed: 0,
      fixRate: 0,
      fixRatePercent: 0,
      mttrMinutes: 0,
      mttrMs: null,
      replayAccuracy: 0,
      replayAccuracyPercent: 0,
      replayPassed: 0,
      replayTotal: 0,
      topWorkflows: [],
      weeks: [],
    });
    const wrapped = parseWeeklyReportPayload({
      weekly: { week: "2026-W05", failures: 2 },
    });
    expect(wrapped?.week).toBe("2026-W05");
    expect(wrapped?.failures).toBe(2);
    expect(wrapped?.topWorkflows).toEqual([]);
    expect(parseWeeklyReportPayload({ top_workflows: "bad", weeks: [null] }))
      .toMatchObject({ topWorkflows: [], weeks: [] });
  });

  it("returns null only for unusable non-object payloads", () => {
    expect(parseWeeklyReportPayload(null)).toBeNull();
    expect(parseWeeklyReportPayload("nope")).toBeNull();
    expect(parseWeeklyReportPayload(42)).toBeNull();
    expect(parseWeeklyReportPayload([])).toBeNull();
  });

  it("extracts plain-language API messages", () => {
    expect(apiMessageFrom({ message: "  reports offline  " })).toBe(
      "reports offline",
    );
    expect(apiMessageFrom({ error: "unauthorized" })).toBe("unauthorized");
    expect(apiMessageFrom({ error: { message: "nested reason" } })).toBe(
      "nested reason",
    );
    expect(apiMessageFrom({ message: "   " })).toBeNull();
    expect(apiMessageFrom(null)).toBeNull();
  });
});

describe("reports formatting", () => {
  it("formats counts, percentages, minutes, week labels, and details", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(Number.NaN)).toBe("0");
    expect(formatRatePercent(66.67)).toBe("66.7%");
    expect(formatRatePercent(50)).toBe("50%");
    expect(formatRatePercent(Number.NaN)).toBe("0%");
    expect(formatMinutes(3.5)).toBe("3.5 min");
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(Number.NaN)).toBe("0 min");
    expect(formatWeekLabel("2026-W11")).toBe("2026-W11");
    expect(formatWeekLabel("  ")).toBe("—");
    expect(formatWeekStart("2026-03-09")).toBe("Mar 9, 2026");
    expect(formatWeekStart(null)).toBe("—");
    expect(formatWeekStart("not-a-date")).toBe("not-a-date");
    expect(formatFailuresDetail(2, 3)).toBe("2 fixed of 3 recorded");
    expect(formatFailuresDetail(0, 0)).toBe("No failures recorded yet");
    expect(formatReplayDetail(1, 2)).toBe("1 of 2 terminal replays passed");
    expect(formatReplayDetail(0, 0)).toBe("No terminal replays yet");
  });
});

describe("reports transport", () => {
  it("GETs /api/reports/weekly same-origin and parses the report", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return jsonResponse(serverReport());
    }) as typeof fetch;

    const result = await fetchWeeklyReport(fetchFn);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.report.failures).toBe(4);
      expect(result.report.topWorkflows[0]?.name).toBe("Alpha Sync");
    }
    expect(WEEKLY_REPORT_API_PATH).toBe("/api/reports/weekly");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/reports/weekly");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  });

  it("maps auth, server, network, and malformed weekly failures", async () => {
    const unauthorized = await fetchWeeklyReport((async () =>
      jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch);
    expect(unauthorized).toMatchObject({ ok: false, error: "unauthorized" });

    const forbidden = await fetchWeeklyReport((async () =>
      jsonResponse({ error: "forbidden" }, 403)) as typeof fetch);
    expect(forbidden).toMatchObject({ ok: false, error: "forbidden" });

    const server = await fetchWeeklyReport((async () =>
      jsonResponse({ message: "database offline" }, 500)) as typeof fetch);
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "database offline",
    });

    const network = await fetchWeeklyReport((async () => {
      throw new Error("down");
    }) as typeof fetch);
    expect(network).toMatchObject({ ok: false, error: "network" });

    const malformed = await fetchWeeklyReport((async () =>
      jsonResponse("nope")) as typeof fetch);
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });

    const nonJson = await fetchWeeklyReport((async () =>
      new Response("<html>oops</html>", { status: 200 })) as typeof fetch);
    expect(nonJson).toMatchObject({ ok: false, error: "malformed" });
  });

  it("GETs /api/reports/weekly.csv same-origin and returns the CSV body", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const csv =
      "week,failures,fix_rate,mttr_minutes\n2026-W11,2,0.5,3.5\n";
    const fetchFn = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return new Response(csv, {
        status: 200,
        headers: { "content-type": "text/csv" },
      });
    }) as typeof fetch;

    const result = await fetchWeeklyCsv(fetchFn);
    expect(result).toEqual({ ok: true, csv });
    expect(WEEKLY_CSV_API_PATH).toBe("/api/reports/weekly.csv");
    expect(WEEKLY_CSV_FILENAME).toBe("kintsugi-weekly-report.csv");
    expect(calls[0]?.url).toBe("/api/reports/weekly.csv");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "text/csv" },
    });
  });

  it("maps auth, server, network, and malformed CSV failures", async () => {
    const unauthorized = await fetchWeeklyCsv((async () =>
      jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch);
    expect(unauthorized).toMatchObject({ ok: false, error: "unauthorized" });

    const forbidden = await fetchWeeklyCsv((async () =>
      jsonResponse({ error: "forbidden" }, 403)) as typeof fetch);
    expect(forbidden).toMatchObject({ ok: false, error: "forbidden" });

    const server = await fetchWeeklyCsv((async () =>
      jsonResponse({ message: "report export failed" }, 500)) as typeof fetch);
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "report export failed",
    });

    const network = await fetchWeeklyCsv((async () => {
      throw new Error("offline");
    }) as typeof fetch);
    expect(network).toMatchObject({ ok: false, error: "network" });

    const empty = await fetchWeeklyCsv((async () =>
      new Response("   ", { status: 200 })) as typeof fetch);
    expect(empty).toMatchObject({ ok: false, error: "malformed" });
  });
});

describe("reports nav active path", () => {
  it("marks Reports active on /reports and /app/reports only", () => {
    for (const path of [
      "/reports",
      "/reports/",
      "/app/reports",
      "/app/reports/",
      "/app/reports/weekly",
    ]) {
      expect(isActiveNavPath("/reports", path), path).toBe(true);
    }
    for (const path of [
      "/",
      "/app",
      "/failures",
      "/app/failures",
      "/audit",
      "/app/audit",
      "/reports-extra",
    ]) {
      expect(isActiveNavPath("/reports", path), path).toBe(false);
    }
  });
});
