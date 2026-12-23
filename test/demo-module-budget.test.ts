import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static budget contract (issue #493): the demo fixture split keeps every
 * demo domain module within the repository's 400-line soft budget.
 */

const DEMO_SRC_DIR = "apps/server/src/demo";
const SOFT_BUDGET_LINES = 400;

/** Trailing-newline-aware line count; an empty file has zero lines. */
function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

function collectTypeScriptFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectTypeScriptFiles(path));
    else if (entry.name.endsWith(".ts")) files.push(path);
  }
  return files.sort();
}

describe("demo module budget", () => {
  it("keeps every apps/server/src/demo module at or under the 400-line soft budget", () => {
    const files = collectTypeScriptFiles(DEMO_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);
    const relativeFiles = files.map((file) =>
      relative(DEMO_SRC_DIR, file).replaceAll("\\", "/"),
    );
    expect(relativeFiles).toContain("fixture.ts");
    expect(relativeFiles).toContain("fixtures/verified-failure.ts");
    expect(relativeFiles).toContain("fixtures/patched-failure.ts");
    expect(relativeFiles).toContain("fixtures/diagnosed-failure.ts");
    expect(relativeFiles).toContain("fixtures/replay-assertion.ts");

    const overBudget = files
      .map((file) => ({
        file: relative(DEMO_SRC_DIR, file).replaceAll("\\", "/"),
        lines: lineCount(readFileSync(file, "utf8")),
      }))
      .filter((entry) => entry.lines > SOFT_BUDGET_LINES);
    expect(overBudget).toEqual([]);
  });
});
