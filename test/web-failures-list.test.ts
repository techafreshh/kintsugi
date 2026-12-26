import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fetchFailures } from "../apps/web/features/failures/list/client.js";
import { instanceDisplayLabel } from "../apps/web/features/failures/format.js";
import {
  buildFailureSearchParams,
  collectInstanceOptions,
  EMPTY_FAILURE_FILTERS,
  filterFailures,
  hasActiveFailureFilters,
  parseFailureFilters,
} from "../apps/web/features/failures/list/filters.js";
import {
  FAILURES_APP_PATH,
  FAILURES_LIST_PATH,
  failureDetailPath,
} from "../apps/web/features/failures/list/paths.js";
import {
  CANONICAL_FAILURE_STATUSES,
  collectFailureStatuses,
  countFailuresByStatus,
  DEFINED_FAILURE_STATUSES,
  FAILURE_FILTER_STATUSES,
  failureStatusBadgeVariant,
  failureStatusLabel,
  normalizeFailureStatusKey,
  normalizeStatusKey,
  REPLAY_FAILED_STATUS,
  statusBadgeVariant,
  statusLabel,
} from "../apps/web/features/failures/list/status.js";
import type {
  FailureFilters,
  FailureListItem,
} from "../apps/web/features/failures/list/types.js";
import { isActiveNavPath } from "../apps/web/features/shell/nav.js";

/** Contract + behavior tests for issue #104: failures list filters, status
 * pills, transport mapping, list states, and thin route/feature boundaries. */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function row(overrides: Partial<FailureListItem> = {}): FailureListItem {
  return {
    id: "f1",
    status: "new",
    instanceId: "inst-a",
    instanceLabel: null,
    workflowId: "wf-1",
    executionId: "exec-1",
    errorMessage: "boom",
    createdAt: "2026-01-15T12:00:00.000Z",
    updatedAt: "2026-01-15T12:01:00.000Z",
    ...overrides,
  };
}

function filters(overrides: Partial<FailureFilters> = {}): FailureFilters {
  return { ...EMPTY_FAILURE_FILTERS, ...overrides };
}

const PRD_STATUS_PILLS = [
  "new",
  "diagnosing",
  "diagnosed",
  "patch_ready",
  "replaying",
  "replay_passed",
  "replay_failed",
  "awaiting_approval",
  "publishing",
  "published",
  "verified",
  "rolled_back",
  "dismissed",
] as const;

const LEGACY_STATUS_TOKENS = [
  "received",
  "patching",
  "verifying",
  "promoted",
  "failed",
  "flagged",
  "reverted",
];

