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
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  createReportsService,
  type ReportsRepository,
  type ReportsService,
  type WeeklyReport,
} from "../apps/server/src/reports/index.js";

/**
 * Reports route contract (issue #111): 401 without a session, authenticated
 * tenant-scoped JSON shape, CSV content type/header/rows, and caller-tenant
 * delegation with no cross-tenant leakage.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN_MEMBER = "reports-member";
const TOKEN_B = "reports-tenant-b";
const NOW = "2026-03-11T15:00:00.000Z";

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-reports-api-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_MEMBER) {
      return { tenantId: TENANT_A, userId: USER_A, role: "member" };
    }
    if (token === TOKEN_B) {
      return { tenantId: TENANT_B, userId: USER_B, role: "owner" };
    }
    return null;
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
  async authenticateHook() {
    return { status: "not_found" as const };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

function reportFor(tenantId: string): WeeklyReport {
  if (tenantId === TENANT_B) {
    return {
      week: "2026-W11",
      weekStart: "2026-03-09",
      failures: 1,
      fixed: 0,
      fixRate: 0,
      mttrMinutes: 1,
      mttrMs: 60_000,
      replayAccuracy: 1,
      replayPassed: 1,
      replayTotal: 1,
      topWorkflows: [
        { workflowId: "wf-b", name: "Beta Only", failures: 1 },
      ],
      weeks: [
        {
          week: "2026-W11",
          weekStart: "2026-03-09",
          failures: 1,
          fixed: 0,
          fixRate: 0,
          mttrMinutes: 1,
          mttrMs: 60_000,
        },
      ],
    };
  }
  return {
    week: "2026-W11",
    weekStart: "2026-03-09",
    failures: 4,
    fixed: 3,
    fixRate: 0.75,
    mttrMinutes: 2.5,
    mttrMs: 150_000,
    replayAccuracy: 0.5,
    replayPassed: 1,
    replayTotal: 2,
    topWorkflows: [
      { workflowId: "wf-a", name: "Alpha Sync", failures: 3 },
      { workflowId: "wf-c", name: "Gamma", failures: 1 },
    ],
    weeks: [
      {
        week: "2026-W11",
        weekStart: "2026-03-09",
        failures: 3,
        fixed: 2,
        fixRate: 0.6667,
        mttrMinutes: 2.5,
        mttrMs: 150_000,
      },
      {
        week: "2026-W10",
        weekStart: "2026-03-02",
        failures: 1,
        fixed: 1,
        fixRate: 1,
        mttrMinutes: 0,
        mttrMs: null,
      },
    ],
  };
}

class FakeReportsService implements ReportsService {
  readonly calls: Array<{ method: string; tenantId: string }> = [];

  async weekly(tenantId: string): Promise<WeeklyReport> {
    this.calls.push({ method: "weekly", tenantId });
    return reportFor(tenantId);
  }

  async weeklyCsv(tenantId: string): Promise<string> {
    this.calls.push({ method: "weeklyCsv", tenantId });
    const report = reportFor(tenantId);
    const rows = report.weeks.map(
      (bucket) =>
        `${bucket.week},${bucket.failures},${bucket.fixRate},${bucket.mttrMinutes}`,
    );
    return `week,failures,fix_rate,mttr_minutes\n${rows.join("\n")}\n`;
  }
}

function makeHarness<Service extends ReportsService = FakeReportsService>(
  reports: Service = new FakeReportsService() as unknown as Service,
) {
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    reports,
  });
  return {
    app,
    reports,
    memberHeaders: { cookie: `kintsugi_session=${TOKEN_MEMBER}` },
    tenantBHeaders: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

describe("reports routes", () => {
  it("requires an authenticated session for weekly JSON and CSV", async () => {
    const { app, reports } = makeHarness();
    const json = await app.request("/api/reports/weekly");
    expect(json.status).toBe(401);
    expect(await json.json()).toEqual({ error: "unauthorized" });
    const csv = await app.request("/api/reports/weekly.csv");
    expect(csv.status).toBe(401);
    expect(await csv.json()).toEqual({ error: "unauthorized" });
    expect(reports.calls).toEqual([]);
  });

  it("returns the authenticated tenant's weekly JSON with required keys and aliases", async () => {
    const { app, reports, memberHeaders } = makeHarness();
    const response = await app.request("/api/reports/weekly", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      week: "2026-W11",
      week_start: "2026-03-09",
      failures: 4,
      total_failures: 4,
      fixed_failures: 3,
      fix_rate: 0.75,
      fix_rate_percent: 75,
      mttr_minutes: 2.5,
      mttr_ms: 150_000,
      replay_accuracy: 0.5,
      replay_accuracy_percent: 50,
      replay_passed: 1,
      replay_total: 2,
    });
    expect(body.top_workflows).toEqual([
      {
        workflow_id: "wf-a",
        workflowId: "wf-a",
        name: "Alpha Sync",
        failures: 3,
        count: 3,
      },
      {
        workflow_id: "wf-c",
        workflowId: "wf-c",
        name: "Gamma",
        failures: 1,
        count: 1,
      },
    ]);
    const weeks = body.weeks as Array<Record<string, unknown>>;
    expect(weeks.map((bucket) => bucket.week)).toEqual([
      "2026-W11",
      "2026-W10",
    ]);
    expect(weeks[0]).toMatchObject({
      week_start: "2026-03-09",
      failures: 3,
      fixed_failures: 2,
      fix_rate: 0.6667,
      fix_rate_percent: 66.67,
      mttr_minutes: 2.5,
      mttr_ms: 150_000,
    });
    expect(reports.calls).toEqual([{ method: "weekly", tenantId: TENANT_A }]);
  });

  it("scopes JSON results to the caller tenant for members and owners", async () => {
    const { app, reports, memberHeaders, tenantBHeaders } = makeHarness();
    const tenantA = await app.request("/api/reports/weekly", {
      headers: memberHeaders,
    });
    const tenantB = await app.request("/api/reports/weekly", {
      headers: tenantBHeaders,
    });
    const bodyA = (await tenantA.json()) as Record<string, unknown>;
    const bodyB = (await tenantB.json()) as Record<string, unknown>;
    expect(bodyA.failures).toBe(4);
    expect(bodyB.failures).toBe(1);
    expect(JSON.stringify(bodyA)).not.toContain("Beta Only");
    expect(JSON.stringify(bodyB)).not.toContain("Alpha Sync");
    expect(reports.calls).toEqual([
      { method: "weekly", tenantId: TENANT_A },
      { method: "weekly", tenantId: TENANT_B },
    ]);
  });

  it("serves CSV with text/csv, attachment header, exact first line, and tenant rows", async () => {
    const { app, reports, memberHeaders } = makeHarness();
    const response = await app.request("/api/reports/weekly.csv", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="weekly-report.csv"',
    );
    const text = await response.text();
    expect(text.split("\n")[0]).toBe("week,failures,fix_rate,mttr_minutes");
    expect(text).toContain("2026-W11,3,0.6667,2.5");
    expect(text).toBe(
      "week,failures,fix_rate,mttr_minutes\n" +
        "2026-W11,3,0.6667,2.5\n" +
        "2026-W10,1,1,0\n",
    );
    expect(reports.calls).toEqual([
      { method: "weeklyCsv", tenantId: TENANT_A },
    ]);
  });

  it("composes the real service over a tenant-scoped repository", async () => {
    const calls: Array<{ method: string; tenantId: string }> = [];
    const repository: ReportsRepository = {
      async loadFailures(tenantId) {
        calls.push({ method: "loadFailures", tenantId });
        return [
          {
            id: "f1",
            workflowId: "wf-real",
            workflowName: "Real Flow",
            status: "verified",
            createdAt: "2026-03-10T10:00:00.000Z",
            mttrMs: 60_000,
          },
        ];
      },
      async loadReplays(tenantId) {
        calls.push({ method: "loadReplays", tenantId });
        return [
          {
            id: "r1",
            status: "passed",
            outcome: "passed",
            createdAt: "2026-03-10T10:05:00.000Z",
          },
        ];
      },
    };
    const reports = createReportsService({
      repository,
      now: () => NOW,
    });
    const { app, tenantBHeaders } = makeHarness(reports);
    const response = await app.request("/api/reports/weekly.csv", {
      headers: tenantBHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      "week,failures,fix_rate,mttr_minutes\n2026-W11,1,1,1\n",
    );
    expect(calls).toEqual([
      { method: "loadFailures", tenantId: TENANT_B },
      { method: "loadReplays", tenantId: TENANT_B },
    ]);
  });
});
