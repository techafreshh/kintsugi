import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fetchSettings, SETTINGS_API_PATH } from "../apps/web/features/settings/client.js";
import {
  channelBadgeVariant,
  channelLabel,
  formatBytes,
  formatPollMs,
  formatRateLimit,
  formatRateWindow,
  formatRetentionDays,
  roleBadgeVariant,
  roleLabel,
} from "../apps/web/features/settings/format.js";
import {
  DEFAULT_MAX_PAYLOAD_BYTES,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_TIMEOUT_MS,
  DEFAULT_RATE_LIMIT,
  DEFAULT_RATE_WINDOW_MS,
  DEFAULT_RETENTION_DAYS,
  parseSettingsPayload,
} from "../apps/web/features/settings/parse.js";
import { isActiveNavPath } from "../apps/web/features/shell/nav.js";

/**
 * Static and unit contracts for the `/settings` workspace configuration
 * screen (issue #351): thin route, feature module boundaries, approved coss
 * primitives, states, transport/parser/format behavior, security hygiene,
 * responsive classes, docs ledger, and unchanged auth guard.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const FEATURE_FILES = [
  "types.ts",
  "parse.ts",
  "format.ts",
  "client.ts",
  "settings-states.tsx",
  "workspace-card.tsx",
  "instances-card.tsx",
  "notifications-card.tsx",
  "limits-card.tsx",
  "policy-card.tsx",
  "settings-page.tsx",
  "index.ts",
] as const;

describe("settings route and UI contracts", () => {
  const featureDir = "apps/web/features/settings";
  const route = "apps/web/app/(app)/settings/page.tsx";

  it("composes the settings feature through a thin /settings route", () => {
    expect(existsSync(route)).toBe(true);
    const source = read(route);
    expect(source).toContain('from "@/features/settings"');
    expect(source).toContain("<SettingsPage />");
    expect(source).not.toContain("SectionPlaceholder");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
    expect(existsSync("apps/web/app/(app)/app/settings/page.tsx")).toBe(false);
    expect(existsSync("apps/web/features/shell/section-placeholder.tsx")).toBe(false);
  });

  it("ships the settings feature modules with clear responsibilities", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/settings-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchSettings");
    expect(page).toContain("fetchInstances");
    expect(page).toContain("postLogout");
    expect(page).toContain("useRouter");
    expect(page).toContain("Promise.all");
    expect(page).toContain("<SettingsLoadingState");
    expect(page).toContain("<SettingsErrorState");
    expect(page).toContain("<WorkspaceCard");
    expect(page).toContain("<InstancesCard");
    expect(page).toContain("<NotificationsCard");
    expect(page).toContain("<LimitsCard");
    expect(page).toContain("<PolicyCard");
    expect(page).toContain('router.replace("/login")');
    expect(page).toContain("SettingsForm1");
    expect(page).toContain("min-w-0");
    expect(page).toContain("lg:grid-cols-2");
    expect(read("apps/web/components/techa/app-ui/settings-form/SettingsForm1.tsx")).toContain("flex-col");

    const index = read(`${featureDir}/index.ts`);
    for (const name of [
      "SettingsPage",
      "fetchSettings",
      "parseSettingsPayload",
      "formatBytes",
      "roleLabel",
      "WorkspaceCard",
      "InstancesCard",
      "NotificationsCard",
      "LimitsCard",
      "PolicyCard",
    ]) {
      expect(index, name).toContain(name);
    }
  });

  it("reuses Techa settings cards, kit primitives, and states", () => {
    const states = read(`${featureDir}/settings-states.tsx`);
    expect(states).toContain('from "@/components/techa/kit"');
    expect(states).toContain('from "@/components/techa/app-ui/empty-state/EmptyState4"');
    expect(states).toContain("TSkeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("Could not load workspace settings");
    expect(states).toContain("Retry");
    expect(states).toContain("min-w-0");

    const workspace = read(`${featureDir}/workspace-card.tsx`);
    expect(workspace).toContain('from "@/components/techa/app-ui/settings-form/SettingsForm2"');
    expect(workspace).toContain("SettingsForm2");
    expect(workspace).toContain("roleLabel");
    expect(workspace).toContain("roleTone");
    const workspaceVendor = read("apps/web/components/techa/app-ui/settings-form/SettingsForm2.tsx");
    for (const token of [
      "from \"@/components/techa/kit\"",
      "Workspace",
      "Sign out",
      "disabled={signingOut}",
      "loading={signingOut}",
      'aria-live="polite"',
      "Signing out…",
      "break-all",
      "min-w-0",
      "TAlert",
    ]) {
      expect(workspaceVendor, token).toContain(token);
    }

    const instances = read(`${featureDir}/instances-card.tsx`);
    expect(instances).toContain('from "@/components/techa/app-ui/settings-form/SettingsForm5"');
    expect(instances).toContain("SettingsForm5");
    expect(instances).toContain('from "@/features/instances"');
    const instancesVendor = read("apps/web/components/techa/app-ui/settings-form/SettingsForm5.tsx");
    for (const token of [
      "Instances and tokens",
      "No instances",
      "No n8n instances are connected yet",
      "Credential policy",
      'href="/instances"',
      "break-all",
      "min-w-0",
      "TBadge",
      "buttonClass",
    ]) {
      expect(instancesVendor, token).toContain(token);
    }

    const notifications = read(`${featureDir}/notifications-card.tsx`);
    expect(notifications).toContain('from "@/components/techa/app-ui/notifications/Notifications3"');
    expect(notifications).toContain("Notifications3");
    const notificationsVendor = read("apps/web/components/techa/app-ui/notifications/Notifications3.tsx");
    for (const token of [
      "Notification channels",
      "Always on",
      "No outbound channels",
      'variant="secondary"',
      'href="/audit"',
      "min-w-0",
      "TBadge",
    ]) {
      expect(notificationsVendor, token).toContain(token);
    }

    const limits = read(`${featureDir}/limits-card.tsx`);
    expect(limits).toContain('from "@/components/techa/app-ui/settings-form/SettingsForm3"');
    expect(limits).toContain("SettingsForm3");
    expect(limits).toContain("formatBytes");
    expect(limits).toContain("formatRateLimit");
    expect(limits).toContain("formatRetentionDays");
    expect(limits).toContain("formatPollMs");
    const limitsVendor = read("apps/web/components/techa/app-ui/settings-form/SettingsForm3.tsx");
    for (const token of [
      "Server limits",
      "Read-only",
      "font-mono",
      "tabular-nums",
      "sm:grid-cols-2",
      "min-w-0",
    ]) {
      expect(limitsVendor, token).toContain(token);
    }

    const policy = read(`${featureDir}/policy-card.tsx`);
    expect(policy).toContain('from "@/components/techa/app-ui/settings-form/SettingsForm6"');
    expect(policy).toContain("SettingsForm6");
    const policyVendor = read("apps/web/components/techa/app-ui/settings-form/SettingsForm6.tsx");
    expect(policyVendor).toContain("Repair policy");
    expect(policyVendor).toContain("Approval-only");
    expect(policyVendor).toContain("min-w-0");
    expect(policyVendor).toContain("TBadge");
  });

  it("states the approval-only repair policy and removes v1 tier copy", () => {
    const policy = read(`${featureDir}/policy-card.tsx`);
    const policyVendor = read("apps/web/components/techa/app-ui/settings-form/SettingsForm6.tsx");
    expect(policyVendor).toContain("Repair policy");
    expect(policyVendor).toContain("Approval-only");
    expect(policy).toContain("Human approval is the only write gate.");
    expect(policy).toContain("sandbox replay");
    expect(policy).toContain("approvals queue");
    expect(policy).toContain("pre-publish snapshot");
    for (const legacy of [
      "flag-only",
      "auto-promote",
      "escalate",
      "applied automatically",
    ]) {
      expect(policy, `legacy tier copy ${legacy}`).not.toContain(legacy);
    }

    const page = read(`${featureDir}/settings-page.tsx`);
    expect(page).toContain("approval-only repair policy");
    expect(page).not.toContain("repair tiers");

    const routeTour = read("e2e/fixtures/route-tour.ts");
    expect(routeTour).toContain("Human approval is the only write gate.");
  });

  it("wires the browser transport only through GET /api/settings", () => {
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain('"/api/settings"');
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).toContain('method: "GET"');
    expect(client).toContain("fetchSettings");
    expect(client).not.toContain('method: "POST"');
    expect(client).not.toContain('method: "PUT"');
    expect(client).not.toContain('method: "PATCH"');
    expect(client).not.toContain('method: "DELETE"');
    expect(SETTINGS_API_PATH).toBe("/api/settings");
  });

  it("keeps secrets and browser storage out of the settings feature", () => {
    const forbidden = [
      "localStorage",
      "sessionStorage",
      "document.cookie",
      "/hooks/",
      "OPENROUTER_API_KEY",
      "DATABASE_URL",
      "KINTSUGI_ENCRYPTION_KEY",
      "TELEGRAM_BOT_TOKEN",
      "webhook_token",
      "webhook_secret",
      "api_key",
      "artifacts_dir",
    ];
    for (const file of FEATURE_FILES) {
      const source = read(`${featureDir}/${file}`);
      for (const needle of forbidden) {
        expect(source, `${file} must not contain ${needle}`).not.toContain(needle);
      }
    }
    const page = read(`${featureDir}/settings-page.tsx`);
    expect(page).not.toContain("<form");
    expect(page).not.toContain("<input");
    expect(page).not.toContain("PATCH");
  });

  it("keeps the authenticated route guard and active Settings nav unchanged", () => {
    const gate = read("apps/web/features/auth/auth-gate.tsx");
    expect(gate).toContain("Session expired");
    expect(gate).toContain('router.replace("/login")');
    const staticRoutes = read("packages/shared/src/static-routes.ts");
    expect(staticRoutes).toContain('"/settings"');
    const nav = read("apps/web/features/shell/nav.ts");
    expect(nav).toContain('href: "/settings"');
    expect(isActiveNavPath("/settings", "/settings")).toBe(true);
    expect(isActiveNavPath("/settings", "/settings/")).toBe(true);
    expect(isActiveNavPath("/settings", "/reports")).toBe(false);
  });

  it("records the issue #351 settings screen in the ledger, AGENTS, and README", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #351");
    expect(ledger).toContain("/settings");
    expect(ledger).toContain("`card`");
    expect(ledger).toContain("`badge`");
    expect(ledger).toContain("`skeleton`");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/server/src/settings/");
    expect(agents).toContain("api/settings.ts");
    expect(agents).toContain("apps/web/features/settings/");
    expect(agents).toContain("/settings` composing `SettingsPage`");
    expect(agents).not.toContain("section placeholders");
    const readme = read("README.md");
    expect(readme).toContain("GET` | `/api/settings`");
    expect(readme).toContain("/settings");
    expect(readme).toContain("Settings rules live in `apps/server/src/settings/`");
  });
});

describe("settings parser", () => {
  it("normalizes the snake_case server payload", () => {
    const parsed = parseSettingsPayload({
      ok: true,
      workspace: {
        tenant_id: "tenant-1",
        user_id: "user-1",
        role: "owner",
      },
      capture: {
        max_payload_bytes: 2048,
        rate_limit: 5,
        rate_window_ms: 1200,
      },
      artifacts: { retention_days: 7 },
      publish: { poll_interval_ms: 250, poll_timeout_ms: 9000 },
      notifications: { audit_log_enabled: true, channels: [] },
    });
    expect(parsed).toEqual({
      workspace: { tenantId: "tenant-1", userId: "user-1", role: "owner" },
      capture: { maxPayloadBytes: 2048, rateLimit: 5, rateWindowMs: 1200 },
      artifacts: { retentionDays: 7 },
      publish: { pollIntervalMs: 250, pollTimeoutMs: 9000 },
      notifications: { auditLogEnabled: true, channels: [] },
    });
  });

  it("accepts camelCase aliases and wrapped settings/data objects", () => {
    const parsed = parseSettingsPayload({
      settings: {
        workspace: {
          tenantId: "tenant-2",
          userId: "user-2",
          role: "member",
        },
        capture: {
          maxPayloadBytes: "4096",
          rateLimit: "12",
          rateWindowMs: "30000",
        },
        artifacts: { retentionDays: "14" },
        publish: { pollIntervalMs: "100", pollTimeoutMs: "5000" },
        notifications: { auditLogEnabled: false, outboundChannels: ["slack"] },
      },
    });
    expect(parsed?.workspace.tenantId).toBe("tenant-2");
    expect(parsed?.capture).toEqual({
      maxPayloadBytes: 4096,
      rateLimit: 12,
      rateWindowMs: 30_000,
    });
    expect(parsed?.artifacts.retentionDays).toBe(14);
    expect(parsed?.publish).toEqual({
      pollIntervalMs: 100,
      pollTimeoutMs: 5000,
    });
    expect(parsed?.notifications).toEqual({
      auditLogEnabled: false,
      channels: [{ name: "slack", enabled: true }],
    });

    const wrapped = parseSettingsPayload({
      data: {
        workspace: { tenant_id: "t3", user_id: "u3" },
      },
    });
    expect(wrapped?.workspace).toEqual({
      tenantId: "t3",
      userId: "u3",
      role: "unknown",
    });
  });

  it("defaults missing or invalid fields and rejects non-object roots", () => {
    expect(parseSettingsPayload(null)).toBeNull();
    expect(parseSettingsPayload("settings")).toBeNull();
    expect(parseSettingsPayload([])).toBeNull();
    expect(parseSettingsPayload(42)).toBeNull();

    expect(parseSettingsPayload({})).toEqual({
      workspace: { tenantId: "", userId: "", role: "unknown" },
      capture: {
        maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
        rateLimit: DEFAULT_RATE_LIMIT,
        rateWindowMs: DEFAULT_RATE_WINDOW_MS,
      },
      artifacts: { retentionDays: DEFAULT_RETENTION_DAYS },
      publish: {
        pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
        pollTimeoutMs: DEFAULT_POLL_TIMEOUT_MS,
      },
      notifications: { auditLogEnabled: true, channels: [] },
    });

    const invalid = parseSettingsPayload({
      capture: { max_payload_bytes: 0, rate_limit: -1, rate_window_ms: "x" },
      artifacts: { retention_days: -3 },
      publish: { poll_interval_ms: 0, poll_timeout_ms: "abc" },
    });
    expect(invalid?.capture.maxPayloadBytes).toBe(DEFAULT_MAX_PAYLOAD_BYTES);
    expect(invalid?.capture.rateLimit).toBe(DEFAULT_RATE_LIMIT);
    expect(invalid?.artifacts.retentionDays).toBe(DEFAULT_RETENTION_DAYS);
    expect(invalid?.publish.pollIntervalMs).toBe(DEFAULT_POLL_INTERVAL_MS);
    expect(invalid?.publish.pollTimeoutMs).toBe(DEFAULT_POLL_TIMEOUT_MS);

    const zeroRetention = parseSettingsPayload({
      artifacts: { retention_days: 0 },
    });
    expect(zeroRetention?.artifacts.retentionDays).toBe(0);
  });

  it("normalizes channel strings and objects, deduplicating by name", () => {
    const parsed = parseSettingsPayload({
      notifications: {
        channels: [
          "email",
          { label: "Slack", enabled: false },
          { name: "Webhook", active: true },
          { name: "email", enabled: false },
          { enabled: true },
          "",
        ],
      },
    });
    expect(parsed?.notifications.channels).toEqual([
      { name: "email", enabled: true },
      { name: "Slack", enabled: false },
      { name: "Webhook", enabled: true },
    ]);
  });
});

describe("settings formatting", () => {
  it("formats bytes, rates, retention, and poll durations deterministically", () => {
    expect(formatBytes(1_048_576)).toBe("1 MiB");
    expect(formatBytes(1536)).toBe("1.5 KiB");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(-1)).toBe("0 B");
    expect(formatRateWindow(60_000)).toBe("minute");
    expect(formatRateWindow(1_000)).toBe("second");
    expect(formatRateWindow(120_000)).toBe("2 minutes");
    expect(formatRateWindow(1_500)).toBe("1,500 ms");
    expect(formatRateLimit(60, 60_000)).toBe("60 requests per minute");
    expect(formatRetentionDays(30)).toBe("30 days");
    expect(formatRetentionDays(1)).toBe("1 day");
    expect(formatRetentionDays(0)).toBe("0 days");
    expect(formatPollMs(500)).toBe("500 ms");
    expect(formatPollMs(15_000)).toBe("15,000 ms");
  });

  it("formats role and channel labels with semantic badge variants", () => {
    expect(roleLabel("owner")).toBe("Owner");
    expect(roleLabel("member")).toBe("Member");
    expect(roleLabel("")).toBe("Unknown");
    expect(roleBadgeVariant("owner")).toBe("info");
    expect(roleBadgeVariant("member")).toBe("secondary");
    expect(roleBadgeVariant("auditor")).toBe("outline");
    expect(channelLabel("slack")).toBe("slack");
    expect(channelLabel({ name: "Email" })).toBe("Email");
    expect(channelLabel("   ")).toBe("Unknown channel");
    expect(channelBadgeVariant(true)).toBe("success");
    expect(channelBadgeVariant(false)).toBe("secondary");
  });
});

describe("settings client transport", () => {
  it("GETs /api/settings same-origin with no-store and returns parsed settings", async () => {
    let seenInit: (RequestInit & { cache?: "no-store" }) | undefined;
    const fakeFetch: typeof fetch = async (input, init) => {
      expect(input).toBe("/api/settings");
      seenInit = init;
      return new Response(
        JSON.stringify({
          ok: true,
          workspace: { tenant_id: "t1", user_id: "u1", role: "owner" },
          capture: { max_payload_bytes: 1024, rate_limit: 3, rate_window_ms: 1000 },
          artifacts: { retention_days: 5 },
          publish: { poll_interval_ms: 100, poll_timeout_ms: 2000 },
          notifications: { audit_log_enabled: true, channels: [] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const result = await fetchSettings(fakeFetch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.settings.workspace.role).toBe("owner");
      expect(result.settings.capture.maxPayloadBytes).toBe(1024);
      expect(result.settings.artifacts.retentionDays).toBe(5);
    }
    expect(seenInit?.method).toBe("GET");
    expect(seenInit?.credentials).toBe("same-origin");
    expect(seenInit?.cache).toBe("no-store");
  });

  it("maps network, auth, server, and malformed failures", async () => {
    const throwingFetch: typeof fetch = async () => {
      throw new Error("offline");
    };
    const network = await fetchSettings(throwingFetch);
    expect(network).toMatchObject({ ok: false, error: "network" });

    const unauthorized = await fetchSettings(
      async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    );
    expect(unauthorized).toMatchObject({ ok: false, error: "unauthorized" });

    const forbidden = await fetchSettings(
      async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
    );
    expect(forbidden).toMatchObject({ ok: false, error: "forbidden" });

    const server = await fetchSettings(
      async () =>
        new Response(JSON.stringify({ error: "settings_unavailable" }), {
          status: 500,
        }),
    );
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "settings_unavailable",
    });

    const malformed = await fetchSettings(
      async () => new Response("not json", { status: 200 }),
    );
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });
  });
});
