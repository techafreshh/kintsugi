import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static budget contract (issue #378): approval test suites stay within the
 * 1005-line test soft budget and shared approval test support modules stay
 * within the 400-line source soft budget.
 */

const TEST_DIR = "test";
const SUPPORT_DIR = "test/support";
const TEST_SOFT_BUDGET_LINES = 1005;
const SUPPORT_SOFT_BUDGET_LINES = 400;

/** Trailing-newline-aware line count; an empty file has zero lines. */
function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("approval test module budget", () => {
  it("keeps every approval suite at or under the 1005-line test soft budget", () => {
    const files = readdirSync(TEST_DIR)
      .filter((name) => name.startsWith("approvals") && name.endsWith(".test.ts"))
      .sort();
    expect(files).toEqual(
      expect.arrayContaining([
        "approvals.test.ts",
        "approvals-rollback.test.ts",
        "approvals-api.test.ts",
        "approvals-live.test.ts",
      ]),
    );

    const overBudget = files
      .map((name) => ({
        name,
        lines: lineCount(readFileSync(`${TEST_DIR}/${name}`, "utf8")),
      }))
      .filter((entry) => entry.lines > TEST_SOFT_BUDGET_LINES);
    expect(overBudget).toEqual([]);
  });

  it("keeps every shared approval support module at or under the 400-line soft budget", () => {
    const files = readdirSync(SUPPORT_DIR)
      .filter((name) => name.startsWith("approval-") && name.endsWith(".ts"))
      .sort();
    expect(files).toEqual(
      expect.arrayContaining([
        "approval-doubles.ts",
        "approval-fixtures.ts",
        "approval-harness.ts",
      ]),
    );

    const overBudget = files
      .map((name) => ({
        name,
        lines: lineCount(readFileSync(`${SUPPORT_DIR}/${name}`, "utf8")),
      }))
      .filter((entry) => entry.lines > SUPPORT_SOFT_BUDGET_LINES);
    expect(overBudget).toEqual([]);
  });
});
