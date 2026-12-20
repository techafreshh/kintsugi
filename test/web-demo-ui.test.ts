import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEMO_API_PATH,
  demoDetailApiPath,
  fetchDemoDetail,
  fetchDemoOverview,
} from "../apps/web/features/demo/client.js";
import {
  parseDemoDetailPayload,
  parseDemoOverviewPayload,
} from "../apps/web/features/demo/parse.js";

/**
 * Static contracts, parser/transport behavior, and standalone static-host
 * checks for the public read-only `/demo` feature (issue #109).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const FEATURE_DIR = "apps/web/features/demo";
const ROUTE = "apps/web/app/demo/page.tsx";
const FEATURE_FILES = [
  "types.ts",
  "parse.ts",
  "client.ts",
  "demo-public-shell.tsx",
  "demo-banner.tsx",
  "demo-states.tsx",
  "demo-failures-table.tsx",
  "demo-detail-preview.tsx",
  "demo-page.tsx",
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function demoDetailPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ok: true,
    id: "d2000000-0000-4000-8000-000000000001",
    tenant_id: "d0000000-0000-4000-8000-000000000001",
    instance_id: "d1000000-0000-4000-8000-000000000001",
    workflow_id: "wf-invoice-sync",
    execution_id: "exec-demo-invoice-1042",
    status: "verified",
    error_message: "HTTP Request failed: 429 Too Many Requests",
    created_at: "2026-03-10T09:10:00.000Z",
    updated_at: "2026-03-10T09:24:00.000Z",
    verified_at: "2026-03-10T09:24:00.000Z",
    verified_execution_id: "exec-demo-invoice-1043",
    mttr_ms: 840000,
    timeline: [
      {
        name: "Fetch Invoices",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_in: 1,
        items_out: 0,
        error_message: "429 Too Many Requests",
      },
    ],
    diagnosis: {
      failure_class: "rate_limit",
      summary: "Upstream invoicing API rate limited the request burst.",
      root_cause: "Burst exceeded the provider limit.",
      confidence: 0.94,
      rule_hits: ["http_429"],
      evidence: [
        {
          kind: "node_error",
          node: "Fetch Invoices",
          path: "nodes.Fetch Invoices.parameters.url",
          quote: "HTTP 429: Too Many Requests",
        },
      ],
      affected_nodes: ["Fetch Invoices"],
      recommended_fix: "Add bounded retry with backoff.",
      model: "kintsugi-rules",
      mode: "rules",
    },
    patches: [
      {
        id: "d4000000-0000-4000-8000-000000000001",
        status: "verified",
        risk_level: "low",
        patch: {
          ops: [
            {
              op: "set_retry",
              nodeId: "Fetch Invoices",
              retries: 3,
              retryOnFail: true,
            },
          ],
          diff: {
            added: [],
            removed: [],
            changed: [
              {
                name: "Fetch Invoices",
                leaf_path: "nodes.Fetch Invoices.maxTries",
                before: 1,
                after: 3,
              },
            ],
          },
        },
        created_at: "2026-03-10T09:18:00.000Z",
        updated_at: "2026-03-10T09:24:00.000Z",
      },
    ],
    replays: [
      {
        id: "d5000000-0000-4000-8000-000000000001",
        status: "passed",
        outcome: "passed",
        runner_type: "runner",
        mocked_calls: 2,
        violations: 0,
        duration_ms: 1840,
        assertions: [
          {
            name: "failing_node_succeeds",
            type: "failing_node_succeeds",
            passed: true,
            message: "Fetch Invoices returned HTTP 200 on retry.",
          },
        ],
        started_at: "2026-03-10T09:19:00.000Z",
        completed_at: "2026-03-10T09:19:02.000Z",
        created_at: "2026-03-10T09:19:02.000Z",
      },
    ],
    ...overrides,
  };
}

describe("demo route and feature contracts", () => {
  it("composes the public demo feature through a thin route outside the app group", () => {
    expect(existsSync(ROUTE)).toBe(true);
    expect(existsSync("apps/web/app/(app)/demo")).toBe(false);
    const source = read(ROUTE);
    expect(source).toContain('from "@/features/demo"');
    expect(source).toContain("<DemoPage />");
    expect(source).not.toMatch(
      /\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/,
    );
    expect(source).not.toMatch(/\b(fetch|useState|useEffect|usePathname)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the demo feature modules under apps/web/features/demo", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${FEATURE_DIR}/${file}`), file).toBe(true);
    }
    const files = readdirSync(FEATURE_DIR);
    expect(files).toEqual(expect.arrayContaining([...FEATURE_FILES]));
  });

  it("renders the Demo data banner unconditionally with approved coss primitives", () => {
    const page = read(`${FEATURE_DIR}/demo-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchDemoOverview");
    expect(page).toContain("fetchDemoDetail");
    expect(page).toContain("<DemoPublicShell");
    expect(page).toContain("<DemoBanner />");
    expect(page).toContain("<DemoFailuresTable");
    expect(page).toContain("<DemoDetailPreview");
    expect(page).toContain("<DemoLoadingState");
    expect(page).toContain("<DemoDetailLoadingState");
    expect(page).toContain("<DemoEmptyState");
    expect(page).toContain("<DemoNotFoundState");
    expect(page).toContain("<DemoErrorState");
    expect(page).toContain("min-w-0");
    const bannerIndex = page.indexOf("<DemoBanner />");
    const stateBranchIndex = page.indexOf("overviewState.status === \"loading\"");
    expect(bannerIndex).toBeGreaterThan(-1);
    expect(stateBranchIndex).toBeGreaterThan(bannerIndex);

    const banner = read(`${FEATURE_DIR}/demo-banner.tsx`);
    expect(banner).toContain('from "@/components/ui/alert"');
    expect(banner).toContain('from "@/components/ui/badge"');
    expect(banner).toContain("<Alert");
    expect(banner).toContain('variant="info"');
    expect(banner).toContain("<AlertTitle>Demo data</AlertTitle>");
    expect(banner).toContain("<AlertDescription>");
    expect(banner).toContain("<Badge");
    expect(banner).toContain("Read-only");
    expect(banner).toContain("Public demo");
  });

  it("uses a public marketing/demo shell, not the authenticated app shell", () => {
    const shell = read(`${FEATURE_DIR}/demo-public-shell.tsx`);
    expect(shell).toContain('from "next/link"');
    expect(shell).toContain('from "@/components/ui/badge"');
    expect(shell).toContain("Public demo");
    expect(shell).toContain('href="/login"');
    expect(shell).toContain("Sign in");
    expect(shell).toContain('id="main-content"');
    expect(shell).toContain("Skip to main content");
    expect(shell).toContain("min-w-0");
    expect(shell).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext|ShellNav)\b/,
    );
  });

  it("ships loading, empty, not-found, error, and responsive table states", () => {
    const states = read(`${FEATURE_DIR}/demo-states.tsx`);
    expect(states).toContain('from "@/components/ui/alert"');
    expect(states).toContain('from "@/components/ui/badge"');
    expect(states).toContain('from "@/components/ui/button"');
    expect(states).toContain('from "@/components/ui/card"');
    expect(states).toContain('from "@/components/ui/skeleton"');
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("DemoEmptyState");
    expect(states).toContain('variant="secondary"');
    expect(states).toContain("No demo failures yet");
    expect(states).toContain("DemoNotFoundState");
    expect(states).toContain("Demo data unavailable");
    expect(states).toContain("DemoErrorState");
    expect(states).toContain('<Alert variant="error"');
    expect(states).toContain("<Button");
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load demo data");
    expect(states).toContain("min-w-0");

    const table = read(`${FEATURE_DIR}/demo-failures-table.tsx`);
    expect(table).toContain('from "@/components/ui/card"');
    expect(table).toContain('from "@/components/ui/table"');
    expect(table).toContain('from "@/components/ui/badge"');
    expect(table).toContain("<Card");
    expect(table).toContain("<Table");
    expect(table).toContain('aria-label="Demo failures"');
    expect(table).toContain("<button");
    expect(table).toContain('type="button"');
    expect(table).toContain("aria-pressed");
    expect(table).toContain('aria-controls="demo-detail-preview"');
    expect(table).toContain("statusBadgeVariant");
    expect(table).toContain("statusLabel");
    expect(table).toContain("formatTimestamp");
    expect(table).toContain("hidden md:table-cell");
    expect(table).toContain("hidden lg:table-cell");
    expect(table).toContain("break-words");
    expect(table).toContain("break-all");
    expect(table).toContain("overflow-hidden");
    expect(table).toContain("min-w-0");

    const preview = read(`${FEATURE_DIR}/demo-detail-preview.tsx`);
    expect(preview).toContain("TimelineCard");
    expect(preview).toContain("DiagnosisCard");
    expect(preview).toContain("PatchCard");
    expect(preview).toContain("ReplayCard");
    expect(preview).toContain("Failure preview");
    expect(preview).toContain("min-w-0");
    expect(preview).not.toContain("FailureDetailHeader");
  });

  it("renders no mutation labels, links, or endpoints anywhere in the demo surface", () => {
    const sources = [
      read(ROUTE),
      ...FEATURE_FILES.map((file) => read(`${FEATURE_DIR}/${file}`)),
    ].join("\n");
    expect(sources).not.toMatch(
      /\b(approve|approved|approval|publish|published|rollback|rolled_back|rotate|rotate-key|disconnect|disconnected)\b/i,
    );
    expect(sources).not.toMatch(/\/api\/(patches|instances|approvals)/);
    expect(sources).not.toContain("FailureDetailHeader");
    expect(sources).not.toContain("approvalsPath");
    expect(sources).not.toContain("/app/approvals");
    expect(sources).not.toContain("/app/instances");
  });

  it("keeps the browser transport GET-only", () => {
    const client = read(`${FEATURE_DIR}/client.ts`);
    expect(client).toContain('method: "GET"');
    expect(client).toContain('DEMO_API_PATH = "/api/demo"');
    expect(client).toContain("credentials: \"same-origin\"");
    expect(client).toContain("cache: \"no-store\"");
    expect(client).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
    expect(client).not.toMatch(/\/api\/(patches|instances|approvals)/);
    expect(read(`${FEATURE_DIR}/index.ts`)).toContain("DemoPage");
  });
});

describe("demo payload parsing and transport", () => {
  it("normalizes overview summaries and drops malformed entries", () => {
    const parsed = parseDemoOverviewPayload({
      ok: true,
      tenant: { slug: "demo", name: "Kintsugi Demo" },
      failures: [
        {
          id: "d2000000-0000-4000-8000-000000000001",
          status: "verified",
          workflow_id: "wf-invoice-sync",
          execution_id: "exec-1",
          error_message: "429 Too Many Requests",
          created_at: "2026-03-10T09:10:00.000Z",
          updated_at: "2026-03-10T09:24:00.000Z",
          fingerprint: "fp-1",
          tenant_id: "must-be-ignored",
        },
        null,
        { status: "missing-id" },
        {
          failureId: "camel-id",
          status: "patched",
          workflowId: "wf-camel",
          instanceId: "inst-camel",
          errorMessage: "mapping failed",
          createdAt: "2026-03-09T14:20:00.000Z",
          fingerprint: "fp-2",
        },
      ],
    });
    expect(parsed).toEqual({
      tenant: { slug: "demo", name: "Kintsugi Demo" },
      failures: [
        {
          id: "d2000000-0000-4000-8000-000000000001",
          status: "verified",
          instanceId: null,
          workflowId: "wf-invoice-sync",
          executionId: "exec-1",
          errorMessage: "429 Too Many Requests",
          createdAt: "2026-03-10T09:10:00.000Z",
          updatedAt: "2026-03-10T09:24:00.000Z",
          fingerprint: "fp-1",
        },
        {
          id: "camel-id",
          status: "patched",
          instanceId: "inst-camel",
          workflowId: "wf-camel",
          executionId: null,
          errorMessage: "mapping failed",
          createdAt: "2026-03-09T14:20:00.000Z",
          updatedAt: null,
          fingerprint: "fp-2",
        },
      ],
    });
    expect(parseDemoOverviewPayload({ failures: [] })).toEqual({
      tenant: { slug: "demo", name: "Demo workspace" },
      failures: [],
    });
    expect(parseDemoOverviewPayload(null)).toBeNull();
    expect(parseDemoOverviewPayload({})).toBeNull();
    expect(parseDemoOverviewPayload({ failures: "bad" })).toBeNull();
    expect(
      parseDemoOverviewPayload({
        tenant_name: "Camel Demo",
        tenant_slug: "demo-camel",
        failures: [],
      })?.tenant,
    ).toEqual({ slug: "demo-camel", name: "Camel Demo" });
  });

  it("reuses the failure detail parser for demo detail payloads", () => {
    const payload = demoDetailPayload();
    const parsed = parseDemoDetailPayload(payload);
    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe("d2000000-0000-4000-8000-000000000001");
    expect(parsed?.status).toBe("verified");
    expect(parsed?.diagnosis?.failureClass).toBe("rate_limit");
    expect(parsed?.diagnosis?.evidence).toHaveLength(1);
    expect(parsed?.patches[0]?.riskLevel).toBe("low");
    expect(parsed?.patches[0]?.diff.changed[0]?.after).toBe(3);
    expect(parsed?.replays[0]?.outcome).toBe("passed");
    expect(parsed?.replays[0]?.assertions[0]?.passed).toBe(true);
    expect(parseDemoDetailPayload({ ok: true })).toBeNull();
    expect(parseDemoDetailPayload(null)).toBeNull();
  });

  it("GETs /api/demo same-origin and maps 200, 404, server, network, malformed", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const okFetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return jsonResponse({
        ok: true,
        tenant: { slug: "demo", name: "Kintsugi Demo" },
        failures: [
          {
            id: "d2000000-0000-4000-8000-000000000001",
            status: "verified",
            workflow_id: "wf-invoice-sync",
            created_at: "2026-03-10T09:10:00.000Z",
            fingerprint: "fp-1",
          },
        ],
      });
    }) as typeof fetch;

    const result = await fetchDemoOverview(okFetch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.overview.tenant).toEqual({
        slug: "demo",
        name: "Kintsugi Demo",
      });
      expect(result.overview.failures).toHaveLength(1);
    }
    expect(DEMO_API_PATH).toBe("/api/demo");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/demo");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    expect(
      await fetchDemoOverview(
        (async () => jsonResponse({ error: "not_found" }, 404)) as typeof fetch,
      ),
    ).toEqual({ ok: false, error: "not_found" });
    const server = await fetchDemoOverview(
      (async () => jsonResponse({ error: "internal_error" }, 500)) as typeof fetch,
    );
    expect(server).toMatchObject({ ok: false, error: "server" });
    const network = await fetchDemoOverview((async () => {
      throw new Error("down");
    }) as typeof fetch);
    expect(network).toMatchObject({ ok: false, error: "network" });
    const malformed = await fetchDemoOverview(
      (async () => jsonResponse({ nope: true })) as typeof fetch,
    );
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });
    const nonJson = await fetchDemoOverview(
      (async () =>
        new Response("<html>oops</html>", { status: 200 })) as typeof fetch,
    );
    expect(nonJson).toMatchObject({ ok: false, error: "malformed" });
  });

  it("GETs /api/demo/failures/:id with encoding and maps failures", async () => {
    const id = "d2000000-0000-4000-8000-000000000001";
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const result = await fetchDemoDetail(id, (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return jsonResponse(demoDetailPayload());
    }) as typeof fetch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.detail.id).toBe(id);
      expect(result.detail.replays[0]?.outcome).toBe("passed");
    }
    expect(calls[0]?.url).toBe(demoDetailApiPath(id));
    expect(calls[0]?.url).toBe(`/api/demo/failures/${id}`);
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    expect(demoDetailApiPath("a/b c")).toBe("/api/demo/failures/a%2Fb%20c");

    expect(
      await fetchDemoDetail(
        id,
        (async () => jsonResponse({ error: "not_found" }, 404)) as typeof fetch,
      ),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await fetchDemoDetail(
        id,
        (async () => jsonResponse({ error: "internal_error" }, 500)) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "server" });
    expect(
      await fetchDemoDetail(id, (async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toMatchObject({ ok: false, error: "network" });
    expect(
      await fetchDemoDetail(
        id,
        (async () => jsonResponse({ nope: true })) as typeof fetch,
      ),
    ).toMatchObject({ ok: false, error: "malformed" });
  });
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
      const { port } = address;
      probe.close(() => resolve(port));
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
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`process exited early with code ${String(code)}`));
    });
  });
}

describe("public /demo static hosting", () => {
  it("serve-export.mjs serves /demo HTML with Demo data without a session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-demo-export-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "demo"), { recursive: true });
    writeFileSync(
      join(dir, "demo", "index.html"),
      "<!DOCTYPE html><html><body>Demo data Loading…</body></html>",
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

    const response = await fetch(`http://127.0.0.1:${port}/demo`, {
      redirect: "manual",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("Demo data");

    const trailing = await fetch(`http://127.0.0.1:${port}/demo/`, {
      redirect: "manual",
    });
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toContain("Demo data");
  });

  it("keeps the built /demo export free of auth gates and includes Demo data", () => {
    const built = "apps/web/out/demo/index.html";
    if (existsSync(built)) {
      const html = read(built);
      expect(html).toContain("Demo data");
      expect(html).toContain("Public demo");
      expect(html).not.toContain("AuthGate");
    }
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #109");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/demo/");
    expect(agents).toContain("apps/web/app/demo/page.tsx");
    const readme = read("README.md");
    expect(readme).toContain("demo:seed");
    expect(readme).toContain("/demo");
  });
});