describe("failure status presentation", () => {
  it("defines the exact PRD status pills in requirement order", () => {
    expect(FAILURE_FILTER_STATUSES).toEqual([...PRD_STATUS_PILLS]);
    expect(CANONICAL_FAILURE_STATUSES).toEqual([...PRD_STATUS_PILLS]);
    expect(DEFINED_FAILURE_STATUSES).toEqual([...PRD_STATUS_PILLS]);
    expect(FAILURE_FILTER_STATUSES).toContain(REPLAY_FAILED_STATUS);
    expect(new Set(FAILURE_FILTER_STATUSES).size).toBe(FAILURE_FILTER_STATUSES.length);
    for (const legacy of LEGACY_STATUS_TOKENS) {
      expect(FAILURE_FILTER_STATUSES, legacy).not.toContain(legacy);
    }
  });

  it("normalizes status aliases and preserves unknown tokens", () => {
    expect(normalizeStatusKey(" Awaiting-Approval ")).toBe("awaiting_approval");
    expect(normalizeStatusKey("awaitingapproval")).toBe("awaiting_approval");
    expect(normalizeStatusKey("rolled back")).toBe("rolled_back");
    expect(normalizeStatusKey("replay_failed")).toBe("replay_failed");
    expect(normalizeStatusKey("replayFailed")).toBe("replay_failed");
    expect(normalizeStatusKey("custom-state")).toBe("custom_state");
    expect(normalizeStatusKey("   ")).toBe("");
    expect(statusLabel("")).toBe("unknown");
    expect(statusLabel(" replay_failed ")).toBe("replay_failed");
  });

  it("maps legacy failure tokens onto PRD pills and preserves unknown tokens", () => {
    const aliases: Array<[string, string]> = [
      ["received", "new"],
      ["patching", "patch_ready"],
      ["patched", "patch_ready"],
      ["verifying", "replaying"],
      ["promoted", "published"],
      ["failed", "replay_failed"],
      ["flagged", "awaiting_approval"],
      ["rejected", "dismissed"],
      ["reverted", "rolled_back"],
      ["patchReady", "patch_ready"],
      ["replayPassed", "replay_passed"],
      ["patchready", "patch_ready"],
      ["replayFailed", "replay_failed"],
      ["awaiting-approval", "awaiting_approval"],
      ["new", "new"],
      ["dismissed", "dismissed"],
    ];
    for (const [input, expected] of aliases) {
      expect(normalizeFailureStatusKey(input), input).toBe(expected);
    }
    expect(normalizeFailureStatusKey("custom-state")).toBe("custom_state");
    expect(normalizeFailureStatusKey("   ")).toBe("");
    expect(failureStatusLabel("patched")).toBe("patch_ready");
    expect(failureStatusLabel("received")).toBe("new");
    expect(failureStatusLabel("replay_failed")).toBe("replay_failed");
    expect(failureStatusLabel("")).toBe("unknown");
    expect(failureStatusLabel("mystery-state")).toBe("mystery_state");
  });

  it("maps status variants to DESIGN.md semantic colors", () => {
    expect(statusBadgeVariant("verified")).toBe("success");
    expect(statusBadgeVariant("published")).toBe("success");
    expect(statusBadgeVariant("replay_failed")).toBe("error");
    expect(statusBadgeVariant("failed")).toBe("error");
    expect(statusBadgeVariant("awaiting_approval")).toBe("warning");
    expect(statusBadgeVariant("diagnosing")).toBe("info");
    expect(statusBadgeVariant("dismissed")).toBe("secondary");
    expect(statusBadgeVariant("patch_ready")).toBe("warning");
    expect(statusBadgeVariant("replaying")).toBe("info");
    expect(statusBadgeVariant("publishing")).toBe("info");
    expect(statusBadgeVariant("replay_passed")).toBe("success");
    expect(statusBadgeVariant("something_else")).toBe("outline");
    expect(failureStatusBadgeVariant("patched")).toBe("warning");
    expect(failureStatusBadgeVariant("received")).toBe("info");
    expect(failureStatusBadgeVariant("verifying")).toBe("info");
    expect(failureStatusBadgeVariant("failed")).toBe("error");
    expect(failureStatusBadgeVariant("promoted")).toBe("success");
    expect(failureStatusBadgeVariant("flagged")).toBe("warning");
    expect(failureStatusBadgeVariant("reverted")).toBe("secondary");
    expect(failureStatusBadgeVariant("rejected")).toBe("secondary");
    expect(failureStatusBadgeVariant("replay_passed")).toBe("success");
    expect(failureStatusBadgeVariant("publishing")).toBe("info");
    expect(failureStatusBadgeVariant("something_else")).toBe("outline");
  });

  it("collects PRD pills for demo rows and counts normalized statuses", () => {
    const demoRows = [
      row({ status: "verified" }),
      row({ status: "patched" }),
      row({ status: "diagnosed" }),
    ];
    expect(collectFailureStatuses(demoRows)).toEqual([...PRD_STATUS_PILLS]);

    const statuses = collectFailureStatuses([
      row({ status: "replay_failed" }),
      row({ status: "received" }),
      row({ status: "patched" }),
      row({ status: "mystery_state" }),
    ]);
    expect(statuses.slice(0, PRD_STATUS_PILLS.length)).toEqual([
      ...PRD_STATUS_PILLS,
    ]);
    expect(statuses).toContain("mystery_state");
    for (const legacy of ["received", "patched"]) {
      expect(statuses, legacy).not.toContain(legacy);
    }
    expect(countFailuresByStatus([
      row({ status: "replay_failed" }),
      row({ status: "Replay-Failed" }),
      row({ status: "verified" }),
      row({ status: "patched" }),
      row({ status: "Patching" }),
      row({ status: "   " }),
    ])).toEqual({ replay_failed: 2, verified: 1, patch_ready: 2 });
  });
});

