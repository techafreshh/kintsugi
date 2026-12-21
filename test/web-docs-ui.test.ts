import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Static contracts and standalone static-host checks for the public `/docs`
 * quickstart, architecture overview, and environment variable reference
 * (issue #110).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const ROUTE = "apps/web/app/docs/page.tsx";
const FEATURE_DIR = "apps/web/features/docs";
const FEATURE_FILES = [
  "docs-page.tsx",
  "quickstart-steps.tsx",
  "architecture-overview.tsx",
  "environment-variables.tsx",
  "index.ts",
] as const;

const REQUIRED_HEADINGS = [
  "Create an n8n API key",
  "Onboard an instance",
  "Import the Error Workflow",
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

describe("public docs route and feature contracts", () => {
  it("composes the public docs feature through a thin route outside (app)", () => {
    expect(existsSync(ROUTE)).toBe(true);
    expect(existsSync("apps/web/app/(app)/docs")).toBe(false);
    const source = read(ROUTE);
    expect(source).toContain('from "@/features/docs"');
    expect(source).toContain("<DocsPage />");
    expect(source).not.toMatch(/\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/);
    expect(source).not.toMatch(/\b(fetch|useState|useEffect|usePathname)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the docs modules under apps/web/features/docs", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${FEATURE_DIR}/${file}`), file).toBe(true);
    }
    const barrel = read(`${FEATURE_DIR}/index.ts`);
    expect(barrel).toContain("DocsPage");
  });

  it("renders the exact quickstart headings and remaining steps", () => {
    const quickstart = read(`${FEATURE_DIR}/quickstart-steps.tsx`);
    for (const heading of REQUIRED_HEADINGS) {
      expect(quickstart, heading).toContain(heading);
    }
    expect(quickstart).toContain("Send a test failure");
    expect(quickstart).toContain("Verify the connection");
    expect(quickstart).toContain("Error Trigger");
    expect(quickstart).toContain("Send to Kintsugi");
    expect(quickstart).toContain("x-kintsugi-secret");
    expect(quickstart).toContain("Send test failure");
    expect(quickstart).toContain("Each click creates a new synthetic failure.");
    expect(quickstart).not.toContain("idempotent and reuses");
    expect(quickstart).toContain('from "@/components/ui/card"');
    expect(quickstart).toContain('from "@/components/ui/button"');
    expect(quickstart).toContain('from "@/components/ui/badge"');
    expect(quickstart).toContain("font-serif");
    expect(quickstart).toContain("min-w-0");
  });

  it("composes the public shell, anchor nav, and serif reading article", () => {
    const page = read(`${FEATURE_DIR}/docs-page.tsx`);
    expect(page).toContain("PublicShell");
    expect(page).toContain('from "@/components/ui/alert"');
    expect(page).toContain('variant="info"');
    expect(page).toContain("#quickstart");
    expect(page).toContain("#architecture");
    expect(page).toContain("#environment-variables");
    expect(page).toContain("font-serif");
    expect(page).toContain("Steps 2 and 5 link to the matching surface");
    expect(page).not.toContain("Each step links");
    expect(page).toContain("<article");
    expect(page).toContain("min-w-0");
    expect(page).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext|ShellNav)\b/,
    );
  });

  it("includes architecture overview, environment variables, and approved primitives", () => {
    const architecture = read(`${FEATURE_DIR}/architecture-overview.tsx`);
    expect(architecture).toContain("Architecture overview");
    expect(architecture).toContain('from "@/components/ui/card"');
    expect(architecture).toContain('from "@/components/ui/badge"');
    expect(architecture).toContain("min-w-0");
    expect(architecture).not.toMatch(/process\.env/);

    const env = read(`${FEATURE_DIR}/environment-variables.tsx`);
    expect(env).toContain("Environment variables");
    expect(env).toContain('from "@/components/ui/card"');
    expect(env).toContain('from "@/components/ui/alert"');
    for (const name of [
      "KINTSUGI_ENCRYPTION_KEY",
      "DATABASE_URL",
      "POSTGRES_PASSWORD",
      "KINTSUGI_HOOK_MAX_BYTES",
      "LLM_PROVIDER",
      "KINTSUGI_RUNNER_URL",
      "KINTSUGI_ARTIFACTS_DIR",
      "KINTSUGI_API_URL",
    ]) {
      expect(env, name).toContain(name);
    }
    expect(env).not.toContain("process.env");
    expect(env).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*=/);
    expect(env).not.toMatch(/\bsk-[A-Za-z0-9]/);
    expect(env).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(env).not.toMatch(/[A-Za-z0-9+/]{64}/);
  });

  it("documents env names only across the docs feature without secret values", () => {
    const sources = [
      read(ROUTE),
      ...FEATURE_FILES.map((file) => read(`${FEATURE_DIR}/${file}`)),
    ].join("\n");
    expect(sources).not.toContain("process.env");
    expect(sources).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*=/);
    expect(sources).not.toMatch(/\bsk-[A-Za-z0-9]/);
    expect(sources).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(sources).not.toMatch(/[A-Za-z0-9+/]{64}/);
    expect(sources).not.toMatch(
      /\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/,
    );
  });

  it("wires the serif reading stack into DESIGN.md and globals.css", () => {
    const design = read("DESIGN.md");
    expect(design).toContain("ui-serif");
    expect(design).toContain("/docs");
    const css = read("apps/web/app/globals.css");
    expect(css).toContain("--font-serif");
    expect(css).toContain("ui-serif");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #110");
    expect(ledger).toMatch(/issue #110[\s\S]*no new\s+installs/);
  });
});

describe("public docs static hosting", () => {
  it("serve-export.mjs serves /docs and /docs/ with no cookie", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-docs-export-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(
      join(dir, "docs", "index.html"),
      "<!DOCTYPE html><html><body>Docs fixture Create an n8n API key</body></html>",
    );
    writeFileSync(
      join(dir, "index.html"),
      "<!DOCTYPE html><html><body>Landing fixture</body></html>",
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

    for (const path of ["/docs", "/docs/"]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        redirect: "manual",
      });
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("location"), path).toBeNull();
      expect(await response.text()).toContain("Docs fixture");
    }
  });

  it("keeps the built /docs export complete and free of auth gates or key values", () => {
    const built = "apps/web/out/docs/index.html";
    if (existsSync(built)) {
      const html = read(built);
      for (const heading of REQUIRED_HEADINGS) {
        expect(html, heading).toContain(heading);
      }
      expect(html).toContain("Architecture overview");
      expect(html).toContain("Environment variables");
      expect(html).toContain("KINTSUGI_ENCRYPTION_KEY");
      expect(html).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*=/);
      expect(html).not.toContain("AuthGate");
    }
  });
});
