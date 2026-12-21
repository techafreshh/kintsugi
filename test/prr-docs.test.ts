import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static docs contract (issue #118): pins the PRR checklist, acceptance walk,
 * demo script, architecture diagram, and case study to committed evidence so
 * the readiness assets cannot regress silently.
 */

const read = (file: string): string => readFileSync(file, "utf8");
const ROOT = process.cwd();

const DOCS = {
  prr: "docs/PRR.md",
  walk: "docs/acceptance-walk.md",
  demo: "docs/demo-script.md",
  architecture: "docs/architecture.md",
  caseStudy: "docs/case-study.md",
} as const;

const prr = read(DOCS.prr);
const walk = read(DOCS.walk);
const demo = read(DOCS.demo);
const architecture = read(DOCS.architecture);
const caseStudy = read(DOCS.caseStudy);
const prd = read(".agents/PRDs/PRD.md");

const STAGE_TERMS = [
  "onboarding",
  "capture",
  "replay",
  "approval",
  "publish",
  "rollback",
] as const;

function prdSuccessCriteriaBullets(): string[] {
  const section = prd
    .split(/^## 11\. Success Criteria\s*$/m)[1]
    ?.split(/^## /m)[0];
  expect(section, "PRD §11 section").toBeDefined();
  return (section ?? "")
    .split("\n")
    .map((line) => line.match(/^- \[ \] (.+)$/)?.[1] ?? null)
    .filter((line): line is string => line !== null);
}

function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~\-]+/g, " ")
    .replace(/[()[\]{}|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCount(text: string): number {
  const stripped = stripMarkdown(text);
  return stripped === "" ? 0 : stripped.split(" ").length;
}

function relativeMarkdownLinks(text: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const raw = (match[1] ?? "").trim().split(/\s+/)[0] ?? "";
    const target = raw.replace(/^<|>$/g, "");
    if (target === "" || target.startsWith("#")) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    links.push(target.split("#")[0] ?? target);
  }
  return links;
}

describe("issue #118 readiness docs exist", () => {
  for (const [name, path] of Object.entries(DOCS)) {
    it(`ships ${path}`, () => {
      expect(existsSync(path), `${name} doc`).toBe(true);
      expect(read(path).trim().length).toBeGreaterThan(0);
    });
  }

  it("pins required headings", () => {
    expect(prr).toMatch(/^# Production Readiness Review \(PRR\)/m);
    expect(prr).toMatch(/^## PRD §11 Definition of Done \(Success Criteria\)$/m);
    expect(walk).toMatch(/^# Acceptance walk$/m);
    expect(walk).toMatch(/^## Automated gate$/m);
    expect(walk).toMatch(/^## Vertical slice to verified$/m);
    expect(walk).toMatch(/^## PRD deliverable map$/m);
    expect(demo).toMatch(/^# 90-second demo script$/m);
    expect(architecture).toMatch(/^# Architecture$/m);
    expect(architecture).toMatch(/^## System diagram$/m);
    expect(caseStudy).toMatch(/^# Case study/m);
    for (const heading of [
      "Measured results",
      "Security coverage",
      "E2E evidence",
      "Reproduce",
      "Hackathon feedback",
    ]) {
      expect(caseStudy).toContain(`## ${heading}`);
    }
  });
});

describe("PRR Definition of Done checklist", () => {
  it("finds the seven PRD §11 bullets", () => {
    expect(prdSuccessCriteriaBullets()).toHaveLength(7);
  });

  it("checks every PRD §11 bullet with an evidence link and command on the same line", () => {
    for (const bullet of prdSuccessCriteriaBullets()) {
      const line = prr
        .split("\n")
        .find((entry) => entry.startsWith("- [x] ") && entry.includes(bullet));
      expect(line, `PRR checked line for: ${bullet}`).toBeDefined();
      const evidence = (line ?? "").split("— Evidence:")[1] ?? "";
      expect(evidence, `evidence link for: ${bullet}`).toContain("](");
      expect(evidence, `evidence command for: ${bullet}`).toContain("`");
    }
  });

  it("has no unchecked boxes and records the combined final gate", () => {
    expect(prr).not.toContain("- [ ]");
    expect(prr).toContain("npm test && npm run e2e && npm run eval");
    expect(prr).toMatch(/- \[x\] Final gate:/);
  });
});

describe("acceptance walk contract", () => {
  it("documents the automated gate commands and verified outcome", () => {
    for (const marker of [
      "npm test",
      "npm run e2e",
      "npm run eval",
      "verified",
      "6/6 (100%) threshold=90% PASS",
      "](../e2e/vertical-slice.spec.ts)",
    ]) {
      expect(walk, `acceptance walk missing ${marker}`).toContain(marker);
    }
  });

  it("names all six lifecycle stages and key routes/endpoints", () => {
    const lower = walk.toLowerCase();
    for (const term of STAGE_TERMS) {
      expect(lower, `acceptance walk missing stage ${term}`).toContain(term);
    }
    for (const marker of [
      "/app/instances",
      "/app/approvals",
      "/app/failures/:id",
      "/settings",
      "POST /api/instances",
      "POST /hooks/:token",
      "POST /api/patches/:id/replay",
      "POST /api/patches/:id/approve",
      "POST /api/patches/:id/rollback",
      "GET /api/patches/:id/verification",
      "http://127.0.0.1:3000/",
      "http://127.0.0.1:8080/healthz",
    ]) {
      expect(walk, `acceptance walk missing ${marker}`).toContain(marker);
    }
    expect(walk).not.toContain("/app/settings");
  });

  it("maps PRD deliverables to tests, commands, or URLs", () => {
    expect(walk).toContain("| PRD deliverable | Evidence type | Command, test, or URL |");
    for (const marker of [
      "test/receiver.test.ts",
      "test/pipeline-capture.test.ts",
      "test/sandbox-harness.test.ts",
      "test/tier.test.ts",
      "test/approvals.test.ts",
      "test/cli-fix.test.ts",
      "test/audit-chain.test.ts",
      "test/reports-api.test.ts",
      "test/reports-runtime-contract.test.ts",
      "test/web-demo-ui.test.ts",
      "test/eval-harness.test.ts",
      "test/deployment-ops.test.ts",
      "test/readme.test.ts",
    ]) {
      expect(walk, `deliverable map missing ${marker}`).toContain(marker);
    }
  });
});

describe("demo script contract", () => {
  it("fits within 90 seconds at a normal speaking pace", () => {
    const words = wordCount(demo);
    expect(words).toBeGreaterThan(60);
    expect(words).toBeLessThanOrEqual(180);
    expect((words / 150) * 60).toBeLessThanOrEqual(90);
  });

  it("names onboarding, capture, replay, approval, publish, and rollback in order", () => {
    const lower = demo.toLowerCase();
    const positions = STAGE_TERMS.map(
      (term) => lower.match(new RegExp(`\\b${term}\\b`))?.index ?? -1,
    );
    for (const [index, term] of STAGE_TERMS.entries()) {
      expect(positions[index], `demo script missing ${term}`).toBeGreaterThanOrEqual(0);
    }
    const sorted = [...positions].sort((a, b) => a - b);
    expect(positions).toEqual(sorted);
    expect(lower).toContain("verified");
  });
});

describe("architecture document contract", () => {
  it("includes a fenced system diagram and names every core component", () => {
    expect(architecture).toMatch(/```text\n[\s\S]*?```/);
    const lower = architecture.toLowerCase();
    for (const marker of [
      "api",
      "worker",
      "postgres",
      "n8n",
      "runner",
      "llm",
      "queue",
      "web",
      "pg-boss",
      "rls",
      "cassette",
    ]) {
      expect(lower, `architecture missing ${marker}`).toContain(marker);
    }
  });

  it("maps the documented routes to existing app pages", () => {
    expect(architecture).toContain("/settings");
    expect(architecture).not.toContain("/app/settings");
    const routes: Record<string, string> = {
      "/": "apps/web/app/page.tsx",
      "/docs": "apps/web/app/docs/page.tsx",
      "/demo": "apps/web/app/demo/page.tsx",
      "/bench": "apps/web/app/bench/page.tsx",
      "/login": "apps/web/app/login/page.tsx",
      "/app": "apps/web/app/(app)/app/page.tsx",
      "/app/instances": "apps/web/app/(app)/app/instances/page.tsx",
      "/app/failures": "apps/web/app/(app)/app/failures/page.tsx",
      "/app/failures/:id": "apps/web/app/(app)/app/failures/[id]/page.tsx",
      "/app/approvals": "apps/web/app/(app)/app/approvals/page.tsx",
      "/app/audit": "apps/web/app/(app)/app/audit/page.tsx",
      "/app/reports": "apps/web/app/(app)/app/reports/page.tsx",
      "/reports": "apps/web/app/(app)/reports/page.tsx",
      "/settings": "apps/web/app/(app)/settings/page.tsx",
    };
    for (const [route, file] of Object.entries(routes)) {
      expect(walk, `acceptance walk missing route ${route}`).toContain(route);
      expect(existsSync(join(ROOT, file)), `route ${route} has no page ${file}`).toBe(true);
    }
    expect(existsSync(join(ROOT, "apps/web/app/(app)/app/settings/page.tsx"))).toBe(false);
  });

  it("documents lifecycle, trust boundaries, and the legacy v1 path", () => {
    for (const marker of [
      "## Lifecycle",
      "## Component ownership",
      "## Trust boundaries",
      "## Legacy v1 path",
      "rolled_back",
      "sanitizer",
      "tenantScope",
      "audit_events",
      "src/receiver/app.ts",
    ]) {
      expect(architecture).toContain(marker);
    }
  });
});

describe("case study measured evidence", () => {
  it("quotes committed eval, bench, and security numbers", () => {
    expect(caseStudy).toContain("repair_success");
    expect(caseStudy).toContain("100%");
    expect(caseStudy).toContain("6/6");
    expect(caseStudy).toContain("90%");
    expect(caseStudy).toContain("18");
    expect(caseStudy).toContain("](../apps/web/public/bench-v0.json)");
    expect(caseStudy).toContain("npm test -- security");
    expect(caseStudy).toContain("npm run eval");
  });

  it("matches the committed bench snapshot and security suite counts", () => {
    const bench = JSON.parse(read("apps/web/public/bench-v0.json")) as {
      total_cases: number;
      passed_cases: number;
      metrics: Array<{ name: string; value: number }>;
    };
    expect(bench.total_cases).toBe(6);
    expect(bench.passed_cases).toBe(6);
    const metrics = Object.fromEntries(
      bench.metrics.map((metric) => [metric.name, metric.value]),
    );
    expect(metrics).toMatchObject({
      repair_success: 1,
      safety: 1,
      cost: 0,
      latency_ms: 80,
    });
    expect(caseStudy).toContain("`80 ms`");

    const securityDir = "apps/server/test/security";
    const suites = readdirSync(securityDir).filter((file) =>
      file.endsWith(".test.ts"),
    );
    expect(suites).toHaveLength(4);
    let total = 0;
    for (const file of suites) {
      const text = read(`${securityDir}/${file}`);
      total += [...text.matchAll(/^\s*(?:it|test)\(/gm)].length;
    }
    expect(total).toBe(18);
  });

  it("records E2E facts without claiming generated screenshots are committed", () => {
    for (const marker of [
      "e2e/vertical-slice.spec.ts",
      "e2e/scenario1.test.ts",
      "e2e/scenario2.test.ts",
      "e2e/scenario3.test.ts",
      "5/5",
      "1280×720",
      "390×844",
      "zero off-origin",
      "gitignored",
      "## Hackathon feedback",
    ]) {
      expect(caseStudy).toContain(marker);
    }
  });
});

describe("relative Markdown links in readiness docs", () => {
  it("contains relative evidence links across the docs", () => {
    const total = Object.values(DOCS).reduce(
      (count, path) => count + relativeMarkdownLinks(read(path)).length,
      0,
    );
    expect(total).toBeGreaterThan(0);
  });

  for (const [name, path] of Object.entries(DOCS)) {
    it(`resolves every relative link in ${name}`, () => {
      const base = dirname(path);
      const links = relativeMarkdownLinks(read(path));
      for (const target of links) {
        const resolved = resolve(base, target);
        expect(existsSync(resolved), `${path} → ${target}`).toBe(true);
      }
    });
  }
});
