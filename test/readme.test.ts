import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contract test (issue #27): pins the final README's required shape
 * with zero external dependencies — a plain text read plus string/regex
 * assertions, mirroring the `test/docker-compose.test.ts` idiom, so the
 * setup guide, architecture diagram, tier table, and security section cannot
 * regress silently.
 */

const readme = readFileSync("README.md", "utf8");

/** Required section keywords; each must appear in a markdown heading. */
const REQUIRED_HEADINGS = [
  "Quickstart",
  "Architecture",
  "Tiers",
  "Security",
  "Configuration",
  "API",
  "Dashboard",
  "Troubleshooting",
  "License",
] as const;

function headingFor(keyword: string): boolean {
  return new RegExp(`^#{1,3}\\s.*${keyword}`, "mi").test(readme);
}

/** Numbered run steps live in the Quickstart section only; prose sub-bullets do not count. */
function quickstartSteps(): string[] {
  const section = readme.split(/^##\s+Quickstart\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
  return section.split("\n").filter((line) => /^\d+\.\s/.test(line.trim()));
}

describe("README required sections", () => {
  for (const keyword of REQUIRED_HEADINGS) {
    it(`has a ${keyword} heading`, () => {
      expect(headingFor(keyword), `README heading for "${keyword}"`).toBe(true);
    });
  }
});

describe("README pinned contract", () => {
  it('pins the health shape {"ok":true} verbatim', () => {
    expect(readme).toContain('{"ok":true}');
  });

  it("documents the port precedence wording (PORT, KINTSUGI_PORT, 8080)", () => {
    expect(readme).toContain("PORT");
    expect(readme).toContain("KINTSUGI_PORT");
    expect(readme).toContain("8080");
  });

  it("documents the dashboard token gate", () => {
    expect(readme).toContain("DASHBOARD_TOKEN");
  });

  it("keeps the numbered quickstart to at most 10 steps", () => {
    const steps = quickstartSteps();
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.length).toBeLessThanOrEqual(10);
  });

  it("never requires node above 22", () => {
    expect(readme).not.toMatch(/node:\s*24/i);
    expect(readme).not.toMatch(/node\s+24/i);
    expect(readme).not.toMatch(/engines.*2[3-9]/i);
  });
});

describe("README deployment contract (issue #116)", () => {
  it("includes the compose and host worker commands in Quickstart", () => {
    const section = readme.split(/^##\s+Quickstart\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
    expect(section).toContain("docker compose up --build");
    expect(section).toContain("npm run migrate");
    expect(section).toContain("npm run worker");
  });

  it("documents structured logs, backups, restore drill, and uptime commands", () => {
    for (const command of [
      "npm run backup",
      "npm run restore:drill",
      "npm run uptime:check",
      "docker compose --profile ops up -d",
      "KINTSUGI_HEALTH_URL",
      "RESTIC_REPOSITORY",
      "RESTIC_PASSWORD_FILE",
      "KINTSUGI_BACKUP_DIR",
      "POSTGRES_HOST",
      "level",
      "msg",
    ]) {
      expect(readme, `README missing ${command}`).toContain(command);
    }
  });

  it("documents the stable encryption key required by the API+worker compose deployment", () => {
    const section = readme.split(/^##\s+Quickstart\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
    expect(section).toContain("KINTSUGI_ENCRYPTION_KEY");
    const deployment = readme.split(/^##\s+Deployment and operations\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
    expect(deployment).toContain("KINTSUGI_ENCRYPTION_KEY");
    expect(readFileSync(".env.example", "utf8")).toContain("KINTSUGI_ENCRYPTION_KEY");
  });

  it("marks host-toolchain quickstart steps as an alternative to compose", () => {
    const section = readme.split(/^##\s+Quickstart\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
    expect(section).toMatch(/Host-toolchain alternative/i);
    expect(section).toContain("docker compose down");
    expect(section).toContain("docker compose up -d db");
  });

  it("links all four architecture decision records", () => {
    const adrFiles = [
      "docs/adr/README.md",
      "docs/adr/0001-container-deployment.md",
      "docs/adr/0002-structured-logging.md",
      "docs/adr/0003-backup-restore.md",
      "docs/adr/0004-uptime-monitoring.md",
    ];
    for (const file of adrFiles) {
      expect(existsSync(file), file).toBe(true);
    }
    for (const file of adrFiles.slice(1)) {
      expect(readme, `README missing link to ${file}`).toContain(file);
    }
  });
});
