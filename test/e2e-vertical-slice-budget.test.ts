import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static budget/boundary contract (issue #486): the vertical-slice spec stays
 * within the 1005-line test soft budget and delegates persistent instance
 * controls to the focused Playwright fixture module.
 */

const SPEC_PATH = "e2e/vertical-slice.spec.ts";
const FIXTURE_PATH = "e2e/fixtures/instance-controls.ts";
const TEST_SOFT_BUDGET_LINES = 1005;
const SUPPORT_SOFT_BUDGET_LINES = 400;

/** Trailing-newline-aware line count; an empty file has zero lines. */
function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("vertical-slice e2e module budget", () => {
  it("keeps e2e/vertical-slice.spec.ts at or under the 1005-line test soft budget", () => {
    const lines = lineCount(readFileSync(SPEC_PATH, "utf8"));
    expect(lines).toBeLessThanOrEqual(TEST_SOFT_BUDGET_LINES);
  });

  it("delegates persistent instance controls to a focused fixture", () => {
    const specSource = readFileSync(SPEC_PATH, "utf8");
    expect(specSource).toContain("./fixtures/instance-controls.js");
    expect(specSource).toContain(
      "assertPersistentInstanceControls(page, state, createBody.id)",
    );
    expect(specSource).not.toContain("Install the Error Workflow");
    expect(specSource).not.toContain("Send a test failure");

    const fixtureSource = readFileSync(FIXTURE_PATH, "utf8");
    expect(fixtureSource).toContain(
      "export async function assertPersistentInstanceControls",
    );
    expect(fixtureSource).toContain("/error-workflow");
    expect(fixtureSource).toContain("/test-failure");
    expect(fixtureSource).toContain("Install the Error Workflow");
    expect(fixtureSource).toContain("Send a test failure");
    expect(fixtureSource).not.toContain("test.step");
    expect(lineCount(fixtureSource)).toBeLessThanOrEqual(
      SUPPORT_SOFT_BUDGET_LINES,
    );
  });
});
