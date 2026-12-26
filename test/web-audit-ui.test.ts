import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contracts for the audit route, feature module boundaries, approved
 * coss primitives, required acceptance copy/states, server-only hashing,
 * responsive classes, UI ledger, and AGENTS.md map (issue #108).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

describe("audit route and UI contracts", () => {
  const featureDir = "apps/web/features/audit";
  const appRoute = "apps/web/app/(app)/app/audit/page.tsx";
  const navRoute = "apps/web/app/(app)/audit/page.tsx";

  it("composes the audit feature through thin /app/audit and /audit routes", () => {
    for (const route of [appRoute, navRoute]) {
      expect(existsSync(route), route).toBe(true);
      const source = read(route);
      expect(source).toContain('from "@/features/audit"');
      expect(source).toContain("<AuditPage />");
      expect(source).not.toContain("SectionPlaceholder");
      expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
      expect(source).not.toContain("/api/");
      expect(source.split("\n").length).toBeLessThanOrEqual(40);
    }
  });

  it("ships the audit feature modules under apps/web/features/audit", () => {
    for (const file of [
      "types.ts",
      "parse.ts",
      "client.ts",
      "audit-states.tsx",
      "audit-table.tsx",
      "verify-panel.tsx",
      "audit-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/audit-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchAuditEvents");
    expect(page).toContain("verifyAuditChain");
    expect(page).toContain("<VerifyPanel");
    expect(page).toContain("<AuditLoadingState");
    expect(page).toContain("<AuditErrorState");
    expect(page).toContain("<AuditEmptyState");
    expect(page).toContain("<AuditTable");
    expect(page).toContain("Audit");
    expect(page).toContain("min-w-0");
  });

  it("reuses Techa DataTable4, Monitoring4, and state components", () => {
    const table = read(`${featureDir}/audit-table.tsx`);
    expect(table).toContain('from "@/components/techa/app-ui/data-table/DataTable4"');
    expect(table).toContain("DataTable4");
    expect(table).toContain("formatTimestamp");
    expect(table).toContain("emptyValue");
    expect(table).toContain("event.action");
    expect(table).toContain("emptyValue(event.target)");
    expect(table).toContain("event.hash");
    expect(table).toContain("event.prevHash");
    expect(table).toContain("event.beforeHash");
    expect(table).toContain("event.afterHash");
    const tableVendor = read("apps/web/components/techa/app-ui/data-table/DataTable4.tsx");
    for (const column of ["Action", "Target", "Actor", "Timestamp", "Hashes"]) {
      expect(tableVendor, column).toContain(`>${column}</TTh>`);
    }
    expect(tableVendor).toContain("min-w-[44rem]");
    expect(tableVendor).toContain("min-w-0");
    expect(tableVendor).not.toMatch(/hidden\s+(sm|md|lg|xl):table-cell/);

    const panel = read(`${featureDir}/verify-panel.tsx`);
    expect(panel).toContain("Monitoring4");
    const panelVendor = read("apps/web/components/techa/app-ui/monitoring/Monitoring4.tsx");
    for (const token of [
      'from "@/components/techa/kit"',
      "TCard",
      "TButton",
      "TBadge",
      "TAlert",
      "Verify chain",
      "Chain valid",
      'variant="success"',
      "First broken event:",
      'variant="error"',
      "Verifying chain…",
      "disabled={verifying}",
      "loading={verifying}",
      'aria-live="polite"',
    ]) {
      expect(panelVendor, token).toContain(token);
    }

    const states = read(`${featureDir}/audit-states.tsx`);
    expect(states).toContain("TSkeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("EmptyState1");
    expect(states).toContain("No audit events yet");
    expect(states).toContain("EmptyState4");
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load audit events");
  });

  it("wires the browser transport only through the audit API routes", () => {
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("/api/audit");
    expect(client).toContain("/api/audit/verify");
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).toContain('method: "GET"');
    expect(client).toContain("fetchAuditEvents");
    expect(client).toContain("verifyAuditChain");
  });

  it("never computes chain hashes in the browser feature code", () => {
    for (const file of [
      "types.ts",
      "parse.ts",
      "client.ts",
      "audit-states.tsx",
      "audit-table.tsx",
      "verify-panel.tsx",
      "audit-page.tsx",
      "index.ts",
    ]) {
      const source = read(`${featureDir}/${file}`);
      expect(source, file).not.toContain("node:crypto");
      expect(source, file).not.toContain("crypto.subtle");
      expect(source, file).not.toContain("createHash");
      expect(source, file).not.toContain("createHmac");
      expect(source, file).not.toContain("subtle.digest");
      expect(source, file).not.toContain("createHash(");
    }
    const parse = read(`${featureDir}/parse.ts`);
    expect(parse).not.toContain("verifyAuditChain");
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("/api/audit/verify");
  });

  it("records the issue #108 audit screen in the UI ledger and AGENTS map", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #108");
    expect(ledger).toContain("`table`");
    expect(ledger).toContain("/app/audit");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/audit/");
    expect(agents).toContain("/app/audit` and `/audit` composing `AuditPage`");
    const nav = read("apps/web/features/shell/nav.ts");
    expect(nav).toContain('href: "/audit"');
    expect(nav).toContain('href === "/audit"');
  });
});
