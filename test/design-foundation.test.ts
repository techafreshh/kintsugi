import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contract test for the v2 walking skeleton + UI design foundation
 * (issue #84). Reads repo text only — runs in CI with no services running,
 * mirroring `test/docker-compose.test.ts` and `test/readme.test.ts`.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const rootPkg = JSON.parse(read("package.json")) as {
  workspaces?: string[];
  scripts?: Record<string, string>;
};
const rootComponents = JSON.parse(read("components.json")) as {
  registries?: Record<string, string>;
  tailwind?: { css?: string };
};
const webComponents = JSON.parse(read("apps/web/components.json")) as {
  registries?: Record<string, string>;
  tailwind?: { css?: string };
  aliases?: Record<string, string>;
};
const design = read("DESIGN.md");
const agents = read("AGENTS.md");
const ledger = read("docs/UI_LIBRARY.md");
const serverMain = read("apps/server/src/main.ts");
const webLayout = read("apps/web/app/layout.tsx");
const appLayout = read("apps/web/app/(app)/layout.tsx");
const webNav = read("apps/web/features/shell/nav.ts");
const globalsCss = read("apps/web/app/globals.css");

const NAV_LABELS = ["Overview", "Failures", "Instances", "Audit", "Reports", "Settings"];

describe("v2 workspace shape", () => {
  it("declares the five npm workspaces", () => {
    expect(rootPkg.workspaces).toBeDefined();
    for (const workspace of [
      "packages/shared",
      "packages/core",
      "apps/server",
      "apps/web",
      "runner",
    ]) {
      expect(existsSync(`${workspace}/package.json`), `${workspace}/package.json`).toBe(true);
    }
  });

  it("exposes build, start:api, dev:web, and migrate scripts", () => {
    expect(rootPkg.scripts?.build).toContain("@kintsugi/shared");
    expect(rootPkg.scripts?.["start:api"]).toContain("apps/server/dist/main.js");
    expect(rootPkg.scripts?.["dev:web"]).toContain("@kintsugi/web");
    expect(rootPkg.scripts?.["dev:web"]).toContain("npm run build -w @kintsugi/shared");
    expect(rootPkg.scripts?.migrate).toContain("apps/server/dist/db/migrate-cli.js");
    expect(rootPkg.scripts?.dev).toContain("dev:web");
    expect(rootPkg.scripts?.["start:web"]).toContain("@kintsugi/web");
  });

  it("keeps the legacy receiver runtime and package bins intact", () => {
    expect(rootPkg.scripts?.build).toContain("tsconfig.build.json");
    expect(rootPkg.scripts?.postbuild).toContain("dist/public");
  });

  it("keeps @kintsugi/core and @kintsugi/shared free of Node/framework/I/O imports", () => {
    const coreSources = readdirSync("packages/core/src")
      .filter((name) => name.endsWith(".ts"))
      .sort()
      .map((name) => `packages/core/src/${name}`);
    const sharedSources = readdirSync("packages/shared/src")
      .filter((name) => name.endsWith(".ts"))
      .sort()
      .map((name) => `packages/shared/src/${name}`);
    for (const file of [...sharedSources, ...coreSources]) {
      const text = read(file);
      expect(text, file).not.toMatch(/from ["']node:/);
      expect(text, file).not.toMatch(/from ["'](hono|next|react|pg|@base-ui)/);
    }
  });

  it("keeps legacy src/ modules as one-line re-export shims into packages/core", () => {
    for (const [shim, target] of [
      ["src/security/sanitize.ts", "packages/core/src/sanitize.js"],
      ["src/security/redact.ts", "packages/core/src/redact.js"],
      ["src/diff/workflowDiff.ts", "packages/core/src/workflowDiff.js"],
      ["src/llm/workflowView.ts", "packages/core/src/workflowView.js"],
      ["src/patch/connections.ts", "packages/core/src/connections.js"],
      ["src/patch/patchOps.ts", "packages/core/src/patchOps.js"],
      ["src/pipeline/tier.ts", "packages/core/src/tier.js"],
    ]) {
      const text = read(shim);
      expect(text, shim).toContain(`export * from "../../${target}";`);
      expect(text.split("\n").filter((line) => line.trim() && !line.trim().startsWith("//")).length, shim).toBe(1);
    }
  });
});

describe("v2 API and migrations", () => {
  it("keeps apps/server/src/main.ts thin: no route handler definitions", () => {
    expect(serverMain).not.toMatch(/\.(get|post|put|patch|delete|all)\s*\(/);
    expect(serverMain).not.toContain("/healthz");
    expect(serverMain).toContain("createApp");
  });

  it("registers /healthz from apps/server/src/api/health.ts against the shared contract", () => {
    const health = read("apps/server/src/api/health.ts");
    expect(health).toContain("HEALTH_PATH");
    expect(health).toContain("HEALTH_RESPONSE");
    expect(read("packages/shared/src/health.ts")).toContain('"/healthz"');
  });

  it("owns Postgres pool and migration runner under apps/server/src/db", () => {
    for (const file of [
      "apps/server/src/db/pool.ts",
      "apps/server/src/db/migrate.ts",
      "apps/server/src/db/migrate-cli.ts",
      "apps/server/migrations/0001_init.sql",
    ]) {
      expect(existsSync(file), file).toBe(true);
    }
    const migrate = read("apps/server/src/db/migrate.ts");
    expect(migrate).toContain("schema_migrations");
    expect(migrate).toContain("pg_advisory_lock");
  });

  it("defines the Postgres 16 db service in docker-compose.yml", () => {
    const compose = read("docker-compose.yml");
    expect(compose).toContain("postgres:16");
    expect(compose).toContain("kintsugi-pgdata");
    expect(compose).toContain("127.0.0.1:${POSTGRES_PORT:-5432}:5432");
  });
});

describe("design foundation docs and UI config", () => {
  it("ships DESIGN.md, AGENTS.md, docs/UI_LIBRARY.md, and components.json", () => {
    for (const file of ["DESIGN.md", "AGENTS.md", "docs/UI_LIBRARY.md", "components.json"]) {
      expect(existsSync(file), file).toBe(true);
    }
  });

  it("DESIGN.md pins the dark technical direction, tokens, typography, and Do/Don't", () => {
    expect(design).toContain("#0a0c0f");
    expect(design).toContain("#e7e9ec");
    expect(design).toContain("ui-monospace");
    expect(design).toContain("ui-serif");
    expect(design).toContain("--radius: 0.5rem");
    expect(design).toMatch(/4px spacing grid/i);
    expect(design).toMatch(/no brand accent/i);
    expect(design).toContain("360px");
    expect(design).toMatch(/^## Do \/ Don't/m);
  });

  it("DESIGN.md carries every UI-contract section heading", () => {
    for (const heading of [
      "## Visual direction",
      "## Color tokens",
      "## Typography",
      "## Layout and spacing",
      "## Components",
      "## Motion",
      "## Responsive behavior",
      "## Do / Don't",
    ]) {
      expect(design, heading).toContain(heading);
    }
  });

  it("AGENTS.md records folder responsibilities, dependency direction, commands, and budget", () => {
    expect(agents).toContain("Folder responsibilities");
    expect(agents).toContain("Dependency direction");
    expect(agents).toContain("npm run migrate");
    expect(agents).toContain("npm run start:api");
    expect(agents).toContain("npm run dev:web");
    expect(agents).toContain("400 lines");
    expect(agents).toContain("800 lines");
  });

  it("both components.json files declare the coss, efferd, and beUI registries", () => {
    for (const config of [rootComponents, webComponents]) {
      expect(config.registries?.["@coss"]).toContain("cosscom/ui");
      expect(config.registries?.["@efferd"]).toBe("https://efferd.com/r/{style}/{name}.json");
      expect(config.registries?.["@beui"]).toBe("https://beui.dev/r/{name}.json");
    }
    expect(rootComponents.tailwind?.css).toBe("apps/web/app/globals.css");
    expect(webComponents.tailwind?.css).toBe("app/globals.css");
    expect(webComponents.aliases?.components).toBe("@/components");
    expect(webComponents.aliases?.utils).toBe("@/lib/utils");
  });

  it("docs/UI_LIBRARY.md records the Techa UI migration and Tailwind v4", () => {
    expect(ledger).toContain("Tailwind CSS v4");
    expect(ledger).toContain("@techa");
    expect(ledger).toContain("components/techa");
    expect(ledger).toContain("kit.tsx");
    for (const component of ["TButton", "TCard", "TBadge", "TSkeleton", "TAlert", "TInput"]) {
      expect(ledger).toContain(component);
    }
    expect(ledger).toContain("@ui-sdk");
  });

  it("vendors Techa components + kit and wires DESIGN tokens in globals.css", () => {
    for (const file of [
      "apps/web/components/techa/kit.tsx",
      "apps/web/components/techa/app-ui/app-shell/AppShell1.tsx",
      "apps/web/components/techa/app-ui/app-sidebar/AppSidebar1.tsx",
      "apps/web/components/techa/blocks/navigation/Navigation12.tsx",
      "apps/web/components/techa/blocks/footer/Footer14.tsx",
    ]) {
      expect(existsSync(file), file).toBe(true);
    }
    expect(existsSync("apps/web/components/ui")).toBe(false);
    expect(globalsCss).toContain('@import "tailwindcss"');
    expect(globalsCss).toContain("@custom-variant dark");
    expect(globalsCss).toContain("--background: #0a0c0f");
    expect(globalsCss).toContain("--font-serif");
    expect(globalsCss).toContain("--rb-accent");
    expect(globalsCss).toContain("--color-neutral-950: #0a0c0f");
    expect(globalsCss).toContain("prefers-reduced-motion");
    expect(globalsCss).not.toMatch(/transition:\s*all/);
  });

  it("pins 14px labels in the Techa kit and auth views and records the legacy override (issue #121)", () => {
    const kit = read("apps/web/components/techa/kit.tsx");
    expect(kit).toContain("text-[14px]/[16px]");
    expect(kit).not.toContain("text-base sm:text-sm");
    const auth = read("apps/web/components/techa/app-ui/authentication/Authentication1.tsx");
    expect(auth).toContain("text-[14px]/[16px]");
    expect(ledger).toContain("issue #121");
    expect(ledger).toContain("`text-sm`");
  });

  it("wires Tailwind + coss deps in apps/web/package.json", () => {
    const webPkg = JSON.parse(read("apps/web/package.json")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(webPkg.dependencies?.["next"]).toBeDefined();
    expect(webPkg.dependencies?.["react"]).toBeDefined();
    expect(webPkg.dependencies?.["framer-motion"]).toBeDefined();
    expect(webPkg.devDependencies?.["tailwindcss"]).toBeDefined();
    expect(webPkg.devDependencies?.["@tailwindcss/postcss"]).toBeDefined();
  });
});

describe("web shell, navigation, and states", () => {
  it("root layout is thin html/body chrome while (app) layout composes the shell and auth", () => {
    expect(webLayout).toContain("globals.css");
    expect(webLayout).not.toContain("AppShell");
    expect(webLayout.split("\n").length).toBeLessThanOrEqual(40);
    expect(appLayout).toContain("AppShell");
    expect(appLayout).toContain("AuthProvider");
    expect(appLayout).toContain("AuthGate");
    expect(appLayout).toContain("TenantContext");
    expect(appLayout).not.toMatch(/\bfetch\b|useEffect|\/api\//);
    expect(appLayout.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("declares the six navigation labels in exact order with hrefs", () => {
    const ordered: string[] = [];
    for (const line of webNav.split("\n")) {
      const match = /label:\s*"([^"]+)"/.exec(line);
      if (match) ordered.push(match[1] as string);
    }
    expect(ordered).toEqual(NAV_LABELS);
    for (const href of ["/app", "/failures", "/instances", "/audit", "/reports", "/settings"]) {
      expect(webNav).toContain(`href: "${href}"`);
    }
  });

  it("shell nav marks the active link with aria-current and uses next/link", () => {
    const nav = read("apps/web/features/shell/shell-nav.tsx");
    expect(nav).toContain("next/link");
    expect(nav).toContain('aria-current');
    expect(nav).toContain('aria-label="Primary"');
  });

  it("app shell renders header, nav, main with min-w-0, and a skip link", () => {
    const shell = read("apps/web/components/techa/app-ui/app-shell/AppShell1.tsx");
    expect(shell).toContain("<header");
    expect(shell).toContain("<main");
    expect(shell).toContain("min-w-0");
    expect(shell).toContain("Skip to main content");
    expect(shell).toContain("w-64");
    const wrapper = read("apps/web/components/app-shell.tsx");
    expect(wrapper).toContain("Kintsugi");
    expect(wrapper).toContain("AppShell1");
    const nav = read("apps/web/features/shell/shell-nav.tsx");
    expect(nav).toContain('aria-label="Primary"');
  });

  it("overview page shows loading, empty, error, and disabled states", () => {
    const overview = read("apps/web/features/overview/overview-page.tsx");
    const states = read("apps/web/features/overview/overview-states.tsx");
    const switcher = read("apps/web/features/overview/instance-switcher.tsx");
    expect(overview).toContain("OverviewLoadingState");
    expect(overview).toContain("OverviewEmptyState");
    expect(overview).toContain("OverviewErrorState");
    expect(overview).toContain("InstanceSwitcher");
    expect(states).toContain("TSkeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("EmptyState4");
    expect(states).toContain("EmptyState1");
    expect(states).toContain("TButton");
    expect(states).toContain("Retry");
    expect(states).toContain("Connect an instance");
    expect(switcher).toContain("disabled={loading}");
    expect(switcher).toContain("Instance switcher");
  });

  it("every authenticated nav destination has a route under (app), plus public /, /docs, and /login", () => {
    for (const route of ["app/page", "failures/page", "instances/page", "audit/page", "reports/page", "settings/page"]) {
      expect(existsSync(`apps/web/app/(app)/${route}.tsx`), route).toBe(true);
    }
    expect(existsSync("apps/web/app/(app)/page.tsx")).toBe(false);
    expect(existsSync("apps/web/app/page.tsx")).toBe(true);
    expect(existsSync("apps/web/app/docs/page.tsx")).toBe(true);
    expect(existsSync("apps/web/app/login/page.tsx")).toBe(true);
  });

  it("serves a non-UI /healthz route handler on the web origin", () => {
    expect(existsSync("apps/web/app/healthz/route.ts")).toBe(true);
    expect(existsSync("apps/web/app/healthz/page.tsx")).toBe(false);
    const route = read("apps/web/app/healthz/route.ts");
    expect(route).toContain("Response.json({ ok: true })");
    expect(route).not.toContain("@kintsugi/shared");
  });

  it("allows screenshot dev origins in next.config.mjs", () => {
    const config = read("apps/web/next.config.mjs");
    expect(config).toContain("allowedDevOrigins");
    expect(config).toContain("127.0.0.1");
  });
});
