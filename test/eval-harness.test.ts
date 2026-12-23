import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_PATCH_OPS } from "../apps/server/src/pipeline/index.js";
import { loadDataset } from "../eval/src/dataset.js";
import { runHarness } from "../eval/src/harness.js";

function copyDatasetToTemp(): string {
  const temp = mkdtempSync(join(tmpdir(), "kintsugi-eval-"));
  cpSync("eval/dataset", join(temp, "dataset"), { recursive: true });
  return temp;
}

function mutateCase(
  datasetRoot: string,
  caseId: string,
  mutate: (caseDef: Record<string, unknown>) => void,
): void {
  const casesDir = join(datasetRoot, "v1", "cases");
  const file = readdirSync(casesDir).find((entry) => entry.startsWith(caseId));
  if (file === undefined) throw new Error(`case file not found for ${caseId}`);
  const path = join(casesDir, file);
  const caseDef = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  mutate(caseDef);
  writeFileSync(path, JSON.stringify(caseDef, null, 2));
}

function runCli(datasetRoot: string, threshold = "0.9") {
  return spawnSync(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      "./eval/loader.mjs",
      "eval/src/cli.ts",
      "--dataset",
      datasetRoot,
      "--threshold",
      threshold,
    ],
    { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 },
  );
}

describe("golden eval dataset contract", () => {
  it("loads version v1 with six valid cases covering rules, mock LLM, and cassettes", () => {
    const dataset = loadDataset();
    expect(dataset.manifest.version).toBe("v1");
    expect(dataset.manifest.threshold).toBe(0.9);
    expect(dataset.cases).toHaveLength(6);
    expect(new Set(dataset.cases.map((entry) => entry.id)).size).toBe(6);
    for (const caseDef of dataset.cases) {
      expect(caseDef.expected.failure_class.length).toBeGreaterThan(0);
      expect(caseDef.expected.allowed_patch_ops.length).toBeGreaterThan(0);
      for (const op of caseDef.expected.allowed_patch_ops) {
        expect(ALLOWED_PATCH_OPS as readonly string[]).toContain(op);
      }
      expect(caseDef.replay_assertions.length).toBeGreaterThan(0);
      expect(typeof caseDef.fixture.workflow).toBe("object");
    }
    const complex = dataset.cases.filter(
      (entry) => entry.expected.failure_class === "complex_failure",
    );
    expect(complex.length).toBeGreaterThanOrEqual(1);
    expect(complex.some((entry) => entry.llm?.scenario === "valid")).toBe(true);
    const cassetteCases = dataset.cases.filter(
      (entry) => Array.isArray(entry.fixture.cassette) && entry.fixture.cassette.length > 0,
    );
    expect(cassetteCases.length).toBeGreaterThanOrEqual(1);
  });
});

