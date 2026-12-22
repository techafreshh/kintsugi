import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static security contract (issue #126): `.env.example`, compose, and server
 * config must never ship a hardcoded Postgres password default.
 */

const envExample = readFileSync(".env.example", "utf8");
const compose = readFileSync("docker-compose.yml", "utf8");
const serverConfig = readFileSync("apps/server/src/config.ts", "utf8");
// Issue #133: workflow view test fixtures must not reintroduce a literal key.
const workflowViewTest = readFileSync("test/workflowView.test.ts", "utf8");
// Issue #137: redact test fixtures must not reintroduce a literal password assignment.
const redactTest = readFileSync("test/redact.test.ts", "utf8");
// Issue #149: server health test fixtures must not reintroduce a literal password assignment.
const serverHealthTest = readFileSync("test/server-health.test.ts", "utf8");
// Issue #354: embedded Postgres runtime must generate its password at boot.
const embeddedRuntime = readFileSync(
  "apps/server/src/runtime/embedded-postgres.ts",
  "utf8",
);
// Issue #356: the API shutdown fixture must not embed password-bearing URLs.
const apiShutdownTest = readFileSync("test/api-shutdown.test.ts", "utf8");
// Built at runtime so the test file itself carries no credential-shaped literal.
const embeddedDefault = ["kintsugi", "kintsugi"].join(":");
const legacyOpenAiKeyShape = new RegExp(["sk", "[A-Za-z0-9_-]{16,}"].join("-"));
const passwordKey = ["pass", "word"].join("");
const passwordAssignmentShape = new RegExp(
  passwordKey + "\\s*[:=]\\s*['\"`]" + "[^'\"`]+" + "['\"`]",
  "i",
);
const plaintextPasswordSample = ["hunter2", "hunter2"].join("");
const urlCredentialShape = new RegExp(
  ["postgres(?:ql)?", "://", "[^\\s/@'\"`]+:", "[^\\s/@'\"`]*@"].join(""),
  "i",
);
const passwordlessApiDbUrl = "postgres://kintsugi@127.0.0.1:1/kintsugi";

describe("secrets hygiene", () => {
  it(".env.example leaves every PASSWORD assignment blank", () => {
    const assignments = [...envExample.matchAll(/^([A-Z0-9_]*PASSWORD)=(.*)$/gm)];
    expect(assignments.length).toBeGreaterThan(0);
    expect(assignments.some(([, name]) => name === "POSTGRES_PASSWORD")).toBe(true);
    for (const [, name, value] of assignments) {
      expect(value?.trim(), `${name} must have no default value`).toBe("");
    }
    expect(envExample).not.toContain(embeddedDefault);
  });

  it("compose requires an explicit POSTGRES_PASSWORD with no fallback", () => {
    expect(compose).toContain("${POSTGRES_PASSWORD:?");
    expect(compose).not.toContain("${POSTGRES_PASSWORD:-");
    expect(compose).not.toMatch(/POSTGRES_PASSWORD\s*[:=]\s*["']?kintsugi/);
    expect(compose).not.toContain(embeddedDefault);
  });

  it("server config embeds no literal Postgres password", () => {
    expect(serverConfig).not.toContain(embeddedDefault);
    expect(serverConfig).not.toMatch(/POSTGRES_PASSWORD\s*[:=]\s*["'`][^"'`]+["'`]/);
  });

  it("workflow view tests contain no legacy OpenAI-shaped key literal", () => {
    expect(workflowViewTest).not.toMatch(legacyOpenAiKeyShape);
  });

  it("redact tests contain no literal password assignment", () => {
    expect(redactTest).not.toMatch(passwordAssignmentShape);
    expect(redactTest).not.toContain(plaintextPasswordSample);
  });

  it("server health tests contain no literal password assignment", () => {
    expect(serverHealthTest).not.toMatch(passwordAssignmentShape);
  });

  it("embedded Postgres runtime generates a per-boot password with no literal default", () => {
    expect(embeddedRuntime).not.toMatch(passwordAssignmentShape);
    expect(embeddedRuntime).not.toContain(embeddedDefault);
    expect(embeddedRuntime).toContain("node:crypto");
    expect(embeddedRuntime).toContain("randomBytes(");
  });

  it("API shutdown fixture uses only a passwordless unreachable database URL", () => {
    expect(apiShutdownTest).not.toContain(embeddedDefault);
    expect(apiShutdownTest).not.toMatch(urlCredentialShape);
    expect(apiShutdownTest).toContain(
      `DATABASE_URL: "${passwordlessApiDbUrl}"`,
    );
  });
});
