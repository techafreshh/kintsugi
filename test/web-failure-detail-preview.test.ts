import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fetchFailureDetailForViewer } from "../apps/web/features/failures/detail/preview-fallback.js";

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function failureDetail(id: string): Record<string, unknown> {
  return { id, status: "verified", timeline: [], patches: [], replays: [] };
}

function demoOverview(ids: string[]): Record<string, unknown> {
  return {
    ok: true,
    tenant: { slug: "demo", name: "Kintsugi Demo Workspace" },
    failures: ids.map((id) => ({ id, status: "verified" })),
  };
}

interface RouteTable {
  [path: string]: () => Response;
}

function fakeFetch(
  routes: RouteTable,
  calls: string[],
): typeof fetch {
  return (async (input: unknown): Promise<Response> => {
    const path = String(input);
    calls.push(path);
    const handler = routes[path];
    if (handler === undefined) {
      return jsonResponse({ error: "not_found" }, 404);
    }
    return handler();
  }) as typeof fetch;
}

describe("fetchFailureDetailForViewer preview fallback", () => {
  it("returns not_found for real workspaces without consulting the demo API", async () => {
    const calls: string[] = [];
    const result = await fetchFailureDetailForViewer(
      "abc",
      false,
      fakeFetch({}, calls),
    );
    expect(result).toEqual({ ok: false, error: "not_found" });
    expect(calls).toEqual(["/api/failures/abc"]);
  });

  it("resolves a preview placeholder id to the first seeded demo failure detail", async () => {
    const calls: string[] = [];
    const result = await fetchFailureDetailForViewer(
      "abc",
      true,
      fakeFetch(
        {
          "/api/demo": () => jsonResponse(demoOverview(["sample-1", "sample-2"])),
          "/api/failures/sample-1": () =>
            jsonResponse(failureDetail("sample-1")),
        },
        calls,
      ),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.detail.id).toBe("sample-1");
      expect(result.detail.status).toBe("verified");
    }
    expect(calls).toEqual([
      "/api/failures/abc",
      "/api/demo",
      "/api/failures/sample-1",
    ]);
  });

  it("keeps a direct preview detail hit without calling the demo API", async () => {
    const calls: string[] = [];
    const result = await fetchFailureDetailForViewer(
      "sample-1",
      true,
      fakeFetch(
        {
          "/api/failures/sample-1": () =>
            jsonResponse(failureDetail("sample-1")),
        },
        calls,
      ),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.detail.id).toBe("sample-1");
    expect(calls).toEqual(["/api/failures/sample-1"]);
  });

  it("does not fall back for non-404 errors", async () => {
    const calls: string[] = [];
    const result = await fetchFailureDetailForViewer(
      "abc",
      true,
      fakeFetch(
        {
          "/api/failures/abc": () => jsonResponse({ error: "internal" }, 500),
        },
        calls,
      ),
    );
    expect(result).toMatchObject({ ok: false, error: "server" });
    expect(calls).toEqual(["/api/failures/abc"]);
  });

  it("returns the original not_found when the demo overview or sample detail is unavailable", async () => {
    const missingOverviewCalls: string[] = [];
    const missingOverview = await fetchFailureDetailForViewer(
      "abc",
      true,
      fakeFetch({}, missingOverviewCalls),
    );
    expect(missingOverview).toEqual({ ok: false, error: "not_found" });
    expect(missingOverviewCalls).toEqual(["/api/failures/abc", "/api/demo"]);

    const emptyOverviewCalls: string[] = [];
    const emptyOverview = await fetchFailureDetailForViewer(
      "abc",
      true,
      fakeFetch(
        { "/api/demo": () => jsonResponse(demoOverview([])) },
        emptyOverviewCalls,
      ),
    );
    expect(emptyOverview).toEqual({ ok: false, error: "not_found" });
    expect(emptyOverviewCalls).toEqual(["/api/failures/abc", "/api/demo"]);

    const missingSampleCalls: string[] = [];
    const missingSample = await fetchFailureDetailForViewer(
      "abc",
      true,
      fakeFetch(
        {
          "/api/demo": () => jsonResponse(demoOverview(["sample-1"])),
        },
        missingSampleCalls,
      ),
    );
    expect(missingSample).toEqual({ ok: false, error: "not_found" });
    expect(missingSampleCalls).toEqual([
      "/api/failures/abc",
      "/api/demo",
      "/api/failures/sample-1",
    ]);
  });
});

describe("preview badge and detail wiring contracts", () => {
  it("labels preview sessions truthfully with the ReUI Badge", () => {
    const tenant = read("apps/web/features/auth/tenant-context.tsx");
    expect(tenant).toContain('from "@/components/techa/reui/kit"');
    expect(tenant).toContain("Badge");
    expect(tenant).toContain("auth.preview === true");
    expect(tenant).toContain("Preview");
    expect(tenant).toContain("Verified");
    expect(tenant).toContain('variant="outline"');
    expect(tenant).toContain('variant="success-light"');
    expect(tenant).toContain("auth.role");
  });

  it("routes the detail screen through the viewer-aware fallback", () => {
    const page = read("apps/web/features/failures/detail/failure-detail-page.tsx");
    expect(page).toContain("useAuth");
    expect(page).toContain("auth?.preview === true");
    expect(page).toContain("fetchFailureDetailForViewer");
    expect(page).toContain("[failureId, reloadKey, preview]");
    expect(page).toContain("[failureId, pollGeneration, preview]");

    const fallback = read(
      "apps/web/features/failures/detail/preview-fallback.ts",
    );
    expect(fallback).toContain("fetchFailureDetail");
    expect(fallback).toContain("fetchDemoOverview");
    expect(fallback).toContain('result.error !== "not_found"');
    expect(fallback).toContain("failures[0]?.id");
  });

  it("records the preview contract in AGENTS.md, README, and the walk", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("demoPreviewSetCookie");
    expect(agents).toContain("isDemoPreviewEntryPath");
    expect(agents).toContain("preview.ts");
    expect(agents).toContain("preview-fallback.ts");
    expect(read("README.md")).toContain("kintsugi_demo_preview");
    expect(read("docs/acceptance-walk.md")).toContain("kintsugi_demo_preview");
  });
});