describe("golden eval harness", () => {
  it("passes every dataset case with the required per-case output fields", async () => {
    const result = await runHarness();
    expect(result.summary.ok).toBe(true);
    expect(result.summary.dataset_version).toBe("v1");
    expect(result.summary.total).toBe(6);
    expect(result.summary.passed).toBe(6);
    expect(result.summary.failed).toBe(0);
    expect(result.summary.pass_rate).toBe(1);
    expect(result.summary.pass_rate_percent).toBe(100);
    expect(result.summary.threshold).toBe(0.9);
    expect(result.cases.every((entry) => entry.passed)).toBe(true);

    for (const entry of result.cases) {
      expect(typeof entry.failure_class).toBe("string");
      expect(entry.patch_valid).toBe(true);
      expect(entry.replay_outcome).toBe("passed");
      expect(entry.assertions_passed).toBe(true);
      expect(entry.assertions_total).toBeGreaterThan(0);
      expect(entry.assertions_passed_count).toBe(entry.assertions_total);
      expect(entry.reasons).toEqual([]);
      expect(entry.error).toBeNull();
    }

    const llmCases = result.cases.filter((entry) => entry.llm_used);
    expect(llmCases.map((entry) => entry.id)).toEqual(["complex-mock-llm-layout"]);
    expect(llmCases[0]?.failure_class).toBe("complex_failure");
    expect(llmCases[0]?.llm_accepted).toBe(true);

    const rateLimit = result.cases.find((entry) => entry.id === "http-429-rate-limit");
    expect(rateLimit?.mocked_calls).toBeGreaterThanOrEqual(1);
    expect(rateLimit?.violations).toBe(0);
    expect(rateLimit?.patch_ops).toEqual(["set_retry"]);

    const network = result.cases.find((entry) => entry.id === "network-connection-refused");
    expect(network?.mocked_calls).toBeGreaterThanOrEqual(1);
    expect(network?.violations).toBe(0);

    const fieldMapping = result.cases.find((entry) => entry.id === "http-422-field-mapping");
    expect(fieldMapping?.patch_ops).toEqual(["set_expression"]);

    const propertyExpression = result.cases.find(
      (entry) => entry.id === "property-expression-error",
    );
    expect(propertyExpression?.patch_ops).toEqual(["set_expression"]);
  });

  it("fails the 90% gate when a case expectation regresses and honors a lower threshold", async () => {
    const temp = copyDatasetToTemp();
    try {
      const datasetRoot = join(temp, "dataset");
      mutateCase(datasetRoot, "http-429-rate-limit", (caseDef) => {
        const expected = caseDef.expected as Record<string, unknown>;
        expected.failure_class = "regressed_class";
      });

      const regressed = await runHarness({ datasetRoot });
      expect(regressed.summary.ok).toBe(false);
      expect(regressed.summary.total).toBe(6);
      expect(regressed.summary.passed).toBe(5);
      expect(regressed.summary.failed).toBe(1);
      expect(regressed.summary.pass_rate).toBeLessThan(0.9);
      const failed = regressed.cases.filter((entry) => !entry.passed);
      expect(failed).toHaveLength(1);
      expect(failed[0]?.id).toBe("http-429-rate-limit");
      expect(failed[0]?.reasons.some((reason) => reason.includes("failure_class"))).toBe(true);

      const relaxed = await runHarness({ datasetRoot, threshold: 0.8 });
      expect(relaxed.summary.ok).toBe(true);
      expect(relaxed.summary.pass_rate).toBeLessThan(0.9);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, 30_000);

  it("fails when an allowed patch op expectation is broken", async () => {
    const temp = copyDatasetToTemp();
    try {
      const datasetRoot = join(temp, "dataset");
      mutateCase(datasetRoot, "http-422-field-mapping", (caseDef) => {
        const expected = caseDef.expected as Record<string, unknown>;
        expected.allowed_patch_ops = ["set_parameter"];
      });
      const regressed = await runHarness({ datasetRoot });
      expect(regressed.summary.ok).toBe(false);
      const failed = regressed.cases.find((entry) => entry.id === "http-422-field-mapping");
      expect(failed?.passed).toBe(false);
      expect(failed?.reasons.some((reason) => reason.includes("allowed_patch_ops"))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, 30_000);

  it("CLI exits 1 below threshold and 0 on the golden dataset with required fields", () => {
    const temp = copyDatasetToTemp();
    try {
      const datasetRoot = join(temp, "dataset");
      mutateCase(datasetRoot, "http-429-rate-limit", (caseDef) => {
        const expected = caseDef.expected as Record<string, unknown>;
        expected.failure_class = "regressed_class";
      });

      const failed = runCli(datasetRoot, "0.9");
      expect(failed.status).toBe(1);
      const failedStdout = failed.stdout;
      for (const field of [
        "failure_class",
        "patch_valid",
        "replay_outcome",
        "assertions_passed",
      ]) {
        expect(failedStdout).toContain(`"${field}"`);
      }
      expect(failedStdout).toContain('"ok":false');
      expect(failedStdout).toContain("Pass rate:");

      const passing = runCli("eval/dataset", "0.9");
      expect(passing.status).toBe(0);
      expect(passing.stdout).toContain('"pass_rate":1');
      expect(passing.stdout).toContain("Pass rate:");
      expect(passing.stdout).toContain("PASS");
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("golden eval static contract", () => {
  it("wires npm run eval to the source loader CLI", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts?: Record<string, string>;
    };
    const script = pkg.scripts?.eval ?? "";
    expect(script).toContain("./eval/loader.mjs");
    expect(script).toContain("eval/src/cli.ts");
    expect(script).toContain("--experimental-transform-types");
  });

  it("runs npm run eval with the 90% threshold as a required CI step after build", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const evalCommand = "npm run eval -- --threshold 0.9";
    expect(ci).toContain(evalCommand);
    expect(ci.indexOf(evalCommand)).toBeGreaterThan(ci.indexOf("npm run build"));
    const lines = ci.split("\n");
    const lineIndex = lines.findIndex((line) => line.trim() === `run: ${evalCommand}`);
    expect(lineIndex).toBeGreaterThanOrEqual(0);
    const block = lines.slice(Math.max(0, lineIndex - 2), lineIndex + 2).join("\n");
    expect(block).not.toContain("continue-on-error");
  });
});
