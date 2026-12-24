import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fetchOverview,
  OVERVIEW_API_PATH,
  overviewApiPath,
} from "../apps/web/features/overview/client.js";
import {
  COUNTER_HINTS,
  COUNTER_LABELS,
  failureTitle,
  formatCount,
  formatMttr,
  formatReplayHint,
  instanceLabel,
  instanceLabelById,
  workflowLabel,
} from "../apps/web/features/overview/format.js";
import {
  apiMessageFrom,
  parseOverviewPayload,
} from "../apps/web/features/overview/parse.js";
import type { OverviewInstance } from "../apps/web/features/overview/types.js";

/**
 * Behavior + static contract tests for issue #412: overview payload parsing,
 * formatting, same-origin transport, coss primitive reuse, required dashboard
 * labels and states, server-owned aggregation, module boundaries, and docs.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const INSTANCE_ID = "33333333-3333-4333-8333-333333333331";

function serverItem(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "failure-a",
    instance_id: INSTANCE_ID,
    instanceId: INSTANCE_ID,
    workflow_id: "wf-alpha",
    workflowId: "wf-alpha",
    workflow_name: "Alpha Sync",
    workflowName: "Alpha Sync",
    status: "patched",
    error_message: "HTTP 429",
    errorMessage: "HTTP 429",
    created_at: "2026-04-15T10:00:00.000Z",
    createdAt: "2026-04-15T10:00:00.000Z",
    updated_at: "2026-04-15T10:05:00.000Z",
    updatedAt: "2026-04-15T10:05:00.000Z",
    ...overrides,
  };
}

function serverOverview(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ok: true,
    generated_at: "2026-04-15T12:00:00.000Z",
    generatedAt: "2026-04-15T12:00:00.000Z",
    instance_id: null,
    instanceId: null,
    counters: {
      failures_24h: 2,
      failures24h: 2,
      failures_7d: 3,
      failures7d: 3,
      fix_ready: 1,
      fixReady: 1,
      replay_passed: 2,
      replayPassed: 2,
      replay_total: 3,
      replayTotal: 3,
      verified: 1,
      mttr_minutes: 14,
      mttrMinutes: 14,
      mttr_ms: 840_000,
      mttrMs: 840_000,
    },
    top_workflows: [
      {
        workflow_id: "wf-alpha",
        workflowId: "wf-alpha",
        name: "Alpha Sync",
        failures: 2,
        count: 2,
      },
    ],
    recent: [serverItem()],
    inbox: [serverItem()],
    instances: [
      {
        id: INSTANCE_ID,
        label: "Demo Workspace n8n",
        name: "Demo Workspace n8n",
        status: "active",
        health_status: "healthy",
        healthStatus: "healthy",
      },
    ],
    ...overrides,
  };
}

describe("overview payload parsing", () => {
  it("normalizes server snake_case fields into the overview view model", () => {
    expect(parseOverviewPayload(serverOverview())).toEqual({
      generatedAt: "2026-04-15T12:00:00.000Z",
      instanceId: null,
      counters: {
        failures24h: 2,
        failures7d: 3,
        fixReady: 1,
        replayPassed: 2,
        replayTotal: 3,
        verified: 1,
        mttrMinutes: 14,
        mttrMs: 840_000,
      },
      topWorkflows: [
        { workflowId: "wf-alpha", name: "Alpha Sync", failures: 2 },
      ],
      recent: [
        {
          id: "failure-a",
          instanceId: INSTANCE_ID,
          workflowId: "wf-alpha",
          workflowName: "Alpha Sync",
          status: "patched",
          errorMessage: "HTTP 429",
          createdAt: "2026-04-15T10:00:00.000Z",
          updatedAt: "2026-04-15T10:05:00.000Z",
        },
      ],
      inbox: [
        {
          id: "failure-a",
          instanceId: INSTANCE_ID,
          workflowId: "wf-alpha",
          workflowName: "Alpha Sync",
          status: "patched",
          errorMessage: "HTTP 429",
          createdAt: "2026-04-15T10:00:00.000Z",
          updatedAt: "2026-04-15T10:05:00.000Z",
        },
      ],
      instances: [
        {
          id: INSTANCE_ID,
          label: "Demo Workspace n8n",
          status: "active",
          healthStatus: "healthy",
        },
      ],
    });
  });

  it("accepts camelCase, wrapped roots, numeric strings, and flat counter mirrors", () => {
    const wrapped = parseOverviewPayload({
      overview: {
        generatedAt: "2026-04-16T09:00:00.000Z",
        instanceId: INSTANCE_ID,
        counters: {
          failures24h: "4",
          failures7d: "5",
          fixReady: "2",
          replayPassed: "3",
          replayTotal: "4",
          verified: "1",
          mttrMinutes: "2.5",
          mttrMs: "150000",
        },
        topWorkflows: [
          { workflowId: "wf-camel", name: "Camel Flow", count: "7" },
        ],
        recentFeed: [
          {
            id: "recent-1",
            instanceId: INSTANCE_ID,
            workflowId: "wf-camel",
            workflowName: "Camel Flow",
            status: "new",
            error: { message: "nested boom" },
            createdAt: "2026-04-16T08:00:00.000Z",
          },
        ],
        failureInbox: [
          {
            failureId: "inbox-1",
            status: "awaiting_approval",
            createdAt: "2026-04-16T07:00:00.000Z",
          },
        ],
        instances: [
          { instanceId: INSTANCE_ID, name: "Camel n8n", healthStatus: "healthy" },
          "instance-raw",
        ],
      },
    });
    expect(wrapped).not.toBeNull();
    expect(wrapped).toMatchObject({
      generatedAt: "2026-04-16T09:00:00.000Z",
      instanceId: INSTANCE_ID,
      counters: {
        failures24h: 4,
        failures7d: 5,
        fixReady: 2,
        replayPassed: 3,
        replayTotal: 4,
        verified: 1,
        mttrMinutes: 2.5,
        mttrMs: 150_000,
      },
      topWorkflows: [
        { workflowId: "wf-camel", name: "Camel Flow", failures: 7 },
      ],
      recent: [
        {
          id: "recent-1",
          instanceId: INSTANCE_ID,
          workflowId: "wf-camel",
          workflowName: "Camel Flow",
          status: "new",
          errorMessage: "nested boom",
          createdAt: "2026-04-16T08:00:00.000Z",
          updatedAt: "2026-04-16T08:00:00.000Z",
        },
      ],
      inbox: [
        {
          id: "inbox-1",
          status: "awaiting_approval",
          createdAt: "2026-04-16T07:00:00.000Z",
          updatedAt: "2026-04-16T07:00:00.000Z",
        },
      ],
      instances: [
        {
          id: INSTANCE_ID,
          label: "Camel n8n",
          status: "unknown",
          healthStatus: "healthy",
        },
        {
          id: "instance-raw",
          label: "instance-raw",
          status: "unknown",
          healthStatus: null,
        },
      ],
    });

    const flat = parseOverviewPayload({
      data: {
        failures_24h: 6,
        failures_7d: "8",
        fix_ready: 3,
        replay_passed: 2,
        replay_total: 2,
        verified: 1,
        mttr_ms: null,
        mttr_minutes: "0",
      },
    });
    expect(flat?.counters).toEqual({
      failures24h: 6,
      failures7d: 8,
      fixReady: 3,
      replayPassed: 2,
      replayTotal: 2,
      verified: 1,
      mttrMinutes: 0,
      mttrMs: null,
    });
  });

  it("defaults missing fields and drops malformed array entries", () => {
    expect(parseOverviewPayload({})).toEqual({
      generatedAt: null,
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

    const parsed = parseOverviewPayload({
      top_workflows: [
        null,
        "",
        { failures: 9 },
        "wf-raw",
        { workflow_id: "wf-ok", failures: "7" },
      ],
      recent: [1, { status: "new" }, { id: "f-ok", status: "" }],
      inbox: [false, { id: "inbox-ok", status: "failed" }],
      instances: [null, 42, { label: "missing" }, "inst-raw", { id: "inst-2" }],
    });
    expect(parsed?.topWorkflows).toEqual([
      { workflowId: "wf-raw", name: "wf-raw", failures: 0 },
      { workflowId: "wf-ok", name: "wf-ok", failures: 7 },
    ]);
    expect(parsed?.recent).toEqual([
      {
        id: "f-ok",
        instanceId: null,
        workflowId: null,
        workflowName: null,
        status: "unknown",
        errorMessage: null,
        createdAt: null,
        updatedAt: null,
      },
    ]);
    expect(parsed?.inbox.map((item) => item.id)).toEqual(["inbox-ok"]);
    expect(parsed?.instances).toEqual([
      {
        id: "inst-raw",
        label: "inst-raw",
        status: "unknown",
        healthStatus: null,
      },
      {
        id: "inst-2",
        label: "inst-2",
        status: "unknown",
        healthStatus: null,
      },
    ]);
    expect(parseOverviewPayload(null)).toBeNull();
    expect(parseOverviewPayload([])).toBeNull();
    expect(parseOverviewPayload("nope")).toBeNull();
  });

  it("extracts API error messages and re-exports the helper", () => {
    expect(apiMessageFrom({ error: "invalid_request" })).toBe("invalid_request");
    expect(apiMessageFrom({ error: { message: "nested" } })).toBe("nested");
    expect(apiMessageFrom(null)).toBeNull();
  });
});

describe("overview presentation helpers", () => {
  it("formats counts, MTTR, replay hints, and labels", () => {
    expect(COUNTER_LABELS).toEqual([
      "Failures (24h)",
      "Failures (7d)",
      "Fix-ready",
      "Replay passed",
      "Verified",
      "MTTR",
    ]);
    expect(COUNTER_HINTS.failures24h).toBe(
      "Recorded in the last 24 hours",
    );
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(Number.NaN)).toBe("0");
    expect(formatCount(-4)).toBe("0");
    expect(formatMttr({ mttrMs: null, mttrMinutes: 0 })).toBe("—");
    expect(formatMttr({ mttrMs: null, mttrMinutes: 14 })).toBe("14 min");
    expect(formatMttr({ mttrMs: 840_000, mttrMinutes: 14 })).toBe("14 min");
    expect(formatMttr({ mttrMs: 150_000, mttrMinutes: 2.5 })).toBe("2.5 min");
    expect(formatReplayHint(0, 0)).toBe("No terminal replays yet");
    expect(formatReplayHint(2, 3)).toBe("2 of 3 terminal replays passed");
    expect(workflowLabel("Alpha Sync", "wf-alpha")).toBe("Alpha Sync");
    expect(workflowLabel(null, "wf-alpha")).toBe("wf-alpha");
    expect(workflowLabel("  ", null)).toBe("Unknown workflow");
    expect(
      failureTitle({ workflowName: null, workflowId: "wf-id" }),
    ).toBe("wf-id");
  });

  it("resolves instance labels from the overview instance list", () => {
    const instances: OverviewInstance[] = [
      {
        id: INSTANCE_ID,
        label: "Production n8n",
        status: "active",
        healthStatus: "healthy",
      },
      {
        id: "inst-blank",
        label: "   ",
        status: "active",
        healthStatus: null,
      },
    ];
    expect(instanceLabel(instances[0] as OverviewInstance)).toBe(
      "Production n8n",
    );
    expect(instanceLabel(instances[1] as OverviewInstance)).toBe("inst-blank");
    expect(instanceLabelById(INSTANCE_ID, instances)).toBe("Production n8n");
    expect(instanceLabelById("inst-missing", instances)).toBe("inst-missing");
    expect(instanceLabelById(null, instances)).toBe("—");
  });
});

describe("overview transport", () => {
  it("builds the overview path with an optional encoded instance filter", () => {
    expect(OVERVIEW_API_PATH).toBe("/api/overview");
    expect(overviewApiPath()).toBe("/api/overview");
    expect(overviewApiPath("   ")).toBe("/api/overview");
    expect(overviewApiPath(INSTANCE_ID)).toBe(
      `/api/overview?instance=${INSTANCE_ID}`,
    );
    expect(overviewApiPath("a b/c")).toBe("/api/overview?instance=a%20b%2Fc");
  });

  it("GETs same-origin JSON with no-store and parses a successful payload", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return jsonResponse(serverOverview());
    };
    const result = await fetchOverview(INSTANCE_ID, fetchFn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.overview.counters.fixReady).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/overview?instance=${INSTANCE_ID}`);
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  });

  it("maps authentication, validation, server, network, and malformed failures", async () => {
    const unauthorized = await fetchOverview(null, async () =>
      jsonResponse({ error: "unauthorized" }, 401),
    );
    expect(unauthorized).toMatchObject({ ok: false, error: "unauthorized" });

    const forbidden = await fetchOverview(null, async () =>
      jsonResponse({ error: "forbidden" }, 403),
    );
    expect(forbidden).toMatchObject({ ok: false, error: "forbidden" });

    const invalid = await fetchOverview(null, async () =>
      jsonResponse({ error: "invalid_request" }, 400),
    );
    expect(invalid).toMatchObject({ ok: false, error: "invalid" });

    const server = await fetchOverview(null, async () =>
      jsonResponse({ message: "database unavailable" }, 500),
    );
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "database unavailable",
    });

    const serverFallback = await fetchOverview(null, async () =>
      new Response("bad gateway", { status: 502 }),
    );
    expect(serverFallback).toMatchObject({ ok: false, error: "server" });
    if (!serverFallback.ok) {
      expect(serverFallback.message).toContain("could not build the overview");
    }

    const network = await fetchOverview(null, async () => {
      throw new Error("offline");
    });
    expect(network).toMatchObject({ ok: false, error: "network" });

    const malformed = await fetchOverview(null, async () =>
      jsonResponse("unexpected"),
    );
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });
  });
});

describe("overview UI static contracts", () => {
  const featureDir = "apps/web/features/overview";
  const featureFiles = [
    "types.ts",
    "parse.ts",
    "format.ts",
    "client.ts",
    "overview-states.tsx",
    "instance-switcher.tsx",
    "overview-counters.tsx",
    "overview-inbox.tsx",
    "overview-top-workflows.tsx",
    "overview-recent-feed.tsx",
    "overview-page.tsx",
    "index.ts",
  ] as const;

  it("keeps /app a thin composition of OverviewPage with no demo panel", () => {
    const route = "apps/web/app/(app)/app/page.tsx";
    expect(existsSync(route)).toBe(true);
    const source = read(route);
    expect(source).toContain("OverviewPage");
    expect(source).not.toContain("StateFoundation");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);

    for (const file of featureFiles) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    expect(existsSync(`${featureDir}/state-foundation.tsx`)).toBe(false);
    for (const file of featureFiles) {
      const text = read(`${featureDir}/${file}`);
      expect(text, file).not.toContain("StateFoundation");
      expect(text, file).not.toContain("Interface states foundation");
    }
  });

  it("composes the dashboard page, switcher, sections, and four states", () => {
    const page = read(`${featureDir}/overview-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchOverview");
    expect(page).toContain("requestRef");
    expect(page).toContain("reloadKey");
    expect(page).toContain("selectedInstanceId");
    expect(page).toContain("setInstances(result.overview.instances)");
    expect(page).toContain("<InstanceSwitcher");
    expect(page).toContain("<OverviewCounters");
    expect(page).toContain("<OverviewInbox");
    expect(page).toContain("instances={state.overview.instances}");
    expect(page).toContain("<OverviewTopWorkflows");
    expect(page).toContain("<OverviewRecentFeed");
    expect(page).toContain("<OverviewLoadingState");
    expect(page).toContain("<OverviewEmptyState");
    expect(page).toContain("<OverviewErrorState");
    expect(page).toContain("min-w-0");

    const states = read(`${featureDir}/overview-states.tsx`);
    expect(states).toContain('from "@/components/ui/card"');
    expect(states).toContain('from "@/components/ui/skeleton"');
    expect(states).toContain('from "@/components/ui/alert"');
    expect(states).toContain('from "@/components/ui/badge"');
    expect(states).toContain('from "@/components/ui/button"');
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain('<Alert variant="error"');
    expect(states).toContain("Could not load overview");
    expect(states).toContain("Retry");
    expect(states).toContain('variant="secondary"');
    expect(states).toContain("Empty");
    expect(states).toContain("/app/instances");
    expect(states).toContain("COUNTER_LABELS");
    expect(states).toContain("min-w-0");

    const switcher = read(`${featureDir}/instance-switcher.tsx`);
    expect(switcher).toContain('from "@/components/ui/badge"');
    expect(switcher).toContain('from "@/components/ui/select"');
    expect(switcher).toContain("<SelectTrigger");
    expect(switcher).toContain("<SelectPopup>");
    expect(switcher).toContain("<SelectItem");
    expect(switcher).toContain("Instance switcher");
    expect(switcher).toContain("All instances");
    expect(switcher).toContain("disabled={loading}");
    expect(switcher).toContain("Loading…");
    expect(switcher).toContain("sm:w-56");
    expect(switcher).toContain("min-w-0");
  });

  it("renders six counters, inbox, workflows, and recent feed with coss primitives", () => {
    const counters = read(`${featureDir}/overview-counters.tsx`);
    expect(counters).toContain('from "@/components/ui/card"');
    for (const label of COUNTER_LABELS) {
      expect(counters, label).toContain(label);
    }
    expect(counters).toContain('aria-label="Overview counters"');
    expect(counters).toContain("font-mono");
    expect(counters).toContain("tabular-nums");
    expect(counters).toContain("grid min-w-0");
    expect(counters).toContain("sm:grid-cols-2");
    expect(counters).toContain("lg:grid-cols-3");
    expect(counters).toContain("xl:grid-cols-6");
    expect(counters).toContain("min-w-0");

    const inbox = read(`${featureDir}/overview-inbox.tsx`);
    expect(inbox).toContain('from "@/components/ui/card"');
    expect(inbox).toContain('from "@/components/ui/badge"');
    expect(inbox).toContain('aria-label="Failure inbox"');
    expect(inbox).toContain("Failure inbox");
    expect(inbox).toContain("No failures waiting");
    expect(inbox).toContain("failureDetailPath");
    expect(inbox).toContain("FAILURES_APP_PATH");
    expect(inbox).toContain("Open failures");
    expect(inbox).toContain("failureStatusBadgeVariant");
    expect(inbox).toContain("failureStatusLabel");
    expect(inbox).toContain("instanceLabelById");
    expect(inbox).toContain("instances");
    expect(inbox).toContain("min-w-0");

    const workflows = read(`${featureDir}/overview-top-workflows.tsx`);
    expect(workflows).toContain('from "@/components/ui/card"');
    expect(workflows).toContain('from "@/components/ui/table"');
    expect(workflows).toContain('aria-label="Top failing workflows"');
    expect(workflows).toContain("Top failing workflows");
    expect(workflows).toContain("<TableHead");
    expect(workflows).toContain("Workflow");
    expect(workflows).toContain("Failures");
    expect(workflows).toContain("/app/failures?workflow=");
    expect(workflows).toContain("encodeURIComponent");
    expect(workflows).toContain("overflow-hidden");
    expect(workflows).toContain("min-w-0");

    const recent = read(`${featureDir}/overview-recent-feed.tsx`);
    expect(recent).toContain('from "@/components/ui/card"');
    expect(recent).toContain('from "@/components/ui/badge"');
    expect(recent).toContain('aria-label="Recent feed"');
    expect(recent).toContain("Recent feed");
    expect(recent).toContain("formatTimestamp");
    expect(recent).toContain("instanceLabelById");
    expect(recent).toContain("failureDetailPath");
    expect(recent).toContain("failureStatusBadgeVariant");
    expect(recent).toContain("failureStatusLabel");
    expect(recent).toContain("min-w-0");
  });

  it("keeps aggregation server-side and only fetches /api/overview from the browser", () => {
    for (const file of featureFiles) {
      const source = read(`${featureDir}/${file}`);
      expect(source, file).not.toContain("/api/failures");
      expect(source, file).not.toContain("/api/reports/weekly");
      expect(source, file).not.toContain("/api/instances");
      expect(source, file).not.toContain("reduce(");
    }
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("/api/overview");
    expect(client).toContain('method: "GET"');
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).toContain('accept: "application/json"');
    expect(client).toContain("encodeURIComponent");
    expect(client).toContain("401");
    expect(client).toContain("403");
    expect(client).toContain("400");

    const aggregate = read("apps/server/src/overview/aggregate.ts");
    expect(aggregate).toContain("buildWeeklyReport");
    expect(aggregate).toContain("parseTimestampMs");
    expect(aggregate).toContain("normalizeStatus");
    expect(aggregate).not.toContain(".query(");
    expect(aggregate).not.toContain("hono");
    const service = read("apps/server/src/overview/service.ts");
    expect(service).toContain("Promise.all");
    expect(service).toContain("normalizeOverviewQuery");
    expect(service).toContain("loadInstances");
    expect(service).not.toContain(".query(");
    const repo = read("apps/server/src/db/overview-repository.ts");
    expect(repo).toContain("tenantScope");
    expect(repo).toContain("workflowNameFromPayload");
    expect(repo).toContain("mapReplayRow");
    const api = read("apps/server/src/api/overview.ts");
    expect(api).toContain('app.get("/api/overview"');
    expect(api).toContain("requireAuth");
    expect(api).toContain("Cache-Control");
    expect(api).toContain("no-store");
    expect(api).toContain("invalid_request");
    expect(api).not.toContain("SELECT ");
    const appSource = read("apps/server/src/app.ts");
    expect(appSource).toContain("overview?: OverviewService");
    expect(appSource).toContain("registerOverviewRoutes");
    const compose = read("apps/server/src/runtime/compose.ts");
    expect(compose).toContain("createOverviewRepository");
    expect(compose).toContain("overview,");
  });

  it("records issue #412 in the ledger, docs, and guarded-route readiness", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #412");
    expect(ledger).toContain("/app");
    expect(ledger).toContain("`select`");
    expect(ledger).toContain("`table`");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/server/src/overview/");
    expect(agents).toContain("apps/web/features/overview/");
    expect(agents).toContain("/api/overview");
    expect(agents).toContain("overview-repository.ts");
    expect(agents).toContain("api/overview.ts");
    const readme = read("README.md");
    expect(readme).toContain("/api/overview");
    expect(readme).toContain("Instance switcher");
    expect(readme).toContain("Failures (24h)");
    const walk = read("docs/acceptance-walk.md");
    expect(walk).toContain("GET /api/overview");
    expect(walk).toContain("test/web-overview-ui.test.ts");
    const tour = read("e2e/fixtures/route-tour.ts");
    expect(tour).toContain("absentSelectors");
    expect(tour).toContain('aria-busy="true"');
    expect(tour).toContain("Top failing workflows");
    expect(tour).toContain("Recent feed");
    expect(tour).toContain("Instance switcher");
    expect(tour).toContain("Failures (24h)");
    expect(tour).toContain("Fix-ready");
    expect(tour).toContain("Replay passed");
    expect(tour).toContain("Verified");
    expect(tour).toContain("MTTR");
  });
});