describe("failure list filters", () => {
  it("parses canonical and aliased query params", () => {
    const params = new URLSearchParams(
      "status=Replay-Failed&instance=inst-a&workflow=wf-1&from=2026-01-01&to=2026-01-31",
    );
    expect(parseFailureFilters(params)).toEqual({
      status: "replay_failed",
      instanceId: "inst-a",
      workflowId: "wf-1",
      from: "2026-01-01",
      to: "2026-01-31",
    });

    const aliased = parseFailureFilters(
      new URLSearchParams(
        "instance_id=inst-b&workflow_id=wf-2&from=not-a-date&to=2026-02-30",
      ),
    );
    expect(aliased).toEqual({
      status: "",
      instanceId: "inst-b",
      workflowId: "wf-2",
      from: "",
      to: "",
    });
  });

  it("ignores blank or invalid values and serializes active filters only", () => {
    expect(
      parseFailureFilters(new URLSearchParams("status=   &instance=&workflow=&from=&to=")),
    ).toEqual({ ...EMPTY_FAILURE_FILTERS });

    const built = buildFailureSearchParams(
      filters({
        status: "Replay-Failed",
        instanceId: " inst-a ",
        workflowId: " wf-1 ",
        from: "2026-01-01",
        to: "not-a-date",
      }),
    );
    expect(built.toString()).toBe(
      "status=replay_failed&instance=inst-a&workflow=wf-1&from=2026-01-01",
    );
    expect(parseFailureFilters(built)).toEqual({
      status: "replay_failed",
      instanceId: "inst-a",
      workflowId: "wf-1",
      from: "2026-01-01",
      to: "",
    });
    expect(buildFailureSearchParams(filters()).toString()).toBe("");
  });

  it("maps PRD and legacy status tokens onto canonical patch_ready params", () => {
    expect(parseFailureFilters(new URLSearchParams("status=patched"))).toEqual({
      ...EMPTY_FAILURE_FILTERS,
      status: "patch_ready",
    });
    expect(parseFailureFilters(new URLSearchParams("status=patch_ready"))).toEqual({
      ...EMPTY_FAILURE_FILTERS,
      status: "patch_ready",
    });
    expect(parseFailureFilters(new URLSearchParams("status=received")).status).toBe(
      "new",
    );
    expect(parseFailureFilters(new URLSearchParams("status=verifying")).status).toBe(
      "replaying",
    );
    expect(
      buildFailureSearchParams(filters({ status: "patching" })).toString(),
    ).toBe("status=patch_ready");
    expect(
      buildFailureSearchParams(filters({ status: "patched" })).toString(),
    ).toBe("status=patch_ready");
  });

  it("matches patched rows under both patch_ready and legacy patched filters", () => {
    const rows = [
      row({ id: "persisted-patched", status: "patched" }),
      row({ id: "patching-now", status: "patching" }),
      row({ id: "already-ready", status: "patch_ready" }),
      row({ id: "verified", status: "verified" }),
      row({ id: "received", status: "received" }),
      row({ id: "dismissed-row", status: "dismissed" }),
      row({ id: "rejected-row", status: "rejected" }),
    ];
    const patchReadyIds = [
      "persisted-patched",
      "patching-now",
      "already-ready",
    ];
    for (const status of ["patch_ready", "patched", "patching"]) {
      expect(
        filterFailures(rows, filters({ status })).map((r) => r.id),
        status,
      ).toEqual(patchReadyIds);
    }
    expect(
      filterFailures(rows, filters({ status: "new" })).map((r) => r.id),
    ).toEqual(["received"]);
    expect(
      filterFailures(rows, filters({ status: "replaying" })),
    ).toEqual([]);
    for (const status of ["dismissed", "rejected"]) {
      expect(
        filterFailures(rows, filters({ status })).map((r) => r.id),
        status,
      ).toEqual(["dismissed-row", "rejected-row"]);
    }
  });

  it("detects active filters only for real values", () => {
    expect(hasActiveFailureFilters(filters())).toBe(false);
    expect(hasActiveFailureFilters(filters({ status: "   " }))).toBe(false);
    expect(hasActiveFailureFilters(filters({ from: "bad" }))).toBe(false);
    expect(hasActiveFailureFilters(filters({ status: "replay_failed" }))).toBe(true);
    expect(hasActiveFailureFilters(filters({ workflowId: "wf-1" }))).toBe(true);
    expect(hasActiveFailureFilters(filters({ to: "2026-01-31" }))).toBe(true);
  });

  it("filters only replay_failed rows for ?status=replay_failed", () => {
    const rows = [
      row({ id: "a", status: "verified" }),
      row({ id: "b", status: "new" }),
      row({ id: "c", status: "replay_failed" }),
    ];
    expect(filterFailures(rows, filters({ status: "replay_failed" })).map((r) => r.id)).toEqual([
      "c",
    ]);
    expect(filterFailures(rows, filters()).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("matches instance exactly, workflow case-insensitively, and aliases statuses", () => {
    const rows = [
      row({ id: "a", status: "awaiting_approval", instanceId: "inst-a", workflowId: "WF-1" }),
      row({ id: "b", status: "replay-failed", instanceId: "inst-b", workflowId: "wf-2" }),
    ];
    expect(filterFailures(rows, filters({ status: "awaiting-approval" })).map((r) => r.id)).toEqual([
      "a",
    ]);
    expect(filterFailures(rows, filters({ status: "replay_failed" })).map((r) => r.id)).toEqual([
      "b",
    ]);
    expect(filterFailures(rows, filters({ instanceId: "inst-a" })).map((r) => r.id)).toEqual([
      "a",
    ]);
    expect(filterFailures(rows, filters({ instanceId: "inst" }))).toEqual([]);
    expect(filterFailures(rows, filters({ workflowId: "  wf-1 " })).map((r) => r.id)).toEqual([
      "a",
    ]);
  });

  it("applies inclusive UTC date bounds and returns empty on no match", () => {
    const rows = [
      row({ id: "before", createdAt: "2026-01-01T23:59:59.999Z" }),
      row({ id: "same-day", createdAt: "2026-01-02T00:00:00.000Z" }),
      row({ id: "end-of-day", createdAt: "2026-01-02T23:59:59.999Z" }),
      row({ id: "after", createdAt: "2026-01-03T00:00:00.000Z" }),
      row({ id: "missing", createdAt: null }),
    ];
    expect(
      filterFailures(
        rows,
        filters({ from: "2026-01-02", to: "2026-01-02" }),
      ).map((r) => r.id),
    ).toEqual(["same-day", "end-of-day"]);
    expect(filterFailures(rows, filters({ from: "2026-01-02" })).map((r) => r.id)).toEqual([
      "same-day",
      "end-of-day",
      "after",
    ]);
    expect(
      filterFailures(rows, filters({ status: "replay_failed" })),
    ).toEqual([]);
  });

  it("derives labeled instance options sorted by label then id", () => {
    expect(
      collectInstanceOptions([
        row({ instanceId: "inst-b", instanceLabel: "Walk n8n Cloud" }),
        row({ instanceId: "inst-a", instanceLabel: "Walk Fake n8n" }),
        row({ instanceId: "inst-b", instanceLabel: "Other label" }),
        row({ instanceId: null, instanceLabel: "ignored" }),
        row({ instanceId: "  ", instanceLabel: null }),
      ]),
    ).toEqual([
      { id: "inst-a", label: "Walk Fake n8n" },
      { id: "inst-b", label: "Walk n8n Cloud" },
    ]);
  });

  it("falls back to instance ids for blank labels and upgrades missing labels", () => {
    expect(
      collectInstanceOptions([
        row({ instanceId: "inst-z", instanceLabel: null }),
        row({ instanceId: "inst-a", instanceLabel: "  " }),
      ]),
    ).toEqual([
      { id: "inst-a", label: "inst-a" },
      { id: "inst-z", label: "inst-z" },
    ]);
    expect(
      collectInstanceOptions([
        row({ instanceId: "inst-z", instanceLabel: "  " }),
        row({ instanceId: "inst-z", instanceLabel: " Walk n8n Cloud " }),
      ]),
    ).toEqual([{ id: "inst-z", label: "Walk n8n Cloud" }]);
    expect(
      collectInstanceOptions([
        row({ instanceId: "inst-x", instanceLabel: "Walk n8n Cloud" }),
        row({ instanceId: "inst-x", instanceLabel: "Later label" }),
      ]),
    ).toEqual([{ id: "inst-x", label: "Walk n8n Cloud" }]);
  });

  it("formats instance labels with id and em-dash fallbacks", () => {
    expect(instanceDisplayLabel("Walk n8n Cloud", "inst-1")).toBe(
      "Walk n8n Cloud",
    );
    expect(instanceDisplayLabel("  Walk n8n Cloud  ", null)).toBe(
      "Walk n8n Cloud",
    );
    expect(instanceDisplayLabel("", "inst-1")).toBe("inst-1");
    expect(instanceDisplayLabel(null, "  inst-1  ")).toBe("inst-1");
    expect(instanceDisplayLabel("   ", "  ")).toBe("—");
    expect(instanceDisplayLabel(undefined, null)).toBe("—");
  });
});

describe("failures client transport", () => {
  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("GETs /api/failures same-origin with no-store and parses rows tolerantly", async () => {
    const calls: Array<{
      url: string;
      init: (RequestInit & { cache?: string }) | undefined;
    }> = [];
    const fakeFetch = (async (
      input: unknown,
      init?: RequestInit,
    ): Promise<Response> => {
      calls.push({ url: String(input), init });
      return jsonResponse({
        failures: [
          {
            id: "f1",
            status: "replay_failed",
            instance_id: "inst-a",
            instance_label: "Walk n8n Cloud",
            workflow_id: "wf-1",
            created_at: "2026-01-02T03:04:05.000Z",
          },
          {
            id: "f2",
            status: "verified",
            instanceId: "inst-b",
            instanceLabel: "Walk Fake n8n",
            workflowId: "wf-2",
            createdAt: "2026-01-03T03:04:05.000Z",
          },
          { status: "missing-id" },
        ],
      });
    }) as typeof fetch;

    const result = await fetchFailures(fakeFetch);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/failures");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.credentials).toBe("same-origin");
    expect(calls[0]?.init?.cache).toBe("no-store");
    expect(result).toEqual({
      ok: true,
      failures: [
        {
          id: "f1",
          status: "replay_failed",
          instanceId: "inst-a",
          instanceLabel: "Walk n8n Cloud",
          workflowId: "wf-1",
          executionId: null,
          errorMessage: null,
          createdAt: "2026-01-02T03:04:05.000Z",
          updatedAt: null,
        },
        {
          id: "f2",
          status: "verified",
          instanceId: "inst-b",
          instanceLabel: "Walk Fake n8n",
          workflowId: "wf-2",
          executionId: null,
          errorMessage: null,
          createdAt: "2026-01-03T03:04:05.000Z",
          updatedAt: null,
        },
      ],
    });
  });

  it("maps HTTP, network, and malformed responses to error results", async () => {
    const status500 = (async (): Promise<Response> =>
      jsonResponse({ error: "internal" }, 500)) as typeof fetch;
    expect(await fetchFailures(status500)).toMatchObject({
      ok: false,
      error: "server",
    });

    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await fetchFailures(network)).toMatchObject({
      ok: false,
      error: "network",
    });

    const malformed = (async (): Promise<Response> =>
      new Response("not json", { status: 200 })) as typeof fetch;
    expect(await fetchFailures(malformed)).toMatchObject({
      ok: false,
      error: "malformed",
    });

    const nonArray = (async (): Promise<Response> =>
      jsonResponse({ failures: "nope" })) as typeof fetch;
    expect(await fetchFailures(nonArray)).toMatchObject({
      ok: false,
      error: "malformed",
    });
  });
});

describe("failures list route and UI contracts", () => {
  const featureDir = "apps/web/features/failures/list";
  const route = "apps/web/app/(app)/failures/page.tsx";
  const appAliasRoute = "apps/web/app/(app)/app/failures/page.tsx";

  it("keeps both routes thin compositions of the failures list feature", () => {
    for (const file of [route, appAliasRoute]) {
      const source = read(file);
      expect(source, file).toContain('from "@/features/failures/list"');
      expect(source, file).toContain("<FailuresListPage />");
      expect(source, file).not.toContain("SectionPlaceholder");
      expect(source, file).not.toMatch(/\b(fetch|useState|useEffect)\b/);
      expect(source.split("\n").length).toBeLessThanOrEqual(40);
    }
    expect(existsSync(route)).toBe(true);
    expect(existsSync(appAliasRoute)).toBe(true);
  });

  it("ships the failures list feature modules", () => {
    for (const file of [
      "types.ts",
      "status.ts",
      "paths.ts",
      "filters.ts",
      "client.ts",
      "failure-states.tsx",
      "failure-filters.tsx",
      "failures-table.tsx",
      "failures-list-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const featureSource = read(`${featureDir}/failures-list-page.tsx`);
    expect(featureSource).toContain("useSearchParams");
    expect(featureSource).toContain("Suspense");
    expect(featureSource).toContain("fetchFailures");
    expect(featureSource).toContain("parseFailureFilters");
    expect(featureSource).toContain("router.replace");
  });

  it("renders required copy and reuses ReUI table/filter/states components", () => {
    const states = read(`${featureDir}/failure-states.tsx`);
    const filtersSource = read(`${featureDir}/failure-filters.tsx`);
    const table = read(`${featureDir}/failures-table.tsx`);
    expect(states).toContain("No failures match these filters");
    expect(states).toContain("Could not load failures");
    expect(states).toContain("Loading…");
    expect(states).toContain("Skeleton");
    expect(states).toContain("EmptyState");
    expect(filtersSource).toContain('from "@/components/techa/reui/kit"');
    expect(filtersSource).toContain("SelectField");
    expect(filtersSource).toContain("Input");
    expect(filtersSource).toContain("Badge");
    expect(filtersSource).toContain("aria-pressed");
    expect(filtersSource).toContain("Clear filters");
    expect(filtersSource).toContain("option.label");
    expect(filtersSource).toContain("option.id");
    expect(table).toContain("DataTable");
    expect(table).toContain("Panel");
    expect(table).toContain("Badge");
    expect(table).toContain("instanceDisplayLabel");
    expect(table).toContain("title={failure.instanceId ?? undefined}");
    expect(table).toContain("failureDetailPath");
    expect(table).toContain("<Link");
    expect(table).toContain("failureStatusLabel");
    expect(table).toContain("failureStatusBadgeVariant");
    expect(read(`${featureDir}/status.ts`)).toContain("@kintsugi/shared");
    expect(read(`${featureDir}/status.ts`)).toContain("FAILURE_FILTER_STATUSES");
  });

  it("targets /app/failures/<id> row links without changing list nav hrefs", () => {
    expect(FAILURES_LIST_PATH).toBe("/failures");
    expect(FAILURES_APP_PATH).toBe("/app/failures");
    expect(failureDetailPath("abc-123")).toBe("/app/failures/abc-123");
    expect(failureDetailPath("a/b")).toBe("/app/failures/a%2Fb");
    expect(isActiveNavPath("/failures", "/failures")).toBe(true);
    expect(isActiveNavPath("/failures", "/failures/")).toBe(true);
    expect(isActiveNavPath("/failures", "/app/failures")).toBe(true);
    expect(isActiveNavPath("/failures", "/app/failures/abc-123")).toBe(true);
    expect(isActiveNavPath("/", "/app/failures")).toBe(false);
    expect(isActiveNavPath("/failures", "/instances")).toBe(false);
  });

  it("vendors ReUI data-grid/select primitives and records them in the ledger", () => {
    for (const file of [
      "apps/web/components/techa/reui/kit.tsx",
      "apps/web/components/techa/reui-blocks/shared/ui/select.js",
      "apps/web/components/techa/reui-blocks/shared/reui/data-grid/data-grid-table.js",
      "apps/web/components/techa/reui-blocks/data-grid/filtering/DataGridFiltering1.js",
    ]) {
      expect(existsSync(file), file).toBe(true);
    }
    expect(read("apps/web/components/techa/reui/kit.tsx")).toContain("DataTable");
    expect(read("apps/web/components/techa/reui/kit.tsx")).toContain("SelectField");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("`select`");
    expect(ledger).toContain("`table`");
    expect(read("AGENTS.md")).toContain("apps/web/features/failures/list/");
  });
});
