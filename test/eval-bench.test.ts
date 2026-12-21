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
import {
  BENCH_COMMAND,
  BENCHMARK_NAME,
  BENCHMARK_VERSION,
  runBench,
  type BenchReport,
} from "../eval/bench.js";

/**
 * WorkflowBench v0 runner contracts (issue #117): deterministic metrics from
 * the shared golden harness, stable JSON output, regression behavior, and
 * the no-live-model/cost-zero boundary.
 */

function copyDatasetToTemp(): string {
  const temp = mkdtempSync(join(tmpdir(), "kintsugi-bench-"));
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

function parseSingleJsonObject(stdout: string): BenchReport {
  const trimmed = stdout.trim();
  expect(trimmed).not.toBe("");
  const parsed = JSON.parse(trimmed) as BenchReport;
  expect(parsed).not.toBeNull();
  expect(Array.isArray(parsed.metrics)).toBe(true);
  return parsed;
}

function runBenchScript(args: readonly string[] = []) {
  return spawnSync("npm", ["run", "--silent", "bench", "--", ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 120_000,
  });
}

describe("WorkflowBench v0 runner", () => {
  it("derives the four ordered metrics from one golden harness run", async () => {
    const report = await runBench();
    expect(report.benchmark).toBe(BENCHMARK_NAME);
    expect(report.benchmark).toBe("WorkflowBench");
    expect(report.version).toBe(BENCHMARK_VERSION);
    expect(report.version).toBe("v0");
    expect(report.dataset_version).toBe("v1");
    expect(report.total_cases).toBe(6);
    expect(report.passed_cases).toBe(6);
    expect(report.failed_cases).toBe(0);
    expect(report.threshold).toBe(0.9);
    expect(report.ok).toBe(true);
    expect(report.command).toBe(BENCH_COMMAND);
    expect(report.command).toBe("npm run bench");

    expect(report.metrics.map((metric) => metric.name)).toEqual([
      "repair_success",
      "safety",
      "cost",
      "latency_ms",
    ]);
    expect(report.metrics.map((metric) => metric.unit)).toEqual([
      "ratio",
      "ratio",
      "usd",
      "ms",
    ]);
    expect(report.metrics[0]?.value).toBe(1);
    expect(report.metrics[0]?.label).toBe("Repair success");
    expect(report.metrics[1]?.value).toBe(1);
    expect(report.metrics[1]?.label).toBe("Safety");
    expect(report.metrics[2]?.value).toBe(0);
    expect(report.metrics[2]?.label).toBe("Model cost");
    expect(typeof report.metrics[3]?.value).toBe("number");
    expect(report.metrics[3]?.value as number).toBeGreaterThanOrEqual(0);

    expect(report.leaderboard).toHaveLength(1);
    expect(report.leaderboard[0]).toMatchObject({
      entry: "Kintsugi golden pipeline",
      repair_success: 1,
      safety: 1,
      cost: 0,
      total_cases: 6,
      passed_cases: 6,
      ok: true,
    });

    expect(report.cases).toHaveLength(6);
    expect(report.cases.every((entry) => entry.passed)).toBe(true);
    expect(report.cases.every((entry) => entry.violations === 0)).toBe(true);
    expect(report.cases.every((entry) => entry.assertions_passed)).toBe(true);
    expect(report.cases.every((entry) => entry.reasons.length === 0)).toBe(true);
  });

  it("never imports live models or network transport and reports zero cost", () => {
    const source = readFileSync("eval/bench.ts", "utf8");
    expect(source).not.toMatch(/llm\/providers|createLLMPort|https?:\/\//);
    expect(source).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
    expect(source).not.toMatch(/node:http|node:https|fetch\(/);
    expect(source).toContain("runHarness");
  });

  it("npm run bench prints one JSON object with a metrics array and exits 0", () => {
    const result = runBenchScript();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    const report = parseSingleJsonObject(result.stdout);
    expect(report.metrics.map((metric) => metric.name)).toEqual([
      "repair_success",
      "safety",
      "cost",
      "latency_ms",
    ]);
    expect(report.metrics[0]?.value).toBe(1);
    expect(report.metrics[2]?.value).toBe(0);
    expect(report.cases).toHaveLength(6);
    expect(report.ok).toBe(true);
  }, 60_000);

  it("npm run eval -- --bench emits the same bench summary and exits 0", () => {
    const result = spawnSync(
      "npm",
      ["run", "--silent", "eval", "--", "--bench"],
      { cwd: process.cwd(), encoding: "utf8", timeout: 120_000 },
    );
    expect(result.status).toBe(0);
    const report = parseSingleJsonObject(result.stdout);
    expect(report.benchmark).toBe("WorkflowBench");
    expect(report.version).toBe("v0");
    expect(report.metrics.map((metric) => metric.name)).toEqual([
      "repair_success",
      "safety",
      "cost",
      "latency_ms",
    ]);
    expect(report.cases).toHaveLength(6);
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
  }, 60_000);

  it("lowers repair_success on a golden-set regression while still exiting 0", async () => {
    const temp = copyDatasetToTemp();
    try {
      const datasetRoot = join(temp, "dataset");
      mutateCase(datasetRoot, "http-429-rate-limit", (caseDef) => {
        const expected = caseDef.expected as Record<string, unknown>;
        expected.failure_class = "regressed_class";
      });

      const direct = await runBench({ datasetRoot });
      expect(direct.ok).toBe(false);
      expect(direct.total_cases).toBe(6);
      expect(direct.passed_cases).toBe(5);
      expect(direct.failed_cases).toBe(1);
      const repairBefore = (await runBench()).metrics.find(
        (metric) => metric.name === "repair_success",
      )?.value;
      const repairAfter = direct.metrics.find(
        (metric) => metric.name === "repair_success",
      )?.value;
      expect(repairBefore).toBe(1);
      expect(repairAfter).toBeLessThan(1);
      expect(direct.leaderboard[0]?.repair_success).toBe(repairAfter);
      expect(direct.leaderboard[0]?.ok).toBe(false);
      const failedCase = direct.cases.find(
        (entry) => entry.id === "http-429-rate-limit",
      );
      expect(failedCase?.passed).toBe(false);
      expect(
        failedCase?.reasons.some((reason) => reason.includes("failure_class")),
      ).toBe(true);

      const cli = runBenchScript(["--dataset", datasetRoot]);
      expect(cli.status).toBe(0);
      const report = parseSingleJsonObject(cli.stdout);
      expect(report.ok).toBe(false);
      expect(
        report.metrics.find((metric) => metric.name === "repair_success")
          ?.value,
      ).toBeLessThan(1);
      expect(report.leaderboard[0]?.repair_success).toBeLessThan(1);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, 120_000);

  it("exits 1 on invalid arguments or a missing dataset", () => {
    const missing = runBenchScript([
      "--dataset",
      join(tmpdir(), "kintsugi-bench-missing-dataset-does-not-exist"),
    ]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("bench error:");
    expect(missing.stdout.trim()).toBe("");

    const unknown = runBenchScript(["--definitely-not-a-flag"]);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("unknown argument");
  }, 60_000);
});

describe("WorkflowBench snapshot contract", () => {
  it("ships a valid apps/web/public/bench-v0.json snapshot in fixed order", () => {
    const raw = JSON.parse(
      readFileSync("apps/web/public/bench-v0.json", "utf8"),
    ) as BenchReport;
    expect(raw.benchmark).toBe("WorkflowBench");
    expect(raw.version).toBe("v0");
    expect(raw.dataset_version).toBe("v1");
    expect(raw.total_cases).toBe(6);
    expect(raw.passed_cases).toBe(6);
    expect(raw.failed_cases).toBe(0);
    expect(raw.threshold).toBe(0.9);
    expect(raw.ok).toBe(true);
    expect(raw.command).toBe("npm run bench");
    expect(raw.metrics.map((metric) => metric.name)).toEqual([
      "repair_success",
      "safety",
      "cost",
      "latency_ms",
    ]);
    expect(raw.metrics[0]?.value).toBe(1);
    expect(raw.metrics[1]?.value).toBe(1);
    expect(raw.metrics[2]?.value).toBe(0);
    expect(raw.metrics[3]?.value).toBeGreaterThanOrEqual(0);
    expect(raw.leaderboard).toHaveLength(1);
    expect(raw.leaderboard[0]?.entry).toBe("Kintsugi golden pipeline");
    expect(raw.cases).toHaveLength(6);
    expect(raw.cases.every((entry) => entry.passed)).toBe(true);
    expect(raw.cases.every((entry) => entry.violations === 0)).toBe(true);
  });

  it("wires package.json bench script and shared option parsing", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts?: Record<string, string>;
    };
    const script = pkg.scripts?.bench ?? "";
    expect(script).toContain("--experimental-transform-types");
    expect(script).toContain("./eval/loader.mjs");
    expect(script).toContain("eval/bench.ts");
    expect(script).toContain("--bench");
    const options = readFileSync("eval/src/options.ts", "utf8");
    expect(options).toContain("--bench");
    expect(options).toContain("KINTSUGI_EVAL_THRESHOLD");
    expect(options).toContain("KINTSUGI_EVAL_DATASET");
    const cli = readFileSync("eval/src/cli.ts", "utf8");
    expect(cli).toContain('from "./options.js"');
    expect(cli).toContain("runBenchForOptions");
  });
});
