import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BENCH_SNAPSHOT_PATH,
  fetchBenchReport,
} from "../apps/web/features/bench/client.js";
import {
  formatCostUsd,
  formatLatencyMs,
  formatMetricValue,
  formatRatioPercent,
} from "../apps/web/features/bench/format.js";
import {
  isEmptyBenchReport,
  parseBenchReportPayload,
} from "../apps/web/features/bench/parse.js";

/**
 * Static contracts, parser/transport behavior, and standalone static-host
 * checks for the public WorkflowBench v0 `/bench` screen (issue #117).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const FEATURE_DIR = "apps/web/features/bench";
const ROUTE = "apps/web/app/bench/page.tsx";
const FEATURE_FILES = [
  "types.ts",
  "parse.ts",
  "format.ts",
  "client.ts",
  "bench-states.tsx",
  "bench-summary-cards.tsx",
  "bench-leaderboard.tsx",
  "bench-cases.tsx",
  "bench-methodology.tsx",
  "bench-page.tsx",
  "index.ts",
] as const;

const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close(() => reject(new Error("no tcp address")));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
}

function waitForListen(child: ChildProcess, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for "${needle}"`)),
      5000,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes(needle)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`process exited early with code ${String(code)}`));
    });
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function validPayload(): Record<string, unknown> {
  return {
    benchmark: "WorkflowBench",
    version: "v0",
    dataset_version: "v1",
    total_cases: 6,
    passed_cases: 6,
    failed_cases: 0,
    threshold: 0.9,
    ok: true,
    metrics: [
      { name: "repair_success", label: "Repair success", value: 1, unit: "ratio" },
      { name: "safety", label: "Safety", value: 1, unit: "ratio" },
      { name: "cost", label: "Model cost", value: 0, unit: "usd" },
      { name: "latency_ms", label: "Run latency", value: 42, unit: "ms" },
    ],
    leaderboard: [
      {
        entry: "Kintsugi golden pipeline",
        repair_success: 1,
        safety: 1,
        cost: 0,
        latency_ms: 42,
        total_cases: 6,
        passed_cases: 6,
        ok: true,
      },
    ],
    cases: [
      {
        id: "http-429-rate-limit",
        passed: true,
        failure_class: "rate_limit",
        replay_outcome: "passed",
        assertions_passed: true,
        mocked_calls: 1,
        violations: 0,
        reasons: [],
      },
    ],
    command: "npm run bench",
  };
}

describe("bench route and feature contracts", () => {
  it("composes the public bench feature through a thin route outside the app group", () => {
    expect(existsSync(ROUTE)).toBe(true);
    expect(existsSync("apps/web/app/(app)/bench")).toBe(false);
    const source = read(ROUTE);
    expect(source).toContain('from "@/features/bench"');
    expect(source).toContain("<BenchPage />");
    expect(source).toContain("WorkflowBench v0");
    expect(source).not.toMatch(/\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/);
    expect(source).not.toMatch(/\b(fetch|useState|useEffect|usePathname)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the bench feature modules under apps/web/features/bench", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${FEATURE_DIR}/${file}`), file).toBe(true);
    }
    const barrel = read(`${FEATURE_DIR}/index.ts`);
    expect(barrel).toContain("BenchPage");
    expect(barrel).toContain("fetchBenchReport");
    expect(barrel).toContain("parseBenchReportPayload");
  });

  it("renders WorkflowBench v0 header, methodology, and all four states", () => {
    const page = read(`${FEATURE_DIR}/bench-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("PublicShell");
    expect(page).toContain("WorkflowBench v0");
    expect(page).toContain("fetchBenchReport");
    expect(page).toContain("<BenchLoadingState");
    expect(page).toContain("<BenchErrorState");
    expect(page).toContain("<BenchEmptyState");
    expect(page).toContain("<BenchSummaryCards");
    expect(page).toContain("<BenchLeaderboard");
    expect(page).toContain("<BenchCasesTable");
    expect(page).toContain("<BenchMethodology");
    expect(page).toContain("min-w-0");
    expect(page).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext|ShellNav)\b/,
    );

    const states = read(`${FEATURE_DIR}/bench-states.tsx`);
    expect(states).toContain('from "@/components/ui/alert"');
    expect(states).toContain('from "@/components/ui/badge"');
    expect(states).toContain('from "@/components/ui/button"');
    expect(states).toContain('from "@/components/ui/card"');
    expect(states).toContain('from "@/components/ui/skeleton"');
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain('variant="secondary"');
    expect(states).toContain("Run npm run bench to produce the first result.");
    expect(states).toContain('<Alert variant="error"');
    expect(states).toContain("Could not load WorkflowBench data");
    expect(states).toContain("Retry");
    expect(states).toContain("min-w-0");
  });

  it("reuses coss Card, Table, Badge, Alert for the leaderboard columns", () => {
    const leaderboard = read(`${FEATURE_DIR}/bench-leaderboard.tsx`);
    expect(leaderboard).toContain('from "@/components/ui/card"');
    expect(leaderboard).toContain('from "@/components/ui/table"');
    expect(leaderboard).toContain('from "@/components/ui/badge"');
    expect(leaderboard).toContain("<Card");
    expect(leaderboard).toContain("<Table");
    for (const column of ["repair_success", "safety", "cost", "latency_ms"]) {
      expect(leaderboard, column).toContain(column);
    }
    expect(leaderboard).toMatch(/>\s*repair_success\s*<\/TableHead>/);
    expect(leaderboard).toMatch(/>\s*safety\s*<\/TableHead>/);
    expect(leaderboard).toMatch(/>\s*cost\s*<\/TableHead>/);
    expect(leaderboard).toMatch(/>\s*latency_ms\s*<\/TableHead>/);
    expect(leaderboard).toContain("overflow-hidden");
    expect(leaderboard).toContain("min-w-0");
    expect(leaderboard).toContain("sm:px-2.5");

    const cards = read(`${FEATURE_DIR}/bench-summary-cards.tsx`);
    expect(cards).toContain('from "@/components/ui/card"');
    expect(cards).toContain("grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4");
    expect(cards).toContain("font-mono");
    expect(cards).toContain("tabular-nums");
    expect(cards).toContain("formatMetricValue");

    const cases = read(`${FEATURE_DIR}/bench-cases.tsx`);
    expect(cases).toContain('from "@/components/ui/card"');
    expect(cases).toContain('from "@/components/ui/table"');
    expect(cases).toContain('from "@/components/ui/badge"');
    expect(cases).toContain("<Table");
    expect(cases).toContain("Golden set cases");
    expect(cases).toMatch(/hidden[^"]*md:table-cell/);
    expect(cases).toContain("min-w-0");
  });

  it("always renders methodology with the exact command and metric definitions", () => {
    const methodology = read(`${FEATURE_DIR}/bench-methodology.tsx`);
    expect(methodology).toContain('from "@/components/ui/card"');
    expect(methodology).toContain('from "@/components/ui/badge"');
    expect(methodology).toContain('from "@/components/ui/alert"');
    expect(methodology).toContain("Methodology");
    expect(methodology).toContain("npm run bench");
    expect(methodology).toContain("npm run eval -- --bench");
    expect(methodology).toContain(
      "npm run --silent bench > apps/web/public/bench-v0.json",
    );
    for (const name of ["repair_success", "safety", "cost", "latency_ms"]) {
      expect(methodology, name).toContain(name);
    }
    expect(methodology).toContain("No live model calls");
    expect(methodology).toContain("overflow-x-auto");
    expect(methodology).toContain("min-w-0");
    expect(methodology).not.toMatch(/\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/);
  });

  it("keeps the snapshot transport GET-only and uses the static snapshot path", () => {
    const client = read(`${FEATURE_DIR}/client.ts`);
    expect(client).toContain('method: "GET"');
    expect(client).toContain('BENCH_SNAPSHOT_PATH = "/bench-v0.json"');
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
    expect(client).not.toMatch(/\/api\//);

    const featureSources = [
      read(ROUTE),
      ...FEATURE_FILES.map((file) => read(`${FEATURE_DIR}/${file}`)),
    ].join("\n");
    expect(featureSources).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext|ShellNav)\b/,
    );
    expect(featureSources).not.toContain("/api/");
    expect(featureSources).not.toContain("process.env");
  });

  it("records issue #117 in the UI ledger, AGENTS map, README, and DESIGN", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #117");
    expect(ledger).toMatch(/issue #117[\s\S]*no new\s+installs/);
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/bench/");
    expect(agents).toContain("eval/bench.ts");
    expect(agents).toContain("apps/web/app/bench/page.tsx");
    const readme = read("README.md");
    expect(readme).toContain("WorkflowBench v0");
    expect(readme).toContain("/bench");
    expect(readme).toContain("npm run bench");
    const design = read("DESIGN.md");
    expect(design).toContain("/bench");
    expect(design).toContain("WorkflowBench v0");
    const marketing = read("apps/web/features/marketing/landing-page.tsx");
    expect(marketing).toContain("WorkflowBench v0");
    expect(marketing).not.toContain("coming soon");
  });
});

describe("bench snapshot parsing, formatting, and fetch transport", () => {
  it("parses the committed snapshot and preserves the metric order", () => {
    const parsed = parseBenchReportPayload(
      JSON.parse(read("apps/web/public/bench-v0.json")),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.benchmark).toBe("WorkflowBench");
    expect(parsed?.version).toBe("v0");
    expect(parsed?.datasetVersion).toBe("v1");
    expect(parsed?.metrics.map((metric) => metric.name)).toEqual([
      "repair_success",
      "safety",
      "cost",
      "latency_ms",
    ]);
    expect(parsed?.leaderboard[0]?.entry).toBe("Kintsugi golden pipeline");
    expect(parsed?.leaderboard[0]?.repair_success).toBe(1);
    expect(parsed?.leaderboard[0]?.safety).toBe(1);
    expect(parsed?.leaderboard[0]?.cost).toBe(0);
    expect(typeof parsed?.leaderboard[0]?.latency_ms).toBe("number");
    expect(parsed?.cases).toHaveLength(6);
    expect(parsed?.command).toBe("npm run bench");
    expect(isEmptyBenchReport(parsed!)).toBe(false);
  });

  it("normalizes camelCase aliases and drops malformed entries", () => {
    const parsed = parseBenchReportPayload({
      benchmark: "WorkflowBench",
      version: "v0",
      datasetVersion: "v2",
      totalCases: 2,
      passedCases: 1,
      failedCases: 1,
      threshold: 0.9,
      ok: false,
      metrics: [
        { metric: "repair_success", value: "0.5", title: "Repair success", unit: "ratio" },
        null,
        { name: "bad" },
      ],
      leaderboard: [
        {
          name: "candidate",
          repairSuccess: 0.5,
          safety: 1,
          cost: 0,
          latencyMs: 12,
          totalCases: 2,
          passedCases: 1,
          ok: true,
        },
        { safety: 1 },
      ],
      cases: [
        {
          caseId: "c1",
          passed: true,
          failureClass: "rate_limit",
          replayOutcome: "pass",
          assertionsPassed: true,
          mockedCalls: "1",
          violations: 0,
          reasons: ["a", 2],
        },
        { passed: true },
      ],
      command: "npm run bench",
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.datasetVersion).toBe("v2");
    expect(parsed?.totalCases).toBe(2);
    expect(parsed?.ok).toBe(false);
    expect(parsed?.metrics).toEqual([
      { name: "repair_success", label: "Repair success", value: 0.5, unit: "ratio" },
    ]);
    expect(parsed?.leaderboard).toHaveLength(1);
    expect(parsed?.leaderboard[0]).toMatchObject({
      entry: "candidate",
      repair_success: 0.5,
      safety: 1,
      cost: 0,
      latency_ms: 12,
      total_cases: 2,
      passed_cases: 1,
      ok: true,
    });
    expect(parsed?.cases).toHaveLength(1);
    expect(parsed?.cases[0]).toMatchObject({
      id: "c1",
      passed: true,
      failureClass: "rate_limit",
      replayOutcome: "passed",
      assertionsPassed: true,
      mockedCalls: 1,
      violations: 0,
      reasons: ["a"],
    });
  });

  it("accepts empty lists and rejects unusable payloads", () => {
    const empty = parseBenchReportPayload({
      metrics: [],
      leaderboard: [],
      cases: [],
      total_cases: 0,
    });
    expect(empty).not.toBeNull();
    expect(empty?.metrics).toEqual([]);
    expect(empty?.leaderboard).toEqual([]);
    expect(empty?.cases).toEqual([]);
    expect(isEmptyBenchReport(empty!)).toBe(true);
    expect(
      isEmptyBenchReport(parseBenchReportPayload({ metrics: [] })!),
    ).toBe(true);

    expect(parseBenchReportPayload(null)).toBeNull();
    expect(parseBenchReportPayload("nope")).toBeNull();
    expect(parseBenchReportPayload({})).toBeNull();
    expect(parseBenchReportPayload({ metrics: "bad" })).toBeNull();
    expect(parseBenchReportPayload({ metrics: {}, cases: [] })).toBeNull();
  });

  it("formats ratios, USD cost, latency, and metric values", () => {
    expect(formatRatioPercent(1)).toBe("100%");
    expect(formatRatioPercent(0.5)).toBe("50%");
    expect(formatRatioPercent(Number.NaN)).toBe("0%");
    expect(formatCostUsd(0)).toBe("$0.00");
    expect(formatCostUsd(1.5)).toBe("$1.50");
    expect(formatLatencyMs(42.4)).toBe("42 ms");
    expect(formatMetricValue({ name: "repair_success", value: 0.75 })).toBe(
      "75%",
    );
    expect(formatMetricValue({ name: "cost", value: 0 })).toBe("$0.00");
    expect(formatMetricValue({ name: "latency_ms", value: 1200 })).toBe(
      "1,200 ms",
    );
  });

  it("GETs /bench-v0.json same-origin and maps 200, 404, server, network, malformed", async () => {
    expect(BENCH_SNAPSHOT_PATH).toBe("/bench-v0.json");
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const ok = await fetchBenchReport((async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return jsonResponse(validPayload());
    }) as typeof fetch);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.report.metrics).toHaveLength(4);
      expect(ok.report.leaderboard[0]?.entry).toBe("Kintsugi golden pipeline");
    }
    expect(calls[0]?.url).toBe("/bench-v0.json");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    expect(
      await fetchBenchReport(
        (async () => jsonResponse({ error: "not_found" }, 404)) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "server" });
    expect(
      await fetchBenchReport(
        (async () => jsonResponse({ error: "internal" }, 500)) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "server" });
    expect(
      await fetchBenchReport((async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toMatchObject({ ok: false, error: "network" });
    expect(
      await fetchBenchReport(
        (async () => jsonResponse({ nope: true })) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "malformed" });
    expect(
      await fetchBenchReport(
        (async () =>
          new Response("<html>oops</html>", { status: 200 })) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "malformed" });
  });
});

describe("public bench static hosting", () => {
  it("serve-export.mjs serves /bench, /bench/, and /bench-v0.json with no cookie", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-bench-export-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "bench"), { recursive: true });
    writeFileSync(
      join(dir, "bench", "index.html"),
      "<!DOCTYPE html><html><body>WorkflowBench v0 fixture repair_success</body></html>",
    );
    writeFileSync(join(dir, "index.html"), "<!DOCTYPE html><html><body>Landing fixture</body></html>");
    writeFileSync(
      join(dir, "bench-v0.json"),
      JSON.stringify(validPayload()),
    );
    const port = await freePort();
    const child = spawn(
      process.execPath,
      ["apps/web/scripts/serve-export.mjs"],
      {
        env: {
          ...process.env,
          PORT: String(port),
          KINTSUGI_WEB_EXPORT_DIR: dir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(child);
    await waitForListen(child, "listening");

    for (const path of ["/bench", "/bench/"]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        redirect: "manual",
      });
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type"), path).toContain("text/html");
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.headers.get("set-cookie"), path).toBeNull();
      const html = await response.text();
      expect(html, path).toContain("WorkflowBench v0");
      expect(html, path).toContain("repair_success");
    }

    const snapshot = await fetch(`http://127.0.0.1:${port}/bench-v0.json`, {
      redirect: "manual",
    });
    expect(snapshot.status).toBe(200);
    expect(snapshot.headers.get("content-type")).toContain("application/json");
    expect(snapshot.headers.get("location")).toBeNull();
    const payload = JSON.parse(await snapshot.text()) as Record<string, unknown>;
    expect(payload.benchmark).toBe("WorkflowBench");
    expect(Array.isArray(payload.metrics)).toBe(true);
  });

  it("keeps the built /bench export complete with snapshot beside it", () => {
    const builtHtml = "apps/web/out/bench/index.html";
    if (existsSync(builtHtml)) {
      const html = read(builtHtml);
      expect(html).toContain("WorkflowBench v0");
      for (const term of ["repair_success", "safety", "cost", "latency_ms"]) {
        expect(html, term).toContain(term);
      }
      expect(html).not.toContain("AuthGate");
      const builtSnapshot = "apps/web/out/bench-v0.json";
      expect(existsSync(builtSnapshot)).toBe(true);
      const payload = JSON.parse(read(builtSnapshot)) as {
        benchmark?: string;
        metrics?: unknown[];
      };
      expect(payload.benchmark).toBe("WorkflowBench");
      expect(payload.metrics).toHaveLength(4);
    }
  });
});
